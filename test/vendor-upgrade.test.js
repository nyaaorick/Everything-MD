const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { runInNewContext } = require('node:vm');

const root = resolve(__dirname, '..');
const extension = join(root, 'Firefox');
const fixtures = join(__dirname, 'fixtures/vendor-upgrade');
const beforeUpgrade = 'fde09f6fafec87c7a810a93204e7ac83af09a35d';
const databaseName = 'EverythingMD_DB';
const stores = {
  folders: 'id, parentId',
  docs: 'id, folderId',
  contents: 'id',
  highlights: 'id, docId',
  assets: 'id'
};

test('管理器和弹窗使用相同的 EverythingMD_DB 版本 1 表定义', () => {
  for (const file of ['storage.js', 'popup.js']) {
    const source = readFileSync(join(extension, file), 'utf8');
    const definition = source.match(/new Dexie\(['"]([^'"]+)['"]\);\s*db\.version\((\d+)\)\.stores\((\{[^}]+\})\)/);
    assert.ok(definition, file);
    assert.equal(definition[1], databaseName, file);
    assert.equal(Number(definition[2]), 1, file);
    assert.deepEqual({ ...runInNewContext(`(${definition[3]})`) }, stores, file);
  }
});

function writePageCheck(directory, check, args) {
  // 由测试副本载入，和生产脚本共享页面作用域及扩展的 IndexedDB。
  const manager = join(directory, 'manager.html');
  const html = readFileSync(manager, 'utf8');
  writeFileSync(manager, html.replace('</body>', '<script src="vendor-upgrade-fixture.js"></script>\n</body>'));
  writeFileSync(join(directory, 'vendor-upgrade-fixture.js'), `
    window.addEventListener('load', async () => {
      const output = document.createElement('output');
      output.id = 'vendor-upgrade-result';
      output.hidden = true;
      async function waitFor(condition, description) {
        for (let i = 0; i < 100; i++) {
          if (condition()) return;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error(description);
      }
      try {
        await waitFor(() => document.querySelector('.cm-editor'), '管理器初始化超时');
        output.textContent = JSON.stringify({ result: await (${check})(...${JSON.stringify(args)}, waitFor) });
      } catch (error) {
        output.textContent = JSON.stringify({ error: String(error) + '\\n' + (error.stack || '') });
      }
      document.body.append(output);
    });`);
}

