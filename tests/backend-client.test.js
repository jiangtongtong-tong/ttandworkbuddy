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

  test('invalidate 阻止晚到的登录响应覆盖新会话令牌', async () => {
    let release;
    const ctx = createContext({
      fetch: async () => new Promise(resolve => {
        release = () => resolve(jsonResponse(200, { ok: true, token: 'late-token', user: { name: 'demo' } }));
      })
    });
    const B = ctx.BalanceBackend;
    const p = B.login('demo', 'mock-pass-2026');
    await new Promise(r => setTimeout(r, 20));
    B.invalidate();
    B.setToken('new-token');
    release();
    const res = await p;
    assert.equal(res.code, 'stale');
    assert.equal(B.token(), 'new-token');
  });

  test('localStorage 缺失时从 sessionStorage 与 Cookie 恢复令牌', () => {
    const ctx = createContext({ fetch: async () => jsonResponse(200, { ok: true }) });
    const B = ctx.BalanceBackend;
    const ls = ctx.localStorage;
    const ss = { value: 'ss-token', getItem() { return this.value; }, setItem() {}, removeItem() { this.value = null; } };
    ctx.sessionStorage = ss;
    ctx.document.cookie = '';
    assert.equal(B.token(), 'ss-token');
    assert.equal(ls.getItem('balance_backend_token'), 'ss-token');
    ls.removeItem('balance_backend_token');
    ss.value = null;
    ctx.document.cookie = 'balance_backend_token=ck-token; Path=/';
    assert.equal(B.token(), 'ck-token');
    assert.equal(ls.getItem('balance_backend_token'), 'ck-token');
  });

  test('登录所有 fetch 候选被网关拦截时由表单编码简单请求兜底', async () => {
    const ctx = createContext({ fetch: async () => htmlResponse(403) });
    ctx.location.search = '?sharecode=SC1';
    let sent = null;
    ctx.XMLHttpRequest = function () {
      this.open = (method, url) => { sent = { method, url }; };
      this.setRequestHeader = (k, v) => { sent.type = v; };
      this.send = body => {
        sent.body = body;
        this.status = 200;
        this.responseText = JSON.stringify({ ok: true, token: 'fb-token', user: { name: 'demo', role: 'user' } });
        this.onload();
      };
    };
    const r = await ctx.BalanceBackend.login('demo', 'mock-pass-2026');
    assert.equal(r.ok, true);
    assert.equal(ctx.BalanceBackend.token(), 'fb-token');
    assert.equal(sent.url, '/api/login?sharecode=SC1');
    assert.match(sent.type, /x-www-form-urlencoded/);
    assert.equal(sent.body, 'name=demo&pass=mock-pass-2026');
  });
});
