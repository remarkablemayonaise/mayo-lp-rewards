#!/usr/bin/env python3
import os

import json
import secrets
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

CONFIG_FILE = os.environ.get("MAYOCOIN_CONFIG", "config_schedule.json")
STATE_DIR = Path("state")


def utc_now():
    return datetime.now(timezone.utc)


def load_config():
    with open(CONFIG_FILE, "r", encoding="utf-8") as f:
        return json.load(f)


def wait_until(target):
    while True:
        remaining = (target - utc_now()).total_seconds()
        if remaining <= 0:
            return
        time.sleep(min(remaining, 30))


def choose_snapshot_time(day, config):
    midnight = datetime.combine(
        day,
        datetime.min.time(),
        tzinfo=timezone.utc,
    )

    max_delay = int(config["max_snapshot_delay_seconds"])
    delay = secrets.randbelow(max_delay + 1)

    return midnight + timedelta(seconds=delay)


def state_file(day):
    STATE_DIR.mkdir(exist_ok=True)
    return STATE_DIR / f"{day}.json"


def load_state(day):
    path = state_file(day)

    if not path.exists():
        return None

    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def save_state(day, state):
    with open(state_file(day), "w", encoding="utf-8") as f:
        json.dump(state, f, indent=2)
        f.write("\n")


def run_command(command):
    return subprocess.run(command)


def create_daily_schedule(day, config):
    snapshot_time = choose_snapshot_time(day, config)

    state = {
        "utc_day": str(day),
        "snapshot_time": snapshot_time.isoformat(),
        "status": "SCHEDULED",
        "created_at": utc_now().isoformat(),
    }

    save_state(day, state)

    return state


def run_snapshot_and_allocation(day, state):
    print("\nSNAPSHOT WINDOW REACHED")
    print("=======================")

    result = run_command([
        sys.executable,
        "scripts/take_snapshot.py",
    ])

    if result.returncode != 0:
        raise RuntimeError("Snapshot failed")

    snapshots = sorted(
        Path("snapshots").glob("*.json"),
        key=lambda p: p.stat().st_mtime,
    )

    if not snapshots:
        raise RuntimeError("No snapshot file found")

    snapshot = snapshots[-1]

    print(f"\nUsing snapshot: {snapshot}")
    print("Calculating reward allocation...")

    result = run_command([
        sys.executable,
        "scripts/calculate_rewards.py",
        str(snapshot),
    ])

    if result.returncode != 0:
        raise RuntimeError("Allocation calculation failed")

    state["status"] = "ALLOCATION_READY"
    state["snapshot_file"] = str(snapshot)
    state["actual_snapshot_time"] = utc_now().isoformat()
    state["allocation_ready_at"] = utc_now().isoformat()
    state["payment_deadline"] = (
        datetime.combine(
            day + timedelta(days=1),
            datetime.min.time(),
            tzinfo=timezone.utc,
        ).isoformat()
    )

    save_state(day, state)

    print("\nALLOCATION READY")
    print("================")
    print("69,000 MayoCoin calculated.")
    print("Payment stage deliberately disabled in this dry-run daemon.")


def run():
    config = load_config()
    STATE_DIR.mkdir(exist_ok=True)

    print("MAYOCOIN DAILY REWARD DAEMON")
    print("============================")
    print("Mode: DRY RUN")
    print("Payment submission: DISABLED")

    while True:
        now = utc_now()
        today = now.date()

        # At startup, establish today's schedule.
        state = load_state(today)

        if state is None:
            state = create_daily_schedule(today, config)
            print(f"\nUTC DAY: {today}")
            print(f"Random snapshot: {state['snapshot_time']}")

        status = state.get("status")

        if status == "SCHEDULED":
            snapshot_time = datetime.fromisoformat(
                state["snapshot_time"]
            )

            if snapshot_time > utc_now():
                print("Waiting for today's random snapshot...")
                wait_until(snapshot_time)

            try:
                run_snapshot_and_allocation(today, state)
            except Exception as exc:
                print(f"\nDAILY RUN FAILED: {exc}")
                time.sleep(60)
                continue

        elif status == "ALLOCATION_READY":
            print(f"\n{today}: allocation ready.")
            print("Waiting for midnight UTC payment boundary...")

        elif status == "PAID":
            print(f"\n{today}: already paid.")

        # Wait for the next UTC midnight.
        next_midnight = datetime.combine(
            today + timedelta(days=1),
            datetime.min.time(),
            tzinfo=timezone.utc,
        )

        wait_until(next_midnight)

        print("\nMIDNIGHT UTC")
        print("============")
        print("New daily cycle beginning.")

        # The next loop creates tomorrow's schedule.


if __name__ == "__main__":
    run()
