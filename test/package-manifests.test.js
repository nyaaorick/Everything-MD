const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync, statSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

test('从同一份源码构建 Firefox 和 Chrome 的扩展目录与 ZIP', (t) => {
  const repo = join(__dirname, '..');
  const output = mkdtempSync(join(tmpdir(), 'em-packages-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  execFileSync(process.execPath, [join(repo, 'tools', 'build-packages.mjs'), output]);

  const source = JSON.parse(readFileSync(join(repo, 'Firefox', 'manifest.json'), 'utf8'));
  const firefox = join(output, 'dist', 'firefox');
  const chrome = join(output, 'dist', 'chrome');
  const firefoxZip = join(output, 'Firefox', 'web-ext-artifacts', `everything_markdown-${source.version}.zip`);
  const chromeZip = join(output, 'dist', `everything_markdown-chrome-${source.version}.zip`);
  const firefoxManifest = checkPackage(firefox, firefoxZip);
  const chromeManifest = checkPackage(chrome, chromeZip);

  assert.deepEqual(firefoxManifest, source);
  assert.equal(chromeManifest.manifest_version, 3);
  assert.equal(chromeManifest.version, source.version);
  assert.equal(chromeManifest.name, source.name);
  assert.equal(chromeManifest.description, source.description);
  assert.deepEqual(chromeManifest.background, { service_worker: source.background.scripts[0] });
  assert.equal(chromeManifest.action.default_popup, source.action.default_popup);
  assert.equal(chromeManifest.default_locale, source.default_locale);
  assert.deepEqual(chromeManifest.permissions, source.permissions);
  assert.deepEqual(chromeManifest.content_security_policy, source.content_security_policy);
  assert.ok(!('browser_specific_settings' in chromeManifest));
  assert.ok(!('applications' in chromeManifest));
  assert.deepEqual(Object.keys(chromeManifest.icons), ['16', '32', '48', '128']);
  assert.deepEqual(Object.keys(chromeManifest.action.default_icon), ['16', '32']);

  for (const icons of [chromeManifest.icons, chromeManifest.action.default_icon]) {
    for (const [size, path] of Object.entries(icons)) {
      assert.match(path, /\.png$/);
      const png = readFileSync(join(chrome, path));
      assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      assert.equal(png.readUInt32BE(16), Number(size));
      assert.equal(png.readUInt32BE(20), Number(size));
    }
  }
});

function checkPackage(folder, zip) {
  execFileSync('unzip', ['-tq', zip]);
  const manifestBytes = readFileSync(join(folder, 'manifest.json'));
  assert.deepEqual(execFileSync('unzip', ['-p', zip, 'manifest.json']), manifestBytes);

  const manifest = JSON.parse(manifestBytes);
  const entries = new Set(execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).trimEnd().split('\n'));
  const actionIcon = manifest.action.default_icon;
  const referencedFiles = [
    ...(manifest.background.scripts ?? [manifest.background.service_worker]),
    manifest.action.default_popup,
    'manager.html',
    ...Object.values(manifest.icons),
    ...(typeof actionIcon === 'string' ? [actionIcon] : Object.values(actionIcon)),
    `_locales/${manifest.default_locale}/messages.json`
  ];

  for (const path of new Set(referencedFiles)) {
    assert.ok(statSync(join(folder, path)).isFile(), `${folder} 缺少文件 ${path}`);
    assert.ok(entries.has(path), `${zip} 缺少文件 ${path}`);
  }

  return manifest;
}
