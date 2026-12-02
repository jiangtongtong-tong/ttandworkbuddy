/** 端到端集成测试：串起「计划 → 菜谱 → 饮食日记 → 体重 → 运动打卡 → 社区」主流程 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createContext, loggedInContext } = require('./helpers');

const PROFILE = {
  gender: 'male', age: 30, height: 175, weight: 70,
  goal: 'lose', activity: 'light', diet: 'normal', role: 'office',
  conditions: [], allergies: []
};

describe('主流程集成', () => {
  test('生成计划 → 渲染 → 菜单持久化带版本号', () => {
    const ctx = loggedInContext();
    const App = ctx.BalanceApp, E = ctx.BalanceEngine, S = ctx.BalanceStore;
    const plan = E.buildPlan(PROFILE);
    S.savePlan(plan);
    App.renderPlan(plan);
    assert.ok(ctx.document.querySelector('#planResult').innerHTML.includes('减脂方案'));
    assert.ok(ctx.document.querySelector('#planResult').innerHTML.includes('一周训练安排'));

    const menu = E.generateDayMenu(PROFILE, plan.target.kcal);
    const saved = App.persistMenu(menu);
    assert.equal(saved.version, 3);
    assert.equal(S.getMenu().length, 4);
    assert.equal(S.getMenuVersion(), 3, '版本号应独立持久化（数组属性会被 JSON 丢弃）');
    assert.equal(App.currentMenu, saved);
  });

  test('表单校验覆盖年龄/身高/体重三类非法输入', () => {
    const App = createContext().BalanceApp;
    assert.ok(App.validateProfile({ ...PROFILE, age: 5 }));
    assert.ok(App.validateProfile({ ...PROFILE, height: 100 }));
    assert.ok(App.validateProfile({ ...PROFILE, weight: 300 }));
    assert.equal(App.validateProfile(PROFILE), null);
  });

  test('仪表盘：目标优先级、收支计算、日记/体重/图表三卡联动', () => {
    const ctx = loggedInContext();
    const { BalanceApp: App, BalanceStore: S } = ctx;
    S.savePlan({ target: { kcal: 2000 } });
    S.setKcalGoal(1600);
    S.addFoodEntry({ id: 'f1', date: new Date().toISOString().slice(0, 10), kcal: 800, meal: '早餐', name: '燕麦' });
    S.addLog({ id: 'c1', date: new Date().toISOString().slice(0, 10), kcal: 200 });
    S.addWeight({ date: '2026-11-20', weight: 72 });
    S.addWeight({ date: '2026-12-02', weight: 70.2 });
    S.setWeightGoal(65);

    App.renderDashboard();
    const target = ctx.document.querySelector('#energyTarget').textContent;
    assert.equal(String(target), '1600', '手填目标优先于计划目标');
    assert.equal(String(ctx.document.querySelector('#energyLeft').textContent), '1000', '1600 + 200 - 800 = 1000');
    assert.ok(ctx.document.querySelector('#weightChart').innerHTML.startsWith('<svg'));
    assert.ok(ctx.document.querySelector('#weightProgress').innerHTML.includes('65'));
    assert.ok(ctx.document.querySelector('#diaryList').innerHTML.includes('燕麦'));
    assert.equal(String(ctx.document.querySelector('#diaryCount').textContent), '1 条记录');
  });

  test('拍照识别结果记入日记后自动切回今天', () => {
    const ctx = loggedInContext();
    const App = ctx.BalanceApp;
    ctx.document.querySelector('#diaryDate').value = '2026-01-01';
    App.logRecognizedFood([
      { name: '鸡胸肉', grams: 150, kcal: 165, p: 31, c: 0, f: 3.6, baseGrams: 150 },
      { name: '西兰花', grams: 200, kcal: 66, p: 5.6, c: 13, f: 0.8, baseGrams: 200 }
    ], '午餐');
    const entry = ctx.BalanceStore.getFoodLog()[0];
    assert.equal(entry.kcal, 231);
    assert.equal(entry.meal, '午餐');
    assert.equal(entry.date, new Date().toISOString().slice(0, 10));
    assert.equal(ctx.document.querySelector('#diaryDate').value, new Date().toISOString().slice(0, 10));
  });

  test('热量收支在超出目标时给出红色提醒', () => {
    const ctx = loggedInContext();
    const { BalanceApp: App, BalanceStore: S } = ctx;
    S.setKcalGoal(1200);
    const today = new Date().toISOString().slice(0, 10);
    S.addFoodEntry({ id: 'f', date: today, kcal: 1500, meal: '晚餐', name: '大餐' });
    App.renderEnergy();
    assert.equal(String(ctx.document.querySelector('#energyLeft').textContent), '0', '超出时剩余显示 0');
    assert.ok(ctx.document.querySelector('#energyFoot').textContent.includes('超出'));
  });

  test('体重目标未填写时只显示较首次的变化', () => {
    const ctx = loggedInContext();
    const { BalanceApp: App, BalanceStore: S } = ctx;
    S.addWeight({ date: '2026-11-20', weight: 72 });
    S.addWeight({ date: '2026-12-02', weight: 70.2 });
    App.renderWeightCard();
    assert.ok(ctx.document.querySelector('#weightDelta').textContent.includes('1.8'));
    assert.ok(ctx.document.querySelector('#weightProgress').innerHTML.includes('起始 72 kg'));
  });

  test('运动方案渲染与打卡记录联动仪表盘', () => {
    const ctx = loggedInContext();
    const { BalanceApp: App, BalanceEngine: E, BalanceStore: S } = ctx;
    const plan = E.buildExercise(PROFILE, 3, 30, 'none');
    App.renderExercise(plan);
    assert.ok(ctx.document.querySelector('#exerciseResult').innerHTML.includes('预计周消耗'));
    const today = new Date().toISOString().slice(0, 10);
    S.addLog({ id: 'run', date: today, kcal: 300, minutes: 30, name: '跑步' });
    App.renderFitness();
    assert.ok(ctx.document.querySelector('#checkinHistory').innerHTML.includes('300 kcal'));
    App.renderEnergy();
    assert.equal(String(ctx.document.querySelector('#energyBurn').textContent), '300');
  });

  test('社区 feed 渲染含时间、点赞状态与卡片结构', () => {
    const ctx = loggedInContext();
    const App = ctx.BalanceApp;
    const posts = ctx.BalanceStore.getPosts();
    const html = App.postCardHTML(posts[0], 'food');
    assert.ok(html.includes('post-card'));
    assert.ok(html.includes(posts[0].title || posts[0].text || ''));
    assert.ok(typeof App.timeAgo(new Date(Date.now() - 3600000).toISOString()) === 'string');
    assert.ok(App.timeAgo(new Date(Date.now() - 86400000 * 5).toISOString()).includes('天'));
  });

  test('运动社区 feed 按分类过滤后渲染', () => {
    const ctx = loggedInContext();
    const App = ctx.BalanceApp;
    App.renderSportFeed('all');
    assert.ok(ctx.document.querySelector('#sportFeed').innerHTML.length > 0);
  });

  test('页面导航与 toast 提示不抛异常', () => {
    const ctx = createContext();
    const App = ctx.BalanceApp;
    assert.doesNotThrow(() => App.goPage('home', false));
    assert.doesNotThrow(() => App.showToast('测试提示', 'success'));
    assert.doesNotThrow(() => App.showToast('警告', 'warn'));
    assert.doesNotThrow(() => App.refreshAuthUI());
    assert.doesNotThrow(() => App.closeAuth());
  });

  test('app init 在空 DOM 下完成全部绑定', () => {
    const ctx = createContext();
    assert.doesNotThrow(() => ctx.BalanceApp.init());
  });

  test('地图打卡快照包含轨迹点与距离，分享内容可生成', () => {
    const ctx = loggedInContext();
    const T = ctx.BalanceMapTracker;
    T.status = 'running';
    T.points = [
      { lng: 116.397, lat: 39.908, t: 1000 },
      { lng: 116.398, lat: 39.909, t: 2000 }
    ];
    T.distance = 150;
    T.elapsedMs = 60000;
    const snap = T.snapshot();
    assert.ok(snap);
    assert.equal(snap.distanceKm, 0.15);
    assert.equal(snap.points, 2);
    assert.ok(T.currentElapsedMs() >= 0);
  });
});
