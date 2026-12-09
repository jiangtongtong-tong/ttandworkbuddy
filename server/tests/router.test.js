'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Router, compilePath } = require('../src/http/router');

test('compilePath：静态路径', () => {
  const keys = [];
  const re = compilePath('/api/users', keys);
  assert.equal(re.test('/api/users'), true);
  assert.equal(re.test('/api/posts'), false);
  assert.equal(keys.length, 0);
});

test('compilePath：单个参数', () => {
  const keys = [];
  const re = compilePath('/api/users/:id', keys);
  assert.equal(re.test('/api/users/123'), true);
  assert.equal(re.test('/api/users/123/posts'), false);
  assert.deepEqual(keys, ['id']);
});

test('compilePath：多个参数', () => {
  const keys = [];
  const re = compilePath('/api/posts/:id/comments/:cid', keys);
  const m = re.exec('/api/posts/p1/comments/c2');
  assert.ok(m);
  assert.equal(m[1], 'p1');
  assert.equal(m[2], 'c2');
  assert.deepEqual(keys, ['id', 'cid']);
});

test('Router：注册与匹配 GET', () => {
  const r = new Router();
  r.get('/ping', () => {});
  const { route, params } = r.match('GET', '/ping');
  assert.equal(route.path, '/ping');
  assert.equal(Object.keys(params).length, 0);
});

test('Router：提取路径参数并解码', () => {
  const r = new Router();
  r.get('/users/:id', () => {});
  const { params } = r.match('GET', '/users/abc%20def');
  assert.equal(params.id, 'abc def');
});

test('Router：方法不匹配抛错', () => {
  const r = new Router();
  r.get('/only-get', () => {});
  assert.throws(() => r.match('POST', '/only-get'), /请求方法不被允许/);
});

test('Router：路径不存在抛 404', () => {
  const r = new Router();
  r.get('/exists', () => {});
  assert.throws(() => r.match('GET', '/missing'), /接口不存在/);
});

test('Router：group 前缀正确拼接', () => {
  const r = new Router();
  r.group('/api/v1', g => {
    g.get('/users', () => {});
    g.post('/posts', () => {});
  });
  const list = r.list();
  assert.equal(list.length, 2);
  assert.equal(list[0].path, '/api/v1/users');
  assert.equal(list[1].method, 'POST');
});

test('Router：路由顺序优先匹配先注册者', () => {
  const r = new Router();
  r.get('/users/:id', () => 'param');
  r.get('/users/me', () => 'literal');
  const { route } = r.match('GET', '/users/me');
  assert.equal(route.path, '/users/:id');
});
