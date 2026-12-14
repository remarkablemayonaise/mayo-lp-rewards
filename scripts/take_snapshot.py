#!/usr/bin/env python3

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import urlopen, Request

POOL_ID = "db0d8178b18956afcda07394288d216eff73fa9f3db1dd19f73c9b3ae6e4f5fb"
HORIZON = "https://horizon.stellar.org"

SNAPSHOT_DIR = Path(__file__).resolve().parent.parent / "snapshots"


def get_json(url):
    request = Request(
        url,
        headers={"User-Agent": "mayo-lp-rewards/1.0"}
    )
    with urlopen(request, timeout=30) as response:
        return json.load(response)


def main():
    # Get the latest closed ledger.
    ledger_data = get_json(
        f"{HORIZON}/ledgers?order=desc&limit=1"
    )

    ledger = ledger_data["_embedded"]["records"][0]

    # Get the current LP-share holders.
    accounts_data = get_json(
        f"{HORIZON}/accounts"
        f"?liquidity_pool={POOL_ID}&limit=100"
    )

    records = accounts_data["_embedded"]["records"]

    snapshot_time = datetime.now(timezone.utc)

    snapshot = {
        "snapshot_time": snapshot_time.isoformat(),
        "pool_id": POOL_ID,
        "ledger": {
            "sequence": ledger["sequence"],
            "hash": ledger["hash"],
            "closed_at": ledger["closed_at"],
        },
        "holder_query": {
            "endpoint": (
                f"{HORIZON}/accounts"
                f"?liquidity_pool={POOL_ID}&limit=100"
            ),
            "account_count": len(records),
        },
        "accounts": records,
    }

    SNAPSHOT_DIR.mkdir(parents=True, exist_ok=True)

    filename = (
        snapshot_time.strftime("%Y-%m-%d_%H-%M-%S")
        + ".json"
    )

    output_path = SNAPSHOT_DIR / filename

    with output_path.open("w") as f:
        json.dump(snapshot, f, indent=2)

    print("SNAPSHOT SAVED")
    print("FILE:", output_path)
    print("LEDGER:", ledger["sequence"])
    print("HASH:", ledger["hash"])
    print("CLOSED:", ledger["closed_at"])
    print("LP HOLDERS:", len(records))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("SNAPSHOT ERROR:", exc, file=sys.stderr)
        sys.exit(1)
