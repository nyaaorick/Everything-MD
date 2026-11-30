#!/bin/bash

set -e
cd "$(dirname "$0")"

echo "检查 Firefox 扩展清单和源码…"
npx web-ext lint --source-dir Firefox --artifacts-dir Firefox/web-ext-artifacts

node tools/build-packages.mjs
