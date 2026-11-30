const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const MarkdownEngine = require('../Firefox/markdown-engine.js');

function texAnnotations(html) {
  return [...html.matchAll(/<annotation encoding="application\/x-tex">([\s\S]*?)<\/annotation>/g)]
    .map(match => match[1]);
}

test('共享入口保留主干预览的标题、正文、KaTeX 输出和源行号', () => {
  const fixtures = join(__dirname, 'fixtures/markdown-engine');
  const note = readFileSync(join(fixtures, 'note.md'), 'utf8').replaceAll('\r\n', '\n');
  // 基线取自主干 Manager 传给 DOMParser 的原始 HTML。
  const baseline = readFileSync(join(fixtures, 'manager-baseline.html'), 'utf8').replaceAll('\r\n', '\n');

  assert.equal(MarkdownEngine.render(note), baseline);
});

test('中文价格正文紧邻公式时保留价格且没有多余的美元符', () => {
  for (const prose of ['价格$5，公式', '价格$5起，公式', '价格$5(含税)，公式', '价格$5、$.50，公式', '先付$5，再付$-10，公式']) {
    const html = MarkdownEngine.render(`${prose}$x$`);

    assert.deepEqual(texAnnotations(html), ['x']);
    assert.ok(html.startsWith(`<p><span data-line="1" class="sync-marker"></span>${prose}<span class="katex">`), html);
    assert.match(html, /<\/span><\/p>\n$/);
  }
});

test('英文价格留在加粗节点内，括号内保留公式', () => {
  for (const gap of [' ', '']) {
    const html = MarkdownEngine.render(`It **costs $5**${gap}($x$).`);

    assert.deepEqual(texAnnotations(html), ['x']);
    assert.ok(html.includes(`It <strong>costs $5</strong>${gap}(<span class="katex">`), html);
    assert.match(html, /<\/span>\)\.<\/p>\n$/);
  }
});

test('带货币代码的英文价格保留原文，括号内保留公式', () => {
  for (const amount of ['5', '-5', '+5']) {
    const prose = `It costs $${amount}USD (`;
    const html = MarkdownEngine.render(`${prose}$x$).`);

    assert.deepEqual(texAnnotations(html), ['x']);
    assert.ok(html.startsWith(`<p><span data-line="1" class="sync-marker"></span>${prose}<span class="katex">`), html);
    assert.match(html, /<\/span>\)\.<\/p>\n$/);
  }
});

test('整数、小数、带符号和前置空格的价格均按字面显示', () => {
  for (const prose of ['costs $5 and $10', '价格$5、$.50', '价格$5、$-.50', '价格$5、$ 10']) {
    const prices = MarkdownEngine.render(prose);

    assert.equal(prices, `<p><span data-line="1" class="sync-marker"></span>${prose}</p>\n`);
    assert.deepEqual(texAnnotations(prices), []);
  }
});

test('价格和其他公式旁的数字公式仍可渲染', () => {
  const html = MarkdownEngine.render('costs $5 and $10, formula $2+2$.');
  assert.match(html, /costs \$5 and \$10, formula <span class="katex">.*<\/span>\.<\/p>/);
  assert.deepEqual(texAnnotations(html), ['2+2']);

  for (const tex of ['2 * 2', '2!', '2(3+4)', '2(3+4)^2', '.50+1', '-2+2']) {
    const adjacent = MarkdownEngine.render(`公式$${tex}$，以及$x$`);
    assert.deepEqual(texAnnotations(adjacent), [tex, 'x']);
    assert.match(adjacent, /公式<span class="katex">.*<\/span>，以及<span class="katex">.*<\/span><\/p>\n$/);
  }
});

test('公式闭合后以空格分隔的数字保留为正文', () => {
  const html = MarkdownEngine.render('公式$x$ 10 个');

  assert.deepEqual(texAnnotations(html), ['x']);
  assert.match(html, /公式<span class="katex">.*<\/span> 10 个<\/p>\n$/);
});

test('带空格的隐式乘法与右侧公式各自闭合', () => {
  const html = MarkdownEngine.render('公式$2 x$和$x$');

  assert.deepEqual(texAnnotations(html), ['2 x', 'x']);
  assert.match(html, /公式<span class="katex">.*<\/span>和<span class="katex">.*<\/span><\/p>\n$/);
});

test('代码与转义中的单美元符按字面显示', () => {
  const html = MarkdownEngine.render([
    'costs $5 and `$x$`',
    '',
    '```text',
    '$x$',
    '```',
    '',
    String.raw`转义 \$x$。`
  ].join('\n'));

  assert.match(html, /costs \$5 and <code>\$x\$<\/code><\/p>/);
  assert.match(html, /<pre><code class="language-text">\$x\$\n<\/code><\/pre>/);
  assert.match(html, /转义 \$x\$。<\/p>/);
  assert.deepEqual(texAnnotations(html), []);
});

test('转义示例保留字面美元符，后续公式独立闭合', () => {
  for (const [input, prose] of [
    [String.raw`转义 \$x$。公式$y$`, '转义 $x$。公式'],
    [String.raw`转义 \$x。公式$y$`, '转义 $x。公式'],
    [String.raw`转义 \$x\$。公式$y$`, '转义 $x$。公式']
  ]) {
    const html = MarkdownEngine.render(input);

    assert.deepEqual(texAnnotations(html), ['y']);
    assert.ok(html.startsWith(`<p><span data-line="1" class="sync-marker"></span>${prose}<span class="katex">`), html);
    assert.match(html, /<\/span><\/p>\n$/);
  }

  const formula = MarkdownEngine.render(String.raw`公式$x\$y$。`);
  assert.deepEqual(texAnnotations(formula), [String.raw`x\$y`]);
  assert.match(formula, /公式<span class="katex">.*<\/span>。<\/p>\n$/);
});

test('公式中的星号保留在强调内，图片替代文本保留公式原文', () => {
  const html = MarkdownEngine.render('*$a*b$* 和 ![图示 $x$](assets/plot.png)');

  assert.match(html, /<em><span class="katex">.*<\/span><\/em>/);
  assert.match(html, /<img src="assets\/plot.png" alt="图示 \$x\$">/);
  assert.deepEqual(texAnnotations(html), ['a*b']);
});

test('KaTeX 的行内 verb 命令保留反引号和美元符', () => {
  const html = MarkdownEngine.render('公式 $\\verb|a`$b|$');

  assert.match(html, /公式 <span class="katex">.*<\/span><\/p>/);
  assert.deepEqual(texAnnotations(html), ['\\verb|a`$b|']);

  const adjacent = MarkdownEngine.render('公式 $\\verb|a`$b|$ 和 $x$，代码 `$y$`。');

  assert.deepEqual(texAnnotations(adjacent), ['\\verb|a`$b|', 'x']);
  assert.match(adjacent, /<\/span> 和 <span class="katex">.*<\/span>，代码 <code>\$y\$<\/code>。<\/p>\n$/);
});
