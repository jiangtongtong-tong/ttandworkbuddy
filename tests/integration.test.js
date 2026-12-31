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

  test('统一社区 feed 渲染含时间、点赞状态与卡片结构', () => {
    const ctx = loggedInContext({ loadExtras: true });
    const App = ctx.BalanceApp;
    const posts = ctx.BalanceStore.getPosts();
    const html = App.postCardHTML(posts[0], 'community');
    assert.ok(html.includes('post-card'));
    assert.ok(html.includes('cf-cover-cat'));
    assert.ok(html.includes(posts[0].title || posts[0].text || ''));
    assert.ok(typeof App.timeAgo(new Date(Date.now() - 3600000).toISOString()) === 'string');
    assert.ok(App.timeAgo(new Date(Date.now() - 86400000 * 5).toISOString()).includes('天'));
  });

  test('统一社区按饮食/运动分类过滤后渲染', () => {
    const ctx = loggedInContext({ loadExtras: true });
    const UI = ctx.BalanceCommunityForumUI;
    assert.equal(typeof UI.setCategory, 'function');
    UI.setCategory('运动');
    assert.equal(UI.state.community.category, '运动');
    const dietPosts = ctx.BalanceStore.getPosts().map(p => ctx.BalanceCommunityForum.parsePost(p, 'community'));
    assert.ok(dietPosts.some(p => p.category === '饮食'));
    assert.ok(dietPosts.some(p => p.category === '运动'));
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

  test('导入按钮绑定与体重卡 EMA 趋势行渲染', () => {
    const ctx = loggedInContext();
    const { BalanceApp: App, BalanceStore: S } = ctx;
    App.init();
    assert.doesNotThrow(() => ctx.document.querySelector('#importDataBtn').dispatch('click'));
    for (let i = 0; i < 5; i++) {
      const d = new Date(2026, 11, 20 - i, 12);
      const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      S.addWeight({ date: key, weight: 70 - i * 0.2 });
    }
    S.setWeightGoal(65);
    App.renderWeightCard();
    assert.ok(ctx.document.querySelector('#weightProgress').innerHTML.includes('EMA 趋势'));
  });

  test('补记历史日期时保留所选日期并推断合法餐次', () => {
    const ctx = loggedInContext();
    const { BalanceApp: App, BalanceStore: S } = ctx;
    App.bindDashboard();
    const doc = ctx.document;
    doc.querySelector('#diaryDate').value = '2026-11-11';
    doc.querySelector('#diaryName').value = '鸡胸肉';
    doc.querySelector('#diaryKcal').value = '200';
    doc.querySelector('#diaryForm').dispatch('submit');
    const entry = S.getFoodLog()[0];
    assert.equal(entry.date, '2026-11-11');
    assert.ok(['早餐', '午餐', '晚餐', '加餐'].includes(entry.meal));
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

  test('专属计划展示本周检查区块，应用建议会同步目标热量', () => {
    const ctx = loggedInContext({ exposeInternals: true });
    const { BalanceApp: App, BalanceEngine: E, BalanceStore: S, __test: H } = ctx;
    const plan = E.buildPlan(PROFILE);
    S.savePlan(plan);
    App.renderPlan(plan);
    let html = ctx.document.querySelector('#planResult').innerHTML;
    assert.ok(html.includes('本周检查'), '记录不足时也应展示待解锁提示');
    assert.ok(html.includes('不足 7 天'));
    assert.ok(H.adaptiveBoxHTML({ ready: false, reason: '测试提示' }).includes('测试提示'));
    assert.ok(H.adaptiveBoxHTML({ ready: true, observedTDEE: 2100, baselineTDEE: 2000, weeklyRateKg: -0.2, suggestedKcal: 1700, loggedDays: 21, windowDays: 21, deltaKcal: -100, note: '温和调整' }).includes('data-apply-adaptive="1700"'));

    // 21 天充分记录后应给出可应用的建议，并通过委托按钮落到目标热量
    const days = [];
    const today = new Date();
    for (let i = 0; i < 21; i++) {
      // 相对今天生成 21 天本地日期，避免硬编码日期随时间推移导致测试失效
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i, 12);
      days.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'));
    }
    days.forEach(date => {
      S.addFoodEntry({ id: 'f' + date, date, kcal: 2000 });
      S.addWeight({ date, weight: 70 - days.indexOf(date) * 0.05 });
    });
    const a = H.adaptiveCheck(plan);
    assert.equal(a.ready, true);
    ctx.document.querySelector('#planResult').innerHTML = H.adaptiveBoxHTML(a);
    App.bindPlan();
    // 委托绑定在 #planResult 上，用模拟的 closest 返回按钮触发
    const resultBox = ctx.document.querySelector('#planResult');
    const fakeBtn = { getAttribute: () => String(a.suggestedKcal) };
    resultBox.dispatch('click', { target: { closest: () => fakeBtn }, preventDefault() {} });
    assert.equal(S.getKcalGoal(), a.suggestedKcal);
    assert.equal(Number(ctx.document.querySelector('#recipeKcal').value), a.suggestedKcal);
  });

  test('饮食日记支持逐项宏量编辑与合计更新', () => {
    const ctx = loggedInContext({ exposeInternals: true });
    const { BalanceApp: App, BalanceStore: S, __test: H } = ctx;
    assert.equal(H.entryMacros({ p: 20, c: 30, f: 10 }), 'P 20 / C 30 / F 10 g');
    assert.equal(H.entryMacros({ kcal: 300 }), '');
    S.addFoodEntry({ id: 'e1', date: new Date().getFullYear() + '-' + String(new Date().getMonth() + 1).padStart(2, '0') + '-' + String(new Date().getDate()).padStart(2, '0'), kcal: 300, name: '鸡胸肉', p: 30 });
    App.renderDiary();
    assert.ok(ctx.document.querySelector('#diaryList').innerHTML.includes('diary-edit'));
    assert.ok(ctx.document.querySelector('#diaryList').innerHTML.includes('P 30 / C 0 / F 0 g'));
    App.diaryEditingId = 'e1';
    App.renderDiary();
    const doc = ctx.document;
    assert.ok(doc.querySelector('#diaryList').innerHTML.includes('diary-edit-form'));
    doc.querySelector('#diaryEditForm .de-name').value = '鸡胸肉沙拉';
    doc.querySelector('#diaryEditForm .de-kcal').value = '380';
    doc.querySelector('#diaryEditForm .de-p').value = '35';
    doc.querySelector('#diaryEditForm .de-c').value = '12';
    doc.querySelector('#diaryEditForm .de-f').value = '18';
    doc.querySelector('#diaryEditForm').dispatch('submit');
    assert.equal(S.getFoodLog()[0].kcal, 380);
    assert.equal(S.getFoodLog()[0].p, 35);
    assert.equal(S.getFoodLog()[0].f, 18);
    assert.equal(App.diaryEditingId, null);
    assert.ok(doc.querySelector('#diaryList').innerHTML.includes('380'));
  });

  test('食物库快速补记自动换算热量与宏量，自定义食物可录入', () => {
    const ctx = loggedInContext();
    const { BalanceApp: App, BalanceStore: S } = ctx;
    App.bindDashboard();
    const doc = ctx.document;
    doc.querySelector('#diaryFoodPick').value = 'chicken_breast';
    doc.querySelector('#diaryGrams').value = '150';
    doc.querySelector('#diaryFoodPick').dispatch('change');
    assert.equal(doc.querySelector('#diaryName').value, '鸡胸肉');
    assert.equal(Number(doc.querySelector('#diaryKcal').value), 248);
    assert.ok(App.diaryPickMacros && App.diaryPickMacros.p === 46.5);
    doc.querySelector('#diaryForm').dispatch('submit');
    assert.equal(S.getFoodLog()[0].name, '鸡胸肉');
    assert.equal(S.getFoodLog()[0].kcal, 248);
    assert.equal(S.getFoodLog()[0].p, 46.5);
    assert.equal(App.diaryPickMacros, null);

    App.bindSettings();
    doc.querySelector('#customFoodName').value = '自制蛋白棒';
    doc.querySelector('#customFoodCat').value = 'protein';
    doc.querySelector('#customFoodKcal').value = '350';
    doc.querySelector('#customFoodP').value = '30';
    doc.querySelector('#customFoodC').value = '30';
    doc.querySelector('#customFoodF').value = '10';
    doc.querySelector('#customFoodForm').dispatch('submit');
    assert.equal(S.getCustomFoods().length, 1);
    assert.ok(doc.querySelector('#customFoodList').innerHTML.includes('自制蛋白棒'));
    assert.ok(doc.querySelector('#diaryFoodPick').innerHTML.includes('我的自定义食物'));
  });

  test('首页宏量进度 / 日记餐次分组与复用 / 围度体脂 / 周预算联动渲染', () => {
    const ctx = loggedInContext();
    const { BalanceApp: App, BalanceStore: S } = ctx;
    const doc = ctx.document;
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    const today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    d.setDate(d.getDate() - 1);
    const yesterday = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());

    S.setKcalGoal(1800);
    S.addFoodEntry({ id: 'f1', date: today, meal: '早餐', name: '燕麦牛奶', kcal: 300, p: 14, c: 46, f: 6, time: '08:00' });
    S.addFoodEntry({ id: 'f2', date: today, meal: '晚餐', name: '鸡胸肉', kcal: 400, p: 40, c: 10, f: 12, time: '19:00' });
    S.addFoodEntry({ id: 'f3', date: yesterday, meal: '午餐', name: '牛肉饭', kcal: 620, p: 32, c: 80, f: 16, time: '12:30' });
    S.addBodyMetric({ date: today, waist: 82, bodyFat: 22.5 });

    App.bindDashboard();
    const macroHTML = doc.querySelector('#macroTracker').innerHTML;
    assert.ok(macroHTML.includes('今日营养素') && macroHTML.includes('蛋白质') && macroHTML.includes('54 / '), '蛋白质合计为当日 14 + 40 = 54g');
    const diaryHTML = doc.querySelector('#diaryList').innerHTML;
    assert.ok(diaryHTML.includes('早餐') && diaryHTML.includes('晚餐'), '日记按餐次分组');
    assert.ok(diaryHTML.includes('燕麦牛奶') && diaryHTML.includes('☆ 常吃'));
    assert.ok(doc.querySelector('#bodyMetricChart').innerHTML.includes('腰围趋势折线图'));
    const budgetHTML = doc.querySelector('#weekBudget').innerHTML;
    assert.ok(budgetHTML.includes('周热量预算') && budgetHTML.includes('日均摄入'));

    // 一键复用：复制昨天 → 新记录进入今天
    doc.querySelector('#diaryCopyYesterday').dispatch('click');
    assert.ok(S.getFoodsByDate(today).some(e => e.name === '牛肉饭' && e.source === 'copy'));
    assert.equal(S.getFoodsByDate(today).length, 3);

    // 常吃餐模板保存与一键添加
    const tpl = S.saveMealTemplate({ name: '鸡胸肉', meal: '晚餐', kcal: 400, p: 40, c: 10, f: 12 });
    assert.equal(tpl.ok, true);
    App.renderDiaryTemplates();
    assert.ok(doc.querySelector('#diaryTemplates').innerHTML.includes('鸡胸肉'));
    assert.equal(S.getMealTemplates().length, 1);
  });
});
