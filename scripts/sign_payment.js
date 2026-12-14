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

const PUBLIC = process.env.PUBLIC;

const unsignedPath = process.argv[2];

if (!unsignedPath) {
  console.error("Usage: node scripts/sign_payment.js UNSIGNED_XDR");
  process.exit(1);
}

if (!fs.existsSync(unsignedPath)) {
  console.error("Unsigned XDR not found:", unsignedPath);
  process.exit(1);
}

const secretPath = path.join(
  BASE_DIR,
  "secret",
  "rewards_wallet.secret"
);

const secret = fs.readFileSync(secretPath, "utf8").trim();

if (!secret.startsWith("S")) {
  throw new Error("Secret file does not contain an expected Stellar secret key");
}

const keypair = StellarSdk.Keypair.fromSecret(secret);

const derivedPublic = keypair.publicKey();

if (derivedPublic !== PUBLIC) {
  throw new Error(
    `Secret/public mismatch: secret belongs to ${derivedPublic}, expected ${PUBLIC}`
  );
}

const xdr = fs.readFileSync(unsignedPath, "utf8").trim();

const transaction = StellarSdk.TransactionBuilder.fromXDR(
  xdr,
  StellarSdk.Networks.PUBLIC
);

console.log("MAYO LP PAYMENT SIGN");
console.log("====================");
console.log("Expected source:", PUBLIC);
console.log("Verified source:", derivedPublic);
console.log("Sequence:", transaction.sequence);
console.log("Operations:", transaction.operations.length);
console.log();

transaction.sign(keypair);

const signedXdr = transaction.toEnvelope().toXDR("base64");

const signedPath = unsignedPath.replace(
  "_unsigned.xdr",
  "_signed.xdr"
);

fs.writeFileSync(signedPath, signedXdr + "\n");

console.log("SIGNED TRANSACTION SAVED");
console.log("------------------------");
console.log("File:", signedPath);
console.log();
console.log("SECRET VERIFIED LOCALLY");
console.log("TRANSACTION SIGNED");
console.log("NOT SUBMITTED");
