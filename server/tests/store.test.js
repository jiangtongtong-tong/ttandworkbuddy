'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { FileStore } = require('../src/store/fileStore');
const { Collection } = require('../src/store/collection');
const { createDatabase } = require('../src/store/database');
const { tempDir } = require('./helpers');

test('FileStore：写入后可读', () => {
  const dir = tempDir('balance-fs-');
  const store = new FileStore(dir).init();
  store.write('items', [{ id: '1', name: 'a' }]);
  assert.equal(store.read('items').length, 1);
  assert.equal(store.read('items')[0].name, 'a');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FileStore：不存在的文件返回空数组', () => {
  const dir = tempDir('balance-fs-');
  const store = new FileStore(dir).init();
  assert.deepEqual(store.read('missing'), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FileStore：原子写不残留临时文件', () => {
  const dir = tempDir('balance-fs-');
  const store = new FileStore(dir).init();
  store.write('items', [1, 2, 3]);
  const files = fs.readdirSync(dir);
  assert.equal(files.length, 1);
  assert.equal(files[0], 'items.json');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Collection：insert 自动补 id 与时间戳', () => {
  const dir = tempDir('balance-col-');
  const store = new FileStore(dir).init();
  const col = new Collection(store, 'things');
  const rec = col.insert({ name: 'x' });
  assert.ok(rec.id);
  assert.ok(rec.createdAt);
  assert.ok(rec.updatedAt);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Collection：find / findOne / findById', () => {
  const dir = tempDir('balance-col-');
  const store = new FileStore(dir).init();
  const col = new Collection(store, 'things');
  col.insertMany([{ id: 'a', v: 1 }, { id: 'b', v: 2 }]);
  assert.equal(col.find(r => r.v > 1).length, 1);
  assert.equal(col.findOne(r => r.v === 2).id, 'b');
  assert.equal(col.findById('a').v, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Collection：update 合并字段并更新时间', () => {
  const dir = tempDir('balance-col-');
  const store = new FileStore(dir).init();
  const col = new Collection(store, 'things');
  col.insert({ id: 'a', name: 'old', keep: 1 });
  const before = col.findById('a').updatedAt;
  const updated = col.update('a', { name: 'new' });
  assert.equal(updated.name, 'new');
  assert.equal(updated.keep, 1);
  assert.ok(updated.updatedAt >= before);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Collection：唯一字段冲突抛错', () => {
  const dir = tempDir('balance-col-');
  const store = new FileStore(dir).init();
  const col = new Collection(store, 'things', { uniqueFields: ['email'] });
  col.insert({ id: 'a', email: 'x@y.z' });
  assert.throws(() => col.insert({ id: 'b', email: 'x@y.z' }), /已存在/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Collection：delete 与 deleteWhere', () => {
  const dir = tempDir('balance-col-');
  const store = new FileStore(dir).init();
  const col = new Collection(store, 'things');
  col.insertMany([{ id: 'a', v: 1 }, { id: 'b', v: 2 }, { id: 'c', v: 3 }]);
  assert.equal(col.delete('a'), 1);
  assert.equal(col.deleteWhere(r => r.v > 2), 1);
  assert.equal(col.count(), 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Collection：paginate 正确切片', () => {
  const dir = tempDir('balance-col-');
  const store = new FileStore(dir).init();
  const col = new Collection(store, 'things');
  col.insertMany([1, 2, 3, 4, 5].map(v => ({ id: String(v), v })));
  const result = col.paginate(() => true, 2, 2);
  assert.equal(result.total, 5);
  assert.deepEqual(result.items.map(i => i.v), [3, 4]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('createDatabase：初始化所有集合', () => {
  const dir = tempDir('balance-db-');
  const db = createDatabase(dir);
  assert.ok(db.collections.users);
  assert.ok(db.collections.posts);
  assert.ok(db.collections.notifications);
  assert.equal(Object.keys(db.collections).length, 16);
  fs.rmSync(dir, { recursive: true, force: true });
});
