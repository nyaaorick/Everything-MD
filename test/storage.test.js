const test = require('node:test');
const assert = require('node:assert/strict');
const { loadStorage } = require('./support/memory-dexie');

test('Storage 创建笔记、更新正文，并在重新初始化时载入笔记', async () => {
  const storage = loadStorage();
  await storage.init();

  const doc = await storage.createDoc('测试笔记', '# 初始正文');
  assert.equal(storage.getDocMeta()[doc.id].title, '测试笔记');
  assert.equal(await storage.getDocContent(doc.id), '# 初始正文');

  await storage.updateDocContent(doc.id, '# 更新后的正文');
  assert.equal(await storage.getDocContent(doc.id), '# 更新后的正文');

  await storage.db.docs.update(doc.id, { title: '已保存的标题' });
  await storage.init();
  assert.equal(storage.getDocMeta()[doc.id].title, '已保存的标题');
  assert.equal(await storage.getDocContent(doc.id), '# 更新后的正文');
});

test('Storage 读取以文件名为键的旧资源和新保存的资源', async () => {
  const storage = loadStorage();
  const legacyBlob = new Blob(['旧图片'], { type: 'image/png' });
  await storage.db.assets.put({ id: 'legacy.png', data: legacyBlob });
  await storage.init();

  const legacyAsset = await storage.getAsset('local://legacy.png');
  assert.equal(legacyAsset.type, 'image/png');
  assert.equal(await legacyAsset.text(), '旧图片');

  const bytes = Uint8Array.of(137, 80, 78, 71);
  const assetPath = await storage.saveAsset(bytes, 'new.png');
  assert.equal(assetPath, 'assets/new.png');
  const asset = await storage.getAsset(`./${assetPath}`);
  assert.deepEqual(new Uint8Array(await asset.arrayBuffer()), bytes);
  assert.equal(await storage.getAsset('assets/missing.png'), null);
});
