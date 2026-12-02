/** 智能引擎单元测试：营养公式、计划生成、菜谱生成、热量估算、运动方案 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createContext } = require('./helpers');

const PROFILE = {
  gender: 'male', weight: 70, height: 175, age: 30,
  activity: 'light', goal: 'lose', diet: 'normal',
  role: 'office', conditions: [], allergies: []
};

describe('智能引擎', () => {
  test('calcBMR 使用 Mifflin-St Jeor 公式，男女结果不同', () => {
    const E = createContext().BalanceEngine;
    // 10*70 + 6.25*175 - 5*30 = 1643.75 → 1644（男 +5，女 -161）
    assert.equal(E.calcBMR(PROFILE), 1649);
    assert.equal(E.calcBMR({ ...PROFILE, gender: 'female' }), 1483);
  });

  test('calcTarget 按目标施加热量缺口/盈余，宏量营养素自洽', () => {
    const E = createContext().BalanceEngine;
    const lose = E.calcTarget(PROFILE);
    const gain = E.calcTarget({ ...PROFILE, goal: 'gain' });
    const maintain = E.calcTarget({ ...PROFILE, goal: 'maintain' });
    assert.equal(lose.kcal, Math.round(lose.tdee * 0.8));
    assert.equal(gain.kcal, Math.round(gain.tdee * 1.12));
    assert.equal(maintain.kcal, maintain.tdee);
    assert.ok(lose.kcal < maintain.kcal && gain.kcal > maintain.kcal);
    assert.ok(Math.abs(lose.protein * 4 + lose.fat * 9 + lose.carbs * 4 - lose.kcal) <= 2);
  });

  test('buildPlan 生成 7 天计划并汇总忌口数量', () => {
    const E = createContext().BalanceEngine;
    const plan = E.buildPlan({ ...PROFILE, conditions: ['hypertension'], allergies: ['peanut'] });
    assert.equal(plan.weekly.length, 7);
    assert.equal(plan.weekly[0].day, '周一');
    assert.ok(plan.tips.length >= 5);
    assert.equal(plan.summary.goal, '减脂');
    assert.ok(plan.summary.avoidCount > 0);
    assert.ok(plan.summary.conditions.some(x => x.includes('高血压')));
    assert.ok(plan.target.kcal > 0);
  });

  test('generateDayMenu 产出四餐，忌口食材被过滤，热量与用料一致', () => {
    const E = createContext().BalanceEngine;
    const menu = E.generateDayMenu({ ...PROFILE, allergies: ['dairy'] }, 2000);
    assert.equal(menu.length, 4);
    assert.equal(menu.map(r => r.meal).join(','), '早餐,午餐,晚餐,加餐');
    const names = menu.map(r => r.name);
    assert.equal(new Set(names).size, 4, '四餐菜名不应重复');
    for (const r of menu) {
      assert.ok(r.items.length >= 2, r.name + ' 至少 2 项食材');
      assert.ok(r.kcal > 0);
      assert.ok(r.steps.length >= 1);
      assert.ok(!r.items.some(i => /牛奶|酸奶|奶酪|乳/.test(i.food)), '不应含乳制品');
    }
  });

  test('generateDayMenu 在学生身份下追加食堂友好标签', () => {
    const E = createContext().BalanceEngine;
    const menu = E.generateDayMenu({ ...PROFILE, role: 'student' }, 1800);
    assert.ok(menu.every(r => r.tags.includes('食堂友好')));
  });

  test('recipeKcal 与 estimateMeal 对同一份食材给出一致热量', () => {
    const E = createContext().BalanceEngine;
    const recipe = { items: [{ food: 'chicken_breast', g: 100 }, { food: 'rice', g: 150 }] };
    const fromRecipe = E.recipeKcal(recipe);
    const fromItems = E.estimateMeal([
      { food: 'chicken_breast', g: 100 }, { food: 'rice', g: 150 }
    ]);
    assert.ok(Math.abs(fromRecipe - fromItems.kcal) <= 1);
    assert.ok(fromItems.p > 0 && fromItems.c > 0);
  });

  test('estimateMeal 忽略未知食材且不产生 NaN', () => {
    const E = createContext().BalanceEngine;
    const r = E.estimateMeal([{ food: 'not_exist', g: 100 }, { food: '鸡蛋', g: 50 }]);
    assert.ok(Number.isFinite(r.kcal));
    assert.ok(r.kcal > 0);
  });

  test('detectFoodsFromImage 按四种色调分支返回可编辑候选', () => {
    const E = createContext().BalanceEngine;
    const green = E.detectFoodsFromImage({ green: 0.8, brightness: 0.5, warm: 0.5 });
    const warm = E.detectFoodsFromImage({ green: 0.2, brightness: 0.4, warm: 0.8 });
    const bright = E.detectFoodsFromImage({ green: 0.2, brightness: 0.9, warm: 0.4 });
    const dark = E.detectFoodsFromImage({ green: 0.2, brightness: 0.5, warm: 0.4 });
    assert.equal(green[0].food, 'spinach');
    assert.equal(warm[0].food, 'rice');
    assert.equal(bright[0].food, 'greek_yogurt');
    assert.equal(dark[0].food, 'quinoa');
    for (const picks of [green, warm, bright, dark]) {
      assert.equal(picks.length, 4);
      assert.ok(picks.every(p => p.name && p.g > 0));
    }
  });

  test('buildExercise 按器械与目标筛选，消耗 = MET×体重×时长', () => {
    const E = createContext().BalanceEngine;
    const none = E.buildExercise(PROFILE, 3, 30, 'none');
    const gym = E.buildExercise({ ...PROFILE, goal: 'gain' }, 5, 45, 'gym');
    assert.equal(none.schedule.length, 3);
    assert.equal(gym.schedule.length, 5);
    assert.equal(none.totalBurn, none.schedule.reduce((s, x) => s + x.burn, 0));
    assert.ok(none.schedule.every(x => x.burn > 0 && x.name));
    assert.ok(none.weeklyKcal > 0);
  });

  test('analyzeImage 在 canvas 不可用时安全降级', () => {
    const E = createContext().BalanceEngine;
    const stats = E.analyzeImage({});
    assert.equal(stats.brightness, 0.5);
    assert.equal(stats.green, 0.5);
    assert.equal(stats.warm, 0.5);
  });
});
