const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const MarkdownEngine = require('../Firefox/markdown-engine.js');

test('共享入口保留主干预览的标题、正文、KaTeX 输出和源行号', () => {
  const fixtures = join(__dirname, 'fixtures/markdown-engine');
  const note = readFileSync(join(fixtures, 'note.md'), 'utf8').replaceAll('\r\n', '\n');
  // 基线取自主干 Manager 传给 DOMParser 的原始 HTML。
  const baseline = readFileSync(join(fixtures, 'manager-baseline.html'), 'utf8').replaceAll('\r\n', '\n');

  assert.equal(MarkdownEngine.render(note), baseline);
});
