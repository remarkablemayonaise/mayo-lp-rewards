const fs = require("fs");
const crypto = require("crypto");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");
const StellarSdk = require("stellar-sdk");

const BASE_DIR = path.resolve(__dirname, "..");
const PAYMENTS_DIR = path.join(BASE_DIR, "payments");
const ALLOCATIONS_DIR = path.join(BASE_DIR, "allocations");

function loadEnv(file) {
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) {
      continue;
    }

    const [key, ...rest] = trimmed.split("=");
    let value = rest.join("=").trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    process.env[key.trim()] = value;
  }
}

loadEnv(path.join(BASE_DIR, ".env"));

const NETWORK = process.env.NETWORK.replace(/\/$/, "");
const PUBLIC = process.env.PUBLIC;
const PAYOUT_CODE = process.env.PAYOUT_CODE;
const PAYOUT_ISSUER = process.env.PAYOUT_ISSUER;
const REWARD_MEMO = process.env.REWARD_MEMO;
const DAILY_REWARD = process.env.DAILY_REWARD;
const POOL_ID = process.env.LIQUIDITY_POOL_ID;

const allocationPathArg = process.argv[2];
const checkOnlyMode = process.argv.includes("--check-only");
const execute = process.argv.includes("--execute");

if (!allocationPathArg) {
  console.error(
    "Usage: node scripts/payment_executor.js ALLOCATION.json --check-only"
  );
  console.error(
    "   or: node scripts/payment_executor.js ALLOCATION.json --execute"
  );
  process.exit(1);
}

if (checkOnlyMode === execute) {
  console.error("Specify exactly one of --check-only or --execute.");
  process.exit(1);
}

const allocationPath = path.resolve(BASE_DIR, allocationPathArg);

if (!fs.existsSync(allocationPath)) {
  console.error("Allocation not found:", allocationPath);
  process.exit(1);
}

fs.mkdirSync(PAYMENTS_DIR, { recursive: true });
fs.mkdirSync(ALLOCATIONS_DIR, { recursive: true });

const allocationBytes = fs.readFileSync(allocationPath);
const allocation = JSON.parse(allocationBytes);

const allocationHash = crypto
  .createHash("sha256")
  .update(allocationBytes)
  .digest("hex");

const recordPath = path.join(PAYMENTS_DIR, `${allocationHash}.json`);

function readRecord() {
  if (!fs.existsSync(recordPath)) {
    throw new Error(`Payment guard record does not exist: ${recordPath}`);
  }

  return JSON.parse(fs.readFileSync(recordPath, "utf8"));
}

function writeRecord(record) {
  const tempPath =
    `${recordPath}.tmp-${process.pid}-${Date.now()}`;

  fs.writeFileSync(
    tempPath,
    JSON.stringify(record, null, 2) + "\n",
    { encoding: "utf8", mode: 0o600 }
  );

  fs.renameSync(tempPath, recordPath);
}

function relativeToBase(file) {
  return path.relative(BASE_DIR, file);
}

function validateAllocation() {
  if (allocation.status !== "DRY_RUN") {
    throw new Error(
      `Unexpected allocation status: ${allocation.status}`
    );
  }

  if (allocation.pool_id !== POOL_ID) {
    throw new Error("Pool ID mismatch");
  }

  const expectedTotal = `${DAILY_REWARD}.0000000`;

  if (allocation.total_allocated !== expectedTotal) {
    throw new Error(
      `Allocation total ${allocation.total_allocated} != ${expectedTotal}`
    );
  }

  if (!Array.isArray(allocation.allocations)) {
    throw new Error("Allocation list is missing");
  }

  if (
    allocation.allocations.length !==
    Number(allocation.eligible_holder_count)
  ) {
    throw new Error("Allocation holder count mismatch");
  }

  if (!allocation.ledger || !allocation.ledger.sequence) {
    throw new Error("Allocation ledger information is missing");
  }
}

