const fs = require("fs");
const path = require("path");
const StellarSdk = require("stellar-sdk");

const BASE_DIR = path.resolve(__dirname, "..");

function loadEnv(file) {
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;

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
const DAILY_REWARD = process.env.DAILY_REWARD;
const POOL_ID = process.env.LIQUIDITY_POOL_ID;

const allocationPath = process.argv[2];

if (!allocationPath) {
  console.error("Usage: node scripts/preflight_payment.js ALLOCATION.json");
  process.exit(1);
}

const allocation = JSON.parse(fs.readFileSync(allocationPath, "utf8"));

async function main() {
  console.log("MAYO LP PAYMENT PREFLIGHT");
  console.log("=========================");

  if (allocation.status !== "DRY_RUN") {
    throw new Error(`Unexpected allocation status: ${allocation.status}`);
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

  if (allocation.allocations.length !== allocation.eligible_holder_count) {
    throw new Error("Allocation holder count mismatch");
  }

  const server = new StellarSdk.Server(NETWORK);
  const account = await server.loadAccount(PUBLIC);

  const mayo = account.balances.find(
    b =>
      b.asset_code === PAYOUT_CODE &&
      b.asset_issuer === PAYOUT_ISSUER
  );

  const native = account.balances.find(
    b => b.asset_type === "native"
  );

  if (!mayo) {
    throw new Error("Rewards wallet has no MayoCoin trustline/balance");
  }

  if (!native) {
    throw new Error("Rewards wallet has no native XLM balance");
  }

  const mayoBalance = Number(mayo.balance);
  const xlmBalance = Number(native.balance);

  if (mayoBalance < Number(DAILY_REWARD)) {
    throw new Error(
      `Insufficient MayoCoin: ${mayo.balance} < ${DAILY_REWARD}`
    );
  }

  console.log("Wallet:", PUBLIC);
  console.log("Sequence:", account.sequence);
  console.log("MayoCoin balance:", mayo.balance);
  console.log("XLM balance:", native.balance);
  console.log("Required MayoCoin:", expectedTotal);
  console.log("Recipients:", allocation.allocations.length);
  console.log("Snapshot ledger:", allocation.ledger.sequence);
  console.log();
  console.log("PREFLIGHT: PASS");
  console.log("No transaction created.");
  console.log("No secret key used.");
  console.log("Nothing signed.");
  console.log("Nothing submitted.");
}

main().catch(err => {
  console.error("PREFLIGHT: FAIL");
  console.error(err.message);
  process.exit(1);
});
