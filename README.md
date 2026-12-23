# MayoCoin LP Rewards

Daily MayoCoin (MAYO) rewards for liquidity providers on the Stellar network.

This project calculates and submits a daily reward allocation for eligible liquidity-pool participants.

## Current operating mode

**LIVE PAYMENT MODE**

The daily daemon is configured to submit the calculated allocation to the Stellar network after the payment safeguards pass.

The daemon can:

- take the daily liquidity-pool snapshot;
- calculate eligible holders and their allocations;
- apply the configured blacklist;
- generate the payment allocation;
- run payment preflight and safety checks;
- build and sign the Stellar transaction;
- submit the transaction to Horizon;
- verify the submitted transaction;
- record the transaction hash and ledger;
- prevent duplicate submission of an already-recorded payment.

The payment executor is deliberately conservative. It verifies the exact allocation and transaction before submission and checks Horizon for the exact transaction before attempting to submit it.

If a payment submission is ambiguous or cannot be safely verified, the daemon does **not** blindly retry the payment.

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
allocations/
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
Build transaction
     ↓
Sign transaction
     ↓
Check Horizon for existing transaction
     ↓
Submit payment
     ↓
Verify transaction on Horizon
     ↓
Record transaction hash and ledger
     ↓
Mark daily cycle COMPLETE
     ↓
Wait for next UTC day
```

The daemon is intended to remain running continuously.

A completed daily cycle is recorded in the state directory so that restarting the daemon does not cause the completed payment to be submitted again.

---

## Payment executor

Live payment execution is handled by:

```text
scripts/payment_executor.js
```

The executor supports two modes.

### Check only

```bash
node scripts/payment_executor.js <allocation-file> --check-only
```

Check-only mode verifies the recorded payment against Horizon without reading the wallet secret or submitting a transaction.

### Execute

```bash
node scripts/payment_executor.js <allocation-file> --execute
```

Execute mode performs the complete guarded payment workflow.

For an already-submitted payment, the executor verifies the existing transaction and does **not** submit another transaction.

The executor uses the allocation's SHA-256 hash as part of the payment record identity. This ties the payment record to the exact allocation that was approved for payment.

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

That timer is **not the mechanism responsible for the daily reward cycle**.

The current daemon is designed to remain running continuously and manage the daily schedule itself.

Do not enable an additional reward process or timer without first checking the current daemon configuration, otherwise two reward processes could potentially operate at the same time.

---

## Allocation and payment safeguards

The project includes safeguards intended to prevent accidental or duplicate payments.

The payment guard atomically claims a payment record so that the same allocation cannot be independently claimed by two payment processes.

Before a live payment is submitted, the executor verifies:

- allocation status;
- allocation hash;
- snapshot ledger;
- liquidity-pool ID;
- recipient count;
- total allocation;
- payout wallet;
- MayoCoin asset and issuer;
- wallet balances;
- transaction memo;
- transaction source account;
- transaction operation count.

After submission, the transaction is queried on Horizon and must be confirmed successful before the daily state is marked `COMPLETE`.

If a submission fails in a way that leaves its outcome uncertain, the executor checks Horizon for the exact transaction rather than blindly creating and submitting another transaction.

---

## Payment records

Each allocation has a corresponding payment record under:

```text
payments/
```

Payment records track the payment state, including:

```text
CLAIMED
READY_TO_SUBMIT
SUBMITTED
```

A successfully submitted payment records its:

- transaction hash;
- Stellar ledger;
- submission time;
- allocation hash.

These records are runtime data and are intentionally excluded from Git.
