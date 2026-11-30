# 本地依赖版本

以下文件来自对应版本的 npm 发行包。扩展安装包包含许可证原文。

| 库 | 版本与上游发行 | npm 包内路径 | 扩展内路径（相对 `lib/`） | 许可证 |
| --- | --- | --- | --- | --- |
| marked | [18.3.0](https://github.com/markedjs/marked/releases/tag/v18.3.0) | `lib/marked.umd.js` | `marked.min.js` | [MIT](licenses/marked.txt) |
| KaTeX | [0.19.1](https://github.com/KaTeX/KaTeX/releases/tag/v0.19.1) | `dist/katex.min.js`、`dist/katex.min.css`、`dist/contrib/auto-render.min.js`、`dist/fonts/` | `katex/` 下的同名文件与字体目录 | [MIT（脚本与样式）](licenses/katex.txt)、[OFL-1.1（字体）](licenses/katex-fonts.txt) |
| Dexie | [4.4.7](https://github.com/dexie/Dexie.js/releases/tag/v4.4.7) | `dist/dexie.min.js` | `dexie.min.js` | [Apache-2.0](licenses/dexie.txt)、[NOTICE](licenses/dexie-NOTICE.txt) |

更新时用 `npm pack marked@18.3.0 katex@0.19.1 dexie@4.4.7` 获取对应版本的发布文件。
KaTeX 的脚本、样式和字体应取自同一个发行包，字体目录须与 `katex.min.css` 同级。
