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
marked 的行内 tokenizer 在同一行配对 `$…$`。定界符须紧邻公式正文。紧接金额的美元符保留为起始符，金额可以带正负号或省略小数的整数部分。两笔金额的后一笔即使写成 `$ 10`，也保留其起始符。
行内 tokenizer 和强调遮罩共用配对结果，优先保留能各自闭合的公式。当两个候选公式争用同一个美元符、两种配法保留的公式数量相同，且左侧候选以金额开头时，共用的美元符留给右侧公式。
`It costs $5USD ($x$).` 和 `价格$5起，公式$x$` 保留价格原文，`It **costs $5**($x$).` 保留加粗的价格，`价格$5、$.50` 保留两笔价格。
`公式$2 x$和$x$` 保留两条公式及中间的“和”。`$2(3+4)$`、`$2+2$` 和 `$2!$` 也可各自闭合。
代码和转义美元符按 Markdown 处理。在可闭合的公式数量相同时，`\$x$` 这类转义示例保留字面的结束符，因此 `转义 \$x$。公式$y$` 仅渲染 `y`。图片替代文本保留公式原文，KaTeX `\verb` 内的反引号和美元符属于公式正文。

双美元符 `$$…$$` 继续使用占位符，源行号计入占位符替换掉的换行。
Node 测试直接加载这个入口，对照 P16 的预览 HTML 基线，并检查行内公式的结构和 KaTeX 的 TeX 注解。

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
