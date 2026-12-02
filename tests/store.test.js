/** 存储层单元测试：用户体系、按用户隔离、社区、日志、日记、体重、目标、重置 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createContext, loggedInContext } = require('./helpers');

const TODAY = '2026-12-02';

describe('存储层', () => {
  test('注册/登录校验密码长度、重名与错误密码', () => {
    const S = createContext().BalanceStore;
    assert.equal(S.register('a', '123456').ok, false, '6 位密码应被拒绝');
    assert.equal(S.register('a', 'password1').ok, true);
    assert.equal(S.register('a', 'password1').ok, false, '重名应被拒绝');
    assert.equal(S.currentUser(), 'a');
    S.logout();
    assert.equal(S.currentUser(), null);
    assert.equal(S.login('a', 'wrongpass').ok, false);
    assert.equal(S.login('nobody', 'password1').ok, false);
    assert.equal(S.login('a', 'password1').ok, true);
    assert.equal(S.checkPassword('1234567').ok, true);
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

  test('社区：共享种子数据、点赞可切换、评论与发帖', () => {
    const ctx = createContext();
    const S = ctx.BalanceStore;
    S.register('u', 'password1');
    const posts = S.getPosts();
    assert.ok(posts.length > 0, '应有种子帖子');
    const id = posts[0].id;
    const before = posts[0].likes;
    S.toggleLike(id);
    assert.equal(S.getPosts().find(p => p.id === id).likes, before + 1);
    S.toggleLike(id);
    assert.equal(S.getPosts().find(p => p.id === id).likes, before);
    S.addPost({ id: 'new', title: '测试帖' });
    assert.equal(S.getPosts()[0].id, 'new');

    const sportPosts = S.getSportPosts();
    assert.ok(sportPosts.length > 0);
    const sid = sportPosts[0].id;
    S.addSportComment(sid, { user: 'u', text: '加油' });
    assert.ok(S.getSportPosts().find(p => p.id === sid).comments.some(c => c.text === '加油'));
    S.toggleSportLike(sid);
    assert.equal(S.getSportPosts().find(p => p.id === sid).liked, true);
    S.addSportPost({ id: 'snew', title: '运动帖' });
    assert.equal(S.getSportPosts()[0].id, 'snew');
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

  test('requireAuth 未登录时返回 false，登录后返回 true', () => {
    const S = createContext().BalanceStore;
    assert.equal(S.requireAuth(), false);
    S.register('u', 'password1');
    assert.equal(S.requireAuth(), true);
  });
});
