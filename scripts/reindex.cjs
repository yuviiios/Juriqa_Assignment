// Run inside the Next.js service with its existing data volume and service credentials.
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");

async function main() {
  const dir = path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.DATA_DIR || "./data", "metadata");
  const key = process.env.SERVICE_KEY;
  const base = process.env.AI_BACKEND_URL;
  if (!key || key.length < 32 || !base) throw new Error("Configure SERVICE_KEY and AI_BACKEND_URL.");
  const names = await fs.readdir(dir);
  let registered = 0, skipped = 0, failed = 0;
  for (const name of names.filter(n => n.endsWith(".json"))) {
    try {
      const doc = JSON.parse(await fs.readFile(path.join(dir, name), "utf8"));
      if (!/^[a-f0-9]{64}$/.test(doc.ownerId) || name !== doc.id + ".json") {
        skipped++;
        continue;
      }
      const response = await fetch(new URL("/v1/documents/index", base), {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
        headers: { "Content-Type": "application/json", "X-Juriqa-Key": key,
          "X-Juriqa-Owner": createHash("sha256").update(doc.ownerId).digest("hex") },
        body: JSON.stringify({ id: doc.id, name: doc.originalName, text: doc.textContent }),
      });
      if (!response.ok) throw new Error("Registration failed");
      registered++;
    } catch {
      failed++;
    }
  }
  console.log({ registered, skipped, failed });
  if (failed) process.exitCode = 1;
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
