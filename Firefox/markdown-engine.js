const MarkdownEngine = (() => {
  const isNode = typeof module === 'object' && module.exports;
  const marked = isNode ? require('./lib/marked.min.js') : globalThis.marked;
  const katex = isNode ? require('./lib/katex/katex.min.js') : globalThis.katex;

  function render(text) {
    // 先用占位符保护公式，供 marked 解析 Markdown。
    const latexBlocks = [];
    let processed = text;

    // 保护块级公式 $$ ... $$。
    processed = processed.replace(/\$\$([\s\S]*?)\$\$/g, (match, latex) => {
      const idx = latexBlocks.length;
      latexBlocks.push({ type: 'block', latex: latex.trim() });
      const newlines = (match.match(/\n/g) || []).length;
      return `%%LATEX_BLOCK_${idx}_NL_${newlines}%%`;
    });

    // 保护单美元符包裹的行内公式 $ ... $。
    processed = processed.replace(/(?<!\$)\$(?!\$)(.+?)(?<!\$)\$(?!\$)/g, (match, latex) => {
      const idx = latexBlocks.length;
      latexBlocks.push({ type: 'inline', latex: latex.trim() });
      const newlines = (match.match(/\n/g) || []).length;
      return `%%LATEX_INLINE_${idx}_NL_${newlines}%%`;
    });

    // 使用 marked 对 Markdown 分词。
    const options = {
      gfm: true,
      breaks: false,
    };
    const tokens = marked.lexer(processed, options);

    // 计算原文中的换行数，包括被公式占位符替换的换行。
    function rawLineCount(raw) {
      const visibleLines = (raw.match(/\n/g) || []).length;
      const hiddenLines = [...raw.matchAll(/%%LATEX_(?:BLOCK|INLINE)_\d+_NL_(\d+)%%/g)].reduce((sum, m) => sum + parseInt(m[1]), 0);
      return visibleLines + hiddenLines;
    }

    // 插入用于同步滚动的源行标记。
    function injectSourceLines(tokensList, startLine) {
      let line = startLine;
      for (const token of tokensList) {
        if (token.type === 'paragraph' || token.type === 'heading' || token.type === 'blockquote') {
          if (token.tokens) {
            token.tokens.unshift({
              type: 'html',
              raw: '',
              text: `<span data-line="${line}" class="sync-marker"></span>`
            });
          }
        } else if (token.type === 'list') {
          let listLine = line;
          for (const item of token.items) {
            if (item.tokens) {
              item.tokens.unshift({
                type: 'html',
                raw: '',
                text: `<span data-line="${listLine}" class="sync-marker"></span>`
              });
            }
            listLine += rawLineCount(item.raw);
          }
        }

        line += rawLineCount(token.raw);
      }
    }

    injectSourceLines(tokens, 1);
    const html = marked.parser(tokens, options);

    // 用 KaTeX 渲染结果替换公式占位符。
    let finalHtml = html;
    latexBlocks.forEach((item, idx) => {
      let rendered = '';
      try {
        rendered = katex.renderToString(item.latex, {
          displayMode: item.type === 'block',
          throwOnError: false,
          output: 'htmlAndMathml',
        });
      } catch (e) {
        rendered = item.type === 'block'
          ? `<pre><code>$$${item.latex}$$</code></pre>`
          : `<code>$${item.latex}$</code>`;
      }

      const placeholderRegexStr = item.type === 'block'
        ? `%%LATEX_BLOCK_${idx}_NL_\\d+%%`
        : `%%LATEX_INLINE_${idx}_NL_\\d+%%`;

      // 还原被 <p> 包裹的独立公式占位符。
      finalHtml = finalHtml.replace(
        new RegExp(`<p>\\s*<span data-line="\\d+" class="sync-marker"><\\/span>\\s*${placeholderRegexStr}\\s*<\\/p>`, 'g'),
        (match) => {
          // 取出并保留已有的源行标记。
          const spanMatch = match.match(/<span data-line="\d+" class="sync-marker"><\/span>/);
          const span = spanMatch ? spanMatch[0] : '';
          return item.type === 'block' ? `<div class="katex-display">${span}${rendered}</div>` : `${span}${rendered}`;
        }
      );

      finalHtml = finalHtml.replace(
        new RegExp(`<p>\\s*${placeholderRegexStr}\\s*<\\/p>`, 'g'),
        item.type === 'block' ? `<div class="katex-display">${rendered}</div>` : rendered
      );

      finalHtml = finalHtml.replace(
        new RegExp(placeholderRegexStr, 'g'),
        rendered
      );
    });

    return finalHtml;
  }

  return { render };
})();

if (typeof module === 'object' && module.exports) module.exports = MarkdownEngine;
