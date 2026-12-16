'use strict';

const { randomId, now, deepClone } = require('../util');
const { NotFoundError, ConflictError } = require('../errors');

class Collection {
  constructor(store, name, options) {
    const opts = options || {};
    this.store = store;
    this.name = name;
    this.idField = opts.idField || 'id';
    this.timestamps = opts.timestamps !== false;
    this.uniqueFields = opts.uniqueFields || [];
  }

  all() { return this.store.read(this.name); }

  find(predicate) { return this.all().filter(toPredicate(predicate)); }

  findOne(predicate) { return this.all().find(toPredicate(predicate)) || null; }

  findById(id) { return this.findOne(r => r[this.idField] === id); }

  requireById(id) {
    const record = this.findById(id);
    if (!record) throw new NotFoundError(this.name + ' 记录不存在');
    return record;
  }

  insert(input) {
    const record = deepClone(input || {});
    if (!record[this.idField]) record[this.idField] = randomId(16);
    if (this.timestamps) {
      const t = now();
      record.createdAt = record.createdAt || t;
      record.updatedAt = t;
    }
    this.checkUnique(record);
    this.store.append(this.name, record);
    return deepClone(record);
  }

  insertMany(inputs) {
    const created = [];
    this.store.mutate(this.name, data => {
      (inputs || []).forEach(input => {
        const record = deepClone(input || {});
        if (!record[this.idField]) record[this.idField] = randomId(16);
        if (this.timestamps) {
          const t = now();
          record.createdAt = record.createdAt || t;
          record.updatedAt = t;
        }
        this.checkUnique(record, data);
        data.push(record);
        created.push(deepClone(record));
      });
      return created;
    });
    return created;
  }

  update(id, patch) {
    let updated = null;
    this.store.mutate(this.name, data => {
      const idx = data.findIndex(r => r[this.idField] === id);
      if (idx < 0) throw new NotFoundError(this.name + ' 记录不存在');
      const next = Object.assign({}, data[idx], deepClone(patch || {}));
      next[this.idField] = id;
      if (this.timestamps) next.updatedAt = now();
      this.checkUnique(next, data, id);
      data[idx] = next;
      updated = deepClone(next);
      return updated;
    });
    return updated;
  }

  upsert(match, input) {
    const existing = this.findOne(match);
    if (existing) return this.update(existing[this.idField], input);
    return this.insert(Object.assign({}, input, match));
  }

  delete(id) {
    return this.store.remove(this.name, r => r[this.idField] === id);
  }

  deleteWhere(predicate) { return this.store.remove(this.name, predicate); }

  count(predicate) { return this.all().filter(predicate || (() => true)).length; }

  paginate(predicate, page, limit) {
    const all = this.all().filter(predicate || (() => true));
    const total = all.length;
    const offset = (page - 1) * limit;
    return { items: all.slice(offset, offset + limit).map(deepClone), total };
  }

  checkUnique(record, data, excludeId) {
    const pool = data || this.all();
    for (const field of this.uniqueFields) {
      if (record[field] == null) continue;
      const exists = pool.some(r => r[this.idField] !== excludeId && r[field] === record[field]);
      if (exists) throw new ConflictError(field + ' 已存在');
    }
  }
}

// 将函数或“字段匹配对象”统一转换为 predicate 函数。
//  upsert(matchObject, input) 这类调用会传对象，需支持按字段精确匹配。
function toPredicate(match) {
  if (typeof match === 'function') return match;
  if (match && typeof match === 'object') {
    const entries = Object.keys(match);
    return record => entries.every(key => record[key] === match[key]);
  }
  return () => false;
}

module.exports = { Collection, toPredicate };