function validateRecord(record) {
  if (record.allocation_sha256 !== allocationHash) {
    throw new Error("Payment record allocation hash mismatch");
  }

  if (
    record.allocation_file !==
    relativeToBase(allocationPath)
  ) {
    throw new Error("Payment record allocation filename mismatch");
  }

  if (
    record.allocation_id !==
    `${allocation.snapshot_time}_${allocation.ledger.sequence}_${allocationHash}`
  ) {
    throw new Error("Payment record allocation ID mismatch");
  }
}

function parseSignedTransaction(signedPath) {
  const xdr = fs.readFileSync(signedPath, "utf8").trim();

  const transaction = StellarSdk.TransactionBuilder.fromXDR(
    xdr,
    StellarSdk.Networks.PUBLIC
  );

  return {
    xdr,
    transaction,
    hash: transaction.hash().toString("hex")
  };
}

async function getTransaction(server, hash) {
  try {
    const transaction = await server
      .transactions()
      .transaction(hash)
      .call();

    return {
      found: true,
      transaction
    };
  } catch (err) {
    const status =
      err &&
      err.response &&
      err.response.status;

    if (status === 404) {
      return {
        found: false,
        transaction: null
      };
    }

    throw err;
  }
}

function verifyOnChainTransaction(transaction, expectedHash) {
  if (transaction.hash !== expectedHash) {
    throw new Error(
      `Horizon hash mismatch: ${transaction.hash} != ${expectedHash}`
    );
  }

  if (transaction.successful !== true) {
    throw new Error(
      `Transaction exists on Horizon but is not successful: ${transaction.hash}`
    );
  }

  if (transaction.source_account !== PUBLIC) {
    throw new Error("On-chain source account does not match payout wallet");
  }

  if (
    transaction.memo !== REWARD_MEMO ||
    transaction.memo_type !== "text"
  ) {
    throw new Error("On-chain memo does not match expected reward memo");
  }

  if (Number(transaction.operation_count) !== allocation.allocations.length) {
    throw new Error(
      `On-chain operation count ${transaction.operation_count} != ${allocation.allocations.length}`
    );
  }
}

async function checkOnly() {
  const record = readRecord();

  validateAllocation();
  validateRecord(record);

  console.log("MAYO LP PAYMENT EXECUTOR");
  console.log("========================");
  console.log("Mode: CHECK ONLY");
  console.log("Allocation:", path.basename(allocationPath));
  console.log("Allocation SHA-256:", allocationHash);
  console.log("Payment record:", record.status);
  console.log();

  if (record.status !== "SUBMITTED") {
    throw new Error(
      `CHECK-ONLY for this already-paid allocation requires SUBMITTED, found ${record.status}`
    );
  }

  if (!record.transaction_hash) {
    throw new Error("SUBMITTED record has no transaction hash");
  }

  if (!record.ledger) {
    throw new Error("SUBMITTED record has no ledger");
  }

  console.log("Transaction:", record.transaction_hash);
  console.log("Recorded ledger:", record.ledger);
  console.log("Recipients:", allocation.allocations.length);
  console.log("Total:", allocation.total_allocated);
  console.log("Memo:", REWARD_MEMO);
  console.log();
  console.log("Checking transaction on Horizon...");

  const server = new StellarSdk.Server(NETWORK);
  const result = await getTransaction(
    server,
    record.transaction_hash
  );

  if (!result.found) {
    throw new Error(
      "Recorded transaction was not found on Horizon"
    );
  }

  verifyOnChainTransaction(
    result.transaction,
    record.transaction_hash
  );

  if (Number(result.transaction.ledger_attr) !== Number(record.ledger)) {
    throw new Error(
      `Ledger mismatch: Horizon ${result.transaction.ledger_attr} != record ${record.ledger}`
    );
  }

  console.log("Horizon status: SUCCESSFUL");
  console.log("Horizon ledger:", result.transaction.ledger_attr);
  console.log("Horizon source:", result.transaction.source_account);
  console.log("Horizon operations:", result.transaction.operation_count);
  console.log();
  console.log("CHECK: PASS");
  console.log("Payment record and blockchain agree.");
  console.log();
  console.log("NO SECRET KEY READ");
  console.log("NO TRANSACTION SUBMITTED");
}

