const test = require("node:test");
const assert = require("node:assert/strict");
const { createHandlers, verifyPassword } = require("../server");

async function withServer(db, run) {
  const app = createHandlers({ db });
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test("health endpoint reports a working database", async () => {
  await withServer({ execute: async () => [[{ ok: 1 }], []] }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "ok", database: "connected" });
  });
});

test("health endpoint reports database failures instead of claiming success", async () => {
  await withServer({ execute: async () => { throw new Error("offline"); } }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { status: "error", database: "unavailable" });
  });
});

test("signup stores a password hash and rejects an attempt to register as admin", async () => {
  const calls = [];
  const db = {
    execute: async (sql, params) => {
      calls.push({ sql, params });
      return [{ affectedRows: 1 }, []];
    },
  };
  await withServer(db, async (baseUrl) => {
    const forbidden = await fetch(`${baseUrl}/signup`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ txtEmail: "admin@example.com", txtPwd: "StrongPass9", comboUser: "Admin" }),
    });
    assert.equal(forbidden.status, 400);
    assert.equal(calls.length, 0);

    const response = await fetch(`${baseUrl}/signup`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ txtEmail: "Person@example.com", txtPwd: "StrongPass9", comboUser: "Player" }),
    });
    assert.equal(response.status, 200);
    assert.equal(calls[0].params[0], "person@example.com");
    assert.notEqual(calls[0].params[1], "StrongPass9");
    assert.equal(await verifyPassword("StrongPass9", calls[0].params[1]), true);
  });
});

test("login upgrades an existing plaintext password after successful authentication", async () => {
  const calls = [];
  const db = {
    execute: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.startsWith("SELECT email, password")) {
        return [[{ email: "person@example.com", password: "LegacyPass9", utype: "Player", status: 1 }], []];
      }
      return [{ affectedRows: 1 }, []];
    },
  };
  await withServer(db, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ Email: "Person@example.com", Password: "LegacyPass9" }),
    });
    assert.equal(await response.text(), "Player");
    assert.match(calls[1].sql, /^UPDATE users SET password/);
    assert.equal(await verifyPassword("LegacyPass9", calls[1].params[0]), true);
  });
});

test("tournament creation accepts omitted optional fields as SQL nulls", async () => {
  let inserted;
  const db = {
    execute: async (sql, params) => {
      if (sql.startsWith("INSERT INTO tournaments")) inserted = params;
      return [{ affectedRows: 1 }, []];
    },
  };
  await withServer(db, async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/btnpublishevent?txtemail4=org%40example.com&txtevent=Open+Cup`,
    );
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "Record Saved Successfully..!!");
    assert.deepEqual(inserted.slice(2), [null, null, null, null, null, null, null, null, null, null, null]);
    assert.equal(inserted.includes(undefined), false);
  });
});
