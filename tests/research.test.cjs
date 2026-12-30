const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { clauseLinks } = require("../.test-build/clauseLinks.js");
const { runResearch } = require("../.test-build/research.js");
const { researchModels } = require("../.test-build/llm.js");
const { maskPII } = require("../.test-build/researchSources.js");
const { previewAnswer } = require("../.test-build/clientSSE.js");
const { finalizeAnswer } = require("../.test-build/quoteVerification.js");

const doc = {
  ownerId: "session-a", id: "one", originalName: "terms.pdf", uploadedAt: "2026-01-01",
  textContent: "Payment due in 30 days. ".repeat(40) + "Termination requires 60 days' notice.",
};
const quote = "Termination requires 60 days' notice.";
const linkedContract = readFileSync(join(__dirname, "fixtures/linked-contract.txt"), "utf8");

function setup(t) {
  const config = {
    LLM_BASE_URL: "https://example.test/v1", LLM_MODEL: "primary", LLM_API_KEY: "fake",
    LLM_FALLBACK_MODEL: "", LLM_FALLBACK_BASE_URL: "", LLM_FALLBACK_API_KEY: "",
    EMBEDDING_MODEL: "", EMBEDDING_BASE_URL: "", EMBEDDING_API_KEY: "", TAVILY_API_KEY: "fake",
  };
  for (const [name, value] of Object.entries(config)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
}

function stream(...deltas) {
  return new Response(deltas.map((delta) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`).join("") +
    "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
}

async function ask(question, web = false, source = doc) {
  const events = [];
  await runResearch(source, question, 1, web, researchModels(), (event) => events.push(event), new AbortController().signal);
  assert.equal(events.at(-1).done, true);
  return events;
}

test("masking covers all six identifiers and drafts hide partial or mismatched quotes", () => {
  const { query, detected } = maskPII("a@b.com +1 (555) 123-4567 111-22-3333 1234 5678 9012 3456 1111 2222 3333 ABCDE1234F");
  assert.equal(detected.length, 6);
  assert.doesNotMatch(query, /\d|@/);
  assert.equal(previewAnswer("Notice [QUOTE]Termina"), "Notice");
  assert.equal(finalizeAnswer(`Notice [QUOTE]${quote}[/QUOTE] [QUOTE]broken`, [doc]).quotes.length, 0);
  assert.equal(finalizeAnswer(`Notice [QUOTE_DOC_1]${quote}[/QUOTE_DOC_2]`, [doc]).quotes.length, 0);
});

test("research streams fragmented tool calls, verifies quotes and scopes cache to the session", async (t) => {
  setup(t);
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = await new Request(url, options).json();
    requests.push(body);
    if (body.messages.length === 2) return stream(
      { tool_calls: [{ index: 0, id: "a", function: { name: "search_document", arguments: '{"query":"term' } }] },
      { tool_calls: [{ index: 0, function: { arguments: 'ination"}' } }, { index: 1, id: "b", function: { name: "get_section", arguments: "{" } }] },
    );
    return stream({ content: "Give 60 days' notice." }, { content: `[QUOTE]${quote}[/QUOTE]` });
  });
  const question = "When can I terminate? Email me at test@example.com";
  const events = await ask(question);
  assert.equal(events.filter((event) => event.token).length, 2);
  assert.equal(events.at(-1).quotes[0].text, quote);
  assert.doesNotMatch(JSON.stringify(requests), /test@example.com/);
  const tools = requests[1].messages.filter((m) => m.role === "tool");
  assert.deepEqual(tools.map((m) => m.tool_call_id), ["a", "b"]);
  assert.match(tools[0].content, /Termination requires/);
  assert.match(tools[1].content, /Invalid tool arguments/);
  await ask(question);
  assert.equal(requests.length, 2);
  await ask(question, false, { ...doc, ownerId: "session-b" });
  assert.equal(requests.length, 4);
});

test("web background receives only public terms and cannot support contract claims", async (t) => {
  setup(t);
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const request = new Request(url, options);
    requests.push(await request.json());
    if (request.url.includes("tavily")) return Response.json({ results: [
      { title: "Example", url: "https://example.com/", score: 0.75, content: "Notice is 90 days." },
      { title: "Unsafe", url: "javascript:alert(1)", content: "Invalid" },
    ] });
    return stream({ content: "Notice is 90 days. [QUOTE]Notice is 90 days.[/QUOTE]" });
  });
  const result = (await ask("UAE termination notice for Acme Ltd and a@b.com?", true)).at(-1);
  assert.equal(requests[0].query, "United Arab Emirates contract termination legislation");
  assert.doesNotMatch(JSON.stringify(requests), /Notice is 90 days|Payment due|a@b.com/);
  assert.equal(result.webResults.length, 1);
  assert.equal(result.webResults[0].score, 75);
  assert.deepEqual(result.quotes, []);
  assert.match(result.answer, /could not verify/);
});

test("semantic retrieval ranks by cosine similarity and reuses the document index", async (t) => {
  setup(t);
  process.env.EMBEDDING_MODEL = "embedding";
  let batches = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = await new Request(url, options).json();
    if (body.input) {
      if (body.input.length > 1) batches++;
      return Response.json({ data: body.input.map((text, index) => ({
        index, embedding: text.includes("Payment") && !text.includes(quote) ? [1, 0] : [0, 3],
      })).reverse() });
    }
    if (body.messages.length === 2) {
      return stream({ tool_calls: [{ index: 0, id: "a", function: { name: "search_document", arguments: '{"query":"cancellation"}' } }] });
    }
    assert.match(body.messages.at(-1).content, /Passage 2:.*Termination requires/);
    return stream({ content: `Notice [QUOTE]${quote}[/QUOTE]` });
  });
  await ask("Cancellation?");
  await ask("How do I cancel?");
  assert.equal(batches, 1);
});

test("provider fallback and the five-round limit still require verified evidence", async (t) => {
  setup(t);
  process.env.LLM_FALLBACK_MODEL = "backup";
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = await new Request(url, options).json();
    requests.push(body);
    if (body.model === "primary") return new Response(null, { status: 503 });
    if (!body.tools) return stream({ content: `Notice [QUOTE]${quote}[/QUOTE]` });
    return stream({ tool_calls: [{ index: 0, id: "a", function: { name: "list_clauses", arguments: "{}" } }] });
  });
  const final = (await ask("Check all clauses")).at(-1);
  assert.equal(requests.length, 7);
  assert.equal(requests.at(-1).tools, undefined);
  assert.equal(final.quotes[0].text, quote);
});

test("provider rejection of a tool transcript retries from retrieved evidence", async (t) => {
  setup(t);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = await new Request(url, options).json();
    if (body.messages.length === 2 && body.tools) {
      return stream({ tool_calls: [{ index: 0, id: "a", function: { name: "search_document", arguments: '{"query":"termination"}' } }] });
    }
    if (body.messages.some(m => m.role === "tool")) return new Response(null, {status: 400});
    assert.equal(body.tools, undefined);
    assert.match(body.messages[1].content, /Termination requires/);
    return stream({content: `Notice [QUOTE]${quote}[/QUOTE]`});
  });
  const result = (await ask("Can I terminate?")).at(-1);
  assert.equal(result.quotes[0].text, quote);
});

test("Research follows two references and Auto skips the web for a verified clause", async (t) => {
  setup(t);
  const sentence = "Written notice must arrive within 45 days.";
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const request = new Request(url, options);
    assert.doesNotMatch(request.url, /tavily/);
    const body = await request.json();
    if (body.messages.length === 2) return stream({
      tool_calls: [{ index: 0, id: "renewal", function: { name: "get_section", arguments: '{"section_number":1}' } }],
    });
    const observation = body.messages.at(-1).content;
    assert.match(observation, /Section 7\.2\(b\) \(referenced by Section 1\)/);
    assert.match(observation, /Section 11 \(referenced by Section 7\.2\(b\)\)/);
    assert.ok(observation.includes(sentence));
    assert.doesNotMatch(observation, /registered office/);
    return stream({ content: sentence + " [QUOTE]" + sentence + "[/QUOTE]" });
  });
  const result = (await ask("UK termination for the annual plan?", "auto", { ...doc, textContent: linkedContract })).at(-1);
  assert.equal(result.quotes[0].text, sentence);
  assert.equal(result.workflow.filter(s => s.heading === "Followed clause reference").length, 2);
  assert.match(result.workflow.at(-1).text, /Skipped public search/);
});

test("links skip qualified external and ambiguous references and cap additions per request", () => {
  const follow = clauseLinks(linkedContract);
  const read = text => follow([{ number: "Passage 1", text }]).map(link => link.section.number);
  assert.deepEqual(read("See section 9 of the Banking Act and section 14."), []);
  assert.deepEqual(read("See section 1."), ["1", "7.2(b)"]);
  assert.deepEqual(read("See section 11 and section 12."), ["11"]);
  assert.deepEqual(read("See section 12."), []);
});

test("Auto searches after an abstention and sends only the allowlisted public query", async (t) => {
  setup(t);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const request = new Request(url, options);
    const body = await request.json();
    if (!request.url.includes("tavily")) {
      calls.push("model");
      return stream({ content: "Insufficient evidence." });
    }
    calls.push(body.query);
    return Response.json({ results: [{ title: "Example", url: "https://example.com/", content: "An external opinion." }] });
  });
  const result = (await ask("Does the UK termination rule cover Acme Ltd?", "auto")).at(-1);
  assert.deepEqual(calls, ["model", "United Kingdom contract termination legislation"]);
  assert.equal(result.webResults.length, 1);
  assert.deepEqual(result.quotes, []);
  assert.doesNotMatch(result.answer, /external opinion/);
});

test("standalone research masks provider input and restores exact quoted identifiers locally", async t => {
  setup(t);
  const text = "1. Notices\nSend notice to legal@example.org.";
  const source = { ...doc, textContent: text };
  const events = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const body = await new Request(url, opts).json();
    assert.doesNotMatch(JSON.stringify(body), /@example\.org/);
    if (body.messages.length === 2) return stream({
      tool_calls: [{index: 0, id: "lookup", function: {name: "get_section", arguments: '{"section_number":1}'}}],
    });
    const excerpt = body.messages.at(-1).content.split("\n")[1];
    assert.match(excerpt, /PRIVATE_EMAIL/);
    return stream({content: "Send a notice. [QUOTE]" + excerpt + "[/QUOTE]"});
  });
  await runResearch(source, "Where do I send notice? me@example.org", 1, false, researchModels(),
    e => events.push(e), new AbortController().signal);
  assert.match(events[0].step.text, /PII detected/);
  assert.equal(events.at(-1).quotes[0].text, "Send notice to legal@example.org.");
});

test("standalone comparison retrieves every contract and requires citations for each", async t => {
  setup(t);
  const sources = [doc, {...doc, id:"two", textContent: doc.textContent.replace("60", "90")}];
  let includeBoth = true;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const body = await new Request(url, opts).json();
    if (body.messages.length === 2) return stream({
      tool_calls: [{index: 0, id: "search", function: {name:"search_document", arguments:'{"query":"termination"}'}}],
    });
    const rows = JSON.parse(body.messages.at(-1).content);
    assert.match(rows[1].evidence, /90 days/);
    return stream({content: "Notice [QUOTE_DOC_1]" + quote + "[/QUOTE_DOC_1]" +
      (includeBoth ? " [QUOTE_DOC_2]" + quote.replace("60","90") + "[/QUOTE_DOC_2]" : "")});
  });
  const good = (await ask("Compare notice", false, sources)).at(-1);
  assert.deepEqual(good.quotes.map(q => q.documentId), ["one","two"]);
  includeBoth = false;
  assert.deepEqual((await ask("Compare termination", false, sources)).at(-1).quotes, []);
});
