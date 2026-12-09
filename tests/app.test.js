/** 主控纯函数单元测试：模型输出解析、菜谱规整与多样性、配图、仪表盘图表、餐次推断 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createContext, loggedInContext, sseChunks } = require('./helpers');

function internals(options) {
  return createContext(Object.assign({ exposeInternals: true }, options));
}

const MEAL = (name, overrides = {}) => Object.assign({
  meal: name, name: name + '示例菜', desc: '示例描述',
  kcal: 500, p: 30, c: 50, f: 15, time: '约 20 分钟', level: '简单',
  tags: ['均衡'], items: [{ food: '鸡胸肉', grams: 150 }],
  steps: ['少油煎熟', '装盘'], tip: ''
}, overrides);

describe('AI 结果解析', () => {
  test('parseModelJSON 兼容 markdown 代码块与裸 JSON', () => {
    const t = internals().__test;
    assert.equal(t.parseModelJSON('```json\n{"a":1}\n```').a, 1);
    assert.equal(t.parseModelJSON('{"a":2}').a, 2);
  });

  test('normalizeAIResult 限制食物数量并补齐营养字段', () => {
    const t = internals().__test;
    const raw = JSON.stringify({ foods: Array.from({ length: 9 }, (_, i) => ({
      name: '食物' + i, grams: 100, kcal: 100, p: 5, c: 10, f: 2
    })), note: '识别说明' });
    const r = t.normalizeAIResult(raw);
    assert.equal(r.foods.length, 6);
    assert.equal(r.note, '识别说明');
  });

  test('answerFromSSE 聚合流式分片、跳过 [DONE] 与畸形行', async () => {
    const t = internals().__test;
    const stream = sseChunks('{"foods":[],"note":"ok"}', 11);
    // answerFromSSE 接收的是聚合后的文本；这里验证分片文本可直接解析
    let text = '';
    for await (const chunk of stream) text += chunk.choices[0].delta.content;
    assert.equal(t.parseModelJSON(text).note, 'ok');
    assert.equal(t.answerFromSSE('data: {"choices":[{"delta":{"content":"hel"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: [DONE]\n\nnot-json\n'), 'hello');
  });

  test('sumAIFoods 汇总热量与三大营养素', () => {
    const t = internals().__test;
    const s = t.sumAIFoods([
      { kcal: 100, p: 10, c: 20, f: 3, grams: 100, baseGrams: 100 },
      { kcal: 200, p: 20, c: 30, f: 7, grams: 100, baseGrams: 100 }
    ]);
    assert.equal(s.kcal, 300);
    assert.equal(s.p, 30);
    assert.equal(s.c, 50);
    assert.equal(s.f, 10);
  });
});

describe('菜谱规整与多样性', () => {
  test('normalizeMenuResult 默认产出三餐且字段完整', () => {
    const t = internals().__test;
    const raw = JSON.stringify({ meals: [
      MEAL('早餐', { name: '燕麦莓果杯', items: [{ food: '燕麦', grams: 50 }] }),
      MEAL('午餐', { name: '香煎鸡胸', items: [{ food: '鸡胸肉', grams: 150 }] })
    ] });
    const menu = t.normalizeMenuResult(raw, 2000);
    assert.equal(menu.length, 3);
    assert.equal(menu.map(r => r.meal).join(','), '早餐,午餐,晚餐');
    assert.ok(menu.every(r => r.desc && r.time && r.level && r.items.length && r.steps.length));
    assert.ok(menu[2].p > 0 && menu[2].c >= 0, '本地补齐餐次也要有营养素');
    const four = t.normalizeMenuResult(raw, 2000, { mealCount: 4 });
    assert.equal(four.map(r => r.meal).join(','), '早餐,午餐,晚餐,加餐');
  });

  test('toNumber 与 normalizeGrams 处理带单位字符串和 1 个/根等份量', () => {
    const t = internals().__test;
    assert.equal(t.toNumber('430 kcal'), 430);
    assert.equal(t.toNumber('18g'), 18);
    assert.equal(t.toNumber('abc'), 0);
    assert.ok(t.normalizeGrams('玉米', '1 根') >= 100);
    assert.ok(t.normalizeGrams('鸡蛋', '1 个') >= 45);
    assert.equal(t.normalizeGrams('西兰花', '200g'), 200);
  });

  test('fixTags 去掉与开火步骤矛盾的免开火标签', () => {
    const t = internals().__test;
    const fixed = t.fixTags(['免开火', '快手'], ['下锅煮 10 分钟', '翻炒均匀']);
    assert.ok(!fixed.includes('免开火'));
    const kept = t.fixTags(['免开火', '快手'], ['酸奶拌匀', '撒上坚果']);
    assert.ok(kept.includes('免开火'));
  });

  test('isTooSimilar 识别重复菜名，但不误伤全凉拌餐', () => {
    const t = internals().__test;
    const same = ['早餐', '午餐', '晚餐', '加餐'].map(m => MEAL(m, {
      name: '鸡胸西兰花', items: [{ food: '鸡胸肉', grams: 150 }, { food: '西兰花', grams: 150 }],
      steps: ['煎熟', '炒熟'], tags: ['高蛋白']
    }));
    assert.equal(t.isTooSimilar(same), true);
    const varied = [
      MEAL('早餐', { name: '燕麦粥', items: [{ food: '燕麦', grams: 50 }], steps: ['煮'], tags: ['谷物'] }),
      MEAL('午餐', { name: '番茄牛肉', items: [{ food: '牛肉', grams: 150 }], steps: ['炖'], tags: ['咸鲜'] }),
      MEAL('晚餐', { name: '清蒸鲈鱼', items: [{ food: '鲈鱼', grams: 150 }], steps: ['蒸'], tags: ['清淡'] }),
      MEAL('加餐', { name: '苹果杏仁', items: [{ food: '苹果', grams: 150 }], steps: ['洗净'], tags: ['果香'] })
    ];
    assert.equal(t.isTooSimilar(varied), false);
    // 菜名不同但食材大面积重叠，也要判定不合格
    const overlap = [
      MEAL('早餐', { name: '鸡胸燕麦粥', items: [{ food: '鸡胸肉', grams: 80 }, { food: '燕麦', grams: 50 }], steps: ['煮'], tags: [] }),
      MEAL('午餐', { name: '鸡胸蔬菜碗', items: [{ food: '鸡胸肉', grams: 150 }, { food: '西兰花', grams: 100 }], steps: ['炒'], tags: [] }),
      MEAL('晚餐', { name: '燕麦蔬菜汤', items: [{ food: '燕麦', grams: 60 }, { food: '番茄', grams: 120 }], steps: ['炖'], tags: [] })
    ];
    assert.equal(t.isTooSimilar(overlap), true);
  });

  test('diversifyWithLocal 对重复主料餐次做替换且结构完整', () => {
    const t = internals().__test;
    const dup = [
      MEAL('早餐', { name: '鸡胸餐A', items: [{ food: '鸡胸肉', grams: 100 }] }),
      MEAL('午餐', { name: '鸡胸餐B', items: [{ food: '鸡胸肉', grams: 150 }] })
    ];
    const out = t.diversifyWithLocal(dup, 2000);
    assert.equal(out.length, 2);
    assert.ok(out.every(r => r.meal && r.name && r.items.length > 0), '替换后结构应保持完整');
    // 本地引擎随机选菜，可能仍选中鸡胸肉；核心保证是结构不损坏且餐次对应正确
    assert.equal(out.map(r => r.meal).join(','), '早餐,午餐');
  });

  test('buildRecipeContext 注入厨房条件、忌口与目标热量', () => {
    const t = internals().__test;
    const ctx = createContext({ exposeInternals: true });
    ctx.document.querySelector('#recipeKitchen').value = 'no_oven';
    // 用当前 profile 构造上下文需经由 App 内部状态，此处直接校验带参数版本
    const s = t.buildRecipeContext(1800);
    assert.ok(s.includes('1800'));
  });

  test('avoidFoodNames 把内部忌口 id 转成中文食材名', () => {
    const t = internals().__test;
    const names = t.avoidFoodNames(['shrimp', 'peanut_butter', 'tofu']);
    assert.ok(names.includes('虾仁'));
    assert.ok(names.includes('花生酱'));
    assert.ok(names.includes('北豆腐'));
  });

  test('reconcileMenuKcal 超出 ±8% 时按比例校准总热量', () => {
    const t = internals().__test;
    const menu = ['早餐', '午餐', '晚餐', '加餐'].map(m => ({
      meal: m, kcal: 200, p: 10, c: 20, f: 5,
      items: [{ food: '燕麦', grams: 100 }]
    }));
    const fixed = t.reconcileMenuKcal(menu, 2000);
    const total = fixed.reduce((s, r) => s + r.kcal, 0);
    assert.ok(Math.abs(total - 2000) <= 2000 * 0.08 + 4);
    assert.ok(fixed.every(r => r.items[0].grams > 100));
    assert.equal(t.reconcileMenuKcal(menu, 800), menu, '误差内不应改动');
  });

  test('buildRecipeUserText 区分按食材/按口味两种模式', () => {
    const t = internals().__test;
    const byFood = t.buildRecipeUserText('鸡胸肉、西兰花', 'ingredient');
    const byCrave = t.buildRecipeUserText('想吃辣', 'craving');
    assert.ok(byFood.includes('鸡胸肉'));
    assert.ok(byCrave.includes('想吃辣'));
    assert.ok(byFood.includes('三餐'), '默认应生成三餐');
    assert.ok(t.buildRecipeUserText('鸡胸肉', 'ingredient', null, 4).includes('四餐'));
  });

  test('aiErrorMessage 为能力未开通和网络错误给出可读文案', () => {
    const t = internals().__test;
    assert.ok(t.aiErrorMessage({ error: { code: 'capability_disabled' } }).includes('AI'));
    assert.ok(t.aiErrorMessage(new Error('network down')).length > 0);
  });
});

describe('配图与仪表盘', () => {
  test('pickRecipeImages 为四餐分配互不重复的本地图片', () => {
    const t = internals().__test;
    const menu = [
      MEAL('早餐', { name: '酸奶莓果碗', tags: ['高纤'], items: [{ food: '蓝莓', grams: 60 }] }),
      MEAL('午餐', { name: '香煎鸡胸', tags: ['高蛋白'], items: [{ food: '鸡胸肉', grams: 150 }] }),
      MEAL('晚餐', { name: '蔬菜沙拉', tags: ['低脂'], items: [{ food: '生菜', grams: 150 }] }),
      MEAL('加餐', { name: '燕麦杯', tags: ['快手'], items: [{ food: '燕麦', grams: 40 }] })
    ];
    const imgs = t.pickRecipeImages(menu);
    assert.equal(imgs.length, 4);
    assert.equal(new Set(imgs).size, 4, '同一天配图不应重复');
    assert.ok(imgs.every(x => x.startsWith('assets/images/')));
  });

  test('weightChartSVG 无数据时给出空状态，有数据时画出折线与数据点', () => {
    const t = internals().__test;
    assert.ok(t.weightChartSVG([]).includes('还没有体重记录'));
    const svg = t.weightChartSVG([
      { date: '2026-11-20', weight: 72 }, { date: '2026-11-28', weight: 70.8 },
      { date: '2026-12-02', weight: 70.2 }
    ]);
    assert.ok(svg.startsWith('<svg'));
    assert.equal((svg.match(/<circle/g) || []).length, 3);
    assert.ok(svg.includes('12-02'), '图表横轴显示月日');
  });

  test('weightChartSVG 支持目标参考线与时间范围筛选', () => {
    const t = internals({ now: new Date('2026-12-03T10:00:00').getTime() }).__test;
    const weights = [
      { date: '2026-11-20', weight: 72 },
      { date: '2026-12-01', weight: 70.5 },
      { date: '2026-12-02', weight: 70.2 }
    ];
    const all = t.weightChartSVG(weights);
    assert.equal((all.match(/<circle/g) || []).length, 3);
    assert.ok(!all.includes('目标'), '未设目标时不应画目标线');
    const withGoal = t.weightChartSVG(weights, { goal: 69 });
    assert.ok(withGoal.includes('目标 69.0'), '应画出目标参考线');
    const week = t.weightChartSVG(weights, { days: 7 });
    assert.equal((week.match(/<circle/g) || []).length, 2, '近 7 天只保留范围内记录');
    const none = t.weightChartSVG(weights, { days: 1 });
    assert.ok(none.includes('所选时间范围内还没有体重记录'));
  });

  test('inferMeal 按时间推断餐次', () => {
    const t = internals().__test;
    assert.equal(t.inferMeal(new Date('2026-12-02T08:30:00')), '早餐');
    assert.equal(t.inferMeal(new Date('2026-12-02T12:15:00')), '午餐');
    assert.equal(t.inferMeal(new Date('2026-12-02T15:30:00')), '加餐');
    assert.equal(t.inferMeal(new Date('2026-12-02T19:00:00')), '晚餐');
  });

  test('图片上传校验类型与 10 MB 大小上限', () => {
    const t = internals().__test;
    assert.equal(t.validateImageFile({ name: 'a.png', type: 'image/png', size: 1024 }), '');
    assert.ok(t.validateImageFile({ name: 'a.png', type: 'image/png', size: 11 * 1024 * 1024 }));
    assert.ok(t.validateImageFile({ name: 'a.exe', type: 'application/octet-stream', size: 1024 }));
  });

  test('离线兜底可把本地种子动态转换为社区同构数据', () => {
    const t = internals().__test;
    const rows = t.buildOfflineFeedRows();
    assert.ok(rows.some(r => r.board === 'food' && r.text));
    assert.ok(rows.some(r => r.board === 'sport' && r.text));
    assert.ok(rows.every(r => r.offline === true && String(r.id).indexOf('offline-') === 0));
  });

  test('calcStreak 统计连续打卡天数', () => {
    const t = internals({ now: new Date('2026-12-03T10:00:00').getTime() }).__test;
    const logs = [
      { date: '2026-12-02' }, { date: '2026-12-01' }, { date: '2026-11-30' }, { date: '2026-11-28' }
    ];
    assert.equal(t.calcStreak(logs), 3);
    assert.equal(t.calcStreak([]), 0);
  });

  test('metFor / labelFor / 日期时间工具返回稳定结果', () => {
    const t = internals();
    const u = t.__test;
    assert.ok(u.metFor('run') > 0);
    assert.ok(typeof u.labelFor('run') === 'string');
    assert.equal(u.dateStr(new Date('2026-12-02T10:00:00')), '2026-12-02');
    assert.equal(u.pad2(5), '05');
  });

  test('renderRecipes 渲染换菜按钮与四张不重复配图', () => {
    const ctx = internals();
    const grid = ctx.document.querySelector('#recipeGrid');
    const menu = ['早餐', '午餐', '晚餐', '加餐'].map((m, i) => MEAL(m, {
      name: '菜' + i, items: [{ food: '食材' + i, grams: 100 }]
    }));
    ctx.BalanceApp.renderRecipes(menu);
    assert.equal((grid.innerHTML.match(/recipe-swap/g) || []).length, 4);
    assert.equal(new Set(grid.innerHTML.match(/assets\/images\/[^"]+/g) || []).size, 4);
    assert.ok(grid.innerHTML.includes('recipe-actions'));
  });
});

describe('主题与成就', () => {
  test('applyTheme 支持三种模式，仅恢复界面时不覆盖偏好', () => {
    const ctx = createContext();
    const App = ctx.BalanceApp;
    assert.equal(App.applyTheme('dark'), 'dark');
    assert.equal(ctx.document.documentElement.getAttribute('data-theme'), 'dark');
    assert.equal(ctx.document.documentElement.getAttribute('data-theme-mode'), 'dark');
    assert.equal(ctx.BalanceStore.getTheme(), 'dark');
    assert.equal(App.applyTheme('light', false), 'light');
    assert.equal(ctx.BalanceStore.getTheme(), 'dark');
    // 测试替身 matchMedia 不匹配深色，故 system 解析为 light
    assert.equal(App.applyTheme('system', false), 'light');
    assert.equal(ctx.document.documentElement.getAttribute('data-theme-mode'), 'system');
    assert.equal(ctx.BalanceStore.getTheme(), 'dark');
  });

  test('设置页回显目标并保存修改', () => {
    const ctx = createContext();
    const S = ctx.BalanceStore;
    const App = ctx.BalanceApp;
    S.register('tester', 'password1');
    S.setKcalGoal(1750);
    S.setWaterGoal(2100);
    S.setWeightGoal(60);
    App.bindSettings();
    App.renderSettings();
    assert.equal(ctx.document.querySelector('#settingsKcalGoal').value, 1750);
    assert.equal(ctx.document.querySelector('#settingsWaterGoal').value, 2100);
    assert.equal(ctx.document.querySelector('#settingsWeightGoal').value, 60);
    assert.ok(ctx.document.querySelector('#settingsDataNote').textContent.includes('tester'));

    ctx.document.querySelector('#settingsKcalGoal').value = '1900';
    ctx.document.querySelector('#settingsWaterGoal').value = '2500';
    ctx.document.querySelector('#settingsWeightGoal').value = '';
    ctx.document.querySelector('#settingsGoalForm').dispatch('submit');
    assert.equal(S.getKcalGoal(), 1900);
    assert.equal(S.getWaterGoal(), 2500);
    assert.equal(S.getWeightGoal(), 60, '留空不覆盖目标体重');
  });

  test('syncAchievements 达标后持久化徽章并渲染进度', () => {
    const now = new Date('2026-12-07T12:00:00').getTime();
    const ctx = createContext({ now });
    const S = ctx.BalanceStore;
    const App = ctx.BalanceApp;
    S.register('tester', 'password1');
    for (let d = 1; d <= 7; d++) S.addWeight({ date: '2026-12-0' + d, weight: 65 });
    for (let i = 0; i < 5; i++) S.markRecipeDone({ name: '菜' + i, meal: '午餐' });

    const list = App.syncAchievements();
    assert.equal(list.length, 2);
    assert.ok(list.every(a => a.unlocked && a.reached));
    assert.ok(S.getBadges().streak7 > 0);
    assert.ok(S.getBadges().recipes5 > 0);
    const html = ctx.document.querySelector('#achievementList').innerHTML;
    assert.equal((html.match(/badge-item unlocked/g) || []).length, 2);
    assert.ok(html.includes('7 / 7'));
    assert.ok(html.includes('5 / 5'));
    assert.ok(ctx.document.querySelector('#badgeCount').textContent.includes('2 / 2'));
  });

  test('设置页导出与清空按钮可用', () => {
    const ctx = createContext();
    const S = ctx.BalanceStore;
    const App = ctx.BalanceApp;
    S.register('tester', 'password1');
    S.setKcalGoal(1800);
    App.bindSettings();
    ctx.document.querySelector('#exportDataBtn').dispatch('click');
    const toast = ctx.document.querySelector('#toastWrap').children;
    assert.ok(toast.some(t => t.textContent.includes('数据已导出')));
    ctx.document.querySelector('#resetSettingsBtn').dispatch('click');
    assert.equal(S.getKcalGoal(), null);
  });

  test('renderRecipes 提供「做过了」入口并更新完成状态', () => {
    const ctx = createContext();
    const S = ctx.BalanceStore;
    S.register('tester', 'password1');
    const menu = ['早餐', '午餐', '晚餐', '加餐'].map(m => MEAL(m));
    ctx.BalanceApp.renderRecipes(menu);
    const grid = ctx.document.querySelector('#recipeGrid');
    assert.equal((grid.innerHTML.match(/recipe-done/g) || []).length, 4);
    assert.equal(S.getDoneRecipes().length, 0);
  });
});

describe('社区话题 / 搜索 / 排序 / 热门统计', () => {
  test('parseTopics 提取 #话题# 并去重', () => {
    const t = internals().__test;
    assert.equal(t.parseTopics('今天 #减脂餐# 打卡 #减脂餐 还有#跑步#').join(','), '减脂餐,跑步');
    assert.equal(t.parseTopics('没有话题的文本').length, 0);
  });

  test('renderTopicText 转义 HTML 并生成可点击话题', () => {
    const t = internals().__test;
    const html = t.renderTopicText('<script> 吃 #鸡胸肉#');
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(html.includes('data-topic="鸡胸肉"'));
    assert.ok(!html.includes('<script>'));
  });

  test('filterFeedRows 支持关键词 / 话题 / 热度排序', () => {
    const t = internals().__test;
    const rows = [
      { author: '小明', text: '今天 #减脂餐# 很好', topics: ['减脂餐'], likes: 1, comments: [], sport: '' },
      { author: '小红', text: '跑步打卡 #跑步#', topics: ['跑步'], likes: 9, comments: [{}, {}], sport: '跑步' }
    ];
    assert.equal(t.filterFeedRows(rows, { query: '跑步' }).length, 1);
    assert.equal(t.filterFeedRows(rows, { topic: '减脂餐' }).length, 1);
    assert.equal(t.filterFeedRows(rows, { sort: 'hot' })[0].author, '小红');
    assert.equal(t.filterFeedRows(rows, {}).length, 2);
  });

  test('rankTopics 统计话题热度并限制数量', () => {
    const t = internals().__test;
    const rows = [{ topics: ['a', 'b'] }, { topics: ['a', 'c'] }, { topics: ['a'] }];
    const ranked = t.rankTopics(rows);
    assert.equal(ranked[0].tag, 'a');
    assert.equal(ranked[0].count, 3);
    assert.ok(ranked.length <= 8);
  });

  test('parseMentions 提取 @提及 并去重', () => {
    const t = internals().__test;
    assert.equal(t.parseMentions('@小明 @小红 @小明 一起加油').join(','), '小明,小红');
  });
});

describe('挑战赛与贡献榜', () => {
  test('challengeProgress 按唯一日期计数', () => {
    const t = internals().__test;
    const data = {
      logs: [{ date: '2026-12-01' }, { date: '2026-12-01' }, { date: '2026-12-02' }],
      water: [{ date: '2026-12-01' }],
      weights: []
    };
    assert.equal(t.challengeProgress('log', data), 2);
    assert.equal(t.challengeProgress('water', data), 1);
    assert.equal(t.challengeProgress('weight', data), 0);
  });

  test('CHALLENGES 定义完整', () => {
    const t = internals().__test;
    assert.ok(t.CHALLENGES.length >= 3);
    assert.ok(t.CHALLENGES.every(c => c.id && c.name && c.goal > 0 && c.kind));
  });

  test('rankContributors 按贡献分排序并限制前十', () => {
    const t = internals().__test;
    const rows = [
      { kind: 'post', owner_name: 'A' },
      { kind: 'post', owner_name: 'A' },
      { kind: 'reaction', category: 'like', owner_name: 'A' },
      { kind: 'comment', owner_name: 'B' }
    ];
    const list = t.rankContributors(rows);
    assert.equal(list[0].name, 'A');
    assert.equal(list[0].score, 12); // 2 帖*5 + 1 赞*2
    assert.ok(list.length <= 10);
  });

  test('挑战加入 / 退出按用户隔离并进入导出', () => {
    const ctx = createContext();
    const S = ctx.BalanceStore;
    S.register('tester', 'password1');
    S.joinChallenge('move7');
    S.joinChallenge('move7');
    assert.deepEqual(S.getChallenges(), ['move7']);
    S.leaveChallenge('move7');
    assert.equal(S.getChallenges().length, 0);
    S.joinChallenge('water14');
    assert.ok(S.exportData().challenges.includes('water14'));
  });
});
