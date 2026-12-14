#!/usr/bin/env python3

import json
import secrets
from datetime import datetime, timedelta, timezone

CONFIG_FILE = "config_schedule.json"

with open(CONFIG_FILE, "r", encoding="utf-8") as f:
    config = json.load(f)

max_delay = int(config["max_snapshot_delay_seconds"])

delay = secrets.randbelow(max_delay + 1)

midnight = datetime.now(timezone.utc).replace(
    hour=0,
    minute=0,
    second=0,
    microsecond=0,
)

snapshot_time = midnight + timedelta(seconds=delay)

print("RANDOM SNAPSHOT SELECTION")
print("==========================")
print(f"Window start:   {midnight.isoformat()}")
print(f"Window end:     {(midnight + timedelta(seconds=max_delay)).isoformat()}")
print(f"Random delay:   {delay} seconds")
print(f"Snapshot time:  {snapshot_time.isoformat()}")
