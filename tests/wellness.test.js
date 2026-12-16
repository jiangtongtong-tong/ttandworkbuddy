'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loggedInContext } = require('./helpers');

function setup() {
  const ctx = loggedInContext();
  return { ctx, S: ctx.BalanceStore, W: ctx.BalanceWellness, App: ctx.BalanceApp };
}

test('饮水：目标默认 2000，快捷记录、合计与撤销', () => {
  const { ctx, S, W } = setup();
  const today = W.dateKey(new ctx.Date());
  assert.equal(S.getWaterGoal(), 2000);
  S.addWater(250, today);
  S.addWater(500, today);
  const summary = W.waterSummary(S.getWaterByDate(today), S.getWaterGoal());
  assert.equal(summary.total, 750);
  assert.equal(summary.remaining, 1250);
  assert.equal(summary.percent, 38);
  const entries = S.getWaterByDate(today);
  S.deleteWater(entries[1].id);
  assert.equal(W.waterSummary(S.getWaterByDate(today), 2000).total, 250);
});

test('饮水：目标限制在 500-6000，超额进度封顶', () => {
  const { S, W } = setup();
  assert.equal(S.setWaterGoal(100), 500);
  assert.equal(S.setWaterGoal(9999), 6000);
  assert.equal(S.setWaterGoal('abc'), 2000);
  const summary = W.waterSummary([{ ml: 3000 }, { ml: 5000 }], 2000);
  assert.equal(summary.total, 8000);
  assert.equal(summary.percent, 100);
  assert.equal(summary.remaining, 0);
});

test('饮水与收藏按用户隔离', () => {
  const { ctx, S } = setup();
  const today = ctx.BalanceWellness.dateKey(new ctx.Date());
  S.addWater(250, today);
  S.toggleFavorite({ meal: '午餐', name: '鸡胸饭', items: [] });
  S.logout();
  assert.equal(S.getWaterByDate(today).length, 0);
  assert.equal(S.getFavorites().length, 0);
});

test('收藏：保存快照，重复点击取消，不受原对象修改影响', () => {
  const { S } = setup();
  const recipe = { meal: '早餐', name: '燕麦杯', kcal: 350, items: [{ food: '燕麦', grams: 50 }], steps: ['拌匀'] };
  S.toggleFavorite(recipe);
  recipe.items[0].grams = 999;
  assert.equal(S.getFavorites()[0].items[0].grams, 50);
  assert.equal(S.isFavorite(recipe), true);
  S.toggleFavorite(recipe);
  assert.equal(S.getFavorites().length, 0);
});

test('收藏：最多保留 100 条，删除指定餐次', () => {
  const { S } = setup();
  for (let i = 0; i < 105; i++) S.toggleFavorite({ meal: '午餐', name: '菜' + i, items: [] });
  assert.equal(S.getFavorites().length, 100);
  S.removeFavorite('菜104', '午餐');
  assert.equal(S.getFavorites().length, 99);
});

test('购物清单：同名食材合并，排序并忽略异常数据', () => {
  const { S, W } = setup();
  S.addShoppingItems([
    { items: [{ food: '鸡蛋', grams: 50 }, { food: '西兰花', grams: 200 }] },
    { items: [{ food: '鸡蛋', grams: '100' }, { food: '', grams: 20 }, { food: '玉米', grams: -5 }] }
  ]);
  const list = S.getShoppingList();
  assert.equal(list.length, 3);
  assert.equal(list.find(i => i.name === '鸡蛋').grams, 150);
  assert.equal(list.find(i => i.name === '玉米').grams, 0);
  assert.equal(JSON.stringify(W.aggregateIngredients([{ items: [{ food: '鸡蛋', grams: 50 }] }, { items: [{ food: '鸡蛋', grams: 100 }] }])), JSON.stringify([{ name: '鸡蛋', grams: 150 }]));
});

test('购物清单：勾选、清除已买与清空', () => {
  const { S } = setup();
  S.addShoppingItems([{ items: [{ food: '鸡蛋', grams: 50 }, { food: '牛奶', grams: 250 }] }]);
  const id = S.getShoppingList()[0].id;
  S.toggleShopping(id);
  assert.equal(S.getShoppingList()[0].checked, true);
  S.clearShopping(true);
  assert.equal(S.getShoppingList().length, 1);
  assert.equal(S.getShoppingList()[0].name, '牛奶');
  S.clearShopping(false);
  assert.equal(S.getShoppingList().length, 0);
});

