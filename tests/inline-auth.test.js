/** 共享访问链接页内登录：不跳转 login.html、不改写地址栏 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createContext } = require('./helpers');

const ROOT = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('共享入口 · 页内登录', () => {
  test('首页未登录启用 auth-gate 而不跳转独立登录页', () => {
    const html = read('index.html');
    assert.match(html, /document\.documentElement\.classList\.add\('auth-gate'\)/);
    assert.match(html, /window\.BALANCE_AUTH_GATED = true/);
    assert.match(html, /<div id="inlineAuth">/);
    assert.match(html, /assets\/css\/inline-auth\.css/);
    assert.match(html, /assets\/js\/inline-auth\.js/);
    assert.doesNotMatch(html, /location\.(replace|href)\s*=\s*'login\.html/);
  });

  test('全部业务页面与脚本不再跳转到 login.html', () => {
    const files = [
      'index.html', 'admin.html', 'report.html',
      'assets/js/app.js', 'assets/js/store.js', 'assets/js/admin-console.js',
      'assets/js/inline-auth.js'
    ];
    for (const rel of files) {
      const code = read(rel).split(/\r?\n/).filter(l => !/^\s*(\/\/|\/\*|\*|<!--)/.test(l)).join('\n');
      assert.doesNotMatch(code, /(location\.(replace|href)\s*=\s*|withSearch\()\s*['"]login\.html/, rel + ' 不应跳转 login.html');
    }
    assert.match(read('assets/js/app.js'), /BALANCE_AUTH_GATED[\s\S]{0,120}classList\.contains\('auth-gate'\)/, '门控期间不得初始化用户端，避免晚到 boot 误清会话');
    assert.match(read('assets/js/admin-console.js'), /location\.replace\('\/' \+ location\.search\)/, '退出后应回到共享入口根路径');
    assert.match(read('assets/js/app.js'), /location\.replace\('\/' \+ location\.search\)/, '会话失效应回到共享入口根路径');
  });

  test('页内登录成功后原地重载，仅管理员进入独立治理台', () => {
    const js = read('assets/js/inline-auth.js');
    assert.match(js, /location\.reload\(\)/);
    assert.match(js, /BALANCE_AUTH_GATED = false/);
    assert.match(js, /location\.replace\('admin\.html'/);
    const css = read('assets/css/inline-auth.css');
    assert.match(css, /html\.auth-gate #inlineAuth \{ display: block; \}/);
    assert.match(css, /html\.auth-gate body > #nav/);
  });

  test('auth-gate 期间阻断业务请求，放行登录与健康检查', async () => {
    const calls = [];
    const ctx = createContext({
      fetch: async (url, opts) => {
        calls.push({ url, opts });
        return { status: 200, json: async () => ({ ok: true, token: 't', user: { name: 'demo', role: 'user' } }) };
      }
    });
    const B = ctx.BalanceBackend;
    ctx.BALANCE_AUTH_GATED = true;
    const st = await B.api('/state');
    assert.equal(st.ok, false);
    assert.equal(st.code, 'unauthorized');
    assert.equal(calls.length, 0, '门控期间不得发出业务请求');
    const login = await B.login('demo', 'mock-pass-2026');
    assert.equal(login.ok, true);
    assert.ok(calls.length > 0, '登录请求应放行');
  });
});
