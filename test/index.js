const { readdirSync } = require('node:fs');
const { resolve } = require('node:path');

// 仅在 Node.js 以 test/ 为入口时载入同目录的测试。
if (require.main === module && resolve(process.argv[1]) === __dirname) {
  for (const filename of readdirSync(__dirname).sort()) {
    if (filename.endsWith('.test.js')) require(`./${filename}`);
  }
}
