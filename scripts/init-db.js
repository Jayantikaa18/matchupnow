const fs = require("node:fs");
const path = require("node:path");
const { createDatabasePool } = require("../database");

async function initializeDatabase() {
  const pool = createDatabasePool();
  const statements = fs.readFileSync(path.join(__dirname, "..", "schema.sql"), "utf8")
    .split(/;\s*(?:\r?\n|$)/)
    .map((statement) => statement.trim())
    .filter(Boolean);

  try {
    for (const statement of statements) {
      await pool.promise().query(statement);
    }
    console.log("Database schema initialized successfully.");
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  initializeDatabase().catch((error) => {
    console.error("Database schema initialization failed:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { initializeDatabase };
