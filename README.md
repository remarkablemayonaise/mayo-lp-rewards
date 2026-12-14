# MayoCoin LP Rewards

Daily MayoCoin (MAYO) rewards for liquidity providers on the Stellar network.

This project calculates and prepares a daily reward allocation for eligible liquidity-pool participants.

## Important: current operating mode

**Payment submission is currently DISABLED.**

The daemon currently runs in **DRY RUN** mode.

It can:

- take the daily liquidity-pool snapshot;
- calculate eligible holders and their allocations;
- apply the configured blacklist;
- generate the payment allocation;
- perform payment-safety checks;
- record the resulting state.

It does **not** currently submit payments to the Stellar network.

Do not enable payment submission without first reviewing the allocation and payment safeguards.

---

## Why the snapshot time is random

The daily snapshot is intentionally taken at a **random time during the UTC day**.

This is deliberate.

A predictable snapshot time would allow participants to know exactly when they need to alter their liquidity position in order to influence the calculation.

Randomising the snapshot makes that substantially harder and avoids turning the reward calculation into a race to a known timestamp.

The daemon therefore waits for a randomly selected snapshot time each day rather than simply running at midnight.

The configured snapshot window is:

```text
00:00–23:00 UTC
```

The payment deadline is midnight UTC.

---

## Daily reward

The configured daily reward is:

```text
69,000 MAYO
```

The daemon calculates each participant's share from the liquidity-pool snapshot.

A blacklist can be maintained in:

```text
config_blacklist.json
```

The blacklist contains public Stellar addresses only.

---

## Configuration

The main schedule configuration is:

```text
config_schedule.json
```

Current settings include:

```text
timezone: UTC
snapshot window: 00:00–23:00
daily reward: 69,000 MAYO
payment deadline: 00:00 UTC
```

Secrets and private keys must never be committed to Git.

The repository's `.gitignore` deliberately excludes:

```text
.env
secret/
*.secret
*.key
*.pem
state/
snapshots/
payments/
allocation runtime files
node_modules/
```

---

## Runtime data

The daemon keeps operational data outside Git.

Important directories include:

```text
state/
snapshots/
payments/
```

These are intentionally ignored by Git.

They contain runtime information and generated artifacts rather than source code.

---

## Daily process

At a high level:

```text
Start daemon
     ↓
Wait for today's random snapshot time
     ↓
Take LP snapshot
     ↓
Calculate allocation
     ↓
Apply blacklist / eligibility rules
     ↓
Run payment safeguards
     ↓
Allocation ready
     ↓
[PAYMENT SUBMISSION CURRENTLY DISABLED]
     ↓
Wait for next UTC day
```

The daemon is intended to remain running continuously.

---

## Systemd service

The daemon runs as:

```text
mayocoin-rewards.service
```

The service runs under the `ubuntu` user and starts:

```text
scripts/daily_reward_daemon.py
```

Useful commands:

### Check status

```bash
sudo systemctl status mayocoin-rewards.service
```

### Restart

```bash
sudo systemctl restart mayocoin-rewards.service
```

### Stop

```bash
sudo systemctl stop mayocoin-rewards.service
```

### Start

```bash
sudo systemctl start mayocoin-rewards.service
```

### View recent logs

```bash
journalctl -u mayocoin-rewards.service -n 100
```

### Follow live logs

```bash
journalctl -u mayocoin-rewards.service -f
```

---

## Important: old timer

The previous reward mechanism used a systemd timer.

That timer has been disabled.

The current daemon replaces the old scheduled process.

Do not re-enable the old timer without first checking the current daemon configuration, otherwise two reward processes could potentially operate at the same time.

---

## Allocation and payment safeguards

The project includes safeguards intended to prevent accidental or duplicate payments.

The payment guard can atomically claim a payment record so that the same payment is not accidentally processed twice.

However:

**A safety check is not a substitute for reviewing an allocation before enabling real payments.**

Before payment submission is ever enabled, verify at minimum:

- snapshot date/time;
- number of eligible recipients;
- total allocation;
- individual allocations;
- blacklist;
- destination addresses;
- payment asset and issuer;
- distributor/reward account;
- Stellar network;
- transaction/XDR contents;
- payment deadline.

---

## Dry-run philosophy

The project deliberately separates:

1. snapshot generation;
2. allocation calculation;
3. payment validation;
4. payment submission.

This makes it possible to test the first three stages without risking real payments.

The current production configuration stops before step 4.

---

## Checking today's state

The current daily state is recorded under:

```text
state/
```

A typical state record contains information such as:

```text
utc_day
snapshot_time
status
created_at
snapshot_file
allocation_ready_at
```

An `ALLOCATION_READY` state means the allocation has been generated and is ready for review.

It does **not** mean payments have been sent.

---

## Generated files

Generated allocations, XDR files, snapshots and payment records are deliberately excluded from Git.

This keeps the repository focused on:

- source code;
- configuration templates;
- safety logic;
- documentation.

Operational history remains on the server.

---

## Git safety

Before committing changes:

```bash
git status
```

Check that secrets and runtime data are not tracked:

```bash
git ls-files .env .env.* data state snapshots payments allocations node_modules
```

Only deliberately public configuration/templates should appear.

Never commit:

- Stellar secret keys;
- `.env` files containing credentials;
- generated payment files containing sensitive operational information;
- runtime state;
- `node_modules`.

---

## Updating the daemon

After pulling a deliberate code update:

```bash
git pull
```

Then review the changes before restarting the service.

If dependencies changed:

```bash
npm install
```

Restart only after checking the configuration:

```bash
sudo systemctl restart mayocoin-rewards.service
```

Then verify:

```bash
sudo systemctl status mayocoin-rewards.service
```

---

## Emergency stop

If anything looks wrong, stop the daemon:

```bash
sudo systemctl stop mayocoin-rewards.service
```

The old timer should remain disabled.

If payment submission is ever enabled in the future, stopping the daemon should be the first response to an unexpected allocation or payment condition.

---

## Repository

This is the maintained MayoCoin rewards daemon repository:

`remarkablemayonaise/mayo-lp-rewards`

The original project history/remote is retained locally as `old-origin` where applicable.

---

## Operational principle

**Calculate first. Review second. Pay last.**

The system should never depend on a single automated step being trusted blindly.

The random daily snapshot is intentional, payment submission is separately controlled, and generated operational data is kept outside the source repository.
