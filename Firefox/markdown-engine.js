const MarkdownEngine = (() => {
  const isNode = typeof module === 'object' && module.exports;
  const { Lexer, Marked, Renderer, Tokenizer } = isNode ? require('./lib/marked.min.js') : globalThis.marked;
  const katex = isNode ? require('./lib/katex/katex.min.js') : globalThis.katex;

  const inlineMathBoundary = /\\verb(?:\*|(?=[^*a-zA-Z]))(?<delimiter>[^\n])[^\n]*?\k<delimiter>|\\[^\n]|`+|[$\n]/g;
  const inlineMathOpener = /(?<!\$)\$(?!\$)/g;
  const priceBeforeOpener = /^(?:\d|\.\d).*[\p{Ps}\p{Pi}\p{Pd}*_~]$/u;
  const blockMathOpener = /^ {0,3}\$\$(?!\$)/;
  const blockMathStarts = /(?:^|(?<=\n)) {0,3}\$\$(?!\$)/g;
  const blockMathBoundary = /\\[^\n]|(\$\$[ \t]*(?=\n|$))|((?<=\n) {0,3}(?:\$\$(?!\$|[ \t]*(?=\n|$))|`{3,}(?=[^`\n]*(?:\n|$))|~{3,}))|\$+/g;
  const blockSources = new WeakMap();

  function codeSpanAt(src, index) {
    return Lexer.rules.inline.gfm.code.exec(src.slice(index))?.[0];
  }

  function* codeSpans(src) {
    if (!src.includes('`')) return;
    const delimiters = /\\[\\$`]|`+|\$+/g;
    let match;
    while ((match = delimiters.exec(src))) {
      if (match[0] === '$') {
        // 公式内部的反引号可能属于 KaTeX 的 \verb。
        const math = matchInlineMath(src, match.index);
        if (math) delimiters.lastIndex = match.index + math.raw.length;
      }
      if (match[0][0] !== '`') continue;
      const raw = codeSpanAt(src, match.index);
      if (!raw) continue;
      const end = match.index + raw.length;
      yield { start: match.index, end };
      delimiters.lastIndex = end;
    }
  }

  function readInlineMath(src, start) {
    if (src[start] !== '$' || /[\s$]/.test(src[start + 1] ?? '')) return;
    inlineMathBoundary.lastIndex = start + 1;
    let boundary;
    while ((boundary = inlineMathBoundary.exec(src))) {
      const delimiter = boundary[0][0];
      const index = boundary.index;
      // 转义字符和完整的 \verb 内容属于公式，成对的 Markdown 反引号由 marked 读取。
      if (delimiter === '\\') continue;
      if (delimiter === '`' && !codeSpanAt(src, index)) continue;
      if (delimiter !== '$' || index === start + 1 || /\s/.test(src[index - 1]) ||
          /[\d$]/.test(src[index + 1] ?? '')) return;
      return { type: 'inlineMath', raw: src.slice(start, index + 1), text: src.slice(start + 1, index) };
    }
  }

  function matchInlineMath(src, index = 0) {
    const token = readInlineMath(src, index);
    if (!token || !priceBeforeOpener.test(token.text)) return token;

    // 价格后的括号、引号或强调定界符可以引出另一段公式，例如 $5** ($x$)。
    const end = index + token.raw.length;
    if (end === src.length || /[\s\p{Pe}\p{Pf}.,:;!?*_~]/u.test(src[end])) return token;
    return readInlineMath(src, end - 1) ? undefined : token;
  }

  function tokenizeBlockMath(src) {
    const opening = blockMathOpener.exec(src);
    if (!opening) return;
    const start = opening[0].length;
    blockMathBoundary.lastIndex = start;
    let boundary;
    while ((boundary = blockMathBoundary.exec(src))) {
      // 未闭合的公式遇到下一段公式或代码围栏时结束查找。
      if (boundary[2]) return;
      if (!boundary[1]) continue;
      const text = src.slice(start, boundary.index).trim();
      if (text) return { type: 'blockMath', raw: src.slice(0, blockMathBoundary.lastIndex), text };
      return;
    }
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
          const token = matchInlineMath(src, index);
          if (!token) continue;
          masked += src.slice(end, index) + `$${'a'.repeat(token.raw.length - 2)}$`;
          end = index + token.raw.length;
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
        for (const { index } of rows.matchAll(blockMathStarts)) {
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
          return matchInlineMath(src);
        },
        renderer(token) {
          return renderMath(token, false);
        }
      },
      {
        name: 'blockMath',
        level: 'block',
        start(src) {
          if (!this.lexer.state.top || !src.includes('$$')) return;
          const source = blockSources.get(this.lexer);
          const paragraph = this.lexer.tokenizer.rules.block.paragraph.exec(source)?.[0];
          if (!paragraph) return;
          const spans = codeSpans(paragraph);
          let span = spans.next().value;
          for (const { index } of paragraph.matchAll(blockMathStarts)) {
            if (index === 0) continue;
            while (span && span.end <= index) span = spans.next().value;
            if (span && span.start <= index) continue;
            if (tokenizeBlockMath(source.slice(index))) return index - 1;
          }
        },
        tokenizer(src, tokens) {
          // marked 传给 start 的字符串省去了首字符，保留完整输入才能识别段首反引号。
          blockSources.set(this.lexer, src);
          const token = tokenizeBlockMath(src);
          const previous = tokens.at(-1);
          if (token && previous?.type === 'text' && previous.text.includes('`')) {
            // 列表项的文本逐行合并，块级扩展在合并前会遇到代码跨度中的公式。
            const prefix = previous.text + '\n';
            const paragraph = this.lexer.tokenizer.rules.block.paragraph.exec(prefix + src)?.[0] ?? '';
            for (const { start, end } of codeSpans(paragraph)) {
              if (start >= prefix.length) break;
              if (end > prefix.length) return;
            }
          }
          return token;
        },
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
