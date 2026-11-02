// One-time migration apply (dev + test). Additive DDL only, skips statements
// whose effects already exist, records the ledger row with sha256(file).
const { PrismaClient } = require("@prisma/client");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const MIGRATION = process.argv[2];
const EXPECT_DB = { dev: "the_realm", test: "the_realm_test" };

function dbUrl(line) {
  return line.replace(/^DATABASE_URL=/, "").trim().replace(/^["']|["']$/g, "").split("?")[0];
}
function dbName(url) {
  const m = url.match(/\/([^/?]+)(\?|$)/);
  return m ? m[1] : null;
}

async function applyTo(url, label) {
  const name = dbName(url);
  if (name !== EXPECT_DB[label]) throw new Error(`REFUSED: ${label} points at "${name}"`);
  process.env.DATABASE_URL = url;
  const p = new PrismaClient();
  const migDir = path.join(__dirname, "..", "..", "prisma", "migrations", MIGRATION);
  const file = fs.readFileSync(path.join(migDir, "migration.sql"), "utf8");
  const checksum = crypto.createHash("sha256").update(file, "utf8").digest("hex");
  const stmts = file.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").split(";").map((s) => s.trim()).filter(Boolean);
  if (file.includes("$$")) throw new Error("REFUSED: dollar-quoted blocks unsupported");
  const present = await p.$queryRawUnsafe(fs.readFileSync(path.join(migDir, "presence.sql"), "utf8"));
  if (!present[0].ok) {
    for (const s of stmts) await p.$executeRawUnsafe(s);
    console.log(label + ": DDL applied (" + stmts.length + " statements)");
  } else {
    console.log(label + ": effects already present, DDL skipped");
  }
  const existing = await p.$queryRawUnsafe("SELECT migration_name FROM _prisma_migrations WHERE migration_name = '" + MIGRATION + "'");
  if (existing.length === 0) {
    const { randomUUID } = require("crypto");
    const now = new Date().toISOString();
    await p.$executeRawUnsafe(
      "INSERT INTO _prisma_migrations (id, migration_name, checksum, started_at, finished_at, applied_steps_count, logs) VALUES (" +
        "'" + randomUUID() + "', '" + MIGRATION + "', '" + checksum + "', '" + now + "', '" + now + "', " + stmts.length + ", '')"
    );
    console.log(label + ": ledger recorded");
  } else {
    console.log(label + ": already recorded");
  }
  const row = await p.$queryRawUnsafe("SELECT checksum FROM _prisma_migrations WHERE migration_name = '" + MIGRATION + "'");
  console.log(label + ": ledgerChecksumMatch=" + (row[0] && row[0].checksum === checksum));
  await p.$disconnect();
}

(async () => {
  const root = fs.readFileSync(path.join(__dirname, "..", "..", ".env"), "utf8");
  const dev = dbUrl(root.split("\n").find((l) => l.startsWith("DATABASE_URL=")));
  const testEnv = fs.readFileSync(path.join(__dirname, ".env.test"), "utf8");
  const test = dbUrl(testEnv.split("\n").find((l) => l.startsWith("DATABASE_URL=")));
  await applyTo(dev, "dev");
  await applyTo(test, "test");
  console.log("APPLY_OK " + MIGRATION);
})();
