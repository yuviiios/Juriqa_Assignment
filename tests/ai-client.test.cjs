const test = require("node:test");
const assert = require("node:assert/strict");
const { registerDocument } = require("../.test-build/aiClient.js");

test("gateway uses a private service credential and a stable opaque owner scope", async (t) => {
  const key = "test".repeat(10);
  process.env.SERVICE_KEY = key;
  const ownerId = "a".repeat(64);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url: url.pathname, headers: options.headers, body: options.body });
    return Response.json({status: "pending"});
  });
  await registerDocument({ownerId, id: "one", originalName: "terms.pdf", textContent: "terms"});
  assert.equal(calls[0].headers["X-Juriqa-Key"], key);
  assert.notEqual(calls[0].headers["X-Juriqa-Owner"], ownerId);
  assert.equal(calls[0].url, "/v1/documents/index");
  assert.equal(JSON.parse(calls[0].body).ownerId, undefined);
});