test('购物清单：生成可复制的纯文本', () => {
  const { W } = setup();
  assert.equal(W.shoppingText([{ name: '鸡蛋', grams: 100 }, { name: '牛奶', grams: 250.5 }]), '□ 鸡蛋 100g\n□ 牛奶 250.5g');
});

test('日期工具：跨月位移与七天顺序', () => {
  const { W } = setup();
  assert.equal(W.shiftDate('2026-12-02', -1), '2026-12-01');
  assert.equal(W.shiftDate('2026-03-01', -1), '2026-02-28');
  assert.deepEqual(Array.from(W.recentDates('2026-12-02', 7)), ['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
});

test('周报：饮食、运动、饮水、体重与达标天数计算正确', () => {
  const { W } = setup();
  const report = W.buildWeeklyReport({
    kcalGoal: 2000, waterGoal: 2000,
    food: [{ date: '2026-12-01', kcal: 1800 }, { date: '2026-12-02', kcal: 2200 }],
    logs: [{ date: '2026-12-01', kcal: 300 }, { date: '2026-12-02', kcal: 200 }],
    water: [{ date: '2026-12-01', ml: 2000 }, { date: '2026-12-02', ml: 1500 }],
    weights: [{ date: '2026-11-30', weight: 71 }, { date: '2026-12-02', weight: 70.2 }]
  }, '2026-12-02');
  assert.equal(report.days.length, 7);
  assert.equal(report.summary.avgIntake, 571.4);
  assert.equal(report.summary.totalBurn, 500);
  assert.equal(report.summary.avgWater, 500);
  assert.equal(report.summary.energyTargetDays, 2);
  assert.equal(report.summary.waterTargetDays, 1);
  assert.equal(report.summary.activeDays, 2);
  assert.equal(report.summary.weightChange, -0.8);
});

test('周报：空数据不产生 NaN，并给出可执行建议', () => {
  const { W } = setup();
  const report = W.buildWeeklyReport({}, '2026-12-02');
  assert.equal(report.summary.avgIntake, 0);
  assert.equal(report.summary.weightChange, null);
  const insight = W.reportInsight(report).join('');
  assert.match(insight, /还没有记录/);
  assert.doesNotMatch(insight, /NaN|undefined/);
});

test('页面：饮水卡与周报渲染包含真实数值', () => {
  const { ctx, S, W, App } = setup();
  const today = W.dateKey(new ctx.Date());
  S.addWater(500, today);
  S.addFoodEntry({ id: 'f1', date: today, kcal: 1600, meal: '午餐', name: '鸡胸饭' });
  S.addLog({ id: 'c1', date: today, kcal: 300 });
  App.renderDashboard();
  const doc = ctx.document;
  assert.match(String(doc.querySelector('#waterAmount').textContent), /500 \/ 2000/);
  assert.equal(doc.querySelector('#waterFill').style.width, '25%');
  assert.match(doc.querySelector('#reportMetrics').innerHTML, /日均摄入/);
  assert.match(doc.querySelector('#reportMetrics').innerHTML, /228.6/);
  assert.match(doc.querySelector('#reportInsights').innerHTML, /1 天/);
});

test('页面：收藏与购物清单可渲染并转义名称', () => {
  const { ctx, S, App } = setup();
  S.toggleFavorite({ meal: '午餐', name: '<script>x</script>', kcal: 500, items: [{ food: '鸡蛋', grams: 50 }] });
  S.addShoppingItems([{ items: [{ food: '牛奶', grams: 250 }] }]);
  App.renderWellness();
  const doc = ctx.document;
  assert.match(doc.querySelector('#favoriteCount').textContent, /1 道菜/);
  assert.doesNotMatch(doc.querySelector('#favoriteList').innerHTML, /<script>/);
  assert.match(doc.querySelector('#favoriteList').innerHTML, /加入清单/);
  assert.match(doc.querySelector('#shoppingList').innerHTML, /牛奶/);
});

test('菜谱卡：收藏按钮状态与当前菜单绑定', () => {
  const { ctx, S, App } = setup();
  const menu = [{ meal: '早餐', name: '燕麦杯', kcal: 350, tags: [], items: [{ food: '燕麦', grams: 50 }], steps: ['拌匀'] }];
  App.renderRecipes(menu);
  assert.match(ctx.document.querySelector('#recipeGrid').innerHTML, /☆ 收藏/);
  S.toggleFavorite(menu[0]);
  App.renderRecipes(menu);
  assert.match(ctx.document.querySelector('#recipeGrid').innerHTML, /★ 已收藏/);
});
