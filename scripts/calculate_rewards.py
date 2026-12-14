#!/usr/bin/env python3

import json
import sys
from decimal import Decimal
from pathlib import Path

DAILY_REWARD = 690_000_000_000  # 69,000 MAYO, 7 decimal places
SCALE = Decimal("10000000")

BASE_DIR = Path(__file__).resolve().parent.parent
BLACKLIST_FILE = BASE_DIR / "config_blacklist.json"
ALLOCATION_DIR = BASE_DIR / "allocations"


def units(amount):
    return int(Decimal(amount) * SCALE)


def format_amount(value):
    return f"{Decimal(value) / SCALE:.7f}"


def load_blacklist():
    with BLACKLIST_FILE.open() as f:
        return set(json.load(f))


def get_lp_share(account, pool_id):
    for balance in account.get("balances", []):
        if (
            balance.get("asset_type") == "liquidity_pool_shares"
            and balance.get("liquidity_pool_id") == pool_id
        ):
            return balance["balance"]
    return None


def calculate(snapshot_path):
    with snapshot_path.open() as f:
        snapshot = json.load(f)

    blacklist = load_blacklist()
    pool_id = snapshot["pool_id"]

    eligible = []
    excluded = []

    for account in snapshot["accounts"]:
        account_id = account["account_id"]
        share_amount = get_lp_share(account, pool_id)

        if share_amount is None:
            continue

        if account_id in blacklist:
            excluded.append({
                "account_id": account_id,
                "shares": share_amount,
                "reason": "blacklisted",
            })
            continue

        eligible.append({
            "account_id": account_id,
            "shares": units(share_amount),
            "shares_display": share_amount,
        })

    total_shares = sum(item["shares"] for item in eligible)

    if total_shares == 0:
        raise ValueError("No eligible LP shares found")

    for item in eligible:
        numerator = DAILY_REWARD * item["shares"]
        item["reward_floor"] = numerator // total_shares
        item["remainder"] = numerator % total_shares

    allocated = sum(item["reward_floor"] for item in eligible)
    remainder_units = DAILY_REWARD - allocated

    eligible.sort(
        key=lambda item: (-item["remainder"], item["account_id"])
    )

    for i in range(remainder_units):
        eligible[i]["reward_floor"] += 1

    eligible.sort(key=lambda item: item["account_id"])

    total_allocated = sum(item["reward_floor"] for item in eligible)

    if total_allocated != DAILY_REWARD:
        raise ValueError(
            f"Allocation mismatch: {total_allocated} != {DAILY_REWARD}"
        )

    return snapshot, eligible, excluded, total_shares, total_allocated


def main():
    if len(sys.argv) != 2:
        print(
            f"Usage: {Path(sys.argv[0]).name} SNAPSHOT.json",
            file=sys.stderr,
        )
        sys.exit(1)

    snapshot_path = Path(sys.argv[1])

    if not snapshot_path.exists():
        print(f"Snapshot not found: {snapshot_path}", file=sys.stderr)
        sys.exit(1)

    (
        snapshot,
        eligible,
        excluded,
        total_shares,
        total_allocated,
    ) = calculate(snapshot_path)

    allocation = {
        "status": "DRY_RUN",
        "snapshot_file": str(snapshot_path),
        "snapshot_time": snapshot["snapshot_time"],
        "pool_id": snapshot["pool_id"],
        "ledger": snapshot["ledger"],
        "daily_reward": format_amount(DAILY_REWARD),
        "daily_reward_units": DAILY_REWARD,
        "holder_count": len(snapshot["accounts"]),
        "eligible_holder_count": len(eligible),
        "eligible_shares": format_amount(total_shares),
        "eligible_shares_units": total_shares,
        "excluded": excluded,
        "allocations": [
            {
                "account_id": item["account_id"],
                "shares": item["shares_display"],
                "shares_units": item["shares"],
                "reward": format_amount(item["reward_floor"]),
                "reward_units": item["reward_floor"],
            }
            for item in eligible
        ],
        "total_allocated": format_amount(total_allocated),
        "total_allocated_units": total_allocated,
    }

    ALLOCATION_DIR.mkdir(parents=True, exist_ok=True)

    output_name = snapshot_path.stem + "_allocation.json"
    output_path = ALLOCATION_DIR / output_name

    with output_path.open("w") as f:
        json.dump(allocation, f, indent=2)

    print("MAYO LP REWARD DRY RUN")
    print("======================")
    print("Snapshot:", snapshot_path)
    print("Ledger:", snapshot["ledger"]["sequence"])
    print("Ledger hash:", snapshot["ledger"]["hash"])
    print("LP holders:", len(snapshot["accounts"]))
    print("Excluded:", len(excluded))
    print("Eligible holders:", len(eligible))
    print("Eligible shares:", format_amount(total_shares))
    print()
    print("TOTAL ALLOCATED:", format_amount(total_allocated))
    print("EXPECTED:", format_amount(DAILY_REWARD))
    print("STATUS: EXACT MATCH")
    print()
    print("ALLOCATION RECORD:", output_path)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("REWARD CALCULATION ERROR:", exc, file=sys.stderr)
        sys.exit(1)
