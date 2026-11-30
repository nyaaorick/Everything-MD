const MarkdownEngine = (() => {
  const isNode = typeof module === 'object' && module.exports;
  const { Marked, Renderer, Tokenizer } = isNode ? require('./lib/marked.min.js') : globalThis.marked;
  const katex = isNode ? require('./lib/katex/katex.min.js') : globalThis.katex;

  // 行内定界符须贴着公式，结束符后不能紧跟数字。反引号交给 marked 处理。
  const inlineMath = /\$(?!\s)((?:\\[^\n]|[^\\$\n`])+)(?<!\s)\$(?![\d$])/y;
  const inlineMathOpener = /(?<!\$)\$(?!\$)/g;
  const priceBeforeOpener = /^(?:\d|\.\d).*[\p{Ps}\p{Pi}\p{Pd}*_~]$/u;
  const singleLineMath = /^ {0,3}\$\$((?:\\[^\n]|[^\\$\n])+?)\$\$[ \t]*(?=\n|$)/;
  const multilineMathOpener = /^ {0,3}\$\$[ \t]*\n/;
  const blockMathOpener = /(?:^|(?<=\n)) {0,3}\$\$(?!\$)/g;
  const multilineMathBoundary = /(?<=\n) {0,3}(?:(\$\$[ \t]*(?=\n|$))|`{3,}(?=[^`\n]*(?:\n|$))|~{3,})/g;

  function matchInlineMath(src, index = 0) {
    inlineMath.lastIndex = index;
    const match = inlineMath.exec(src);
    if (!match || !priceBeforeOpener.test(match[1])) return match;

    // 价格后的括号、引号或强调定界符可以引出另一段公式，例如 $5** ($x$)。
    const end = inlineMath.lastIndex;
    if (end === src.length || /[\s\p{Pe}\p{Pf}.,:;!?*_~]/u.test(src[end])) return match;
    inlineMath.lastIndex = end - 1;
    return inlineMath.test(src) ? null : match;
  }

  function tokenizeBlockMath(src) {
    const opening = multilineMathOpener.exec(src);
    let end;
    let body;
    if (opening) {
      multilineMathBoundary.lastIndex = opening[0].length;
      const boundary = multilineMathBoundary.exec(src);
      // 找到结束符前遇到围栏时，让 marked 从围栏开头读取整个代码块。
      if (!boundary?.[1]) return;
      end = boundary.index + boundary[0].length;
      body = src.slice(opening[0].length, boundary.index);
    } else {
      const match = singleLineMath.exec(src);
      if (!match) return;
      end = match[0].length;
      body = match[1];
    }
    const text = body.trim();
    if (text) return { type: 'blockMath', raw: src.slice(0, end), text };
  }

  function sourceMarker(line) {
    return `<span data-line="${line}" class="sync-marker"></span>`;
  }

  function renderMath(token, displayMode) {
    try {
      return katex.renderToString(token.text, { displayMode, throwOnError: false, output: 'htmlAndMathml' });
    } catch {
      const renderer = new Renderer();
      const literal = { text: token.raw.trim() };
      return displayMode ? renderer.code(literal) : renderer.codespan(literal);
    }
  }

  const markdown = new Marked({
    gfm: true,
    breaks: false,
    hooks: {
      emStrongMask(src) {
        // marked 只用等长遮罩寻找强调定界符，分词仍读取原文。
        let masked = '';
        let end = 0;
        for (const { index } of src.matchAll(inlineMathOpener)) {
          if (index < end) continue;
          const match = matchInlineMath(src, index);
          if (!match) continue;
          masked += src.slice(end, index) + `$${'a'.repeat(match[0].length - 2)}$`;
          end = index + match[0].length;
        }
        return masked + src.slice(end);
      }
    },
    tokenizer: {
      table(src) {
        const header = this.rules.other.tableHeader.exec(src);
        if (!header || !this.rules.other.tableDelimiter.test(header[2])) return false;
        const rows = this.rules.block.table.exec(src)?.[3];
        if (!rows) return false;

        // 只在 marked 会读取的表格行中查找公式起点，再由 marked 解析截短的表格。
        for (const { index } of rows.matchAll(blockMathOpener)) {
          const start = header[0].length + index;
          if (tokenizeBlockMath(src.slice(start))) {
            return Tokenizer.prototype.table.call(this, src.slice(0, start));
          }
        }
        return false;
      }
    },
    renderer: {
      image(token) {
        // 图片替代文本保留公式原文，随后由 marked 转义并渲染图片标签。
        markdown.walkTokens(token.tokens, child => {
          if (child.type === 'inlineMath') {
            child.type = 'text';
            child.text = child.raw;
          }
        });
        return false;
      }
    },
    extensions: [
      {
        name: 'inlineMath',
        level: 'inline',
        start(src) {
          return src.indexOf('$');
        },
        tokenizer(src, tokens) {
          const previous = tokens.at(-1);
          // 文本分词可能拆开连续的美元符，后一个符号也不能开启行内公式。
          if (this.lexer.state.inRawBlock || (previous?.type === 'text' && previous.raw.endsWith('$'))) return;
          const match = matchInlineMath(src);
          if (match) return { type: 'inlineMath', raw: match[0], text: match[1] };
        },
        renderer(token) {
          return renderMath(token, false);
        }
      },
      {
        name: 'blockMath',
        level: 'block',
        start(src) {
          return src.search(/(?<=\n) {0,3}\$\$(?!\$)/);
        },
        tokenizer: tokenizeBlockMath,
        renderer(token) {
          const html = renderMath(token, true);
          return token.line ? `<div>${sourceMarker(token.line)}${html}</div>\n` : `${html}\n`;
        }
      }
    ]
  });

  function rawLineCount(raw) {
    return (raw.match(/\n/g) || []).length;
  }

  function prependMarker(token, line) {
    token.tokens.unshift({ type: 'html', raw: '', text: sourceMarker(line) });
  }

  function injectSourceLines(tokens) {
    let line = 1;
    for (const token of tokens) {
      if (token.type === 'paragraph' || token.type === 'heading' || token.type === 'blockquote') {
        prependMarker(token, line);
      } else if (token.type === 'list') {
        let itemLine = line;
        for (const item of token.items) {
          prependMarker(item, itemLine);
          itemLine += rawLineCount(item.raw);
        }
      } else if (token.type === 'blockMath') {
        token.line = line;
      }
      line += rawLineCount(token.raw);
    }
  }

  function render(text) {
    const tokens = markdown.lexer(text);
    injectSourceLines(tokens);
    return markdown.parser(tokens);
  }

  return { render };
})();

if (typeof module === 'object' && module.exports) module.exports = MarkdownEngine;
