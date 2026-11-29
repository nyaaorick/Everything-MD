const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { setImmediate } = require('node:timers/promises');
const { runInNewContext } = require('node:vm');

const background = readFileSync(join(__dirname, '../Firefox/background.js'), 'utf8');
const exportTime = 1700000000000;

function loadBackground(apiName, download) {
  let listener;
  runInNewContext(background, {
    [apiName]: {
      runtime: { onMessage: { addListener: (handler) => { listener = handler; } } },
      downloads: { download }
    },
    Blob,
    URL: class URL {},
    Date: { now: () => exportTime },
    console: { error() {} }
  }, 'Firefox/background.js');
  return listener;
}

for (const apiName of ['browser', 'chrome']) {
  test(`${apiName} 后台下载原始 UTF-8 Markdown 并异步回复`, async () => {
    const downloads = [];
    const listener = loadBackground(apiName, async (options) => {
      downloads.push(options);
      return 1;
    });
    const mdText = '# 中文 😀\n\n保留 100% 和 %23\r\n孤立代理码元 \uD800\n';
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
    assert.match(url, /^data:text\/markdown;charset=utf-8[,;]/);
    const response = await fetch(url);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(mdText, 'utf8'));
  });

  test(`${apiName} 后台通过原消息通道返回下载错误`, async () => {
    const listener = loadBackground(apiName, async () => {
      throw new Error('下载失败');
    });
    const replies = [];
    const keepOpen = listener({ type: 'export-md', mdText: '# 标题' }, {}, (reply) => {
      replies.push({ ...reply });
    });

    assert.equal(keepOpen, true);
    assert.deepEqual(replies, []);
    await setImmediate();
    assert.deepEqual(replies, [{ ok: false, error: '下载失败' }]);
  });
}

test('后台拒绝非字符串内容并跳过下载', () => {
  let downloadCalls = 0;
  const listener = loadBackground('chrome', async () => { downloadCalls++; });
  const replies = [];
  const keepOpen = listener({ type: 'export-md', mdText: null }, {}, (reply) => {
    replies.push({ ...reply });
  });

  assert.equal(keepOpen, true);
  assert.equal(downloadCalls, 0);
  assert.deepEqual(replies, [{ ok: false, error: 'Invalid exported content (not a string format)' }]);
});
