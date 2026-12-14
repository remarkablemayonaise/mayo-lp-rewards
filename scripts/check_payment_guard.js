const fs = require("fs");
const crypto = require("crypto");
const path = require("path");

const BASE_DIR = path.resolve(__dirname, "..");
const PAYMENTS_DIR = path.join(BASE_DIR, "payments");

const allocationPath = process.argv[2];

if (!allocationPath) {
  console.error("Usage: node scripts/check_payment_guard.js ALLOCATION.json");
  process.exit(1);
}

if (!fs.existsSync(allocationPath)) {
  console.error("Allocation not found:", allocationPath);
  process.exit(1);
}

const allocationBytes = fs.readFileSync(allocationPath);
const allocation = JSON.parse(allocationBytes);

if (allocation.status !== "DRY_RUN") {
  console.error("Refusing allocation with status:", allocation.status);
  process.exit(1);
}

const allocationHash = crypto
  .createHash("sha256")
  .update(allocationBytes)
  .digest("hex");

const allocationId =
  `${allocation.snapshot_time}_${allocation.ledger.sequence}_${allocationHash}`;

fs.mkdirSync(PAYMENTS_DIR, { recursive: true });

const recordPath = path.join(
  PAYMENTS_DIR,
  `${allocationHash}.json`
);

console.log("PAYMENT GUARD");
console.log("=============");
console.log("Allocation:", path.basename(allocationPath));
console.log("Snapshot:", allocation.snapshot_time);
console.log("Ledger:", allocation.ledger.sequence);
console.log("Allocation SHA-256:", allocationHash);
console.log("Record:", recordPath);
console.log();

//
// Atomic claim.
//
// wx means:
//   - create the file only if it does not already exist
//   - fail atomically if another process has already created it
//
const claimRecord = {
  status: "CLAIMED",
  allocation_id: allocationId,
  allocation_sha256: allocationHash,
  allocation_file: path.relative(BASE_DIR, allocationPath),
  claimed_at: new Date().toISOString(),
  pid: process.pid,
  hostname: require("os").hostname()
};

try {
  const fd = fs.openSync(recordPath, "wx", 0o600);

  try {
    fs.writeFileSync(
      fd,
      JSON.stringify(claimRecord, null, 2) + "\n",
      "utf8"
    );
  } finally {
    fs.closeSync(fd);
  }

  console.log("GUARD STATUS: CLAIMED");
  console.log("This allocation has been atomically claimed.");
  console.log("Payment may proceed.");
  process.exit(0);

} catch (err) {
  if (err.code !== "EEXIST") {
    console.error("PAYMENT GUARD ERROR:", err.message);
    process.exit(1);
  }

  let record;

  try {
    record = JSON.parse(fs.readFileSync(recordPath, "utf8"));
  } catch (readErr) {
    console.error("!!! PAYMENT RECORD EXISTS BUT CANNOT BE READ !!!");
    console.error(readErr.message);
    process.exit(3);
  }

  console.error("!!! PAYMENT RECORD ALREADY EXISTS !!!");
  console.error("Status:", record.status || "unknown");
  console.error(
    "Transaction:",
    record.transaction_hash || "not submitted"
  );

  if (record.status === "SUBMITTED") {
    console.error("REFUSING: allocation has already been paid.");
  } else if (record.status === "CLAIMED") {
    console.error("REFUSING: allocation is already claimed by another run.");
  } else {
    console.error("REFUSING: existing payment record requires manual review.");
  }

  process.exit(2);
}
