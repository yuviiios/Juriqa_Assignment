const { chromium } = require("playwright");
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const base = "http://127.0.0.1:3418";
fs.mkdirSync(".cache", {recursive: true});
const tmp = fs.mkdtempSync(path.resolve(".cache/e2e-"));
const python = path.resolve("backend/.venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const env = { ...process.env, SERVICE_KEY: "test".repeat(10), AI_BACKEND: "python",
  DATA_DIR: tmp, DATABASE_URL: "sqlite:///" + path.join(tmp, "test.sqlite3").replaceAll("\\", "/"),
  AI_BACKEND_URL: "http://127.0.0.1:3419", LLM_API_KEY: "test", LLM_MODEL: "openai/gpt-4o-mini",
  LLM_BASE_URL: "http://127.0.0.1:3417/v1", ENABLE_HYBRID_RETRIEVAL: "false" };
const processes = [];
function start(command, args, cwd) {
  processes.push(spawn(command, args, { cwd, stdio: "inherit", env, windowsHide: true }));
}
async function ready(url) {
  for (let i = 0; i < 120; i++) {
    if (await fetch(url).then(r => r.ok).catch(() => false)) return;
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error("Service not ready");
}
let browser;
(async () => {
  execFileSync(python, ["-m", "alembic", "upgrade", "head"], {cwd:"backend",env});
  start(process.execPath, ["tests/e2e/mock-provider.cjs"]);
  start(python, ["-m", "uvicorn", "app.main:app", "--port", "3419", "--no-access-log"], "backend");
  start(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", "3418", "-H", "127.0.0.1"]);
  await Promise.all([ready(base + "/api/health"), ready(env.AI_BACKEND_URL + "/health/ready")]);
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
  page.setDefaultTimeout(25000);
  page.on("pageerror", e => console.error(e.message));
  const ask = async q => {
    await page.getByRole("textbox", {name: "Question"}).fill(q);
    await page.getByRole("button", {name: "Send"}).click();
  };
  const upload = async (file = "hiring assignment.pdf") => {
    const before = await page.locator(".file").count();
    await page.locator("#document-file").setInputFiles(file);
    await page.locator(".file").nth(before).waitFor();
    await page.getByRole("button", {name:"New chat"}).waitFor();
    await page.waitForFunction(() => !document.querySelector(".new-chat").disabled);
  };
  const button = name => page.getByRole("button", {name, exact:true});
  await page.goto(base);
  await page.getByRole("heading", {name:/Read the fine print/}).waitFor();
  await upload();
  await button("auto").click();
  await page.getByLabel("Max web results").selectOption("2");
  const question = "What are the requirements for supported by quotes? Email test@example.org";
  await page.getByLabel("Question").fill(question);
  await page.locator(".preview-button").click();
  assert.doesNotMatch(await page.locator("pre").innerText(), /test@example.org/);
  await button("Close preview").click();
  await button("Send").click();
  await page.locator(".citation").waitFor();
  assert.match(await page.locator(".evidence-desk").innerText(), /PII detected/);
  assert.match(await page.locator(".evidence-desk").innerText(), /Skipped public search/);
  assert.doesNotMatch(await page.locator("body").innerText(), /test@example.org/);
  await button("Citations (1)").click();
  await button("Web").click();
  assert.equal(await page.locator(".source-card").count(), 0);
  await button("Contracts").click();
  await page.locator(".source-card").click();
  await page.locator(".reader-toolbar").getByText(/matches/).waitFor();
  await button("Close reader").click();
  await button("New chat").click();
  await page.getByRole("heading", {name:"Contract Knowledge Assistant"}).waitFor();
  await page.getByLabel("Conversation", {exact:true}).selectOption("");
  await page.locator(".citation").waitFor();
  console.log("PII guardrail, citations, PDF reader and new chat passed");
  await page.setViewportSize({width:390,height:850});
  await button("Toggle knowledge base").click();
  await page.locator(".source-desk").waitFor();
  await button("Close knowledge base").click();
  await ask("stop test");
  await page.locator(".draft-message .draft-warning").waitFor();
  await button("Stop").click();
  await page.getByText(/Stopped draft/).waitFor();
  await page.waitForTimeout(1000);
  await page.reload();
  await page.getByText(/Stopped draft/).waitFor();
  assert.equal(await page.locator(".citation").count(),1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  console.log("Stop, mobile, history passed");
  await page.setViewportSize({width:1440,height:940});
  await page.getByRole("link", {name:"Document library"}).click();
  await page.getByText("Open ↗").click();
  await page.locator(".citation").waitFor();
  await upload();
  await page.locator(".file input").nth(1).check();
  await ask("Compare the quote requirements");
  await page.locator(".citation").nth(1).waitFor();
  console.log("Multi-document research passed");
  await button("Compare versions").click();
  await page.locator(".comparison-panel").waitFor();
  const docs = await page.evaluate(async () => (await fetch("/api/documents")).json());
  assert.equal((await fetch(base + "/api/document/" + docs[0].id)).status, 404);
  await button("Close comparison").click();
  const docx = path.join(tmp, "terms.docx");
  execFileSync(python, ["-c", `import sys,zipfile
from pathlib import Path
from xml.sax.saxutils import escape
lines = ["Every answer must be supported by quotes from the document."] + Path(sys.argv[2]).read_text().splitlines()
paragraphs = "".join("<w:p><w:r><w:t>" + escape(line) + "</w:t></w:r></w:p>" for line in lines)
with zipfile.ZipFile(sys.argv[1], "w") as f:
 f.writestr("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
 f.writestr("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + paragraphs + '</w:body></w:document>')`, docx, "tests/fixtures/linked-contract.txt"]);
  await upload(docx);
  const chips = page.locator(".starter-list button");
  await button("How does renewal work?").click();
  assert.equal(await page.getByLabel("Question").inputValue(), "How does renewal work?");
  assert.ok(await chips.count() <= 3);
  const ids = await page.evaluate(async () => (await (await fetch("/api/documents")).json()).map(d => d.id));
  const query = "/api/suggestions?documentIds=";
  assert.equal((await fetch(base + query + ids[0])).status, 404);
  assert.equal((await fetch(base + query + [ids[0], ids[0]])).status, 400);
  const first = page.locator(".file input").first();
  await first.uncheck();
  await page.locator(".starter-list").waitFor({ state: "detached" });
  await page.locator(".file input").nth(1).check();
  await first.check();
  await button("Document 2 · How does renewal work?").waitFor();
  await page.locator(".file input").nth(1).uncheck();
  await button("How does renewal work?").waitFor();
  assert.equal(await page.getByLabel("Question").inputValue(), "");
  console.log("Document-specific suggestions, selection changes and access checks passed");
  await ask("What needs to be supported by quotes?");
  await page.locator(".citation").click();
  await page.locator(".docx-page mark").waitFor();
  await page.getByRole("button", {name:"Close reader"}).click();
  console.log("Comparison, session isolation and DOCX citation navigation passed");
  await page.getByText("Workflow diagram").click();
  await page.getByText("Follow references ↺").waitFor();
  await ask("What is the renewal deadline?");
  await page.getByRole("button", { name: /Open verified quote/ }).nth(1).click();
  await page.locator(".docx-page mark").filter({ hasText: "45 days" }).waitFor();
  await page.getByRole("button", {name:"Close reader"}).click();

  assert.match(await page.locator(".evidence-desk").innerText(), /section 7\.2\(b\) → section 11/);
  console.log("Two-hop renewal research and linked citation navigation passed");
})().catch(async e => {
  console.error(e);
  process.exitCode = 1;
  if (browser) console.error((await browser.contexts()[0].pages()[0].locator("body").innerText()).slice(-1200));
}).finally(async () => {
  await browser?.close();
  for (const child of processes) child.kill();
});
