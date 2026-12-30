const test = require("node:test");
const assert = require("node:assert/strict");
const { verifyQuote, findQuotePositions, finalizeAnswer } = require("../.test-build/quoteVerification.js");
const { compareDocuments } = require("../.test-build/comparison.js");
const { searchDocument, executeToolCall } = require("../.test-build/agentTools.js");
const { suggestQuestions } = require("../.test-build/suggestions.js");

test("starter questions follow the text and omit unsupported topics and private values", () => {
  assert.deepEqual(suggestQuestions(["Invoices are due in 30 days. Late fees apply. Send notices by mail."]).sort(), [
    "How must notices be delivered?", "What happens if payment is late?", "When is payment due?",
  ]);
  assert.deepEqual(suggestQuestions(["1. Confidentiality\nEmail legal@example.org."]), [
    "What information must remain confidential?",
  ]);
  assert.deepEqual(suggestQuestions(["A short introduction."]), []);
  assert.deepEqual(suggestQuestions(["Invoices must list the purchase order."]), []);
  assert.deepEqual(suggestQuestions([]), []);
  assert.deepEqual(suggestQuestions(["Payment, renewal and termination.\n4. Governing law\nUK law applies."])[0],
    "Which law governs this agreement?");
});

test("suggestions prioritize shared topics and identify the relevant documents for other questions", () => {
  const first = "Payment is due in 10 days. Late fees apply.";
  const second = "Invoices are due in 30 days. Termination requires written consent.";
  const result = suggestQuestions([first, second]);
  assert.equal(result[0], "How do the payment deadlines differ?");
  assert.ok(result.includes("Document 1 · What happens if payment is late?"));
  assert.ok(result.includes("Document 2 · How can the agreement be terminated?"));
  assert.ok(suggestQuestions([first, second, "Notices must be sent by mail."])
    .includes("Documents 1, 2 · How do the payment deadlines differ?"));
});

const a = { id: "a", originalName: "original.docx", textContent: "The cap is AED 100,000.\n\nTermination requires 30 days' notice." };
const b = { id: "b", originalName: "revised.docx", textContent: "The cap is AED 1,000,000.\n\nTermination requires 60 days' notice." };

test("quotes tolerate whitespace, reject empty text and preserve repeated positions", () => {
  assert.equal(verifyQuote("cap is AED\n100,000.", a.textContent), true);
  assert.equal(verifyQuote("   ", a.textContent), false);
  assert.deepEqual(findQuotePositions("same words", "same\nwords and same   words").map((m) => [m.start, m.end]), [[0, 10], [15, 27]]);
});

test("answers fail closed when a quote is invented or assigned to the wrong document", () => {
  const good = finalizeAnswer("The original cap is [QUOTE_DOC_1]The cap is AED 100,000.[/QUOTE_DOC_1]", [a, b]);
  assert.equal(good.quotes.length, 1);
  assert.equal(good.quotes[0].documentId, "a");
  const wrong = finalizeAnswer("The cap is [QUOTE_DOC_2]The cap is AED 100,000.[/QUOTE_DOC_2]", [a, b]);
  assert.equal(wrong.quotes.length, 0);
  assert.match(wrong.answer, /could not verify/);
  const partial = finalizeAnswer("A claim [QUOTE]The cap is AED 100,000.[/QUOTE] and another [QUOTE]invented[/QUOTE]", [a]);
  assert.equal(partial.quotes.length, 0);
});

test("comparison scans later clauses and identifies changed amounts", () => {
  const original = Array.from({ length: 160 }, (_, i) => `${i + 1}. Clause ${i + 1}\nThis clause remains unchanged with the same obligations.`).join("\n\n") +
    "\n\n161. Liability\nThe liability cap is AED 100,000.";
  const revised = original.replace("AED 100,000", "AED 1,000,000") +
    "\n\n162. Confidentiality\nThe parties shall keep information secret.";
  const changes = compareDocuments(original, revised);
  assert.ok(changes.some((c) => c.type === "modified" && /100,000.*1,000,000/.test(c.description)));
  assert.ok(changes.some((c) => c.type === "added" && /Confidentiality/.test(c.section)));
  const focused = compareDocuments(
    "1. Liability\n\nThe liability cap is AED 100,000.",
    "1. Liability\n\nThe liability cap is AED 1,000,000."
  );
  assert.equal(focused[0].section, "Liability");
  assert.equal(focused[0].description, "The liability cap increases from AED 100,000 to AED 1,000,000.");
});

test("research tools reject malformed calls without crashing", () => {
  assert.match(executeToolCall("get_section", {}, a.textContent).result, /invalid section_number/);
  assert.match(executeToolCall("imaginary_tool", {}, a.textContent).result, /Unknown tool/);
  assert.match(searchDocument("arbitration", a.textContent), /No passages matched/);
});

test("section lookup follows the printed number and includes subsections", () => {
  const text = "Preamble\n1. Fees\n2. Termination\n2.1 Notice\n3. Delivery";
  assert.equal(executeToolCall("get_section", { section_number: 2 }, text).result, "2. Termination\n2.1 Notice");
});

test("large comparisons preserve unchanged paragraphs across an insertion", () => {
  const text = Array.from({length: 2001}, (_, i) => `${i + 1}. Payment clause ${i} applies.`).join("\n\n");
  assert.deepEqual(compareDocuments(text, text), []);
  assert.deepEqual(compareDocuments(text, "New preamble\n\n" + text).map(c => c.type), ["added"]);
});

test("reject mismatched amounts and missing multi-document attribution", () => {
  assert.equal(finalizeAnswer("90 days [QUOTE]Termination requires 30 days' notice.[/QUOTE]", [a]).quotes.length, 0);
  assert.equal(finalizeAnswer("Cap [QUOTE]The cap is AED 100,000.[/QUOTE]", [a,b]).quotes.length, 0);
});