function runScript(script, args) {
  console.log(`Running: ${script} ${args.join(" ")}`);

  execFileSync(
    process.execPath,
    [path.join(BASE_DIR, "scripts", script), ...args],
    {
      cwd: BASE_DIR,
      stdio: "inherit"
    }
  );
}

async function executePayment() {
  let record = readRecord();

  validateAllocation();
  validateRecord(record);

  console.log("MAYO LP PAYMENT EXECUTOR");
  console.log("========================");
  console.log("Mode: EXECUTE");
  console.log("Allocation:", path.basename(allocationPath));
  console.log("Allocation SHA-256:", allocationHash);
  console.log();

  if (record.status === "SUBMITTED") {
    if (!record.transaction_hash || !record.ledger) {
      throw new Error(
        "Payment record says SUBMITTED but lacks transaction details"
      );
    }

    console.log("Payment already recorded as SUBMITTED.");
    console.log("Verifying existing transaction on Horizon...");

    const server = new StellarSdk.Server(NETWORK);
    const result = await getTransaction(
      server,
      record.transaction_hash
    );

    if (!result.found) {
      throw new Error(
        "Payment record says SUBMITTED but transaction is not on Horizon; manual review required"
      );
    }

    verifyOnChainTransaction(
      result.transaction,
      record.transaction_hash
    );

    if (Number(result.transaction.ledger_attr) !== Number(record.ledger)) {
      throw new Error("Recorded ledger does not match Horizon");
    }

    console.log("Existing payment verified.");
    console.log("No new transaction submitted.");
    return;
  }

  if (
    record.status !== "CLAIMED" &&
    record.status !== "READY_TO_SUBMIT"
  ) {
    throw new Error(
      `Payment record status ${record.status} cannot be executed automatically`
    );
  }

  const allocationRelative = relativeToBase(allocationPath);

  console.log("Guard record:", record.status);
  console.log("Snapshot:", allocation.snapshot_time);
  console.log("Snapshot ledger:", allocation.ledger.sequence);
  console.log("Recipients:", allocation.allocations.length);
  console.log("Total:", allocation.total_allocated);
  console.log("Memo:", REWARD_MEMO);
  console.log();

  if (record.status === "CLAIMED") {
    console.log("Running payment preflight...");
    runScript("preflight_payment.js", [allocationRelative]);

    console.log();
    console.log("Building fresh unsigned transaction...");
    runScript("build_payment.js", [allocationRelative]);

    const unsignedPath = path.join(
      BASE_DIR,
      "allocations",
      `${path.basename(allocationPath, ".json")}_unsigned.xdr`
    );

    if (!fs.existsSync(unsignedPath)) {
      throw new Error("Build completed but unsigned XDR was not created");
    }

    console.log();
    console.log("Signing transaction...");
    runScript("sign_payment.js", [relativeToBase(unsignedPath)]);

    const signedPath = path.join(
      BASE_DIR,
      "allocations",
      `${path.basename(allocationPath, ".json")}_signed.xdr`
    );

    if (!fs.existsSync(signedPath)) {
      throw new Error("Signing completed but signed XDR was not created");
    }

    const parsed = parseSignedTransaction(signedPath);

    if (parsed.transaction.source !== PUBLIC) {
      throw new Error("Signed transaction source does not match payout wallet");
    }

    if (parsed.transaction.operations.length !== allocation.allocations.length) {
      throw new Error("Signed transaction operation count mismatch");
    }

    if (parsed.transaction.memo !== REWARD_MEMO) {
      throw new Error("Signed transaction memo mismatch");
    }

    record.status = "READY_TO_SUBMIT";
    record.built_at = new Date().toISOString();
    record.signed_at = new Date().toISOString();
    record.unsigned_xdr = relativeToBase(unsignedPath);
    record.signed_xdr = relativeToBase(signedPath);
    record.transaction_hash = parsed.hash;
    record.transaction_sequence = parsed.transaction.sequence;
    record.hostname = os.hostname();

    writeRecord(record);

    console.log();
    console.log("READY TO SUBMIT");
    console.log("----------------");
    console.log("Transaction hash:", parsed.hash);
    console.log("Sequence:", parsed.transaction.sequence);
    console.log("Operations:", parsed.transaction.operations.length);
    console.log("Signed XDR:", relativeToBase(signedPath));
    console.log();
  }

  record = readRecord();

  if (record.status !== "READY_TO_SUBMIT") {
    throw new Error(
      `Expected READY_TO_SUBMIT, found ${record.status}`
    );
  }

  if (!record.transaction_hash || !record.signed_xdr) {
    throw new Error(
      "READY_TO_SUBMIT record is missing transaction details"
    );
  }

  const signedPath = path.resolve(BASE_DIR, record.signed_xdr);

  if (!fs.existsSync(signedPath)) {
    throw new Error(
      `Signed XDR missing: ${record.signed_xdr}`
    );
  }

  const parsed = parseSignedTransaction(signedPath);

  if (parsed.hash !== record.transaction_hash) {
    throw new Error(
      "Signed XDR hash does not match payment record"
    );
  }

  const server = new StellarSdk.Server(NETWORK);

  console.log("Checking Horizon before submission...");
  const existing = await getTransaction(
    server,
    record.transaction_hash
  );

  if (existing.found) {
    console.log("Transaction already exists on Horizon.");
    verifyOnChainTransaction(
      existing.transaction,
      record.transaction_hash
    );

    record.status = "SUBMITTED";
    record.submitted_at =
      record.submitted_at || new Date().toISOString();
    record.ledger = Number(existing.transaction.ledger_attr);

    writeRecord(record);

    console.log("Existing transaction verified successful.");
    console.log("Payment record updated: SUBMITTED");
    console.log("No new transaction submitted.");
    return;
  }

  console.log("Transaction not found on Horizon.");
  console.log("Submitting exact signed XDR...");

  try {
    await server.submitTransaction(parsed.transaction);
  } catch (err) {
    console.error();
    console.error("SUBMISSION RESPONSE WAS NOT CONFIRMED.");
    console.error("Checking Horizon for the exact transaction hash...");

    const afterError = await getTransaction(
      server,
      record.transaction_hash
    );

    if (afterError.found) {
      verifyOnChainTransaction(
        afterError.transaction,
        record.transaction_hash
      );

      record.status = "SUBMITTED";
      record.submitted_at =
        record.submitted_at || new Date().toISOString();
      record.ledger = Number(afterError.transaction.ledger_attr);

      writeRecord(record);

      console.log("Transaction was found and verified successful.");
      console.log("Payment record updated: SUBMITTED");
      return;
    }

    throw new Error(
      `Submission result is ambiguous and transaction is not on Horizon. Manual review required. Original error: ${err.message}`
    );
  }

  console.log("Submission accepted by Horizon.");
  console.log("Verifying transaction on Horizon...");

  const verified = await getTransaction(
    server,
    record.transaction_hash
  );

  if (!verified.found) {
    throw new Error(
      "Submission returned successfully but transaction is not yet visible on Horizon; manual review required"
    );
  }

  verifyOnChainTransaction(
    verified.transaction,
    record.transaction_hash
  );

  record.status = "SUBMITTED";
  record.submitted_at = new Date().toISOString();
  record.ledger = Number(verified.transaction.ledger_attr);

  writeRecord(record);

  console.log();
  console.log("PAYMENT COMPLETE");
  console.log("================");
  console.log("Status: SUBMITTED");
  console.log("Transaction:", record.transaction_hash);
  console.log("Ledger:", record.ledger);
  console.log("Operations:", verified.transaction.operation_count);
  console.log("Successful:", verified.transaction.successful);
  console.log();
  console.log("Payment record durably updated.");
}

(async () => {
  try {
    if (checkOnlyMode) {
      await checkOnly();
    } else {
      await executePayment();
    }
  } catch (err) {
    console.error();
    console.error("PAYMENT EXECUTOR FAILED");
    console.error(err.message);
    process.exit(1);
  }
})();
