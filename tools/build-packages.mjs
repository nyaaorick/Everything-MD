import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const source = join(repo, 'Firefox');
const output = resolve(process.argv[2] ?? repo);
const dist = join(output, 'dist');
const manifest = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8'));
const { background, browser_specific_settings, applications, ...shared } = manifest;

if (background?.scripts?.length !== 1) {
  throw new Error('Chrome 的 background.service_worker 需要且只接受一个后台脚本');
}

const chromeIcons = {
  16: 'icons/icon-16.png',
  32: 'icons/icon-32.png',
  48: 'icons/icon-48.png',
  128: 'icons/icon-128.png'
};
const chromeManifest = {
  ...shared,
  background: { service_worker: background.scripts[0] },
  icons: chromeIcons,
  action: {
    ...shared.action,
    default_icon: { 16: chromeIcons[16], 32: chromeIcons[32] }
  }
};

function includeSource(path) {
  const name = basename(path);
  return !name.startsWith('.') && name !== 'node_modules' && name !== 'web-ext-artifacts'
    && !['.zip', '.xpi'].includes(extname(name));
}

mkdirSync(dist, { recursive: true });
const staging = mkdtempSync(join(dist, '.build-'));
const packages = [
  { browser: 'firefox', zip: join(output, 'Firefox', 'web-ext-artifacts', `everything_markdown-${manifest.version}.zip`) },
  { browser: 'chrome', zip: join(dist, `everything_markdown-chrome-${manifest.version}.zip`) }
];

try {
  for (const { browser, zip } of packages) {
    const folder = join(staging, browser);
    cpSync(source, folder, { recursive: true, filter: includeSource });
    if (browser === 'chrome') {
      writeFileSync(join(folder, 'manifest.json'), JSON.stringify(chromeManifest, null, 2) + '\n');
    }
    execFileSync('zip', ['-qr', join(staging, basename(zip)), '.'], { cwd: folder, stdio: 'inherit' });
  }

  for (const { browser, zip } of packages) {
    const folder = join(dist, browser);
    mkdirSync(dirname(zip), { recursive: true });
    rmSync(folder, { recursive: true, force: true });
    renameSync(join(staging, browser), folder);
    renameSync(join(staging, basename(zip)), zip);
    console.log(`已构建 ${browser} 扩展目录和 ZIP，路径为 ${folder} 和 ${zip}`);
  }
} finally {
  rmSync(staging, { recursive: true, force: true });
}
