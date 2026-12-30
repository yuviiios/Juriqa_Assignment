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
    await page.getByRole("button", {name: /Ask question/}).click();
  };
  const upload = async (file = "hiring assignment.pdf") => {
    await page.locator("#document-file").setInputFiles(file);
    await page.locator(".view-switch").getByText("Research").click();
  };
  await page.goto(base);
  await upload();
  await page.getByLabel("Web background").selectOption("auto");
  await ask("What are the requirements for supported by quotes?");
  await page.locator(".citation").click();
  await page.locator(".reader-toolbar").getByText(/matches/).waitFor();
  await page.getByRole("button", {name:"Close reader"}).click();
  await page.getByText(/Research steps/).click();
  assert.match(await page.locator(".chat-panel").innerText(), /Evidence confidence/);
  assert.match(await page.locator(".chat-panel").innerText(), /Skipped public search/);
  console.log("Research and PDF citation navigation passed");
  await page.setViewportSize({width:390,height:850});
  await ask("stop test");
  await page.locator(".draft-message .draft-warning").waitFor();
  await page.getByRole("button",{name:"Stop"}).click();
  await page.getByText("STOPPED DRAFT").waitFor();
  await page.waitForTimeout(1000);
  await page.reload();
  await page.locator(".row-actions").getByText("Research ↗").click();
  await page.getByText("STOPPED DRAFT").waitFor();
  assert.equal(await page.locator(".citation").count(),1);
  await page.locator(".view-switch").getByText("Ask").click();
  await ask("supported by quotes");
  await page.locator(".citation").nth(1).waitFor();
  console.log("Stop, mobile, history and Ask passed");
  await page.getByText("← Document library").click();
  await upload();
  await page.getByText("← Document library").click();
  await page.getByRole("button",{name:/Ask across documents/}).click();
  await page.locator(".selection-row").nth(0).click();
  await page.locator(".selection-row").nth(1).click();
  await page.getByRole("button",{name:/Ask across documents/}).click();
  await ask("Compare the quote requirements");
  await page.locator(".citation").nth(1).waitFor();
  console.log("Multi-document research passed");
  await page.getByText("← Document library").click();
  await page.getByRole("button", {name:/Compare versions/}).click();
  await page.locator(".selection-row").nth(0).click();
  await page.locator(".selection-row").nth(1).click();
  await page.getByRole("button", {name:/Compare versions/}).click();
  await page.locator(".comparison-panel").waitFor();
  const docs = await page.evaluate(async () => (await fetch("/api/documents")).json());
  assert.equal((await fetch(base + "/api/document/" + docs[0].id)).status, 404);
  await page.getByText("← Document library").click();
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
  await ask("What needs to be supported by quotes?");
  await page.locator(".citation").click();
  await page.locator(".docx-page mark").waitFor();
  await page.getByRole("button", {name:"Close reader"}).click();
  console.log("Comparison, session isolation and DOCX citation navigation passed");
  await page.getByRole("button", {name:"Architecture", exact:true}).click();
  await page.getByText("Inspect linked clauses and refine the search.").waitFor();
  await ask("What is the renewal deadline?");
  await page.getByRole("button", { name: /Open verified quote/ }).nth(1).click();
  await page.locator(".docx-page mark").filter({ hasText: "45 days" }).waitFor();
  await page.getByRole("button", {name:"Close reader"}).click();
  await page.getByText(/Research steps/).last().click();
  assert.match(await page.locator(".chat-panel").innerText(), /section 7\.2\(b\) → section 11/);
  console.log("Two-hop renewal research and linked citation navigation passed");
})().catch(async e => {
  console.error(e);
  process.exitCode = 1;
  if (browser) console.error((await browser.contexts()[0].pages()[0].locator("body").innerText()).slice(-1200));
}).finally(async () => {
  await browser?.close();
  for (const child of processes) child.kill();
});
