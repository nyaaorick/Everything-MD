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
  const baseline = readFileSync(join(fixtures, 'manager-baseline.html'));

  const html = MarkdownEngine.render(note);
  assert.deepEqual(Buffer.from(html), baseline);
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

  for (const code of ['$x$', 'code']) {
    const afterLiteral = MarkdownEngine.render(`字面 $ 和 \`${code}\`，公式 $y$`);
    assert.ok(afterLiteral.includes(`字面 $ 和 <code>${code}</code>，公式 <span class="katex">`), afterLiteral);
    assert.deepEqual(texAnnotations(afterLiteral), ['y']);
  }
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

test('相邻的转义示例各自保留结束符', () => {
  const html = MarkdownEngine.render(String.raw`转义 \$x$ and \$y$。公式$z$`);

  assert.deepEqual(texAnnotations(html), ['z']);
  assert.ok(html.startsWith('<p><span data-line="1" class="sync-marker"></span>转义 $x$ and $y$。公式<span class="katex">'), html);
});

test('GFM 表格保留公式内的竖线和紧随其后的单元格', () => {
  const html = MarkdownEngine.render([
    '| 公式 | 说明 |',
    '| :--- | ---: |',
    '| $|x|$ | 绝对值 |',
    String.raw`| $x \| y$ | 并行 |`,
    '| `$x$` | 代码\\|文本 |',
    String.raw`| ![图示 $x \| y$](assets/plot.png) | 图片 |`,
    '',
    '表格后的段落。'
  ].join('\n'));

  assert.deepEqual(texAnnotations(html), ['|x|', String.raw`x \| y`]);
  assert.match(html, /<th align="left">公式<\/th>\n<th align="right">说明<\/th>/);
  assert.match(html, /<td align="left"><span class="katex">.*<\/span><\/td>\n<td align="right">绝对值<\/td>/);
  assert.match(html, /<td align="left"><span class="katex">.*<\/span><\/td>\n<td align="right">并行<\/td>/);
  assert.match(html, /<td align="left"><code>\$x\$<\/code><\/td>\n<td align="right">代码\|文本<\/td>/);
  assert.match(html, /<td align="left"><img src="assets\/plot.png" alt="图示 \$x \\\| y\$"><\/td>\n<td align="right">图片<\/td>/);
  assert.match(html, /<p><span data-line="8" class="sync-marker"><\/span>表格后的段落。<\/p>/);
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

test('图片标签内的成对方括号保留图片、公式原文和尾随代码', () => {
  for (const alt of [
    '图示 $\\verb|a`$b|$',
    '图示 [a] $\\verb|a`$b|$',
    '图示 [a [b]] $\\verb|a`$b|[c]$',
    '图示 [a] $\\verb|a]$b|$'
  ]) {
    const html = MarkdownEngine.render(`![${alt}](assets/plot.png) and \`code\``);

    assert.equal(html, `<p><span data-line="1" class="sync-marker"></span><img src="assets/plot.png" alt="${alt}"> and <code>code</code></p>\n`, alt);
    assert.deepEqual(texAnnotations(html), [], alt);
  }
});

test('图片替代文本保留公式内的反斜杠并解析公式外的转义', () => {
  const tex = '$\\verb|a`\\]$b|$';
  for (const [label, alt] of [
    [`图示 ${tex}`, `图示 ${tex}`],
    [`图示\\] ${tex} $x\\[y$`, `图示] ${tex} $x\\[y$`],
    ['图示 [a] $x\\]y$', '图示 [a] $x\\]y$']
  ]) {
    const html = MarkdownEngine.render(`![${label}](assets/plot.png)`);

    assert.equal(html, `<p><span data-line="1" class="sync-marker"></span><img src="assets/plot.png" alt="${alt}"></p>\n`);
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

for (const [tex, code] of [
  ['\\verb|a`b|', 'code'],
  ['\\verb|a`b|', '$y$'],
  ['\\text{`x`}', 'code'],
  ['\\text{`x\\$y`}', '$y$']
]) {
  test(`强调仅包含公式 ${tex}，独立代码跨度保留 ${code}`, () => {
    const html = MarkdownEngine.render(`*$${tex}$* and \`${code}\``);
    const math = katex.renderToString(tex, { displayMode: false, throwOnError: false, output: 'htmlAndMathml' });

    assert.deepEqual(texAnnotations(html), [tex]);
    assert.equal(html, `<p><span data-line="1" class="sync-marker"></span><em>${math}</em> and <code>${code}</code></p>\n`);
  });
}
