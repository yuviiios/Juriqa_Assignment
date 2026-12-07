const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

test('documents and history stay within their owning browser session', async () => {
  const dataDir = await fs.mkdtemp(path.join(process.cwd(), '.test-private-'));
  process.env.DATA_DIR = dataDir;
  const storage = require('../.test-build/storage.js');
  const id = randomUUID();
  const owner = 'a'.repeat(64);
  const visitor = 'b'.repeat(64);
  try {
    await storage.saveDocument(id, Buffer.from('%PDF-example'), 'private.pdf', 'pdf', 'Secret clause', owner);
    assert.equal((await storage.listDocuments(owner)).length, 1);
    assert.deepEqual(await storage.listDocuments(visitor), []);
    assert.equal(await storage.getDocument(id, visitor), null);
    assert.equal(await storage.getDocument(id, null), null);
    const legacyId = randomUUID();
    await fs.writeFile(path.join(dataDir, 'metadata', `${legacyId}.json`), JSON.stringify({
      id: legacyId, filename: `${legacyId}.pdf`, originalName: 'legacy.pdf',
      fileType: 'pdf', textContent: 'Old shared content', fileSize: 1,
      uploadedAt: new Date().toISOString(),
    }));
    assert.equal(await storage.getDocument(legacyId, owner), null);
    assert.equal((await storage.listDocuments(owner)).length, 1);
    await storage.saveHistory(id, [{ role: 'user', content: 'Question' }], owner);
    assert.deepEqual(await storage.getHistory(id, visitor), []);
    await assert.rejects(storage.saveHistory(id, [], visitor), /not found/);
    await storage.deleteDocument(id, visitor);
    assert.ok(await storage.getDocument(id, owner));
    await storage.deleteDocument(id, owner);
    assert.equal(await storage.getDocument(id, owner), null);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
