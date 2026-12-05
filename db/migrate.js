const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

async function main() {
  const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL or DATABASE_URL_UNPOOLED is required");
  const pool = new Pool({ connectionString });
  try {
    const migration = fs.readFileSync(path.join(__dirname, "migrations", "001_initial.sql"), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(827342)");
      await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
      const applied = await client.query("SELECT 1 FROM schema_migrations WHERE version = $1", ["001_initial"]);
      if (!applied.rowCount) {
        await client.query(migration);
        await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", ["001_initial"]);
      }
      await client.query("COMMIT");
      console.log(applied.rowCount ? "Database schema is already current." : "Database migration applied.");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Migration failed:", error.message);
  process.exitCode = 1;
});
