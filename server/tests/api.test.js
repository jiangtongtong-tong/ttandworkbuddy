'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTestApp, listen, request } = require('./helpers');

async function setup() {
  const ctx = createTestApp();
  const addr = await listen(ctx.app);
  return { ...ctx, port: addr.port, close: () => ctx.app.close() };
}

async function register(port, username) {
  const res = await request(port, 'POST', '/api/auth/register', {
    body: { username, password: 'password123', email: username + '@test.com' }
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  return res.json.data;
}

test('健康检查接口返回 ok', async () => {
  const s = await setup();
  const res = await request(s.port, 'GET', '/health');
  assert.equal(res.status, 200);
  assert.equal(res.json.data.status, 'ok');
  await s.close(); s.cleanup();
});

test('注册：成功返回用户与 token', async () => {
  const s = await setup();
  const result = await register(s.port, 'alice');
  assert.ok(result.token);
  assert.equal(result.user.username, 'alice');
  assert.ok(!('passwordHash' in result.user));
  await s.close(); s.cleanup();
});

test('注册：用户名重复返回 409', async () => {
  const s = await setup();
  await register(s.port, 'alice');
  const res = await request(s.port, 'POST', '/api/auth/register', {
    body: { username: 'alice', password: 'password123' }
  });
  assert.equal(res.status, 409);
  await s.close(); s.cleanup();
});

test('登录：正确凭据成功，错误密码 401', async () => {
  const s = await setup();
  await register(s.port, 'alice');
  const ok = await request(s.port, 'POST', '/api/auth/login', {
    body: { username: 'alice', password: 'password123' }
  });
  assert.equal(ok.status, 200);
  assert.ok(ok.json.data.token);
  const bad = await request(s.port, 'POST', '/api/auth/login', {
    body: { username: 'alice', password: 'wrong' }
  });
  assert.equal(bad.status, 401);
  await s.close(); s.cleanup();
});

test('鉴权：无 token 访问受保护接口返回 401', async () => {
  const s = await setup();
  const res = await request(s.port, 'GET', '/api/auth/me');
  assert.equal(res.status, 401);
  await s.close(); s.cleanup();
});

test('鉴权：有效 token 可获取用户信息', async () => {
  const s = await setup();
  const user = await register(s.port, 'alice');
  const res = await request(s.port, 'GET', '/api/auth/me', { token: user.token });
  assert.equal(res.status, 200);
  assert.equal(res.json.data.user.username, 'alice');
  await s.close(); s.cleanup();
});

test('发帖：登录后可以发布动态', async () => {
  const s = await setup();
  const user = await register(s.port, 'alice');
  const res = await request(s.port, 'POST', '/api/posts', {
    token: user.token,
    body: { board: 'food', text: '今天吃了 #鸡胸肉# 沙拉', category: 'share' }
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.data.author, 'alice');
  assert.deepEqual(res.json.data.topics, ['鸡胸肉']);
  await s.close(); s.cleanup();
});

test('发帖：未登录返回 401', async () => {
  const s = await setup();
  const res = await request(s.port, 'POST', '/api/posts', {
    body: { board: 'food', text: 'hi' }
  });
  assert.equal(res.status, 401);
  await s.close(); s.cleanup();
});

test('评论与点赞：产生通知给作者', async () => {
  const s = await setup();
  const author = await register(s.port, 'alice');
  const reader = await register(s.port, 'bob');
  const post = await request(s.port, 'POST', '/api/posts', {
    token: author.token, body: { board: 'food', text: '我的动态' }
  });
  const postId = post.json.data.id;

  await request(s.port, 'POST', '/api/posts/' + postId + '/comments', {
    token: reader.token, body: { text: '说得对' }
  });
  await request(s.port, 'POST', '/api/posts/' + postId + '/react', {
    token: reader.token, body: { kind: 'like' }
  });

  const notifs = await request(s.port, 'GET', '/api/notifications', { token: author.token });
  assert.equal(notifs.status, 200);
  const types = notifs.json.data.items.map(n => n.type);
  assert.ok(types.includes('comment'));
  assert.ok(types.includes('like'));
  await s.close(); s.cleanup();
});

test('通知隔离：Bob 看不到 Alice 的通知', async () => {
  const s = await setup();
  const alice = await register(s.port, 'alice');
  const bob = await register(s.port, 'bob');
  const post = await request(s.port, 'POST', '/api/posts', {
    token: alice.token, body: { board: 'food', text: 'Alice 的动态' }
  });
  await request(s.port, 'POST', '/api/posts/' + post.json.data.id + '/comments', {
    token: bob.token, body: { text: '评论' }
  });
  const a = await request(s.port, 'GET', '/api/notifications', { token: alice.token });
  const b = await request(s.port, 'GET', '/api/notifications', { token: bob.token });
  assert.ok(a.json.data.items.length > 0);
  assert.equal(b.json.data.items.length, 0);
  await s.close(); s.cleanup();
});

test('通知：标记已读后 unread-count 减少', async () => {
  const s = await setup();
  const alice = await register(s.port, 'alice');
  const bob = await register(s.port, 'bob');
  const post = await request(s.port, 'POST', '/api/posts', {
    token: alice.token, body: { board: 'food', text: '动态' }
  });
  await request(s.port, 'POST', '/api/posts/' + post.json.data.id + '/comments', {
    token: bob.token, body: { text: 'hi' }
  });
  const before = await request(s.port, 'GET', '/api/notifications/unread-count', { token: alice.token });
  assert.ok(before.json.data.count > 0);
  const list = await request(s.port, 'GET', '/api/notifications', { token: alice.token });
  const id = list.json.data.items[0].id;
  await request(s.port, 'POST', '/api/notifications/' + id + '/read', { token: alice.token });
  const after = await request(s.port, 'GET', '/api/notifications/unread-count', { token: alice.token });
  assert.equal(after.json.data.count, before.json.data.count - 1);
  await s.close(); s.cleanup();
});

test('关注：关注后作者收到 follow 通知', async () => {
  const s = await setup();
  const alice = await register(s.port, 'alice');
  const bob = await register(s.port, 'bob');
  const res = await request(s.port, 'POST', '/api/users/' + alice.user.id + '/follow', { token: bob.token });
  assert.equal(res.json.data.following, true);
  const notifs = await request(s.port, 'GET', '/api/notifications', { token: alice.token });
  assert.ok(notifs.json.data.items.some(n => n.type === 'follow'));
  await s.close(); s.cleanup();
});

test('健康数据：体重同一天覆盖而非追加', async () => {
  const s = await setup();
  const user = await register(s.port, 'alice');
  await request(s.port, 'POST', '/api/health/weight', { token: user.token, body: { kg: 70 } });
  await request(s.port, 'POST', '/api/health/weight', { token: user.token, body: { kg: 69.5 } });
  const list = await request(s.port, 'GET', '/api/health/weight', { token: user.token });
  assert.equal(list.json.data.total, 1);
  assert.equal(list.json.data.items[0].kg, 69.5);
  await s.close(); s.cleanup();
});

test('健康数据：饮食记录与每日汇总', async () => {
  const s = await setup();
  const user = await register(s.port, 'alice');
  await request(s.port, 'POST', '/api/health/logs', {
    token: user.token, body: { type: 'meal', name: '鸡胸肉', kcal: 300, protein: 60 }
  });
  const summary = await request(s.port, 'GET', '/api/health/summary', { token: user.token });
  assert.equal(summary.json.data.intake.kcal, 300);
  assert.equal(summary.json.data.intake.protein, 60);
  await s.close(); s.cleanup();
});

test('计划：创建计划并校验热量范围', async () => {
  const s = await setup();
  const user = await register(s.port, 'alice');
  const bad = await request(s.port, 'POST', '/api/plans', { token: user.token, body: { targetKcal: 100 } });
  assert.equal(bad.status, 400);
  const ok = await request(s.port, 'POST', '/api/plans', {
    token: user.token, body: { targetKcal: 1800, goal: 'lose', mealsPerDay: 3 }
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.mealsPerDay, 3);
  await s.close(); s.cleanup();
});

test('请求带 requestId 响应头', async () => {
  const s = await setup();
  const res = await request(s.port, 'GET', '/health');
  assert.ok(res.headers['x-request-id']);
  await s.close(); s.cleanup();
});

test('饮水记录：同一天多次累加（回归 upsert 对象匹配 bug）', async () => {
  const s = await setup();
  const user = await register(s.port, 'wateruser');
  const body = { date: '2026-12-16', delta: 250 };
  const first = await request(s.port, 'POST', '/api/health/water', { token: user.token, body });
  assert.equal(first.status, 200, first.text);
  assert.equal(first.json.data.ml, 250);
  const second = await request(s.port, 'POST', '/api/health/water', { token: user.token, body });
  assert.equal(second.status, 200, second.text);
  assert.equal(second.json.data.ml, 500, '两次 +250 应累加为 500');
  const got = await request(s.port, 'GET', '/api/health/water?date=2026-12-16', { token: user.token });
  assert.equal(got.json.data.ml, 500);
  await s.close(); s.cleanup();
});

test('用户资料：PATCH profile 可更新且持久化（回归 upsert bug）', async () => {
  const s = await setup();
  const user = await register(s.port, 'profileuser');
  const res = await request(s.port, 'PATCH', '/api/users/' + user.user.id + '/profile', {
    token: user.token, body: { goal: 'lose', bio: 'hello' }
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.data.profile.goal, 'lose');
  assert.equal(res.json.data.profile.bio, 'hello');
  await s.close(); s.cleanup();
});