test('Firefox 用新版依赖读取升级前保存的笔记、文件夹、高亮和图片', {
  skip: process.env.EM_TEST_FIREFOX !== '1' && '设置 EM_TEST_FIREFOX=1 以运行 Firefox 实测',
  timeout: 45_000
}, async (t) => {
  const { connect } = await import('../tools/screenshots/lib-marionette.mjs');
  const work = mkdtempSync(join(tmpdir(), 'em-vendor-upgrade-'));
  const profile = join(work, 'profile');
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const archive = join(work, 'before.tar');
  execFileSync('git', ['archive', `--output=${archive}`, beforeUpgrade, 'Firefox'], { cwd: root });
  execFileSync('tar', ['-xf', archive, '-C', work]);
  const legacyExtension = join(work, 'Firefox');
  const updatedExtension = join(work, 'updated');
  cpSync(extension, updatedExtension, {
    recursive: true,
    filter: source => source !== join(extension, 'web-ext-artifacts')
  });
  mkdirSync(profile);
  writeFileSync(join(profile, 'user.js'), 'user_pref("marionette.port", 0);\n');

  const macFirefox = '/Applications/Firefox.app/Contents/MacOS/firefox';
  const binary = process.env.FIREFOX_BIN || (existsSync(macFirefox) ? macFirefox : 'firefox');
  const firefox = spawn(binary, ['--headless', '--marionette', '--no-remote', '--profile', profile, 'about:blank'], {
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const closed = new Promise(resolve => firefox.once('close', resolve));
  let output = '';
  let launchError;
  let client;
  firefox.stdout.on('data', chunk => { output += chunk; });
  firefox.stderr.on('data', chunk => { output += chunk; });
  firefox.once('error', error => { launchError = error; });
  try {
    let port;
    for (let i = 0; i < 100 && !port; i++) {
      if (launchError) throw launchError;
      if (firefox.exitCode !== null) break;
      port = output.match(/Listening on port (\d+)/)?.[1];
      if (!port) await delay(100);
    }
    assert.ok(port, output);
    client = await connect(Number(port));
    await client.send('WebDriver:NewSession');
    await client.send('WebDriver:SetTimeouts', { script: 10_000, pageLoad: 10_000 });

    async function install(directory, check, ...args) {
      writePageCheck(directory, check, args);
      const { value: id } = await client.send('Addon:Install', { path: directory, temporary: true });
      await client.send('Marionette:SetContext', { value: 'chrome' });
      const managerURL = await client.exec(`return WebExtensionPolicy.getByID(arguments[0]).getURL('manager.html');`, [id]);
      await client.send('Marionette:SetContext', { value: 'content' });
      await client.send('WebDriver:Navigate', { url: managerURL });
      await client.findRef('#vendor-upgrade-result');
      const { result, error } = JSON.parse(await client.exec(`return document.getElementById('vendor-upgrade-result').textContent;`));
      assert.equal(error, undefined, error);
      return { managerURL, result };
    }

    const content = readFileSync(join(fixtures, 'note.md'), 'utf8');
    const imageBytes = [...readFileSync(join(fixtures, 'pixel.png'))];
    const { managerURL: oldURL, result: original } = await install(legacyExtension, async (content, imageBytes) => {
      const rootFolder = await Storage.createFolder('归档');
      const folder = await Storage.createFolder('旧资料', rootFolder.id);
      const path = await Storage.saveAsset(new Blob([new Uint8Array(imageBytes)], { type: 'image/png' }), 'pixel.png');
      const doc = await Storage.createDoc('旧笔记', content, folder.id);
      await Storage.toggleBookmark(doc.id);
      const highlight = await Storage.addHighlight(doc.id, {
        line: 3, start: 0, end: 4, text: '保留高亮', color: 'yellow', createdAt: Date.now()
      });
      return { dexie: Dexie.semVer, nativeVersion: Storage.db.backendDB().version, rootFolder, folder, doc, highlight, path };
    }, content, imageBytes);
    assert.equal(original.dexie, '3.2.4');

    await client.send('WebDriver:Navigate', { url: 'about:blank' });
    const { managerURL: updatedURL, result: updated } = await install(updatedExtension, async (original, waitFor) => {
      const { doc, folder, rootFolder, path } = original;
      const folders = Storage.getFolders();
      const asset = await Storage.getAsset(path);
      await Manager.loadDocument(doc.id);
      const image = document.querySelector('#mdBody img');
      await waitFor(() => image?.src.startsWith('blob:'), '本地图片加载超时');
      await image.decode();
      const loadedFonts = await document.fonts.load('16px KaTeX_Main', '2');

      return {
        database: Storage.db.name,
        version: Storage.db.verno,
        nativeVersion: Storage.db.backendDB().version,
        dexie: Dexie.semVer,
        katex: katex.version,
        autoRender: typeof renderMathInElement,
        rootFolder: folders[rootFolder.id],
        folder: folders[folder.id],
        doc: Storage.getDocMeta()[doc.id],
        content: Editor.getContent(),
        highlights: await Storage.getHighlights(doc.id),
        assetType: asset.type,
        imageBytes: [...new Uint8Array(await asset.arrayBuffer())],
        preview: {
          highlight: [...document.querySelectorAll('#mdBody mark.hl-yellow')].map(mark => mark.textContent).join(''),
          strong: document.querySelector('#mdBody strong').textContent,
          formula: document.querySelector('#mdBody .katex annotation').textContent,
          fontLoaded: loadedFonts.some(font => font.status === 'loaded'),
          imageWidth: image.naturalWidth,
          path: image.dataset.mdSrc
        }
      };
    }, original);
    assert.equal(updatedURL, oldURL);
    assert.deepEqual(updated, {
      database: databaseName, version: 1, nativeVersion: original.nativeVersion,
      dexie: '4.4.7', katex: '0.19.1', autoRender: 'function',
      rootFolder: original.rootFolder, folder: original.folder, doc: original.doc, content,
      highlights: [original.highlight], assetType: 'image/png', imageBytes,
      preview: { highlight: '保留高亮', strong: '高亮', formula: 'x^2', fontLoaded: true, imageWidth: 1, path: original.path }
    });
  } finally {
    client?.close();
    firefox.kill();
    await closed;
  }
});
