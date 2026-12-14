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
const REWARD_MEMO = process.env.REWARD_MEMO;
const DAILY_REWARD = process.env.DAILY_REWARD;
const POOL_ID = process.env.LIQUIDITY_POOL_ID;

const allocationPath = process.argv[2];

if (!allocationPath) {
  console.error("Usage: node scripts/build_payment.js ALLOCATION.json");
  process.exit(1);
}

const allocation = JSON.parse(fs.readFileSync(allocationPath, "utf8"));

if (allocation.status !== "DRY_RUN") {
  throw new Error("Allocation is not a DRY_RUN record");
}

if (allocation.total_allocated !== `${DAILY_REWARD}.0000000`) {
  throw new Error("Allocation total does not match DAILY_REWARD");
}

if (allocation.pool_id !== POOL_ID) {
  throw new Error("Pool ID mismatch");
}

const allocations = allocation.allocations;

if (!allocations.length) {
  throw new Error("No allocations found");
}

async function main() {
  console.log("MAYO LP PAYMENT BUILD");
  console.log("=====================");
  console.log("Source:", PUBLIC);
  console.log("Asset:", PAYOUT_CODE);
  console.log("Issuer:", PAYOUT_ISSUER);
  console.log("Recipients:", allocations.length);
  console.log("Total:", allocation.total_allocated);
  console.log();

  const server = new StellarSdk.Server(NETWORK);

  const sourceAccount = await server.loadAccount(PUBLIC);

  const asset = new StellarSdk.Asset(PAYOUT_CODE, PAYOUT_ISSUER);

  const builder = new StellarSdk.TransactionBuilder(sourceAccount, {
    fee: "100",
    networkPassphrase: StellarSdk.Networks.PUBLIC,
  });

  builder.addMemo(StellarSdk.Memo.text(REWARD_MEMO));

  for (const item of allocations) {
    builder.addOperation(
      StellarSdk.Operation.payment({
        destination: item.account_id,
        asset,
        amount: item.reward,
      })
    );
  }

  const transaction = builder.setTimeout(86400).build();

  const xdr = transaction.toEnvelope().toXDR("base64");

  const outputPath = path.join(
    BASE_DIR,
    "allocations",
    path.basename(allocationPath, ".json") + "_unsigned.xdr"
  );

  fs.writeFileSync(outputPath, xdr + "\n");

  console.log("TRANSACTION BUILT");
  console.log("-----------------");
  console.log("Operations:", transaction.operations.length);
  console.log("Sequence:", transaction.sequence);
  console.log("Fee:", transaction.fee);
  console.log("Memo:", REWARD_MEMO);
  console.log("Unsigned XDR:", outputPath);
  console.log();
  console.log("NO SECRET KEY USED");
  console.log("NOT SIGNED");
  console.log("NOT SUBMITTED");
}

main().catch((err) => {
  console.error("PAYMENT BUILD ERROR:", err.message);
  process.exit(1);
});
