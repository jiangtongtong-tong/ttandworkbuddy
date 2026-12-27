/** 打卡挑战中心：纯逻辑 + Store 持久化隔离 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createContext, loggedInContext } = require('./helpers');

function logic() { return createContext({ loadExtras: true }).BalanceChallengeLogic; }
const plain = x => JSON.parse(JSON.stringify(x));

describe('打卡挑战纯逻辑', () => {
  test('内置挑战定义完整且分类覆盖饮食/运动/习惯', () => {
    const L = logic();
    assert.equal(L.CHALLENGES.length, 6);
    assert.ok(L.CHALLENGES.every(c => c.id && c.title && c.days >= 3 && c.topic && c.badge && c.task));
    const cats = new Set(L.CHALLENGES.map(c => c.category));
    assert.deepEqual(Array.from(cats).sort(), ['food', 'habit', 'sport']);
  });

  test('本地日期工具不产生 UTC 偏移，跨月加减正确', () => {
    const L = logic();
    assert.equal(L.dateKey(new Date(2026, 11, 27, 23, 30)), '2026-12-27');
    assert.equal(L.addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(L.addDays('2026-03-01', -1), '2026-02-28');
    assert.equal(L.diffDays('2026-12-25', '2026-12-27'), 2);
    assert.deepEqual(plain(L.lastNDays('2026-12-27', 3)), ['2026-12-25', '2026-12-26', '2026-12-27']);
  });

  test('calcStreak 支持今日锚点、昨日锚点与历史最长连续', () => {
    const L = logic();
    assert.deepEqual(plain(L.calcStreak(['2026-12-25', '2026-12-26', '2026-12-27'], '2026-12-27')), { current: 3, best: 3 });
    assert.deepEqual(plain(L.calcStreak(['2026-12-24', '2026-12-25', '2026-12-26'], '2026-12-27')), { current: 3, best: 3 });
    assert.deepEqual(plain(L.calcStreak(['2026-12-20', '2026-12-25', '2026-12-27'], '2026-12-27')), { current: 1, best: 1 });
    assert.deepEqual(plain(L.calcStreak(['2026-12-20', '2026-12-21', '2026-12-27'], '2026-12-27')), { current: 1, best: 2 });
    assert.deepEqual(plain(L.calcStreak([], '2026-12-27')), { current: 0, best: 0 });
    assert.equal(L.calcStreak(['2026-12-26', '2026-12-27'], '2026-12-27').current, 2);
  });

  test('calcProgress 计算完成率、剩余与今日状态', () => {
    const L = logic();
    const c = L.CHALLENGES[0]; // 7 天
    const entry = { joinedAt: '2026-12-25', checkins: ['2026-12-25', '2026-12-26', '2026-12-27'] };
    const p = L.calcProgress(c, entry, '2026-12-27');
    assert.equal(p.joined, true);
    assert.equal(p.done, 3);
    assert.equal(p.remaining, 4);
    assert.equal(p.percent, 43);
    assert.equal(p.streak, 3);
    assert.equal(p.todayDone, true);
    assert.equal(p.completed, false);
    const done = L.calcProgress(c, { checkins: Array.from({ length: 7 }, (_, i) => '2026-12-2' + (i + 1)) }, '2026-12-27');
    assert.equal(done.completed, true);
    assert.equal(done.percent, 100);
  });

  test('buildCalendar 区分加入前、未打卡与已打卡', () => {
    const L = logic();
    const cells = L.buildCalendar({ joinedAt: '2026-12-24', checkins: ['2026-12-25', '2026-12-27'] }, '2026-12-27', 1);
    assert.equal(cells.length, 7);
    assert.equal(cells[cells.length - 1].date, '2026-12-27');
    assert.equal(cells[cells.length - 1].state, 'done');
    assert.equal(cells[cells.length - 2].state, 'missed');
    assert.equal(cells[cells.length - 3].state, 'done');
    assert.equal(cells[0].state, 'before');
  });

  test('checkinEligible 读取饮食/运动/饮水真实记录', () => {
    const L = logic();
    const byType = t => L.CHALLENGES.find(c => c.autoType === t);
    assert.equal(L.checkinEligible(byType('food'), { food: 0 }).ok, false);
    assert.equal(L.checkinEligible(byType('food'), { foodLog: [{ id: 'f1' }] }).ok, true);
    assert.equal(L.checkinEligible(byType('sport'), { logs: [] }).ok, false);
    assert.equal(L.checkinEligible(byType('sport'), { sport: 1 }).ok, true);
    assert.equal(L.checkinEligible(byType('water'), { water: 1500, waterGoal: 2000 }).ok, false);
    assert.equal(L.checkinEligible(byType('water'), { water: 2100, waterGoal: 2000 }).ok, true);
    const custom = L.makeCustom({ title: '每天阅读', days: 14 }, '2026-12-27').challenge;
    assert.equal(L.checkinEligible(custom, {}).ok, true);
  });

  test('filterChallenges 与 overview 按分类、状态与关键词筛选并汇总', () => {
    const L = logic();
    const state = {
      joined: {
        food7: { joinedAt: '2026-12-25', checkins: ['2026-12-25', '2026-12-26', '2026-12-27'] },
        sport21: { joinedAt: '2026-12-26', checkins: ['2026-12-26', '2026-12-27'] }
      },
      created: []
    };
    const all = L.allChallenges(state);
    assert.equal(L.filterChallenges(all, state, { category: 'food', today: '2026-12-27' }).length, 2);
    assert.equal(L.filterChallenges(all, state, { status: 'joined', today: '2026-12-27' }).length, 2);
    assert.equal(L.filterChallenges(all, state, { status: 'todo', today: '2026-12-27' }).length, 4);
    assert.equal(L.filterChallenges(all, state, { query: '饮水', today: '2026-12-27' }).length, 1);
    const ov = L.overview(all, state, '2026-12-27');
    assert.equal(ov.totalCheckins, 5);
    assert.equal(ov.bestStreak, 3);
    assert.equal(ov.active, 2);
    assert.equal(ov.todayDone, 2);
    assert.equal(ov.todayTotal, 2);
    assert.equal(ov.dayCounts['2026-12-27'], 2);
  });

  test('rankMembers 将真实用户进度并入排行且按完成天数排序', () => {
    const L = logic();
    const c = L.CHALLENGES[0];
    const ranks = L.rankMembers(c, { joinedAt: '2026-12-21', checkins: ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'] }, '2026-12-27', 6);
    const me = ranks.find(r => r.isMe);
    assert.equal(me.done, 7);
    assert.equal(me.rank, 1);
    assert.equal(ranks.length, 7);
    for (let i = 1; i < ranks.length; i++) assert.ok(ranks[i - 1].done >= ranks[i].done);
  });

  test('自定义挑战校验与创建', () => {
    const L = logic();
    assert.equal(L.validateCustom({ title: 'a', days: 10 }).ok, false);
    assert.equal(L.validateCustom({ title: '每天阅读', days: 2 }).ok, false);
    assert.equal(L.validateCustom({ title: '每天阅读', days: 61 }).ok, false);
    assert.equal(L.validateCustom({ title: '每天阅读', days: 21, category: 'invalid' }).ok, true);
    const r = L.makeCustom({ title: '每天阅读', days: 21, category: 'habit', icon: '📖', task: '睡前读书' }, '2026-12-27');
    assert.equal(r.ok, true);
    assert.match(r.challenge.id, /^custom-/);
    assert.equal(r.challenge.category, 'habit');
    assert.equal(r.challenge.autoType, 'manual');
    assert.equal(r.challenge.days, 21);
  });

  test('normalizeState 清洗异常输入', () => {
    const L = logic();
    assert.deepEqual(plain(L.normalizeState(null)), { joined: {}, created: [] });
    const clean = L.normalizeState({ joined: { food7: { checkins: ['2026-12-27', 'bad', '2026-12-27'] } }, created: [{ id: 'x', title: '自定' }, null] });
    assert.deepEqual(plain(clean.joined.food7.checkins), ['2026-12-27']);
    assert.equal(clean.created.length, 1);
  });
});

describe('打卡挑战持久化', () => {
  test('加入、打卡、重复打卡、退出与容量上限', () => {
    const S = loggedInContext().BalanceStore;
    assert.equal(S.checkinChallenge('food7', '2026-12-27').ok, false);
    assert.equal(S.joinChallenge('food7'), true);
    assert.equal(S.joinChallenge('food7'), true);
    assert.equal(S.checkinChallenge('food7', '2026-12-27').ok, true);
    const dup = S.checkinChallenge('food7', '2026-12-27');
    assert.equal(dup.ok, false);
    assert.equal(dup.duplicate, true);
    assert.equal(S.getChallengeState().joined.food7.checkins.length, 1);
    assert.equal(S.checkinChallenge('food7', '2026-12-28', '轻食一碗').ok, true);
    assert.equal(S.getChallengeState().joined.food7.notes['2026-12-28'], '轻食一碗');
    // 超出 120 条从尾部截断
    const st = S.getChallengeState();
    st.joined.food7.checkins = Array.from({ length: 130 }, (_, i) => '2026-01-' + String((i % 28) + 1).padStart(2, '0'));
    S.saveChallengeState(st);
    assert.equal(S.checkinChallenge('food7', '2026-12-29').ok, true);
    assert.equal(S.getChallengeState().joined.food7.checkins.length, 120);
    assert.equal(S.leaveChallenge('food7'), true);
    assert.equal(S.getChallengeState().joined.food7, undefined);
  });

  test('自定义挑战创建与用户隔离、导出导入、resetAll 清理', () => {
    const ctx = loggedInContext({ name: 'alice' });
    const S = ctx.BalanceStore;
    const L = logic();
    const made = L.makeCustom({ title: '每天拉伸', days: 14 }, L.dateKey());
    assert.equal(S.createChallenge(made.challenge), true);
    assert.equal(S.getChallengeState().created.length, 1);
    assert.equal(S.getChallengeState().joined[made.challenge.id].joinedAt, L.dateKey());
    const snap = S.exportData();
    assert.equal(snap.challenges.created.length, 1);

    S.logout();
    S.register('bob', 'password1');
    assert.equal(S.getChallengeState().created.length, 0);
    assert.equal(S.importData(snap, { mode: 'merge' }).ok, true);
    assert.equal(S.getChallengeState().created.length, 1);
    assert.equal(S.importData({ schemaVersion: 1, challenges: { joined: [] } }, { mode: 'merge' }).ok, false);
    S.resetAll();
    assert.equal(S.getChallengeState().created.length, 0);
  });
});
