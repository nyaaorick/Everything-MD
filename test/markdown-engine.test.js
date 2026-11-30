const assert = require('node:assert/strict');
const test = require('node:test');
const MarkdownEngine = require('../Firefox/markdown-engine.js');

test('KaTeX 渲染行内和块级公式，并保留公式前后的源行号', () => {
  const html = MarkdownEngine.render([
    '# 预览',
    '行内公式 $x_1^2$。',
    '$$',
    String.raw`\begin{aligned}`,
    String.raw`a&=b+c\\`,
    'c&=d+e',
    String.raw`\end{aligned}`,
    '$$',
    '紧接公式的段落。',
    '',
    '$$y=2$$',
    '',
    '末尾段落。'
  ].join('\r\n'));

  assert.match(html, /<p><span data-line="2" class="sync-marker"><\/span>行内公式 <span class="katex">/);
  assert.match(html, /<annotation encoding="application\/x-tex">x_1\^2<\/annotation>/);
  assert.match(html, /<div><span data-line="3" class="sync-marker"><\/span><span class="katex-display">/);
  assert.match(html, /<annotation encoding="application\/x-tex">\\begin\{aligned\}\na&amp;=b\+c\\\\\nc&amp;=d\+e\n\\end\{aligned\}<\/annotation>/);
  assert.match(html, /<p><span data-line="9" class="sync-marker"><\/span>紧接公式的段落。<\/p>/);
  assert.match(html, /<div><span data-line="11" class="sync-marker"><\/span><span class="katex-display">/);
  assert.match(html, /<annotation encoding="application\/x-tex">y=2<\/annotation>/);
  assert.match(html, /<p><span data-line="13" class="sync-marker"><\/span>末尾段落。<\/p>/);
});

