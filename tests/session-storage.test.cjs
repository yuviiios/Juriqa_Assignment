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
    const second = randomUUID();
    const thread = randomUUID();
    await storage.saveDocument(second, Buffer.from('%PDF-example'), 'second.pdf', 'pdf', 'Other clause', owner);
    const selection = [id, second].join('.');
    const conversation = [{ role: 'user', content: 'Comparison' }];
    await storage.saveHistory(selection, conversation, owner, thread);
    assert.deepEqual(await storage.getHistory(selection, owner, thread), conversation);
    assert.deepEqual(await storage.getHistory(selection, owner), []);
    assert.deepEqual(await storage.getHistory(id, owner, thread), []);
    assert.deepEqual(await storage.getHistory(selection, visitor, thread), []);
    await storage.deleteDocument(id, visitor);
    assert.ok(await storage.getDocument(id, owner));
    await storage.deleteDocument(id, owner);
    assert.equal(await storage.getDocument(id, owner), null);
    assert.deepEqual(await fs.readdir(path.join(dataDir, 'history')), []);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
