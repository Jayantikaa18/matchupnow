require("dotenv").config({ quiet: true });

const fs = require("node:fs");
const mysql = require("mysql2");

function createDatabasePool(env = process.env) {
  let config;
  if (env.DATABASE_URL) {
    let url;
    try {
      url = new URL(env.DATABASE_URL);
    } catch {
      throw new Error("DATABASE_URL must be a valid MySQL connection URL");
    }
    if (url.protocol !== "mysql:" && url.protocol !== "mysql2:") {
      throw new Error("DATABASE_URL must use the mysql:// scheme");
    }
    config = {
      host: url.hostname,
      port: url.port ? Number(url.port) : 3306,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.replace(/^\/+/, "")),
    };
  } else {
    const required = ["MYSQL_HOST", "MYSQL_USER", "MYSQL_DATABASE"];
    const missing = required.filter((key) => !env[key]);
    if (missing.length) {
      throw new Error(`Missing database configuration: ${missing.join(", ")} (or set DATABASE_URL)`);
    }
    config = {
      host: env.MYSQL_HOST,
      port: env.MYSQL_PORT ? Number(env.MYSQL_PORT) : 3306,
      user: env.MYSQL_USER,
      password: env.MYSQL_PASSWORD,
      database: env.MYSQL_DATABASE,
    };
  }

  if (!config.host || !config.user || !config.database || !Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error("Database configuration is incomplete or invalid");
  }

  const connectionLimit = env.MYSQL_CONNECTION_LIMIT ? Number(env.MYSQL_CONNECTION_LIMIT) : 10;
  if (!Number.isInteger(connectionLimit) || connectionLimit < 1 || connectionLimit > 100) {
    throw new Error("MYSQL_CONNECTION_LIMIT must be an integer between 1 and 100");
  }
  const sslVerificationSetting = env.MYSQL_SSL_REJECT_UNAUTHORIZED;
  if (sslVerificationSetting && !["true", "false"].includes(sslVerificationSetting)) {
    throw new Error("MYSQL_SSL_REJECT_UNAUTHORIZED must be true or false");
  }
  const skipSslVerification = sslVerificationSetting === "false";
  if (skipSslVerification && env.MYSQL_SSL !== "true") {
    throw new Error("MYSQL_SSL must be true when MYSQL_SSL_REJECT_UNAUTHORIZED is false");
  }
  if (skipSslVerification && !config.host.toLowerCase().endsWith(".railway.internal")) {
    throw new Error("MYSQL_SSL_REJECT_UNAUTHORIZED=false is only allowed for Railway private MySQL hosts");
  }
  config.waitForConnections = true;
  config.connectionLimit = connectionLimit;
  config.queueLimit = 0;
  if (env.MYSQL_SSL === "true") {
    const rejectUnauthorized = !skipSslVerification;
    config.ssl = env.MYSQL_SSL_CA
      ? { ca: fs.readFileSync(env.MYSQL_SSL_CA, "utf8"), rejectUnauthorized }
      : { rejectUnauthorized };
    if (skipSslVerification) {
      console.warn("TLS certificate verification is disabled for a Railway private MySQL connection");
    }
  } else if (["localhost", "127.0.0.1", "::1"].includes(config.host.toLowerCase().replace(/^\[|\]$/g, ""))) {
    config.allowPublicKeyRetrieval = true;
  }

  return mysql.createPool(config);
}

module.exports = { createDatabasePool };
