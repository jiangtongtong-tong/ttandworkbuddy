/** 存储层单元测试：用户体系、按用户隔离、社区、日志、日记、体重、目标、重置 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createContext, loggedInContext } = require('./helpers');

const TODAY = '2026-12-02';

describe('存储层', () => {
  test('注册/登录校验密码长度、重名与错误密码', () => {
    const S = createContext().BalanceStore;
    assert.equal(S.register('a', '12345').ok, false, '5 位密码应被拒绝');
    assert.equal(S.register('a', 'abc123').ok, true, '6 位密码允许注册');
    assert.equal(S.register('a', 'password1').ok, false, '重名应被拒绝');
    assert.equal(S.currentUser(), 'a');
    S.logout();
    assert.equal(S.currentUser(), null);
    assert.equal(S.login('a', 'wrongpass').ok, false);
    assert.equal(S.login('nobody', 'password1').ok, false);
    assert.equal(S.login('a', 'abc123').ok, true);
    assert.equal(S.checkPassword('1234567').ok, true);
  });

  test('用户名校验拒绝空名、超长与原型污染键', () => {
    const S = createContext().BalanceStore;
    assert.equal(S.checkName('').ok, false);
    assert.equal(S.checkName('   ').ok, false);
    assert.equal(S.checkName('a'.repeat(25)).ok, false);
    assert.equal(S.checkName('__proto__').ok, false);
    assert.equal(S.checkName('constructor').ok, false);
    assert.equal(S.checkName('小明').ok, true);
    assert.equal(S.register('__proto__', 'password1').ok, false);
  });

  test('个人数据按用户隔离：计划、菜单、日记、体重、目标互不串号', () => {
    const ctx = createContext();
    const S = ctx.BalanceStore;
    S.register('alice', 'password1');
    S.savePlan({ target: { kcal: 1800 } });
    S.saveMenu([{ name: '爱丽丝餐' }]);
    S.addFoodEntry({ id: 'fa', date: TODAY, kcal: 300 });
    S.addWeight({ date: TODAY, weight: 60 });
    S.setWeightGoal(55);
    S.setKcalGoal(1500);

    S.logout();
    assert.equal(S.getPlan(), null);
    assert.equal(S.getMenu(), null);
    assert.equal(S.getFoodLog().length, 0);
    assert.equal(S.getWeights().length, 0);
    assert.equal(S.getWeightGoal(), null);
    assert.equal(S.getKcalGoal(), null);

    S.register('bob', 'password1');
    assert.equal(S.getPlan(), null, '新用户不应看到 alice 的计划');
    S.savePlan({ target: { kcal: 2600 } });
    assert.equal(S.getPlan().target.kcal, 2600);

    S.login('alice', 'password1');
    assert.equal(S.getPlan().target.kcal, 1800);
    assert.equal(S.getMenu()[0].name, '爱丽丝餐');
    assert.equal(S.getFoodLog()[0].kcal, 300);
    assert.equal(S.getWeightGoal(), 55);
    assert.equal(S.getKcalGoal(), 1500);
  });

  test('独立登录账号参与个人数据隔离，不同账号互不串号', () => {
    const ctx = createContext();
    const S = ctx.BalanceStore;
    assert.equal(S.dataUserId(), 'guest');
    S.savePlan({ target: { kcal: 1111 } });
    S.register('u1', 'password1');
    assert.equal(S.dataUserId(), 'u1');
    assert.equal(S.getPlan(), null, '登录账号不应看到 guest 数据');
    S.savePlan({ target: { kcal: 2222 } });
    S.logout();
    S.register('u2', 'password1');
    assert.equal(S.dataUserId(), 'u2');
    assert.equal(S.getPlan(), null, '不同登录账号之间数据隔离');
    S.logout();
    S.login('u1', 'password1');
    assert.equal(S.getPlan().target.kcal, 2222);
  });

  test('饮食日记：按日期筛选、删除、200 条上限', () => {
    const S = loggedInContext().BalanceStore;
    S.addFoodEntry({ id: 'f1', date: TODAY, meal: '早餐', kcal: 400 });
    S.addFoodEntry({ id: 'f2', date: TODAY, meal: '午餐', kcal: 600 });
    S.addFoodEntry({ id: 'f3', date: '2026-12-01', kcal: 700 });
    assert.equal(S.getFoodsByDate(TODAY).length, 2);
    assert.equal(S.getFoodsByDate('2026-12-01').length, 1);
    assert.equal(S.getFoodLog()[0].id, 'f3', '最新记录在前');
    S.deleteFoodEntry('f1');
    assert.equal(S.getFoodsByDate(TODAY).length, 1);
    for (let i = 0; i < 210; i++) S.addFoodEntry({ id: 'x' + i, date: TODAY, kcal: 1 });
    assert.equal(S.getFoodLog().length, 200);
  });

  test('体重记录：同日覆盖、日期升序、180 条上限、删除', () => {
    const S = loggedInContext().BalanceStore;
    S.addWeight({ date: '2026-12-02', weight: 71 });
    S.addWeight({ date: '2026-12-01', weight: 71.5 });
    S.addWeight({ date: '2026-12-02', weight: 70.8 });
    const list = S.getWeights();
    assert.equal(list.length, 2, '同一天应覆盖');
    assert.equal(list[0].date, '2026-12-01');
    assert.equal(list[1].weight, 70.8);
    S.deleteWeight('2026-12-01');
    assert.equal(S.getWeights().length, 1);
    for (let i = 0; i < 190; i++) {
      S.addWeight({ date: '2026-01-' + String(i + 1).padStart(2, '0'), weight: 70 });
    }
    assert.equal(S.getWeights().length, 180);
  });

  test('目标热量与体重目标：默认值、写入、非法值归零', () => {
    const S = loggedInContext().BalanceStore;
    assert.equal(S.getKcalGoal(), null);
    assert.equal(S.getWeightGoal(), null);
    S.setKcalGoal(1600);
    S.setWeightGoal(62.5);
    assert.equal(S.getKcalGoal(), 1600);
    assert.equal(S.getWeightGoal(), 62.5);
    S.setKcalGoal('abc');
    assert.equal(S.getKcalGoal(), null);
  });

  test('运动打卡日志：新增、今日筛选、删除、120 条上限', () => {
    const ctx = createContext({ now: new Date('2026-12-02T10:00:00').getTime() });
    const S = ctx.BalanceStore;
    S.register('u', 'password1');
    S.addLog({ id: 'c1', date: '2026-12-02', kcal: 200 });
    S.addLog({ id: 'c2', date: '2026-12-01', kcal: 300 });
    assert.equal(S.getTodayLogs().length, 1);
    assert.equal(S.getTodayLog().id, 'c1');
    S.deleteLog('c1');
    assert.equal(S.getTodayLogs().length, 0);
    for (let i = 0; i < 130; i++) S.addLog({ id: 'l' + i, date: '2026-12-02', kcal: 1 });
    assert.equal(S.getLog().length, 120);
  });

  test('统一社区：饮食与运动种子共存、点赞可切换、评论与发帖', () => {
    const ctx = createContext();
    const S = ctx.BalanceStore;
    S.register('u', 'password1');
    const posts = S.getPosts();
    assert.ok(posts.length > 0, '应有统一社区种子帖子');
    assert.ok(posts.some(p => p.category === '饮食'));
    assert.ok(posts.some(p => p.category === '运动'));
    const id = posts[0].id;
    const before = posts[0].likes;
    S.toggleLike(id);
    assert.equal(S.getPosts().find(p => p.id === id).likes, before + 1);
    S.toggleLike(id);
    assert.equal(S.getPosts().find(p => p.id === id).likes, before);
    S.addPost({ id: 'new', title: '测试帖', category: '饮食' });
    assert.equal(S.getPosts()[0].id, 'new');
    S.addPostComment(id, { user: 'u', text: '加油' });
    assert.ok(S.getPosts().find(p => p.id === id).comments.some(c => c.text === '加油'));
    S.addPost({ id: 'snew', title: '运动帖', category: '运动' });
    assert.equal(S.getPosts()[0].id, 'snew');
    assert.equal(S.getPosts()[0].category, '运动');
  });

  test('resetAll 清理个人数据但保留共享社区内容', () => {
    const S = loggedInContext().BalanceStore;
    S.savePlan({ target: { kcal: 2000 } });
    S.addFoodEntry({ id: 'f', date: TODAY, kcal: 100 });
    S.setKcalGoal(1800);
    S.addPost({ id: 'keep', title: '保留' });
    S.resetAll();
    assert.equal(S.getPlan(), null);
    assert.equal(S.getFoodLog().length, 0);
    assert.equal(S.getKcalGoal(), null);
    assert.ok(S.getPosts().some(p => p.id === 'keep'));
  });

  test('requireAuth 未登录时返回 false 并留在共享入口页内登录，登录后返回 true', () => {
    const ctx = createContext();
    const S = ctx.BalanceStore;
    assert.equal(S.requireAuth(), false);
    assert.equal(ctx.window.location.href, '/', '未登录应回到共享入口根路径的同页登录视图');
    S.register('u', 'password1');
    assert.equal(S.requireAuth(), true);
  });

  test('主题偏好本地持久化，支持 light/dark/system 且切换用户不丢失', () => {
    const ctx = createContext();
    const S = ctx.BalanceStore;
    assert.equal(S.getTheme(), 'system');
    assert.equal(S.setTheme('dark'), 'dark');
    assert.equal(ctx.localStorage.getItem('balance_theme'), '"dark"');
    S.register('u1', 'password1');
    S.logout();
    S.register('u2', 'password1');
    assert.equal(S.getTheme(), 'dark');
    assert.equal(S.setTheme('system'), 'system');
    assert.equal(S.getTheme(), 'system');
    assert.equal(S.setTheme('other'), 'system');
  });

  test('exportData 导出当前账号的个人数据快照', () => {
    const S = loggedInContext().BalanceStore;
    S.setKcalGoal(1700);
    S.setWaterGoal(2200);
    S.setWeightGoal(62);
    S.addWeight({ date: '2026-12-07', weight: 65 });
    S.markRecipeDone({ name: '豆腐沙拉', meal: '午餐' });
    const data = S.exportData();
    assert.equal(data.kcalGoal, 1700);
    assert.equal(data.waterGoal, 2200);
    assert.equal(data.weightGoal, 62);
    assert.equal(data.weights.length, 1);
    assert.equal(data.doneRecipes.length, 1);
    assert.equal(data.user, 'tester');
  });

  test('完成食谱按菜名去重并按用户隔离，徽章只解锁一次', () => {
    const ctx = createContext();
    const S = ctx.BalanceStore;
    const dish = { name: '豆腐沙拉', meal: '午餐', kcal: 420 };
    S.register('u1', 'password1');
    S.markRecipeDone(dish);
    S.markRecipeDone(dish);
    assert.equal(S.getDoneRecipes().length, 1);
    assert.equal(S.isRecipeDone(dish), true);
    assert.equal(S.unlockBadge('recipes5', 1000), true);
    assert.equal(S.unlockBadge('recipes5', 2000), false);
    assert.equal(S.getBadges().recipes5, 1000);
    S.logout();
    S.register('u2', 'password1');
    assert.equal(S.getDoneRecipes().length, 0);
    assert.equal(S.getBadges().recipes5, undefined);
  });

  test('importData 校验通过后按业务键合并，不重复堆积也不串号', () => {
    const ctx = createContext();
    const S = ctx.BalanceStore;
    S.register('alice', 'password1');
    S.setKcalGoal(1700);
    S.addFoodEntry({ id: 'f1', date: TODAY, kcal: 300 });
    S.addWeight({ date: TODAY, weight: 60 });
    const snapshot = S.exportData();
    assert.equal(snapshot.schemaVersion, 1);

    S.logout();
    S.register('bob', 'password1');
    S.setKcalGoal(2100);
    const r = S.importData(snapshot, { mode: 'merge' });
    assert.equal(r.ok, true);
    assert.equal(S.getKcalGoal(), 1700, '标量目标导入后覆盖');
    assert.equal(S.getFoodLog().length, 1);
    assert.equal(S.getFoodLog()[0].id, 'f1');
    assert.equal(S.getWeights().length, 1);
    const r2 = S.importData(snapshot, { mode: 'merge' });
    assert.equal(r2.ok, true);
    assert.equal(S.getFoodLog().length, 1, '同 id 合并去重');
    assert.equal(S.getWeights().length, 1, '同日体重覆盖');
    S.login('alice', 'password1');
    assert.equal(S.getKcalGoal(), 1700, '原账号数据不受影响');
  });

  test('importData 拒绝非法快照且不破坏现有数据', () => {
    const S = loggedInContext().BalanceStore;
    S.setKcalGoal(1800);
    S.addFoodEntry({ id: 'keep', date: TODAY, kcal: 400 });
    assert.equal(S.importData(null).ok, false);
    assert.equal(S.importData({ kcalGoal: 100 }).ok, false, '超出范围的目标应拒绝');
    assert.equal(S.importData({ foodLog: '不是数组' }).ok, false);
    assert.equal(S.importData({ schemaVersion: 99 }).ok, false, '更高版本快照应拒绝');
    assert.equal(S.getKcalGoal(), 1800, '校验失败不得写入');
    assert.equal(S.getFoodLog().length, 1);
  });

  test('resetAll 默认仅清当前用户数据，保留其他用户与账号表', () => {
    const ctx = createContext();
    const S = ctx.BalanceStore;
    S.register('alice', 'password1');
    S.savePlan({ target: { kcal: 1800 } });
    S.logout();
    S.register('bob', 'password1');
    S.savePlan({ target: { kcal: 2200 } });
    S.resetAll();
    assert.equal(S.getPlan(), null, '当前用户数据应清空');
    assert.equal(S.currentUser(), 'bob', '会话与账号表应保留');
    S.login('alice', 'password1');
    assert.equal(S.getPlan().target.kcal, 1800, '其他用户数据不应被删除');
  });

  test('自定义食物 CRUD：校验、按用户隔离、导入导出与重置', () => {
    const ctx = createContext();
    const S = ctx.BalanceStore;
    S.register('alice', 'password1');
    assert.equal(S.saveCustomFood({ name: '', kcal: 100, p: 1, c: 1, f: 1 }).ok, false);
    assert.equal(S.saveCustomFood({ name: '超范围', kcal: 99999, p: 1, c: 1, f: 1 }).ok, false);
    const r = S.saveCustomFood({ name: '自制全麦卷饼', cat: 'carb', kcal: 260, p: 9, c: 42, f: 6 });
    assert.equal(r.ok, true);
    assert.equal(S.getCustomFoods().length, 1);
    const id = r.food.id;
    const u = S.saveCustomFood({ id, name: '自制全麦卷饼(改良)', cat: 'carb', kcal: 240, p: 10, c: 38, f: 5 });
    assert.equal(u.ok, true);
    assert.equal(S.getCustomFoods().length, 1, '同 id 覆盖而非新增');
    assert.equal(S.getCustomFoods()[0].kcal, 240);
    const snap = S.exportData();
    assert.equal(snap.customFoods.length, 1);

    S.logout();
    S.register('bob', 'password1');
    assert.equal(S.getCustomFoods().length, 0, '自定义食物按用户隔离');
    const imported = S.importData(snap, { mode: 'merge' });
    assert.equal(imported.ok, true);
    assert.equal(S.getCustomFoods().length, 1, '导出快照可恢复自定义食物');
    assert.equal(S.importData({ customFoods: [{ name: '非法', kcal: 99999, p: 0, c: 0, f: 0 }] }).imported.customFoods, 1, '非法营养值被过滤，原有 1 条保持不变');
    S.resetAll();
    assert.equal(S.getCustomFoods().length, 0, '重置清理当前用户自定义食物');
    S.deleteCustomFood(id);
    S.login('alice', 'password1');
    assert.equal(S.getCustomFoods().length, 1, '其他用户自定义食物不受影响');
  });

  test('updateFoodEntry 逐项编辑饮食日记并严格校验', () => {
    const S = loggedInContext().BalanceStore;
    S.addFoodEntry({ id: 'f1', date: TODAY, kcal: 300, name: '原餐', p: 20, c: 30, f: 10 });
    assert.equal(S.updateFoodEntry('missing', { kcal: 100 }).ok, false);
    assert.equal(S.updateFoodEntry('f1', { kcal: -10 }).ok, false);
    assert.equal(S.updateFoodEntry('f1', { p: 9999 }).ok, false);
    assert.equal(S.updateFoodEntry('f1', { name: '' }).ok, false);
    const r = S.updateFoodEntry('f1', { name: '调整后', kcal: 420, p: 25, c: 40, f: 12 });
    assert.equal(r.ok, true);
    const e = S.getFoodsByDate(TODAY)[0];
    assert.equal(e.name, '调整后');
    assert.equal(e.kcal, 420);
    assert.equal(e.p, 25);
    assert.equal(e.c, 40);
    assert.equal(e.f, 12);
    assert.equal(e.date, TODAY, '日期与身份字段不被改写');
  });

  test('常吃餐模板校验、去重、导出导入与用户隔离', () => {
    const ctx = loggedInContext();
    const S = ctx.BalanceStore;
    assert.equal(S.saveMealTemplate({ name: '', kcal: 300, p: 10, c: 30, f: 8 }).ok, false);
    assert.equal(S.saveMealTemplate({ name: '鸡胸沙拉', meal: '午餐', kcal: 99999, p: 1, c: 1, f: 1 }).ok, false);
    const r = S.saveMealTemplate({ name: '鸡胸沙拉', meal: '午餐', kcal: 420, p: 38, c: 32, f: 12 });
    assert.equal(r.ok, true);
    assert.equal(S.getMealTemplates().length, 1);
    const r2 = S.saveMealTemplate({ name: '鸡胸沙拉', meal: '午餐', kcal: 450, p: 40, c: 34, f: 12 });
    assert.equal(r2.ok, true);
    assert.equal(S.getMealTemplates().length, 1, '同名同餐次覆盖而非堆积');
    assert.equal(S.getMealTemplates()[0].kcal, 450);
    const snap = S.exportData();
    assert.equal(snap.mealTemplates.length, 1);

    S.logout();
    S.register('bob', 'password1');
    assert.equal(S.getMealTemplates().length, 0, '常吃餐按用户隔离');
    assert.equal(S.importData(snap, { mode: 'merge' }).ok, true);
    assert.equal(S.getMealTemplates().length, 1);
    assert.equal(S.importData({ mealTemplates: [{ name: '非法', kcal: -1, p: 0, c: 0, f: 0 }] }).imported.mealTemplates, 1, '非法模板被过滤');
    S.deleteMealTemplate(S.getMealTemplates()[0].id);
    assert.equal(S.getMealTemplates().length, 0);
  });

  test('围度与体脂同日合并、单指标删除、校验与导出导入', () => {
    const ctx = loggedInContext();
    const S = ctx.BalanceStore;
    assert.equal(S.addBodyMetric({ date: 'bad-date', waist: 80 }).ok, false);
    assert.equal(S.addBodyMetric({ date: TODAY }).ok, false, '至少填写一项指标');
    assert.equal(S.addBodyMetric({ date: TODAY, waist: 999 }).ok, false);
    assert.equal(S.addBodyMetric({ date: TODAY, bodyFat: 1 }).ok, false);
    assert.equal(S.addBodyMetric({ date: TODAY, waist: 82, bodyFat: 22.5 }).ok, true);
    assert.equal(S.addBodyMetric({ date: TODAY, hip: 96 }).ok, true);
    assert.equal(S.getBodyMetrics().length, 1, '同日同指标合并为一条');
    assert.equal(S.getBodyMetrics()[0].waist, 82);
    assert.equal(S.getBodyMetrics()[0].hip, 96);
    assert.equal(S.getBodyMetrics()[0].bodyFat, 22.5);
    const snap = S.exportData();
    assert.equal(snap.bodyMetrics.length, 1);

    S.deleteBodyMetric(TODAY, 'waist');
    assert.equal(S.getBodyMetrics()[0].waist, undefined, '只删除当前指标');
    assert.equal(S.getBodyMetrics()[0].hip, 96);
    S.deleteBodyMetric(TODAY, 'hip');
    assert.equal(S.getBodyMetrics()[0].bodyFat, 22.5);
    S.deleteBodyMetric(TODAY, 'bodyFat');
    assert.equal(S.getBodyMetrics().length, 0, '最后一项删除后移除整日记录');

    assert.equal(S.importData(snap, { mode: 'merge' }).ok, true);
    assert.equal(S.getBodyMetrics().length, 1);
    assert.equal(S.importData({ bodyMetrics: [{ date: TODAY, waist: 999 }] }).imported.bodyMetrics, 1, '非法围度被过滤');
    S.logout();
    S.register('bob', 'password1');
    assert.equal(S.getBodyMetrics().length, 0, '围度体脂按用户隔离');
    S.resetAll();
    assert.equal(S.getBodyMetrics().length, 0);
  });
});
