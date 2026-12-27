/**
 * 演示账户模块：纯数据生成、近 14 天连贯性、幂等装配、用户隔离与一键进入。
 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createContext, ROOT } = require('./helpers');
const fs = require('node:fs');
const path = require('node:path');

const END = '2026-12-27';

function demo(options = {}) {
  return createContext(Object.assign({ loadExtras: true, loadAdvanced: true, loadDemo: true, exposeInternals: true }, options));
}

describe('演示数据生成（纯函数）', () => {
  test('日期范围与确定性伪随机可复现', () => {
    const D = demo().BalanceDemoAccount;
    const dates = D.dateRange(14, END);
    assert.equal(dates.length, 14);
    assert.equal(dates[0], '2026-12-14');
    assert.equal(dates[13], END);
    assert.equal(D.shiftDate('2026-12-01', -1), '2026-11-30');
    const a = D.rng(42), b = D.rng(42);
    for (let i = 0; i < 8; i++) assert.equal(a(), b());
  });

  test('饮食日记覆盖近 14 天且最近 7 天每天都有 4 餐、营养自洽', () => {
    const D = demo().BalanceDemoAccount;
    const foods = D.buildFoodLog(14, END);
    assert.equal(foods.length, 56);
    const days = [...new Set(foods.map(e => e.date))].sort();
    assert.equal(days.length, 14);
    for (const d of days.slice(-7)) {
      const rows = foods.filter(e => e.date === d);
      assert.equal(rows.length, 4);
      assert.equal(JSON.stringify(rows.map(e => e.meal).sort()), JSON.stringify(['加餐', '早餐', '午餐', '晚餐'].sort()));
      const kcal = rows.reduce((s, e) => s + e.kcal, 0);
      assert.ok(kcal >= 1200 && kcal <= 2000, '每日热量合理: ' + d + ' ' + kcal);
      for (const e of rows) {
        const macro = e.p * 4 + e.c * 4 + e.f * 9;
        assert.ok(Math.abs(macro - e.kcal) <= Math.max(45, e.kcal * 0.3), '宏量自洽: ' + e.name);
        assert.ok(e.fiber >= 0 && /^\d{2}:\d{2}$/.test(e.time));
      }
    }
    assert.ok(foods.some(e => e.source === 'atlas'), '应含来自食物图鉴的记录');
  });

  test('运动打卡、饮水、体重与围度形成连续可分析序列', () => {
    const D = demo().BalanceDemoAccount;
    const logs = D.buildSportLogs(14, END);
    const waters = D.buildWaterLog(14, END);
    const weights = D.buildWeights(14, END);
    const metrics = D.buildBodyMetrics(14, END);
    assert.ok(logs.length >= 10 && logs.length <= 14);
    assert.ok(waters.length >= 90);
    assert.ok(weights.length >= 7);
    assert.ok(metrics.length >= 4);
    for (const e of logs) {
      assert.ok(e.date && e.typeLabel && e.minutes > 0 && e.kcal > 0);
      if (e.distance > 0) assert.ok(e.avgSpeed > 0);
    }
    const waterDays = [...new Set(waters.map(e => e.date))];
    assert.equal(waterDays.length, 14);
    assert.ok(waterDays.filter(d => waters.filter(e => e.date === d).reduce((s, e) => s + e.ml, 0) >= 2000).length >= 11);
    assert.ok(weights[weights.length - 1].weight < weights[0].weight, '体重呈下降趋势');
    assert.ok(metrics[metrics.length - 1].waist < metrics[0].waist, '腰围呈下降趋势');
  });

  test('挑战打卡区间合法且挑战 ID 与内置挑战一致', () => {
    const c = demo();
    const D = c.BalanceDemoAccount;
    const st = D.buildChallengeState(14, END);
    const ids = c.BalanceChallengeLogic.CHALLENGES.map(x => x.id);
    for (const id of Object.keys(st.joined)) {
      assert.ok(ids.includes(id), '挑战存在: ' + id);
      const entry = st.joined[id];
      for (const d of entry.checkins) assert.match(d, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(entry.checkins.length >= 7);
    }
  });

  test('社区自发帖含固定前缀、真实封面图、标题话题与评论', async () => {
    const c = demo();
    const D = c.BalanceDemoAccount;
    const foods = D.buildFoodPosts(END);
    const sports = D.buildSportPosts(END);
    assert.ok(foods.length >= 3 && sports.length >= 3);
    for (const p of foods.concat(sports)) {
      assert.ok(p.id.startsWith(D.TAG_PREFIX));
      assert.equal(p.author, D.DEMO_USER);
      assert.ok(p.stats && p.stats.title && Array.isArray(p.stats.tags));
      assert.ok(Array.isArray(p.comments));
      if (p.image_path) {
        assert.ok(p.image_path.startsWith('local:'));
        const rel = path.join(ROOT, 'assets/images', p.image_path.slice(6));
        assert.ok(fs.existsSync(rel), '封面图存在: ' + rel);
      }
      const parsed = c.BalanceCommunityForum.parsePost(p, p.id.includes('sport') ? 'sport' : 'food');
      assert.ok(parsed.title && parsed.tags.length > 0);
    }
    // 通过 buildOfflineFeedRows 后 own 由 owner_name 与本地账号名推导
    c.BalanceStore.setSession(D.DEMO_USER);
    D.install();
    const rows = c.__test.buildOfflineFeedRows().filter(r => r.id && r.id.indexOf('offline-' + D.TAG_PREFIX) === 0);
    assert.equal(rows.length, foods.length + sports.length);
    await c.BalanceApp.loadCloudFeed();
    const feed = c.BalanceApp.feedRows('food');
    assert.ok(feed.some(x => x.own && x.author === D.DEMO_USER), '饮食社区应识别出自发帖');
  });

  test('集市订单含完整物流轨迹、分包裹、券包与购物车', () => {
    const c = demo();
    const D = c.BalanceDemoAccount;
    const m = D.buildMarketData(END);
    assert.equal(m.orders.length, 3);
    assert.equal(JSON.stringify(m.orders.map(o => o.status)), JSON.stringify(['completed', 'shipped', 'paid']));
    for (const o of m.orders) {
      assert.ok(o.order_no && o.items.length > 0 && o.total > 0);
      const tr = o.shipping.tracking;
      assert.ok(tr && tr.tracking_no && tr.events.length >= 2);
      assert.ok(Array.isArray(tr.parcels) && tr.parcels.length > 0);
      assert.ok(tr.progress > 0);
    }
    assert.equal(m.cart.length, 2);
    assert.equal(m.points, 860);
    assert.ok(m.coupons.some(e => !e.used) && m.coupons.some(e => e.used));
    assert.ok(m.addresses[0].isDefault);
  });

  test('完整快照含引擎生成的计划与菜谱', () => {
    const c = demo();
    const snap = c.BalanceDemoAccount.buildSnapshot(END);
    assert.ok(snap.plan && snap.plan.target.kcal >= 1200);
    assert.equal(snap.menu.length, 4);
    assert.ok(snap.menu.every(r => r.name && r.kcal > 0 && r.items.length));
    assert.ok(snap.targets.waterGoal >= 1500);
  });
});

describe('演示账户装配与隔离', () => {
  test('未登录演示账户时拒绝安装，安装后所有模块可读到数据', () => {
    const c = demo();
    const D = c.BalanceDemoAccount;
    assert.equal(D.install().ok, false);
    assert.equal(D.isInstalled(), false);

    const login = c.BalanceStore.login(D.DEMO_USER, D.DEMO_PASS);
    assert.equal(login.ok, true);
    assert.equal(D.install().ok, true);
    assert.equal(D.isInstalled(), true);

    const S = c.BalanceStore;
    assert.equal(S.getFoodLog().length, 56);
    assert.ok(S.getLog().length >= 10);
    assert.ok(S.getWaterLog().length >= 90);
    assert.ok(S.getWeights().length >= 7);
    assert.equal(S.getChallengeState().joined.food7.checkins.length, 7);
    assert.equal(S.getMenu().length, 4);
    assert.equal(S.getShoppingList().length, 5);
    assert.equal(S.getFollowing().length, 4);
    assert.equal(S.getPosts().filter(p => p.id.startsWith(D.TAG_PREFIX)).length, D.buildFoodPosts(END).length);
    assert.equal(c.localStorage.getItem('balance_market_orders') ? JSON.parse(c.localStorage.getItem('balance_market_orders')).length : 0, 3);
    assert.equal(JSON.parse(c.localStorage.getItem('balance_market_points')).demo, 860);
  });

  test('重复安装幂等，force 重置不会叠加帖子或订单', () => {
    const c = demo();
    const D = c.BalanceDemoAccount;
    c.BalanceStore.login(D.DEMO_USER, D.DEMO_PASS);
    D.install();
    D.install();
    assert.equal(c.BalanceStore.getFoodLog().length, 56);
    assert.equal(c.BalanceStore.getPosts().filter(p => p.id.startsWith(D.TAG_PREFIX)).length, 4);
    assert.equal(JSON.parse(c.localStorage.getItem('balance_market_orders')).length, 3);
    D.install({ force: true });
    assert.equal(c.BalanceStore.getFoodLog().length, 56);
    assert.equal(c.BalanceStore.getPosts().filter(p => p.id.startsWith(D.TAG_PREFIX)).length, 4);
    assert.equal(JSON.parse(c.localStorage.getItem('balance_market_orders')).length, 3);
  });

  test('演示数据严格写入 demo 命名空间，不影响其他用户', () => {
    const c = demo();
    const D = c.BalanceDemoAccount;
    c.BalanceStore.register('alice', 'password1');
    c.BalanceStore.addFoodEntry({ id: 'alice-1', date: END, meal: '早餐', name: 'Alice 早餐', kcal: 300 });
    c.BalanceStore.login(D.DEMO_USER, D.DEMO_PASS);
    D.install();

    c.BalanceStore.login('alice', 'password1');
    assert.equal(c.BalanceStore.getFoodLog().length, 1);
    assert.equal(c.BalanceStore.getFoodLog()[0].name, 'Alice 早餐');
    assert.equal(c.BalanceStore.getPlan(), null);
    assert.equal(D.isInstalled(), false);
    assert.equal(D.install().ok, false);
  });

  test('一键进入演示账户自动登录并完成全站数据装配', async () => {
    const c = demo();
    const D = c.BalanceDemoAccount;
    assert.equal(c.BalanceStore.currentUser(), null);
    const r = await D.enterDemo();
    assert.equal(r.ok, true);
    assert.equal(r.installed, true);
    assert.equal(c.BalanceStore.currentUser(), D.DEMO_USER);
    assert.equal(D.isInstalled(), true);
    assert.equal(c.BalanceStore.getFoodLog().length, 56);
    const again = await D.enterDemo();
    assert.equal(again.installed, false);
    assert.equal(c.BalanceStore.getFoodLog().length, 56);
  });

  test('洞察与成就模块能直接消费演示数据并产出非零指标', async () => {
    const c = demo();
    const D = c.BalanceDemoAccount;
    await D.enterDemo();
    const metrics = c.BalanceAchievements.collectMetrics();
    assert.ok(metrics.foodEntries >= 56);
    assert.ok(metrics.sportSessions >= 10);
    assert.ok(metrics.waterGoalDays >= 10);
    assert.ok(metrics.weightEntries >= 7);
    assert.ok(metrics.ownPosts >= 7);
    assert.ok(metrics.challengeCheckins >= 20);
    assert.ok(metrics.maxStreak >= 7);
    const ev = c.BalanceAchievements.evaluate(metrics);
    assert.ok(ev.xp > 0);
    assert.ok(ev.unlockedCount >= 8);
  });
});
