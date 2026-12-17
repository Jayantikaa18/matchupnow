const test = require("node:test");
const assert = require("node:assert/strict");
const { createDatabasePool } = require("../database");

function databaseEnv(host, extra = {}) {
  return {
    DATABASE_URL: `mysql://user:password@${host}:3306/matchupnow`,
    MYSQL_SSL: "true",
    ...extra,
  };
}

test("allows TLS without certificate verification only for Railway private MySQL", async () => {
  const pool = createDatabasePool(databaseEnv("mysql.railway.internal", {
    MYSQL_SSL_REJECT_UNAUTHORIZED: "false",
  }));
  try {
    assert.equal(pool.config.connectionConfig.ssl.rejectUnauthorized, false);
  } finally {
    await new Promise((resolve, reject) => pool.end((error) => error ? reject(error) : resolve()));
  }
});

test("rejects skipped TLS verification for non-Railway database hosts", () => {
  assert.throws(
    () => createDatabasePool(databaseEnv("db.example.com", {
      MYSQL_SSL_REJECT_UNAUTHORIZED: "false",
    })),
    /only allowed for Railway private MySQL hosts/,
  );
});
