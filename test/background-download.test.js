const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { setImmediate } = require('node:timers/promises');
const { runInNewContext } = require('node:vm');

const background = readFileSync(join(__dirname, '../Firefox/background.js'), 'utf8');
const exportTime = 1700000000000;
const mdText = '# 中文 😀\n\n保留 100% 和 %23\r\n孤立代理码元 \uD800\n';

function loadBackground(apiName, downloads, url = class URL {}) {
  let listener;
  runInNewContext(background, {
    [apiName]: {
      runtime: { onMessage: { addListener: (handler) => { listener = handler; } } },
      downloads
    },
    Blob,
    URL: url,
    Date: { now: () => exportTime },
    console: { error() {} }
  }, 'Firefox/background.js');
  return listener;
}

function loadFirefox(t, download, search = async () => [{ state: 'in_progress' }]) {
  let onChanged;
  const created = [];
  const revoked = [];
  t.after(() => created.forEach(url => URL.revokeObjectURL(url)));

  const listener = loadBackground('browser', {
    async download(options) {
      if (options.url.startsWith('data:')) throw new Error('Access denied for URL');
      return download(options);
    },
    onChanged: { addListener: (handler) => { onChanged = handler; } },
    search
  }, {
    createObjectURL(blob) {
      const url = URL.createObjectURL(blob);
      created.push(url);
      return url;
    },
    revokeObjectURL(url) {
      revoked.push(url);
      URL.revokeObjectURL(url);
    }
  });

  return { listener, emitChange: change => onChanged(change), created, revoked };
}

for (const apiName of ['browser', 'chrome']) {
  test(`${apiName} 后台下载原始 UTF-8 Markdown 并异步回复`, async (t) => {
    const downloads = [];
    const download = async (options) => {
      downloads.push(options);
      return 1;
    };
    const firefox = apiName === 'browser' ? loadFirefox(t, download) : null;
    const listener = firefox?.listener ?? loadBackground('chrome', { download });
    const replies = [];
    const keepOpen = listener({ type: 'export-md', mdText }, {}, (reply) => {
      replies.push({ ...reply });
    });

    assert.equal(keepOpen, true);
    assert.deepEqual(replies, []);
    await setImmediate();
    assert.deepEqual(replies, [{ ok: true }]);
    assert.equal(downloads.length, 1);
    const { url, filename, saveAs } = downloads[0];
    assert.equal(filename, `Gemini_Export_${exportTime}.md`);
    assert.equal(saveAs, true);
    assert.match(url, firefox ? /^blob:/ : /^data:text\/markdown;charset=utf-8[,;]/);
    const response = await fetch(url);
    assert.equal(response.headers.get('content-type'), 'text/markdown;charset=utf-8');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(mdText, 'utf8'));

    if (firefox) {
      firefox.emitChange({ id: 2, state: { current: 'complete' } });
      firefox.emitChange({ id: 1, paused: { current: true } });
      assert.deepEqual(firefox.revoked, []);
      firefox.emitChange({ id: 1, state: { current: 'complete' } });
      assert.deepEqual(firefox.revoked, [url]);
    }
  });

  test(`${apiName} 后台通过原消息通道返回下载错误`, async (t) => {
    const download = async () => {
      throw new Error('下载失败');
    };
    const firefox = apiName === 'browser' ? loadFirefox(t, download) : null;
    const listener = firefox?.listener ?? loadBackground('chrome', { download });
    const replies = [];
    const keepOpen = listener({ type: 'export-md', mdText: '# 标题' }, {}, (reply) => {
      replies.push({ ...reply });
    });

    assert.equal(keepOpen, true);
    assert.deepEqual(replies, []);
    await setImmediate();
    assert.deepEqual(replies, [{ ok: false, error: '下载失败' }]);
    if (firefox) {
      assert.equal(firefox.created.length, 1);
      assert.deepEqual(firefox.revoked, firefox.created);
    }
  });
}

test('Firefox 后台保留可继续的下载并释放已结束的下载', async (t) => {
  let id = 0;
  const firstDownload = { state: 'in_progress', canResume: false };
  const firefox = loadFirefox(t, async () => ++id, async ({ id }) => [
    id === 1 ? firstDownload : { state: 'complete' }
  ]);
  const replies = [];
  for (let i = 0; i < 2; i++) {
    firefox.listener({ type: 'export-md', mdText }, {}, reply => replies.push({ ...reply }));
  }

  await setImmediate();
  assert.deepEqual(replies, [{ ok: true }, { ok: true }]);
  assert.equal(firefox.created.length, 2);
  const [interruptedUrl, completedUrl] = firefox.created;
  assert.deepEqual(firefox.revoked, [completedUrl]);

  firstDownload.state = 'interrupted';
  firstDownload.canResume = true;
  firefox.emitChange({ id: 1, state: { current: 'interrupted' }, canResume: { current: true } });
  await setImmediate();
  assert.deepEqual(firefox.revoked, [completedUrl]);

  firstDownload.canResume = false;
  firefox.emitChange({ id: 1, canResume: { current: false } });
  await setImmediate();
  assert.deepEqual(firefox.revoked, [completedUrl, interruptedUrl]);
});

test('后台拒绝非字符串内容并跳过下载', () => {
  let downloadCalls = 0;
  const listener = loadBackground('chrome', { download: async () => { downloadCalls++; } });
  const replies = [];
  const keepOpen = listener({ type: 'export-md', mdText: null }, {}, (reply) => {
    replies.push({ ...reply });
  });

  assert.equal(keepOpen, true);
  assert.equal(downloadCalls, 0);
  assert.deepEqual(replies, [{ ok: false, error: 'Invalid exported content (not a string format)' }]);
});