test('代码、转义美元符和价格保留为字面文本', () => {
  const html = MarkdownEngine.render([
    '`$x$` 和 ``$$y$$``',
    '',
    '```text',
    '$x$',
    '$$',
    'x + y',
    '$$',
    '```',
    '',
    String.raw`转义 \$x$。`,
    '',
    'costs $5 and $10',
    '',
    'costs $5 and `$x$`'
  ].join('\n'));

  assert.match(html, /<code>\$x\$<\/code> 和 <code>\$\$y\$\$<\/code>/);
  assert.match(html, /<pre><code class="language-text">\$x\$\n\$\$\nx \+ y\n\$\$\n<\/code><\/pre>/);
  assert.match(html, /转义 \$x\$。<\/p>/);
  assert.match(html, /costs \$5 and \$10<\/p>/);
  assert.match(html, /costs \$5 and <code>\$x\$<\/code>/);
  assert.doesNotMatch(html, /class="katex/);
});

test('跨行行内代码中的块级公式定界符按字面显示', () => {
  for (const source of ['`a\n$$x$$\nb`', '> `a\n> $$x$$\n> b`', '- `a\n  $$x$$\n  b`', '- `a\n$$x$$\nb`']) {
    const html = MarkdownEngine.render(source);

    assert.match(html, /<code>a \$\$x\$\$ b<\/code>/);
    assert.doesNotMatch(html, /class="katex/);
  }

  const html = MarkdownEngine.render('`a\n$$x$$\nb`\n$$y$$');
  assert.match(html, /<code>a \$\$x\$\$ b<\/code><\/p>\n<div><span data-line="4" class="sync-marker"><\/span><span class="katex-display">/);
});

test('多行公式的定界符可以与公式正文同行', () => {
  for (const [math, nextLine] of [['$$x +\ny$$', 4], ['$$x +\ny\n$$', 5], ['$$\nx +\ny$$', 5]]) {
    const html = MarkdownEngine.render(`上一段。\n${math}\n下一段。`);

    assert.match(html, /<div><span data-line="2" class="sync-marker"><\/span><span class="katex-display">/);
    assert.match(html, /<annotation encoding="application\/x-tex">x \+\ny<\/annotation>/);
    assert.ok(html.includes(`<p><span data-line="${nextLine}" class="sync-marker"></span>下一段。</p>`));
  }
});

test('行内公式的 KaTeX \\verb 可以包含反引号', () => {
  const html = MarkdownEngine.render('$\\verb|a`b|$\n$$y$$\n`$x$`');

  assert.match(html, /<span class="katex">.*<annotation encoding="application\/x-tex">\\verb\|a`b\|<\/annotation>/);
  assert.match(html, /<div><span data-line="2" class="sync-marker"><\/span><span class="katex-display">/);
  assert.match(html, /<p><span data-line="3" class="sync-marker"><\/span><code>\$x\$<\/code><\/p>/);
});

test('公式和价格可以出现在同一行，GFM 表格和任务列表仍可渲染', () => {
  const html = MarkdownEngine.render([
    'costs $5 and $10, formula $2+2$.',
    '',
    '| 栏目 |',
    '| --- |',
    '| ~~草稿~~ |',
    '',
    '- [x] 已完成',
    '',
    '*$a*b$* 和 ![图示 $x$](assets/plot.png)'
  ].join('\n'));

  assert.match(html, /costs \$5 and \$10, formula <span class="katex">/);
  assert.match(html, /<annotation encoding="application\/x-tex">2\+2<\/annotation>/);
  assert.match(html, /<table>[\s\S]*<td><del>草稿<\/del><\/td>[\s\S]*<\/table>/);
  assert.match(html, /<li><span data-line="7" class="sync-marker"><\/span><input checked="" disabled="" type="checkbox"> 已完成<\/li>/);
  assert.match(html, /<em><span class="katex">.*<annotation encoding="application\/x-tex">a\*b<\/annotation>.*<\/em>/);
  assert.match(html, /<img src="assets\/plot.png" alt="图示 \$x\$">/);
});

test('未闭合的块级公式起始符不会跨入代码围栏', () => {
  for (const fence of ['```', '~~~']) {
    const html = MarkdownEngine.render(['$$', '', `${fence}text`, '$$', 'x', '$$', fence].join('\n'));

    assert.match(html, /<\/span>\$\$<\/p>/);
    assert.match(html, /<pre><code class="language-text">\$\$\nx\n\$\$\n<\/code><\/pre>/);
    assert.doesNotMatch(html, /class="katex/);
  }
});

test('加粗的价格与紧随其后的括号内公式分别渲染', () => {
  const html = MarkdownEngine.render('It **costs $5** ($x$).');

  assert.match(html, /It <strong>costs \$5<\/strong> \(<span class="katex">.*<\/span>\)\.<\/p>/);
  assert.deepEqual([...html.matchAll(/<annotation encoding="application\/x-tex">(.*?)<\/annotation>/g)]
    .map(match => match[1]), ['x']);
});

test('紧接 GFM 表格的块级公式保留公式和后续段落的源行号', () => {
  const html = MarkdownEngine.render(['| a |', '| --- |', '| b |', '$$', 'x', '$$', 'next'].join('\n'));

  assert.match(html, /<tbody><tr>\n<td>b<\/td>\n<\/tr>\n<\/tbody><\/table>\n<div><span data-line="4" class="sync-marker"><\/span><span class="katex-display">/);
  assert.match(html, /<annotation encoding="application\/x-tex">x<\/annotation>/);
  assert.match(html, /<p><span data-line="7" class="sync-marker"><\/span>next<\/p>/);
});

test('未闭合的块级公式起始符保留列表内的代码围栏', () => {
  for (const [beforeList, listLine] of [['$$\n\n', 3], ['$$\n', 2]]) {
    const html = MarkdownEngine.render(beforeList + '- ```text\n  $x$\n  $$\n  ```');

    assert.ok(html.includes(`<li><span data-line="${listLine}" class="sync-marker"></span><pre><code class="language-text">$x$\n$$\n</code></pre>`));
    assert.match(html, /<p><span data-line="1" class="sync-marker"><\/span>\$\$<\/p>/);
    assert.doesNotMatch(html, /class="katex/);
  }
});

test('段落后的块级公式保留分隔线和后续段落的源行号', () => {
  const html = MarkdownEngine.render(['前文', '$$', 'x', '$$', '---', '后文'].join('\n'));

  assert.match(html, /^<p><span data-line="1" class="sync-marker"><\/span>前文<\/p>\n<div><span data-line="2" class="sync-marker"><\/span><span class="katex-display">/);
  assert.match(html, /<annotation encoding="application\/x-tex">x<\/annotation>/);
  assert.match(html, /<\/div>\n<hr>\n<p><span data-line="6" class="sync-marker"><\/span>后文<\/p>/);
});

test('以双美元符开头的表格数据行保留单元格和后续块级公式', () => {
  for (const firstCell of ['$$x$$', '$$x']) {
    const html = MarkdownEngine.render(['| A | B |', '| --- | --- |', `${firstCell} | kept`, '$$', 'y', '$$', '', 'next'].join('\n'));

    assert.ok(html.includes(`<tbody><tr>\n<td>${firstCell}</td>\n<td>kept</td>\n</tr>\n</tbody></table>\n`));
    assert.match(html, /<\/table>\n<div><span data-line="4" class="sync-marker"><\/span><span class="katex-display">/);
    assert.match(html, /<annotation encoding="application\/x-tex">y<\/annotation>/);
    assert.match(html, /<p><span data-line="8" class="sync-marker"><\/span>next<\/p>/);
  }
});

test('未闭合的块级公式起始符保留后续 GFM 表格和公式', () => {
  const html = MarkdownEngine.render(['$$', '| A | B |', '| --- | --- |', '| x | kept |', '$$', 'y', '$$', '', 'next'].join('\n'));

  assert.match(html, /<p><span data-line="1" class="sync-marker"><\/span>\$\$<\/p>\n<table>/);
  assert.match(html, /<tbody><tr>\n<td>x<\/td>\n<td>kept<\/td>\n<\/tr>\n<\/tbody><\/table>\n<div><span data-line="5" class="sync-marker"><\/span><span class="katex-display">/);
  assert.match(html, /<annotation encoding="application\/x-tex">y<\/annotation>/);
  assert.match(html, /<p><span data-line="9" class="sync-marker"><\/span>next<\/p>/);
});

test('双美元符之间的单元格分隔符保留表格数据行', () => {
  for (const [rows, mathLine] of [[['$$x | kept$$'], 4], [['$$', 'x | kept$$'], 5]]) {
    const html = MarkdownEngine.render(['| A | B |', '| --- | --- |', ...rows, '$$', 'y', '$$', '', 'next'].join('\n'));

    const firstCell = rows.length === 1 ? '$$x' : 'x';
    assert.ok(html.includes(`<td>${firstCell}</td>\n<td>kept$$</td>`));
    assert.ok(html.includes(`</table>\n<div><span data-line="${mathLine}" class="sync-marker"></span><span class="katex-display">`));
    assert.deepEqual([...html.matchAll(/<annotation encoding="application\/x-tex">(.*?)<\/annotation>/g)]
      .map(match => match[1]), ['y']);
    assert.ok(html.includes(`<p><span data-line="${mathLine + 4}" class="sync-marker"></span>next</p>`));
  }
});

test('表头末尾的双美元符留在表格中', () => {
  const html = MarkdownEngine.render(['$$', '', 'x | kept$$', '--- | ---', 'a | b', '', 'next'].join('\n'));

  assert.match(html, /^<p><span data-line="1" class="sync-marker"><\/span>\$\$<\/p>\n<table>/);
  assert.match(html, /<th>x<\/th>\n<th>kept\$\$<\/th>/);
  assert.match(html, /<td>a<\/td>\n<td>b<\/td>/);
  assert.match(html, /<\/table>\n<p><span data-line="7" class="sync-marker"><\/span>next<\/p>/);
  assert.doesNotMatch(html, /class="katex/);
});

test('列表后的未缩进公式和段落留在列表外', () => {
  const html = MarkdownEngine.render(['- item', '$$', 'x', '$$', 'next'].join('\n'));

  assert.match(html, /<li><span data-line="1" class="sync-marker"><\/span>item<\/li>\n<\/ul>\n<div><span data-line="2" class="sync-marker"><\/span><span class="katex-display">/);
  assert.match(html, /<annotation encoding="application\/x-tex">x<\/annotation>/);
  assert.match(html, /<\/div>\n<p><span data-line="5" class="sync-marker"><\/span>next<\/p>/);
});

test('块级公式正文保留行首负号', () => {
  const html = MarkdownEngine.render(['$$', '- x + y', '$$', '', 'next'].join('\n'));

  assert.match(html, /^<div><span data-line="1" class="sync-marker"><\/span><span class="katex-display">/);
  assert.match(html, /<annotation encoding="application\/x-tex">- x \+ y<\/annotation>/);
  assert.match(html, /<\/div>\n<p><span data-line="5" class="sync-marker"><\/span>next<\/p>/);
  assert.doesNotMatch(html, /<ul>/);
});
