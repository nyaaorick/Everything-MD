const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class MemoryTable {
  #records = new Map();

  async get(id) {
    return structuredClone(this.#records.get(id));
  }

  async put(record) {
    this.#records.set(record.id, structuredClone(record));
    return record.id;
  }

  async update(id, changes) {
    const record = this.#records.get(id);
    if (!record) return 0;
    await this.put({ ...record, ...changes });
    return 1;
  }

  async toArray() {
    return Array.from(this.#records.values(), record => structuredClone(record));
  }

  filter(predicate) {
    return {
      delete: async () => {
        let count = 0;
        for (const [id, record] of this.#records) {
          if (predicate(structuredClone(record))) {
            this.#records.delete(id);
            count++;
          }
        }
        return count;
      }
    };
  }
}

class MemoryDexie {
  version() {
    return {
      stores: schema => {
        for (const name of Object.keys(schema)) this[name] = new MemoryTable();
      }
    };
  }

  async open() {
    return this;
  }

  // 只执行测试所需的事务回调。
  async transaction(_mode, ...tablesAndCallback) {
    const callback = tablesAndCallback.at(-1);
    return callback();
  }
}

const filename = path.join(__dirname, '../../Firefox/storage.js');
const storageScript = new vm.Script(fs.readFileSync(filename, 'utf8'), { filename });

function loadStorage() {
  const context = vm.createContext({ Dexie: MemoryDexie, Blob, Uint8Array, ArrayBuffer });
  storageScript.runInContext(context);
  return vm.runInContext('Storage', context);
}

module.exports = { loadStorage };
