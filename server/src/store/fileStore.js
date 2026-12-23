'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomId } = require('../util');

class FileStore {
  constructor(dataDir, options) {
    const opts = options || {};
    this.dataDir = dataDir;
    this.serializer = opts.serializer || JSON;
    this.fsync = opts.fsync !== false;
    this._writeQueues = new Map();
    this._cache = new Map();
  }

  fileFor(name) {
    if (!/^[A-Za-z0-9_.-]+$/.test(name)) throw new Error('非法的集合名: ' + name);
    return path.join(this.dataDir, name + '.json');
  }

  init() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    return this;
  }

  read(name) {
    if (this._cache.has(name)) return this._cache.get(name);
    const file = this.fileFor(name);
    let data;
    try {
      const raw = fs.readFileSync(file, 'utf8');
      data = raw.trim() ? this.serializer.parse(raw) : [];
    } catch (err) {
      if (err.code === 'ENOENT') data = [];
      else throw err;
    }
    if (!Array.isArray(data)) data = [];
    this._cache.set(name, data);
    return data;
  }

  write(name, data) {
    const file = this.fileFor(name);
    const tmp = file + '.' + randomId(6) + '.tmp';
    const payload = this.serializer.stringify(data, null, 2);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, payload, 'utf8');
    if (this.fsync) {
      let fd;
      try {
        fd = fs.openSync(tmp, 'r+');
        fs.fsyncSync(fd);
      } catch (_) {
        // fsync 在部分平台（如 Windows）不可用；原子性由 rename 保证，忽略即可
      } finally {
        if (fd != null) { try { fs.closeSync(fd); } catch (_) {} }
      }
    }
    fs.renameSync(tmp, file);
    this._cache.set(name, data);
    return data;
  }

  async writeAsync(name, data) {
    const prev = this._writeQueues.get(name) || Promise.resolve();
    const next = prev.then(() => this.write(name, data));
    this._writeQueues.set(name, next.catch(() => {}));
    return next;
  }

  mutate(name, mutator) {
    const data = this.read(name).slice();
    const result = mutator(data);
    this.write(name, data);
    return result;
  }

  append(name, record) {
    return this.mutate(name, data => { data.push(record); return record; });
  }

  remove(name, predicate) {
    let removed = 0;
    this.mutate(name, data => {
      for (let i = data.length - 1; i >= 0; i--) {
        if (predicate(data[i])) { data.splice(i, 1); removed++; }
      }
      return removed;
    });
    return removed;
  }

  clearCache(name) {
    if (name) this._cache.delete(name);
    else this._cache.clear();
  }

  exists(name) { return fs.existsSync(this.fileFor(name)); }

  stats(name) {
    try { return fs.statSync(this.fileFor(name)); } catch (_) { return null; }
  }
}

module.exports = { FileStore };
