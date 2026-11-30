const MarkdownEngine = (() => {
  const isNode = typeof module === 'object' && module.exports;
  const { Lexer, Marked, Renderer, Tokenizer } = isNode ? require('./lib/marked.min.js') : globalThis.marked;
  const katex = isNode ? require('./lib/katex/katex.min.js') : globalThis.katex;

  const inlineBoundary = /\\[^\n]|`+|\$+|!?\[|[<\]]/g;
  const mathBoundary = /\\verb(?:\*|(?=[^*a-zA-Z]))(?<delimiter>[^\n])[^\n]*?\k<delimiter>|\\[^\n]|`+|\$+|!?\[|[<\]\n]/g;

  function linkAt(src, tokenizer, links) {
    const token = tokenizer.link(src) || tokenizer.reflink(src, links);
    if (token?.type === 'link' || token?.type === 'image') return token;
  }

  function linkLabelMatch(src, { link, reflink, nolink }) {
    return link.exec(src) || reflink.exec(src) || nolink.exec(src);
  }

  function markupAt(src, index, tokenizer, links, labels, labelPairs) {
    const suffix = src.slice(index);
    const rules = tokenizer.rules.inline;
    if (src[index] === '`') return rules.code.exec(suffix)?.[0];
    if (src[index] === '<') return (rules.tag.exec(suffix) || rules.autolink.exec(suffix))?.[0];
    if (labels?.has(index)) return labels.get(index).raw;
    const label = labels && recoverLinkLabel(suffix, tokenizer, links);
    if (label) labels.set(index, label);
    const markup = label || linkAt(suffix, tokenizer, links);
    if (labelPairs && markup?.raw.includes('|')) {
      const text = label?.text ?? linkLabelMatch(markup.raw, rules)?.[1];
      if (text?.includes('$') && text.includes('|')) {
        const start = index + (src[index] === '!' ? 2 : 1);
        const pairs = label?.pairs ?? pairInlineMath(text, tokenizer, links);
        for (const [open, close] of pairs) labelPairs.set(start + open, start + close);
      }
    }
    return markup?.raw;
  }

  function findInlineMathEnd(src, start, scan, readMarkup, inLabel) {
    if (src[start + 1] === '$') return;
    scan.lastIndex = start + 1;
    let escapedStart;
    let bracketDepth = 0;
    let codeEnd = 0;
    let boundary;
    while ((boundary = scan.exec(src))) {
      const [raw] = boundary;
      // 完整的 \verb 和转义字符都属于公式正文。
      if (raw === '\\$') escapedStart ??= boundary.index + 1;
      if (raw[0] === '\\') continue;
      if (raw[0] === '$') {
        if (raw.length === 1 && boundary.index >= codeEnd) {
          return { end: boundary.index, escapedStart, crossesCode: codeEnd > 0 };
        }
        return;
      }
      if (raw === '\n') return;
      if (raw[0] === '`') {
        // 公式可以包含成对反引号，但结束符不能落在独立代码跨度内。
        if (boundary.index >= codeEnd) {
          const code = readMarkup(boundary.index);
          if (code) codeEnd = boundary.index + code.length;
        }
        continue;
      }
      if (raw === ']') {
        if (inLabel && bracketDepth === 0) return;
        if (inLabel) bracketDepth--;
        continue;
      }
      const markup = readMarkup(boundary.index);
      if (markup) {
        if (/[$\n]/.test(markup)) return;
        scan.lastIndex = boundary.index + markup.length;
      } else if (inLabel && raw.endsWith('[')) {
        bracketDepth++;
      }
    }
  }

  function pairInlineMath(src, tokenizer, links, { labels, inLabel, labelPairs } = {}) {
    const candidates = [];
    const inlineScan = new RegExp(inlineBoundary);
    const mathScan = new RegExp(mathBoundary);
    const readMarkup = index => markupAt(src, index, tokenizer, links, labels, labelPairs);
    let labelDepth = inLabel ? 1 : 0;
    let boundary;
    while ((boundary = inlineScan.exec(src))) {
      const [raw] = boundary;
      const index = boundary.index;
      const escaped = raw === '\\$';
      if (raw === '$' || escaped) {
        const start = escaped ? index + 1 : index;
        const match = findInlineMathEnd(src, start, mathScan, readMarkup, inLabel);
        if (match) {
          const { end, escapedStart, crossesCode } = match;
          candidates.push({ start, end, escaped, crossesCode });
          // 扫描跨过的转义符也可能开启字面示例，共用同一个结束符。
          if (!escaped && escapedStart !== undefined) {
            candidates.push({ start: escapedStart, end, escaped: true });
          }
          inlineScan.lastIndex = end;
        }
      } else if (raw === ']') {
        if (labelDepth === 1) break;
        if (labelDepth) labelDepth--;
      } else if (raw[0] !== '\\' && raw[0] !== '$') {
        const markup = readMarkup(index);
        if (markup) inlineScan.lastIndex = index + markup.length;
        else if (labelDepth && raw.endsWith('[')) labelDepth++;
      }
    }

    // 为公式和转义示例各自保留结束符。配对数相同时优先保留公式，
    // 例如没有独立结束符的 \$x。公式$y$ 仍可渲染 y。
    const plans = Array(candidates.length + 1);
    for (let index = candidates.length - 1; index >= 0; index--) {
      const candidate = candidates[index];
      const skip = plans[index + 1];
      let after = index + 1;
      while (candidates[after]?.start <= candidate.end) after++;
      const next = plans[after];
      const count = 1 + (next?.count ?? 0);
      const formulas = (candidate.escaped ? 0 : 1) + (next?.formulas ?? 0);
      // 共用一个美元符时，保留紧贴定界符的公式和前面的独立代码。
      const keepCode = candidate.crossesCode && skip?.start === candidate.end
        && /\s/.test(src[candidate.end - 1]) && /\S/.test(src[skip.start + 1]) && /\S/.test(src[skip.end - 1]);
      const prefer = !skip || count > skip.count
        || (count === skip.count && (formulas > skip.formulas || (formulas === skip.formulas && !keepCode)));
      plans[index] = prefer ? { ...candidate, count, formulas, next } : skip;
    }
    const pairs = new Map();
    for (let pair = plans[0]; pair; pair = pair.next) {
      if (!pair.escaped) pairs.set(pair.start, pair.end);
    }
    return pairs;
  }

  function maskInlineMath(src, pairs, labels) {
    if (!pairs?.size && !labels?.size) return src;
    const spans = Array.from(pairs, ([start, end]) => [start, `$${'a'.repeat(end - start - 1)}$`]);
    for (const [start, label] of labels ?? []) {
      if (label) spans.push([start, label.prefix]);
    }
    spans.sort(([left], [right]) => left - right);

    let masked = '';
    let offset = 0;
    for (const [start, replacement] of spans) {
      masked += src.slice(offset, start) + replacement;
      offset = start + replacement.length;
    }
    return masked + src.slice(offset);
  }

  function recoverLinkLabel(src, tokenizer, links) {
    if (!src.includes('$')) return;

    const labelStart = src[0] === '!' ? 2 : 1;
    const tail = src.slice(labelStart);
    // 跳过转义和完整的公式范围，按方括号层级找到当前标签的边界。
    const pairs = pairInlineMath(tail, tokenizer, links, { inLabel: true });
    const affectsLabel = [...pairs].some(([start, end]) => /[\[\]`]/.test(tail.slice(start, end)));
    if (!affectsLabel) return;
    const masked = src.slice(0, labelStart) + maskInlineMath(tail, pairs);
    const match = linkLabelMatch(masked, tokenizer.rules.inline);
    if (!match) return;

    // 只遮罩标签，链接目标、标题和引用名仍由 marked 在原文中识别。
    const labelEnd = labelStart + match[1].length;
    const prefix = masked.slice(0, labelEnd);
    if (prefix === src.slice(0, labelEnd)) return;
    const token = linkAt(prefix + src.slice(labelEnd), tokenizer, links);
    if (token) return { raw: src.slice(0, token.raw.length), prefix, text: src.slice(labelStart, labelEnd), pairs };
  }

  function restoreLabelMath(src, { text, pairs }) {
    if (src.length === text.length) return src;

    // marked 递归分词前会去掉方括号的转义符。沿原文位置对齐，
    // 只补回公式里的反斜杠，标签其余部分仍使用 marked 的结果。
    let restored = '';
    let originalOffset = 0;
    let offset = 0;
    for (const [start, end] of pairs) {
      for (; originalOffset <= end; originalOffset++) {
        const char = text[originalOffset];
        if (char === src[offset]) restored += src[offset++];
        else if (originalOffset >= start) restored += char;
      }
    }
    return restored + src.slice(offset);
  }

  class MarkdownTokenizer extends Tokenizer {
    table(src) {
      const { block, other } = this.rules;
      const header = other.tableHeader.exec(src);
      if (!header || !other.tableDelimiter.test(header[2])) return;
      const raw = block.table.exec(src)?.[0];
      if (!raw || !raw.includes('$')) return super.table(src);

      // 分列时保护公式中的竖线，随后把单元格原文交给行内 tokenizer。
      let pipe = '\uE000\uE001';
      while (raw.includes(pipe)) pipe = `\uE000${pipe}`;
      const { boundaryTokenizer, inlineQueue, tokens } = this.lexer;
      const masked = raw.split('\n').map(line => {
        if (!line.includes('|') || !line.includes('$')) return line;
        const labelPairs = new Map();
        const pairs = pairInlineMath(line, boundaryTokenizer, tokens.links, { labels: new Map(), labelPairs });
        const spans = [...pairs, ...labelPairs].sort(([left], [right]) => left - right);
        let row = '';
        let offset = 0;
        for (const [start, end] of spans) {
          if (start < offset) continue;
          row += line.slice(offset, start) + line.slice(start, end + 1).replaceAll('|', pipe);
          offset = end + 1;
        }
        return row + line.slice(offset);
      }).join('\n');
      if (masked === raw) return super.table(src);

      const firstCell = inlineQueue.length;
      const token = super.table(masked);
      if (token) {
        token.raw = token.raw.replaceAll(pipe, '|');
        for (const row of [token.header, ...token.rows]) {
          for (const cell of row) cell.text = cell.text.replaceAll(pipe, '|');
        }
        for (let index = firstCell; index < inlineQueue.length; index++) {
          inlineQueue[index].src = inlineQueue[index].src.replaceAll(pipe, '|');
        }
      }
      return token;
    }

    link(src) {
      return this.tokenizeWithLabel(src, super.link);
    }

    reflink(src, links) {
      return this.tokenizeWithLabel(src, super.reflink, links);
    }

    tokenizeWithLabel(src, tokenize, links) {
      const context = this.lexer.inlineMath;
      if (!context.labels || (src[0] !== '[' && src[0] !== '!')) return tokenize.call(this, src, links);

      try {
        return tokenize.call(this, src, links);
      } finally {
        context.label = undefined;
      }
    }
  }

  class MarkdownLexer extends Lexer {
    constructor(options) {
      super({ ...options, tokenizer: new MarkdownTokenizer() });
      const rules = this.tokenizer.rules;
      this.boundaryTokenizer = new Tokenizer(this.options);
      this.boundaryTokenizer.rules = rules;
      // 只探测链接和图片的外边界，正文由实际分词时递归解析。
      this.boundaryTokenizer.lexer = { state: {}, inlineTokens: () => [] };

      const punctuationOutsideCode = rules.inline.anyPunctuationOutsideCode;
      const labelRules = Object.fromEntries(['link', 'reflink', 'nolink'].map(name => [
        name, {
          exec: src => this.matchLinkLabel(src, rules.inline[name]),
          test: src => rules.inline[name].test(src)
        }
      ]));
      this.tokenizer.rules = {
        ...rules,
        inline: {
          ...rules.inline,
          ...labelRules,
          // 在 marked 扫描反引号前保护公式，避免 \verb 内的反引号与后续代码配对。
          anyPunctuationOutsideCode: {
            [Symbol.replace]: (src, replace) => {
              const { pairs, labels } = this.inlineMath;
              return maskInlineMath(src, pairs, labels).replace(punctuationOutsideCode, replace);
            }
          }
        }
      };
    }

    inlineTokens(src, tokens) {
      // 强调、链接和图片正文递归分词时，各自使用本次调用的原文位置。
      const previous = this.inlineMath;
      if (previous?.label) src = restoreLabelMath(src, previous.label);
      const labels = src.includes('$') ? new Map() : null;
      const pairs = labels && pairInlineMath(src, this.boundaryTokenizer, this.tokens.links, { labels });
      this.inlineMath = { length: src.length, pairs, labels };
      try {
        return super.inlineTokens(src, tokens);
      } finally {
        this.inlineMath = previous;
      }
    }

    matchLinkLabel(src, rule) {
      const context = this.inlineMath;
      const { length, labels } = context;
      const label = labels?.get(length - src.length);
      if (!label) {
        const match = rule.exec(src);
        const text = match?.[1];
        if (text?.includes('$') && /\\[\[\]]/.test(text)) {
          const pairs = pairInlineMath(text, this.boundaryTokenizer, this.tokens.links);
          context.label = { text, pairs };
        }
        return match;
      }

      const match = rule.exec(label.prefix + src.slice(label.prefix.length));
      if (match) {
        // 分词仍使用原始长度和标签正文，图片替代文本因此保留完整公式。
        const labelStart = src[0] === '!' ? 2 : 1;
        match[0] = src.slice(0, match[0].length);
        match[1] = src.slice(labelStart, labelStart + match[1].length);
        context.label = label;
      }
      return match;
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
