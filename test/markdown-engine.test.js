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
