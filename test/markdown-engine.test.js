const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const MarkdownEngine = require('../Firefox/markdown-engine.js');
const katex = require('../Firefox/lib/katex/katex.min.js');

function texAnnotations(html) {
  return [...html.matchAll(/<annotation encoding="application\/x-tex">([\s\S]*?)<\/annotation>/g)]
    .map(match => match[1]);
}

test('共享入口保留主干预览的标题、正文、KaTeX 输出和源行号', () => {
  const fixtures = join(__dirname, 'fixtures/markdown-engine');
  const note = readFileSync(join(fixtures, 'note.md'), 'utf8').replaceAll('\r\n', '\n');
  // 基线取自主干 Manager 传给 DOMParser 的原始 HTML。
  const baseline = readFileSync(join(fixtures, 'manager-baseline.html'), 'utf8').replaceAll('\r\n', '\n');

  const html = MarkdownEngine.render(note);
  assert.equal(html, baseline);
  assert.match(html, /<div class="katex-display"><span data-line="7" class="sync-marker"><\/span>/);
  assert.match(html, /<p><span data-line="12" class="sync-marker"><\/span>公式后的段落。<\/p>/);
});

test('独占段落的行内公式保留源行标记和预览结构', () => {
  const html = MarkdownEngine.render('  $ x $  ');

  assert.match(html, /^<span data-line="1" class="sync-marker"><\/span><span class="katex">.*<\/span>\n$/);
  assert.deepEqual(texAnnotations(html), ['x']);
});

test('行内和围栏代码中的单美元符按字面显示', () => {
  const html = MarkdownEngine.render([
    '`$x$`',
    '',
    '```text',
    '$x$',
    '```'
  ].join('\n'));

  assert.match(html, /<code>\$x\$<\/code><\/p>/);
  assert.match(html, /<pre><code class="language-text">\$x\$\n<\/code><\/pre>/);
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

test('两个公式之间的转义示例保留完整字面文本', () => {
  const html = MarkdownEngine.render(String.raw`公式$x$ and \$y$ and $z$`);

  assert.deepEqual(texAnnotations(html), ['x', 'z']);
  assert.match(html, /<\/span> and \$y\$ and <span class="katex">/);
});

test('公式中的星号保留在强调内，图片替代文本保留公式原文', () => {
  const html = MarkdownEngine.render('*$a*b$* 和 ![图示 $x$](assets/plot.png)');

  assert.match(html, /<em><span class="katex">.*<\/span><\/em>/);
  assert.match(html, /<img src="assets\/plot.png" alt="图示 \$x\$">/);
  assert.deepEqual(texAnnotations(html), ['a*b']);
});

test('图片替代文本中的 verb 保留反引号和美元符', () => {
  const first = '图示 $\\verb|a`b|$';
  const second = '图示 $\\verb|a`$b|$';
  for (const alts of [[first], [second], [first, second]]) {
    const html = MarkdownEngine.render(alts.map(alt => `![${alt}](assets/plot.png)`).join(' '));
    const images = alts.map(alt => `<img src="assets/plot.png" alt="${alt}">`).join(' ');

    assert.equal(html, `<p><span data-line="1" class="sync-marker"></span>${images}</p>\n`);
    assert.deepEqual(texAnnotations(html), []);
  }
});

test('图片标签的公式与图片标题、强调和相邻代码各自解析', () => {
  const alt = '图示 $\\verb|a`*b|$';
  const html = MarkdownEngine.render(`*![${alt}](assets/plot.png "$title$")* and \`$y$\``);

  assert.equal(html, `<p><span data-line="1" class="sync-marker"></span><em><img src="assets/plot.png" alt="${alt}" title="$title$"></em> and <code>$y$</code></p>\n`);
  assert.deepEqual(texAnnotations(html), []);
});

test('KaTeX 的行内 verb 命令保留反引号和美元符', () => {
  const html = MarkdownEngine.render('公式 $\\verb|a`$b|$');

  assert.match(html, /公式 <span class="katex">.*<\/span><\/p>/);
  assert.deepEqual(texAnnotations(html), ['\\verb|a`$b|']);

  const adjacent = MarkdownEngine.render('公式 $\\verb|a`$b|$ 和 $x$，代码 `$y$`。');

  assert.deepEqual(texAnnotations(adjacent), ['\\verb|a`$b|', 'x']);
  assert.match(adjacent, /<\/span> 和 <span class="katex">.*<\/span>，代码 <code>\$y\$<\/code>。<\/p>\n$/);
});

for (const code of ['code', '$y$']) {
  test(`强调仅包含公式，独立代码跨度保留 ${code}`, () => {
    const tex = '\\verb|a`b|';
    const html = MarkdownEngine.render(`*$${tex}$* and \`${code}\``);
    const math = katex.renderToString(tex, { displayMode: false, throwOnError: false, output: 'htmlAndMathml' });

    assert.deepEqual(texAnnotations(html), [tex]);
    assert.equal(html, `<p><span data-line="1" class="sync-marker"></span><em>${math}</em> and <code>${code}</code></p>\n`);
  });
}
