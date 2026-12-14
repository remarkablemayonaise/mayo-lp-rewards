#!/usr/bin/env python3

import json
import os
import sys
from decimal import Decimal
from pathlib import Path

import stellar_sdk


BASE_DIR = Path(__file__).resolve().parent.parent
for line in (BASE_DIR / ".env").read_text().splitlines():
    line = line.strip()
    if line and not line.startswith("#") and "=" in line:
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))

NETWORK = os.environ["NETWORK"].rstrip("/")
PUBLIC = os.environ["PUBLIC"]
PAYOUT_CODE = os.environ["PAYOUT_CODE"]
PAYOUT_ISSUER = os.environ["PAYOUT_ISSUER"]
REWARD_MEMO = os.environ["REWARD_MEMO"]

ALLOCATION_DIR = BASE_DIR / "allocations"


def main():
    if len(sys.argv) != 2:
        print(
            f"Usage: {Path(sys.argv[0]).name} ALLOCATION.json",
            file=sys.stderr,
        )
        sys.exit(1)

    allocation_path = Path(sys.argv[1])

    with allocation_path.open() as f:
        allocation = json.load(f)

    if allocation["status"] != "DRY_RUN":
        raise ValueError("Allocation is not a DRY_RUN record")

    if allocation["total_allocated"] != os.environ["DAILY_REWARD"] + ".0000000":
        raise ValueError("Allocation total does not match DAILY_REWARD")

    if allocation["pool_id"] != os.environ["LIQUIDITY_POOL_ID"]:
        raise ValueError("Pool ID mismatch")

    allocations = allocation["allocations"]

    if not allocations:
        raise ValueError("No allocations found")

    print("MAYO LP PAYMENT BUILD")
    print("=====================")
    print("Source:", PUBLIC)
    print("Asset:", PAYOUT_CODE)
    print("Issuer:", PAYOUT_ISSUER)
    print("Recipients:", len(allocations))
    print("Total:", allocation["total_allocated"])
    print()

    server = stellar_sdk.Server(horizon_url=NETWORK)

    source_account = server.load_account(PUBLIC)

    asset = stellar_sdk.Asset(PAYOUT_CODE, PAYOUT_ISSUER)

    builder = stellar_sdk.TransactionBuilder(
        source_account=source_account,
        network_passphrase=stellar_sdk.Network.PUBLIC_NETWORK_PASSPHRASE,
        base_fee=100,
    )

    builder.add_memo(stellar_sdk.Memo.text(REWARD_MEMO))

    for item in allocations:
        builder.append_payment_op(
            destination=item["account_id"],
            asset=asset,
            amount=item["reward"],
        )

    transaction = builder.set_timeout(300).build()

    xdr = transaction.to_xdr()

    output_path = ALLOCATION_DIR / (
        allocation_path.stem + "_unsigned.xdr"
    )

    output_path.write_text(xdr)

    print("TRANSACTION BUILT")
    print("-----------------")
    print("Operations:", len(transaction.operations))
    print("Sequence:", transaction.sequence)
    print("Base fee:", transaction.base_fee)
    print("Memo:", REWARD_MEMO)
    print("Unsigned XDR:", output_path)
    print()
    print("NO SECRET KEY USED")
    print("NOT SIGNED")
    print("NOT SUBMITTED")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("PAYMENT BUILD ERROR:", exc, file=sys.stderr)
        sys.exit(1)
