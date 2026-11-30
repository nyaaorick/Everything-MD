const MarkdownEngine = (() => {
  const isNode = typeof module === 'object' && module.exports;
  const { Lexer, Marked, Renderer, Tokenizer } = isNode ? require('./lib/marked.min.js') : globalThis.marked;
  const katex = isNode ? require('./lib/katex/katex.min.js') : globalThis.katex;

  const inlineBoundary = /\\[^\n]|`+|\$+|!?\[|</g;
  const mathBoundary = /\\verb(?:\*|(?=[^*a-zA-Z]))(?<delimiter>[^\n])[^\n]*?\k<delimiter>|\\[^\n]|`+|\$+|!?\[|[<\n]/g;

  function markupAt(src, index, tokenizer, links) {
    const suffix = src.slice(index);
    const rules = tokenizer.rules.inline;
    if (src[index] === '`') return rules.code.exec(suffix)?.[0];
    if (src[index] === '<') return (rules.tag.exec(suffix) || rules.autolink.exec(suffix))?.[0];
    const token = tokenizer.link(suffix) || tokenizer.reflink(suffix, links);
    if (token?.type === 'link' || token?.type === 'image') return token.raw;
  }

  function findInlineMathEnd(src, start, tokenizer, links) {
    if (src[start + 1] === '$') return -1;
    mathBoundary.lastIndex = start + 1;
    let boundary;
    while ((boundary = mathBoundary.exec(src))) {
      const [raw] = boundary;
      // 完整的 \verb 和转义字符都属于公式正文。
      if (raw[0] === '\\') continue;
      if (raw[0] === '$') return raw.length === 1 ? boundary.index : -1;
      if (raw === '\n') return -1;
      const markup = markupAt(src, boundary.index, tokenizer, links);
      if (!markup) continue;
      if (raw[0] === '`' || /[$\n]/.test(markup)) return -1;
      mathBoundary.lastIndex = boundary.index + markup.length;
    }
    return -1;
  }

  function pairInlineMath(src, tokenizer, links) {
    const candidates = [];
    inlineBoundary.lastIndex = 0;
    let boundary;
    while ((boundary = inlineBoundary.exec(src))) {
      const [raw] = boundary;
      const index = boundary.index;
      const escaped = raw === '\\$';
      if (raw === '$' || escaped) {
        const start = escaped ? index + 1 : index;
        const end = findInlineMathEnd(src, start, tokenizer, links);
        if (end !== -1) {
          candidates.push({ start, end, escaped });
          inlineBoundary.lastIndex = end;
        }
      } else if (raw[0] !== '\\' && raw[0] !== '$') {
        const markup = markupAt(src, index, tokenizer, links);
        if (markup) inlineBoundary.lastIndex = index + markup.length;
      }
    }

    // 为相邻候选保留尽可能多的完整公式。同样多时先保留左侧，
    // 包括把 \$x$ 的结束符留给字面示例。
    const plans = Array(candidates.length + 2);
    for (let index = candidates.length - 1; index >= 0; index--) {
      const candidate = candidates[index];
      const skip = plans[index + 1];
      const next = candidates[index + 1]?.start === candidate.end ? plans[index + 2] : skip;
      const count = (candidate.escaped ? 0 : 1) + (next?.count ?? 0);
      plans[index] = count >= (skip?.count ?? 0) ? { ...candidate, count, next } : skip;
    }
    const pairs = new Map();
    for (let pair = plans[0]; pair; pair = pair.next) {
      if (!pair.escaped) pairs.set(pair.start, pair.end);
    }
    return pairs;
  }

  class MarkdownLexer extends Lexer {
    constructor(options) {
      super({ ...options });
      const rules = this.tokenizer.rules;
      this.boundaryTokenizer = new Tokenizer(this.options);
      this.boundaryTokenizer.rules = rules;
      // 只探测链接和图片的外边界，正文由实际分词时递归解析。
      this.boundaryTokenizer.lexer = { state: {}, inlineTokens: () => [] };

      const punctuationOutsideCode = rules.inline.anyPunctuationOutsideCode;
      this.tokenizer.rules = {
        ...rules,
        inline: {
          ...rules.inline,
          // 在 marked 扫描反引号前保护公式，避免 \verb 内的反引号与后续代码配对。
          anyPunctuationOutsideCode: {
            [Symbol.replace]: (src, replace) => this.maskInlineMath(src).replace(punctuationOutsideCode, replace)
          }
        }
      };
    }

    inlineTokens(src, tokens) {
      // 强调、链接和图片正文递归分词时，各自使用本次调用的原文位置。
      const previous = this.inlineMath;
      const pairs = src.includes('$') ? pairInlineMath(src, this.boundaryTokenizer, this.tokens.links) : null;
      this.inlineMath = { length: src.length, pairs };
      try {
        return super.inlineTokens(src, tokens);
      } finally {
        this.inlineMath = previous;
      }
    }

    maskInlineMath(src) {
      if (!this.inlineMath.pairs?.size) return src;
      let masked = '';
      let offset = 0;
      for (const [start, end] of this.inlineMath.pairs) {
        masked += src.slice(offset, start) + `$${'a'.repeat(end - start - 1)}$`;
        offset = end + 1;
      }
      return masked + src.slice(offset);
    }
  }

  const markdown = new Marked({
    gfm: true,
    breaks: false,
    renderer: {
      paragraph({ tokens }) {
        const content = tokens.filter(token => token.type !== 'text' || token.text.trim());
        const marker = content[0]?.type === 'html' && content[0].raw === '' ? 1 : 0;
        // 保留仅含行内公式的独立段落的预览结构。
        if (content.length === marker + 1 && content[marker].type === 'inlineMath') {
          return `${this.parser.parseInline(content)}\n`;
        }
        return false;
      },
      image(token) {
        // 图片属性继续由 marked 转义，公式使用原始定界符和正文。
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
        if (this.lexer.inlineMath.pairs?.size) return src.indexOf('$');
      },
      tokenizer(src) {
        if (src[0] !== '$' || this.lexer.state.inRawBlock) return;
        const { length, pairs } = this.lexer.inlineMath;
        const start = length - src.length;
        const end = pairs?.get(start);
        if (end === undefined) return;
        const size = end - start;
        return { type: 'inlineMath', raw: src.slice(0, size + 1), text: src.slice(1, size) };
      },
      renderer(token) {
        try {
          return katex.renderToString(token.text.trim(), {
            displayMode: false,
            throwOnError: false,
            output: 'htmlAndMathml',
          });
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
      } catch {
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
