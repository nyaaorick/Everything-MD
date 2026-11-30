const MarkdownEngine = (() => {
  const isNode = typeof module === 'object' && module.exports;
  const { Lexer, Marked, Renderer } = isNode ? require('./lib/marked.min.js') : globalThis.marked;
  const katex = isNode ? require('./lib/katex/katex.min.js') : globalThis.katex;

  const inlineBoundary = /\\[^\n]|`+|\$+|\[|</g;
  const inlineMathBoundary = /\\verb(?:\*|(?=[^*a-zA-Z]))(?<delimiter>[^\n])[^\n]*?\k<delimiter>|\\[^\n]|`+|[$\n<]|\[/g;
  const markedSpan = /\[a*\]/y;
  const amountStart = /[^\S\n]*[+-]?(?:\d|\.\d)/y;

  function markedSpanEnd(masked, start) {
    // marked 在强调遮罩中用等长的 [a…] 隐藏链接、图片和 HTML 标签。
    markedSpan.lastIndex = start;
    return markedSpan.test(masked) ? markedSpan.lastIndex : start + 1;
  }

  function startsWithAmount(src, dollar) {
    amountStart.lastIndex = dollar + 1;
    return amountStart.test(src);
  }

  function findInlineMathEnd(src, masked, start) {
    if (!/[^\s$]/.test(src.charAt(start + 1))) return -1;

    inlineMathBoundary.lastIndex = start + 1;
    let boundary;
    while ((boundary = inlineMathBoundary.exec(src))) {
      const delimiter = boundary[0][0];
      const index = boundary.index;
      // 转义字符和完整的 \verb 属于公式，成对的反引号交给 marked。
      if (delimiter === '\\') continue;
      if (delimiter === '[' || delimiter === '<') {
        const spanEnd = markedSpanEnd(masked, index);
        if (src.slice(index, spanEnd).includes('$')) return -1;
        continue;
      }
      if (delimiter === '`' && !Lexer.rules.inline.gfm.code.test(src.slice(index))) continue;
      if (delimiter !== '$' || /\s/.test(src[index - 1]) || src[index + 1] === '$') return -1;
      // 金额前的空格产生歧义时，只在左侧也以金额开头的情况下保留右侧的起始符。
      if (startsWithAmount(src, index) && (!/\s/.test(src[index + 1]) || startsWithAmount(src, start))) return -1;
      return index;
    }
    return -1;
  }

  function pairInlineMath(src, masked) {
    const pairs = new Map();
    if (!src.includes('$')) return pairs;

    const candidates = [];
    inlineBoundary.lastIndex = 0;
    let boundary;
    while ((boundary = inlineBoundary.exec(src))) {
      const start = boundary.index;
      const delimiter = boundary[0][0];
      if (delimiter === '[' || delimiter === '<') {
        inlineBoundary.lastIndex = markedSpanEnd(masked, start);
      } else if (delimiter === '`') {
        const code = Lexer.rules.inline.gfm.code.exec(src.slice(start));
        if (code) inlineBoundary.lastIndex = start + code[0].length;
      }
      const escaped = boundary[0] === '\\$';
      if (boundary[0] !== '$' && !escaped) continue;
      const dollar = escaped ? start + 1 : start;
      const end = findInlineMathEnd(src, masked, dollar);
      if (end === -1) continue;
      candidates.push({ start: dollar, end, escaped });
      // 找到下一个可用定界符，公式内转义或 \verb 包含的美元符不参与配对。
      inlineBoundary.lastIndex = end;
    }

    const plans = Array(candidates.length + 2);
    for (let index = candidates.length - 1; index >= 0; index--) {
      const { start, end, escaped } = candidates[index];
      const skip = plans[index + 1];
      const next = candidates[index + 1]?.start === end ? plans[index + 2] : skip;
      const count = (escaped ? 0 : 1) + (next?.count ?? 0);
      const skipCount = skip?.count ?? 0;
      // 优先保留更多各自闭合的公式。数量相同时，转义示例保留字面结束符，金额将共用符留给右侧。
      plans[index] = count > skipCount || (count === skipCount && (escaped || !startsWithAmount(src, start)))
        ? { start, end, escaped, count, next }
        : skip;
    }

    for (let pair = plans[0]; pair; pair = pair.next) {
      if (!pair.escaped) pairs.set(pair.start, pair.end);
    }
    return pairs;
  }

  class MarkdownLexer extends Lexer {
    constructor(options) {
      super({ ...options, hooks: { emStrongMask: masked => this.maskInlineMath(masked) } });
    }

    inlineTokens(src, tokens) {
      // marked 递归解析强调及链接正文，每次调用各自保存原文和配对结果。
      const previous = this.inlineMath;
      this.inlineMath = { src };
      try {
        return super.inlineTokens(src, tokens);
      } finally {
        this.inlineMath = previous;
      }
    }

    maskInlineMath(masked) {
      const { src } = this.inlineMath;
      const pairs = pairInlineMath(src, masked);
      this.inlineMath.pairs = pairs;

      // 等长遮罩为外层强调保留原位置，tokenizer 使用同一份配对和原始公式。
      let result = '';
      let offset = 0;
      for (const [start, end] of pairs) {
        result += masked.slice(offset, start) + `$${'a'.repeat(end - start - 1)}$`;
        offset = end + 1;
      }
      return result + masked.slice(offset);
    }
  }

  const markdown = new Marked({
    gfm: true,
    breaks: false,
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
      tokenizer(src) {
        if (src[0] !== '$' || this.lexer.state.inRawBlock) return;
        const { src: original, pairs } = this.lexer.inlineMath;
        const start = original.length - src.length;
        const end = pairs.get(start);
        if (end === undefined) return;
        const length = end - start;
        return { type: 'inlineMath', raw: src.slice(0, length + 1), text: src.slice(1, length) };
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

    const tokens = new MarkdownLexer(markdown.defaults).lex(processed);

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
