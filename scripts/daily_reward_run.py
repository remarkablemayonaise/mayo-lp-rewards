#!/usr/bin/env python3

import argparse
import json
import secrets
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

CONFIG_FILE = "config_schedule.json"
STATE_DIR = Path("state")


def load_config():
    with open(CONFIG_FILE, "r", encoding="utf-8") as f:
        return json.load(f)


def utc_now():
    return datetime.now(timezone.utc)


def state_file_for(day):
    return STATE_DIR / f"{day}.json"


def choose_or_load_snapshot_time(config, day, test_mode=False):
    STATE_DIR.mkdir(exist_ok=True)

    state_file = state_file_for(day)

    if state_file.exists():
        with open(state_file, "r", encoding="utf-8") as f:
            state = json.load(f)

        return datetime.fromisoformat(state["snapshot_time"]), state

    now = utc_now()

    if test_mode:
        delay = secrets.randbelow(11) + 5
        snapshot_time = now + timedelta(seconds=delay)
    else:
        midnight = datetime.combine(
            day,
            datetime.min.time(),
            tzinfo=timezone.utc,
        )

        max_delay = int(config["max_snapshot_delay_seconds"])
        delay = secrets.randbelow(max_delay + 1)
        snapshot_time = midnight + timedelta(seconds=delay)

    state = {
        "utc_day": str(day),
        "snapshot_time": snapshot_time.isoformat(),
        "status": "SCHEDULED",
        "created_at": now.isoformat(),
    }

    with open(state_file, "w", encoding="utf-8") as f:
        json.dump(state, f, indent=2)
        f.write("\n")

    return snapshot_time, state


def find_latest_snapshot():
    snapshots = sorted(
        Path("snapshots").glob("*.json"),
        key=lambda x: x.stat().st_mtime,
    )

    if not snapshots:
        raise RuntimeError("No snapshot file found")

    return snapshots[-1]


def run_command(command):
    return subprocess.run(command)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--test",
        action="store_true",
        help="Use a short random delay for testing",
    )
    args = parser.parse_args()

    config = load_config()
    now = utc_now()
    day = now.date()

    snapshot_time, state = choose_or_load_snapshot_time(
        config,
        day,
        args.test,
    )

    print("MAYOCOIN DAILY REWARD RUN")
    print("=========================")
    print(f"UTC day:        {day}")
    print(f"Mode:           {'TEST' if args.test else 'LIVE'}")
    print(f"Snapshot time:  {snapshot_time.isoformat()}")
    print(f"State file:     {state_file_for(day)}")

    if state.get("status") == "COMPLETE":
        print("\nTODAY'S RUN IS ALREADY COMPLETE")
        return

    if snapshot_time > now:
        print("\nWaiting for snapshot time...")

        while True:
            remaining = (
                snapshot_time - utc_now()
            ).total_seconds()

            if remaining <= 0:
                break

            time.sleep(min(remaining, 1))

    print("\nSNAPSHOT WINDOW REACHED")
    print("=======================")

    snapshot_result = run_command([
        sys.executable,
        "scripts/take_snapshot.py",
    ])

    if snapshot_result.returncode != 0:
        print("SNAPSHOT FAILED")
        sys.exit(snapshot_result.returncode)

    snapshot_file = find_latest_snapshot()

    print(f"\nUsing snapshot: {snapshot_file}")
    print("Calculating reward allocation...")

    allocation_result = run_command([
        sys.executable,
        "scripts/calculate_rewards.py",
        str(snapshot_file),
    ])

    if allocation_result.returncode != 0:
        print("ALLOCATION CALCULATION FAILED")
        sys.exit(allocation_result.returncode)

    state["status"] = "ALLOCATION_READY"
    state["snapshot_file"] = str(snapshot_file)
    state["allocation_ready_at"] = utc_now().isoformat()

    with open(state_file_for(day), "w", encoding="utf-8") as f:
        json.dump(state, f, indent=2)
        f.write("\n")

    print("\nDRY-RUN DAILY CYCLE COMPLETE")
    print("Allocation is ready.")
    print("No transaction was built, signed, or submitted.")


if __name__ == "__main__":
    main()
