# tools/

Release and maintenance automation. The ordered procedure that ties these
together is [`.claude/skills/release/SKILL.md`](../.claude/skills/release/SKILL.md).

| Path | What |
|------|------|
| `render-svg.mjs` | Rasterise an SVG to PNG with headless Firefox. `node tools/render-svg.mjs <in.svg> <out.png> [scale]` |
| `screenshots/capture.mjs` | Drive the real manager UI in headless Firefox (Marionette) and write the three `docs/screenshot*.png` |
| `screenshots/lib-marionette.mjs` | Zero-dependency Marionette client used by `capture.mjs` |
| `amo/metadata.mjs` | PATCH the AMO listing text (summary, description, tags, categories) from `amo/listing.json` |
| `amo/finish-listing.mjs` | Upload screenshots + captions, and a source tarball (`AMO_SOURCE=…`) |
| `amo/lib.mjs` | AMO JWT auth + rate-limit-aware fetch |
| `amo/listing.json` | Single source of truth for the listing copy |

No secrets live here — AMO credentials come from `AMO_ISSUER` / `AMO_SECRET` in
the environment.

## 本地打包

在仓库根目录运行 `./build.sh`。脚本先用 `web-ext lint` 检查 `Firefox/`，再运行 `node tools/build-packages.mjs`，从 `Firefox/` 生成 Firefox 和 Chrome 的扩展目录与 ZIP。

ZIP 文件名中的版本号取自 `Firefox/manifest.json`。以下是 `1.5` 的产物路径。

| 浏览器 | 可直接加载的目录 | ZIP 文件 |
|---|---|---|
| Firefox | `dist/firefox/` | `Firefox/web-ext-artifacts/everything_markdown-1.5.zip` |
| Chrome | `dist/chrome/` | `dist/everything_markdown-chrome-1.5.zip` |
