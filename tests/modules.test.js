/** 数据层、云服务、地图轨迹模块单元测试 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createContext, createElement } = require('./helpers');

describe('数据层', () => {
  test('食物/菜谱/运动/规则表结构完整且互相引用有效', () => {
    const D = createContext().BalanceData;
    assert.ok(D.FOODS.length >= 20);
    assert.ok(D.RECIPE_TEMPLATES.length >= 12);
    assert.ok(D.EXERCISES.length >= 8);
    assert.ok(D.SEED_POSTS.length > 0 && D.SEED_SPORT_POSTS.length > 0);
    const foodIds = new Set(D.FOODS.map(f => f.id));
    for (const r of D.RECIPE_TEMPLATES) {
      assert.ok(r.items.every(i => foodIds.has(i.food)), r.name + ' 引用了不存在的食材');
      assert.ok(r.steps.length > 0 && r.tags.length > 0);
    }
    for (const rule of Object.values(D.HEALTH_RULES)) {
      assert.ok(rule.avoid.every(id => foodIds.has(id)));
    }
    for (const rule of Object.values(D.ALLERGEN_RULES)) {
      assert.ok(rule.avoid.every(id => foodIds.has(id)));
    }
    assert.ok(D.ROLES.office.canCook && !D.ROLES.student.canCook && D.ROLES.home.canCook);
  });

  test('食物营养数据自洽：热量约等于 4P+4C+9F', () => {
    const D = createContext().BalanceData;
    for (const f of D.FOODS) {
      const calc = f.p * 4 + f.c * 4 + f.f * 9;
      assert.ok(Math.abs(calc - f.kcal) <= Math.max(30, f.kcal * 0.35), f.name + ' 营养与热量偏差过大');
    }
  });
});

describe('云服务模块', () => {
  test('无配置时安全降级，不抛异常', () => {
    const C = createContext().BalanceCommunityCloud;
    assert.equal(C.isLoggedIn(), false);
    assert.equal(C.requireLogin(), false);
    assert.equal(C.user(), null);
    assert.equal(typeof C.onAuthChange, 'function');
  });

  test('onAuthChange 注册回调不会报错', () => {
    const C = createContext().BalanceCommunityCloud;
    let called = false;
    C.onAuthChange(() => { called = true; });
    assert.equal(called, false);
  });

  test('社交方法在无配置 / 未登录时安全降级', async () => {
    const C = createContext().BalanceCommunityCloud;
    assert.equal(await C.isFollowing('u2'), false);
    assert.equal((await C.followingIds()).length, 0);
    assert.equal((await C.followerIds()).length, 0);
    assert.equal((await C.myNotifications()).length, 0);
    await C.notify('u2', 'like', '赞了你的动态', 1);
    await assert.rejects(() => C.toggleFollow('u2', '小红'), /请先登录|云组件未就绪/);
    await assert.rejects(() => C.toggleFollow(C.user() ? 'u2' : '', 'x'), /请先登录|云组件未就绪/);
  });
});

describe('地图轨迹模块', () => {
  test('MODES 与 formatDuration 提供稳定的展示数据', () => {
    const ctx = createContext();
    const T = ctx.BalanceMapTracker;
    assert.ok(T.MODES.run && T.MODES.run.met > 0);
    assert.ok(T.MODES.ride && T.MODES.walk);
    assert.equal(T.formatDuration(65000), '01:05');
    assert.equal(T.formatDuration(0), '00:00');
    assert.equal(T.formatDuration(3661000), '1:01:01');
  });

  test('markerDataUrl 为不同颜色/文字生成 SVG 图标', () => {
    const T = createContext().BalanceMapTracker;
    const url = T.markerDataUrl('#ff0000', '起');
    assert.ok(url.startsWith('data:image/svg+xml'));
    assert.ok(decodeURIComponent(url).includes('起'));
  });

  test('reset 清空轨迹与时间状态', () => {
    const T = createContext().BalanceMapTracker;
    T.points = [{ lng: 1, lat: 1 }];
    T.distance = 1200;
    T.elapsedMs = 60000;
    T.status = 'running';
    T.reset();
    assert.equal(T.points.length, 0);
    assert.equal(T.distance, 0);
    assert.equal(T.elapsedMs, 0);
    assert.equal(T.status, 'idle');
  });

  test('无 SDK 时 init 走降级路径且不抛异常', () => {
    const T = createContext().BalanceMapTracker;
    const container = createElement('div');
    assert.doesNotThrow(() => T.init(container, { key: '' }));
  });
});
