# Development Guide

Module interfaces, working principles, and project context for contributors.


## Workflow & Development Principles
- **Fail Fast**: Validate inputs and state early. Throw descriptive errors immediately upon invalid conditions.
- **Minimal Surface**: Write only necessary code and tests. Prefer a single, comprehensive integration test over redundant unit tests.
- **Reuse First**: Leverage existing internal APIs, built-in libraries, and ecosystem patterns (e.g., CodeMirror 6 components) before introducing net-new abstractions.
- **Direct Execution**: Output exact code changes or direct answers. Omit preamble, pleasantries, conversational fillers, and unsolicited caveats.

## Current Tasks


## Completed Tasks
- [x] Implement resizable split-pane layout with draggable divider for live Markdown editing and preview (replacing the split button).
- [x] Defined core requirements for converting unstructured formats (PDF, PPTX, PNG) to Markdown.
- [x] Researched Copyfish OCR integration and browser-based WebGPU/WASM constraints.
- [x] Established Git reset and workspace clean procedures.

## Consolidated Context
- **Target Platform**: Firefox WebExtension (macOS, requiring `about:config` WebGPU flags).
- **Core Stack**: JavaScript, WebGPU, WebLLM, CodeMirror 6, Cache API (for local model injection).
- **Design Pattern**: Client-side local execution, zero external CLI/Python dependencies for the browser extension workflow.

## 本地依赖

预览使用 marked 18.3.0 和 KaTeX 0.19.1，存储使用 Dexie 4.4.7。发行来源、文件路径和许可证见 [Firefox/lib/VERSIONS.md](../Firefox/lib/VERSIONS.md)。

## 模块接口

`manager.html` 先载入本地库，再载入 `storage.js` 和 `markdown-engine.js`，最后载入 `app.js`。
`Storage` 定义在 `Firefox/storage.js`，`MarkdownEngine` 定义在 `Firefox/markdown-engine.js`，其余模块定义在 `Firefox/app.js`。

### MarkdownEngine

`MarkdownEngine.render(text)` 使用随扩展提供的 marked 和 KaTeX，返回带公式和 `data-line` 标记的 HTML 字符串。
Node 测试直接加载这个入口，并将结果与主干管理器的 HTML 基线逐字节对照。

单美元符公式由 marked 的行内 tokenizer 识别并交给 KaTeX。强调和 tokenizer 共用同一份行内原文位置。
`` \text{`x`} `` 中成对的反引号和 `\verb` 内的反引号、美元符保留在 TeX 注解中，公式外的强调与代码跨度各自成节点。
行内代码和围栏代码中的美元符按字面显示。转义示例在预览中保留自己的结束符，相邻的 `\$x$` 和 `\$y$` 完整显示为 `$x$` 和 `$y$`。
GFM 表格分列时保护单元格公式中的 `|` 和 `\|`，再把原文交给行内 tokenizer。
图片标签按原文区分内部成对方括号和转义，并保护公式中的反引号与完整的 `\verb` 范围。外层标签、图片目标和标题由 marked 识别。
标签中的 `[a]` 和公式原文一并保留在 `alt` 中，包括 `\verb` 内的反引号、美元符、未转义的 `]` 和方括号前的反斜杠。
公式外的转义由 marked 处理，图片标签中的公式保留为字面文本，后接的正文和代码跨度各自解析。
双美元符沿用块级公式占位与换行计数，基线中的多行公式和后续段落分别保留 `data-line="7"` 和 `data-line="12"`。

### Storage
- `db`（Dexie 数据库实例，数据库名称为 `EverythingMD_DB`）
- `init()`
- `generateId(prefix)`
- `getFolders()`, `createFolder(name, parentId)`, `renameFolder(id, newName)`, `deleteFolder(id)`
- `getDocMeta()`, `getDocContent(id)`, `createDoc(title, content, folderId)`, `updateDocContent(id, content)`, `updateDocMeta(id, changes)`, `deleteDoc(id)`, `toggleBookmark(id)`
- `getHighlights(docId)`, `addHighlight(docId, highlight)`, `removeHighlight(docId, highlightId)`
- `searchDocs(query)`
- `saveAsset(blobData, filenameOrExt)`, `getAsset(assetPathOrId)`, `isLocalAssetRef(ref)`, `normalizeAssetPath(ref)`

存储测试通过 `test/support/memory-dexie.js` 的 `loadStorage()` 在独立的 Node.js VM 中载入生产脚本。
可通过返回的 `Storage.db` 写入测试数据，再调用 `Storage.init()`。内存替身只实现测试用到的 Dexie 操作，
`transaction()` 执行回调，事务回滚和并发由浏览器中的 Dexie 负责。

在仓库根目录运行 `node --test`，由 Node.js 默认发现 `test/` 下的测试。

在装有 Firefox 的环境运行 `EM_TEST_FIREFOX=1 node --test test/vendor-upgrade.test.js`，可验证真实 IndexedDB 中的旧数据。
测试从 Git 历史提取升级前的扩展，在临时 Firefox 配置中写入资料，再原地加载当前版本并核对读取结果。
如果 Firefox 不在 macOS 默认安装位置或 `PATH` 中，可用 `FIREFOX_BIN` 指定可执行文件。

### FolderTree
- `init(onSelectDoc)`
- `render()`
- `setActiveDoc(docId)`

### Editor
- `init(options)`
- `setContent(content)`
- `getContent()`
- `insertFormat(prefix, suffix, defaultText)`
- `insertText(text)`
- `getHeadings()`
- `setWordWrap(enabled)`
- `focus()`
- `getView()`
- `updateLineNumbers(enabled)`
- `setSelection(anchor, head)`

### Search
- `init(onSelectDoc)`
- `hideResults()`

### Highlight
- `init(onHighlightChangedCallback)`
- `setActiveDoc(docId)`
- `applyHighlightsToDOM(container)`
- `hideBubble()`

### Manager

打开或编辑笔记时，Manager 调用 `MarkdownEngine.render(text)`，通过 `DOMParser` 将 HTML 放入预览，并负责高亮、图片和滚动同步。

- `init()`
- `loadDocument(docId)`
- `renderActiveDoc()`
