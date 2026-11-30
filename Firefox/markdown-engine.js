const MarkdownEngine = (() => {
  const isNode = typeof module === 'object' && module.exports;
  const { Lexer, Marked, Renderer } = isNode ? require('./lib/marked.min.js') : globalThis.marked;
  const katex = isNode ? require('./lib/katex/katex.min.js') : globalThis.katex;

  const inlineMathOpener = /(?<!\$)\$(?!\$)/g;
  const inlineMathBoundary = /\\verb(?:\*|(?=[^*a-zA-Z]))(?<delimiter>[^\n])[^\n]*?\k<delimiter>|\\[^\n]|`+|[$\n]/g;
  const priceAmount = /^(?:\d+(?:,\d{3})*(?:\.\d+)?|\.\d+)/;
  const priceEmphasisEnd = /^[*_~]+(?=\s|$|[\p{Ps}\p{Pi}]+$)/u;
  const priceProse = /^[\s\p{P}\p{Script=Han}]/u;
  const mathAfterAmount = /^\s*(?:(?:\(.*\)|\[.*\]|\{.*\})\s*)?(?:!+\s*)?(?:[+*/=^<>_\\-]|$)/;

  function findInlineMathEnd(src, start) {
    if (src[start] !== '$' || !/[^\s$]/.test(src.charAt(start + 1))) return -1;

    inlineMathBoundary.lastIndex = start + 1;
    let boundary;
    while ((boundary = inlineMathBoundary.exec(src))) {
      const delimiter = boundary[0][0];
      const index = boundary.index;
      // 转义字符和完整的 \verb 属于公式，成对的反引号交给 marked。
      if (delimiter === '\\') continue;
      if (delimiter === '`' && !Lexer.rules.inline.gfm.code.test(src.slice(index))) continue;
      if (delimiter !== '$' || /\s/.test(src[index - 1]) || src[index + 1] === '$') return -1;
      return priceAmount.test(src.slice(index + 1)) ? -1 : index;
    }
    return -1;
  }

  function hasPriceContinuation(text) {
    const amount = priceAmount.exec(text)?.[0];
    if (!amount) return false;

    const suffix = text.slice(amount.length);
    return priceEmphasisEnd.test(suffix) || (priceProse.test(suffix) && !mathAfterAmount.test(suffix));
  }

  function matchInlineMath(src, start = 0) {
    const end = findInlineMathEnd(src, start);
    if (end === -1) return;

    const text = src.slice(start + 1, end);
    // 金额后接正文或强调结束符时，将共用的美元符留给后面完整的公式。
    if (hasPriceContinuation(text) && findInlineMathEnd(src, end) !== -1) return;

    return { type: 'inlineMath', raw: src.slice(start, end + 1), text };
  }

  const markdown = new Marked({
    gfm: true,
    breaks: false,
    hooks: {
      emStrongMask(src) {
        // 等长遮罩让 marked 配对外层强调定界符，分词时仍使用原始公式。
        let masked = '';
        let end = 0;
        for (const { index } of src.matchAll(inlineMathOpener)) {
          if (index < end) continue;
          const token = matchInlineMath(src, index);
          if (!token) continue;
          masked += src.slice(end, index) + `$${'a'.repeat(token.text.length)}$`;
          end = index + token.raw.length;
        }
        return masked + src.slice(end);
      }
    },
    renderer: {
      image(token) {
        // 让 marked 把替代文本中的公式原文作为普通属性文本转义。
        markdown.walkTokens(token.tokens, child => {
          if (child.type === 'inlineMath') {
            child.type = 'text';
            child.text = child.raw;
          }
        });
        return false;
      }
    },
    extensions: [{
      name: 'inlineMath',
      level: 'inline',
      start(src) {
        return src.indexOf('$');
      },
      tokenizer(src, tokens) {
        const previous = tokens.at(-1);
        // 即使 marked 拆开连续的美元符，后一个美元符也不能开启行内公式。
        if (this.lexer.state.inRawBlock || (previous?.type === 'text' && previous.raw.endsWith('$'))) return;
        return matchInlineMath(src);
      },
      renderer(token) {
        try {
          return katex.renderToString(token.text, { displayMode: false, throwOnError: false, output: 'htmlAndMathml' });
        } catch {
          return new Renderer().codespan({ text: token.raw });
        }
      }
    }]
  });

  function render(text) {
    // 保护块级公式 $$ ... $$，供 marked 解析 Markdown。
    const latexBlocks = [];
    const processed = text.replace(/\$\$([\s\S]*?)\$\$/g, (match, latex) => {
      const idx = latexBlocks.length;
      latexBlocks.push(latex.trim());
      const newlines = (match.match(/\n/g) || []).length;
      return `%%LATEX_BLOCK_${idx}_NL_${newlines}%%`;
    });

    const tokens = markdown.lexer(processed);

    // 计算原文中的换行数，包括被公式占位符替换的换行。
    function rawLineCount(raw) {
      const visibleLines = (raw.match(/\n/g) || []).length;
      const hiddenLines = [...raw.matchAll(/%%LATEX_BLOCK_\d+_NL_(\d+)%%/g)].reduce((sum, m) => sum + parseInt(m[1]), 0);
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

    // 用 KaTeX 渲染结果替换块级公式占位符。
    let finalHtml = markdown.parser(tokens);
    latexBlocks.forEach((latex, idx) => {
      let rendered = '';
      try {
        rendered = katex.renderToString(latex, {
          displayMode: true,
          throwOnError: false,
          output: 'htmlAndMathml',
        });
      } catch (e) {
        rendered = `<pre><code>$$${latex}$$</code></pre>`;
      }

      const placeholderRegexStr = `%%LATEX_BLOCK_${idx}_NL_\\d+%%`;

      // 还原被 <p> 包裹的独立公式占位符。
      finalHtml = finalHtml.replace(
        new RegExp(`<p>\\s*<span data-line="\\d+" class="sync-marker"><\\/span>\\s*${placeholderRegexStr}\\s*<\\/p>`, 'g'),
        (match) => {
          // 取出并保留已有的源行标记。
          const spanMatch = match.match(/<span data-line="\d+" class="sync-marker"><\/span>/);
          const span = spanMatch ? spanMatch[0] : '';
          return `<div class="katex-display">${span}${rendered}</div>`;
        }
      );

      finalHtml = finalHtml.replace(
        new RegExp(`<p>\\s*${placeholderRegexStr}\\s*<\\/p>`, 'g'),
        `<div class="katex-display">${rendered}</div>`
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
