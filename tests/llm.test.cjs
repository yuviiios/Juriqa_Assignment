const test = require("node:test");
const assert = require("node:assert/strict");
const { getLLM, getModel } = require("../.test-build/llm.js");

test("chat requests use the configured provider's exact endpoint and credentials", async (t) => {
  const keys = ["LLM_API_KEY", "LLM_BASE_URL", "LLM_MODEL", "GROQ_API_KEY"];
  const previous = keys.map((key) => [key, process.env[key]]);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  for (const key of keys) delete process.env[key];

  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const request = new Request(url, options);
    requests.push({
      url: request.url,
      key: request.headers.get("authorization"),
      model: (await request.json()).model,
    });
    return Response.json({ choices: [{ message: { role: "assistant", content: "Test answer" } }] });
  });

  const messages = [{ role: "user", content: "Test question" }];
  process.env.GROQ_API_KEY = "test-groq-key";
  await getLLM().chat.completions.create({ model: getModel(), messages });

  process.env.LLM_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";
  process.env.LLM_MODEL = "gemini-3.5-flash-lite";
  assert.throws(getLLM, /LLM_API_KEY is not configured/);
  process.env.LLM_API_KEY = "test-gemini-key";
  await getLLM().chat.completions.create({ model: getModel(), messages });

  assert.deepEqual(requests, [
    {
      url: "https://api.groq.com/openai/v1/chat/completions",
      key: "Bearer test-groq-key",
      model: "openai/gpt-oss-20b",
    },
    {
      url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      key: "Bearer test-gemini-key",
      model: "gemini-3.5-flash-lite",
    },
  ]);
});
