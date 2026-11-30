const MarkdownEngine = (() => {
  const isNode = typeof module === 'object' && module.exports;
  const { Marked, Renderer } = isNode ? require('./lib/marked.min.js') : globalThis.marked;
  const katex = isNode ? require('./lib/katex/katex.min.js') : globalThis.katex;

  // 行内定界符须贴着公式，结束符后不能紧跟数字。反引号交给 marked 处理。
  const inlineMathPattern = /\$(?!\s)((?:\\[^\n]|[^\\$\n`])+)(?<!\s)\$(?![\d$])/;
  const inlineMath = new RegExp(`^${inlineMathPattern.source}`);
  const inlineMathMask = new RegExp(`(?<!\\$)${inlineMathPattern.source}`, 'g');
  const blockMath = /^ {0,3}\$\$(?:[ \t]*\n([\s\S]*?\n) {0,3}|((?:\\[^\n]|[^\\$\n])+?))\$\$[ \t]*(?=\n|$)/;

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
        return src.replace(inlineMathMask, raw => `$${'a'.repeat(raw.length - 2)}$`);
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
          const match = inlineMath.exec(src);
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
        tokenizer(src) {
          const match = blockMath.exec(src);
          if (!match) return;
          const raw = match[0];
          const text = (match[1] ?? match[2]).trim();
          if (text) return { type: 'blockMath', raw, text };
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
