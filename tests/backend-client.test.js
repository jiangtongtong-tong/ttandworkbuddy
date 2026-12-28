/** 后端客户端单元测试：请求候选与 401 令牌容错 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createContext } = require('./helpers');

function jsonResponse(status, obj) {
  return { status, json: async () => obj };
}
function htmlResponse(status) {
  return { status, json: async () => { throw new Error('not json'); } };
}

describe('后端客户端 · 登录态稳定性', () => {
  test('候选按当前入口分享码动态构造，不缓存旧凭证', () => {
    const calls = [];
    const ctx = createContext({
      fetch: async (url, opts) => { calls.push({ url, opts }); return jsonResponse(200, { ok: true }); }
    });
    const B = ctx.BalanceBackend;
    ctx.location.search = '?sharecode=SC1';
    assert.equal(B.querySuffix(), 'sharecode=SC1');
    assert.equal(B.apiURL('/state'), '/api/state?sharecode=SC1');
    ctx.location.search = '';
    assert.equal(B.querySuffix(), '');
    assert.equal(B.apiURL('/state'), '/api/state');
    assert.equal(calls.length, 0);
  });

  test('首个候选 401 但后续候选成功时不清除有效令牌', async () => {
    let n = 0;
    const ctx = createContext({
      fetch: async () => {
        n++;
        return n === 1 ? jsonResponse(401, { ok: false, code: 'unauthorized' }) : jsonResponse(200, { ok: true, user: { name: 'demo' } });
      }
    });
    const B = ctx.BalanceBackend;
    B.setToken('valid-token');
    const r = await B.me();
    assert.equal(r.ok, true);
    assert.equal(r.user.name, 'demo');
    assert.equal(B.token(), 'valid-token', '其他候选已确认令牌有效，不应清掉令牌');
    assert.equal(n, 2);
  });

  test('全部候选均确认未授权时才清除令牌', async () => {
    let n = 0;
    const ctx = createContext({
      fetch: async () => { n++; return jsonResponse(401, { ok: false, code: 'unauthorized' }); }
    });
    const B = ctx.BalanceBackend;
    B.setToken('expired-token');
    const r = await B.me();
    assert.equal(r.code, 'unauthorized');
    assert.equal(B.token(), '');
    assert.equal(n, 2, '默认入口应依次尝试 json 与 simple 两种候选');
  });

  test('网关 403 HTML 降级尝试后续候选并保留令牌', async () => {
    let n = 0;
    const ctx = createContext({
      fetch: async () => {
        n++;
        return n === 1 ? htmlResponse(403) : jsonResponse(200, { ok: true, posts: [] });
      }
    });
    const B = ctx.BalanceBackend;
    B.setToken('valid-token');
    const r = await B.state();
    assert.equal(r.ok, true);
    assert.equal(B.token(), 'valid-token');
    assert.equal(n, 2);
  });

  test('全部候选网络失败时返回 network 且不误清令牌', async () => {
    const ctx = createContext({ fetch: async () => { throw new Error('offline'); } });
    const B = ctx.BalanceBackend;
    B.setToken('valid-token');
    const r = await B.me();
    assert.equal(r.code, 'network');
    assert.equal(B.token(), 'valid-token');
  });
});
