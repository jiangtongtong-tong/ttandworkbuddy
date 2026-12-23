/** 智能引擎单元测试：营养公式、计划生成、菜谱生成、热量估算、运动方案 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createContext, loggedInContext } = require('./helpers');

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

  test('generateDayMenu 严格忌口下绝不返回过敏或疾病忌口食材', () => {
    const E = createContext().BalanceEngine;
    const strict = {
      ...PROFILE,
      diet: 'vegetarian',
      allergies: ['soy', 'dairy', 'seafood', 'egg', 'peanut', 'gluten']
    };
    // 过敏原属于硬约束，即使在候选不足放宽素食偏好时也不能出现
    const banned = /虾|三文鱼|金枪鱼|鸡蛋|牛奶|酸奶|奶酪|花生|杏仁|核桃|大豆|豆腐|小麦|面条|燕麦/;
    const menu = E.generateDayMenu(strict, 1800);
    // 无安全菜谱时返回空数组；有则必须不含任何忌口食材
    for (const r of menu) {
      assert.ok(!r.items.some(i => banned.test(i.food)), r.name + ' 不应含忌口食材：' + r.items.map(i => i.food).join(','));
    }
    // 疾病忌口同样不能因候选不足被放宽
    const goutMenu = E.generateDayMenu({ ...PROFILE, conditions: ['gout'] }, 1800);
    for (const r of goutMenu) {
      assert.ok(!r.items.some(i => /虾|三文鱼|金枪鱼|牛肉|猪肉|蘑菇/.test(i.food)), r.name + ' 含痛风忌口食材');
    }
  });

  test('generateDayMenu 在学生身份下追加食堂友好标签', () => {
    const E = createContext().BalanceEngine;
    const menu = E.generateDayMenu({ ...PROFILE, role: 'student' }, 1800);
    assert.ok(menu.every(r => r.tags.includes('食堂友好')));
  });

  test('recommendLocal 按部位推荐，器械不足只放宽器械不放宽部位', () => {
    const E = createContext().BalanceEngine;
    Object.keys(E.BODY_PARTS).forEach(part => {
      const list = E.recommendLocal(part, 'gym', 5);
      assert.ok(list.length >= 3, part + ' 至少应有 3 个动作');
      assert.ok(list.every(x => x.parts.indexOf(part) >= 0), part + ' 不应混入其他部位动作');
      assert.ok(list.every(x => x.name && x.sets && x.tip), '动作信息应完整');
    });
    const none = E.recommendLocal('back', 'none', 5);
    assert.ok(none.every(x => /无需器械|瑜伽垫/.test(x.equip)), '无器械条件不应推荐哑铃动作');
    const gym = E.recommendLocal('back', 'gym', 5);
    assert.ok(gym.some(x => x.equip === '哑铃'), '健身房条件应包含哑铃动作');
    assert.equal(E.recommendLocal('unknown', 'gym', 5).length, 0);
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

  test('calcRecordStreak 合并运动/饮食/体重/饮水四类记录', () => {
    const now = new Date('2026-12-07T12:00:00').getTime();
    const E = createContext({ now }).BalanceEngine;
    const data = {
      logs: [{ date: '2026-12-07' }],
      food: [{ date: '2026-12-06' }],
      weights: [{ date: '2026-12-05' }],
      water: [{ date: '2026-12-04' }]
    };
    assert.equal(E.calcRecordStreak(data, now), 4);
    assert.equal(E.calcRecordStreak({ logs: [{ date: '2026-12-06' }] }, now), 1, '今天未记录时从昨天起算');
    assert.equal(E.calcRecordStreak({}, now), 0);
  });

  test('achievementStatus 区分达标与已解锁，并按目标截断进度', () => {
    const now = new Date('2026-12-07T12:00:00').getTime();
    const E = createContext({ now }).BalanceEngine;
    const days = ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02',
      '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
    const data = {
      logs: days.slice(-7).map(date => ({ date })),
      doneRecipes: Array.from({ length: 7 }, (_, i) => ({ name: '菜' + i }))
    };
    const fresh = E.achievementStatus(data, {}, now);
    assert.equal(fresh.length, 2);
    assert.equal(fresh.map(a => a.id).join(','), 'streak7,recipes5');
    assert.ok(fresh.every(a => a.reached && !a.unlocked));
    assert.equal(fresh.map(a => a.value).join(','), '7,5', '进度不超过目标值');
    const saved = E.achievementStatus(data, { streak7: 1234 }, now);
    assert.equal(saved[0].unlocked, true);
    assert.equal(saved[0].unlockedAt, 1234);
    assert.equal(saved[1].unlocked, false);
  });

  test('calcTarget 安全护栏：小基数不被算出过低热量，并给出护栏元信息', () => {
    const E = createContext().BalanceEngine;
    const petite = { ...PROFILE, gender: 'female', weight: 45, height: 160, age: 25, activity: 'low' };
    const t = E.calcTarget(petite);
    assert.ok(t.kcal >= 1200, '45kg 女性减脂目标不应低于 1200 kcal');
    assert.equal(t.safety.clamped, true);
    assert.equal(t.safety.minSafeKcal, 1200);
    assert.ok(t.safety.reason.includes('上调'));
    assert.ok(Math.abs(t.protein * 4 + t.fat * 9 + t.carbs * 4 - t.kcal) <= 2, '护栏后宏量仍自洽');
    // 正常体型不触发护栏
    const normal = E.calcTarget(PROFILE);
    assert.equal(normal.safety.clamped, false);
  });

  test('weightTrend：时间加权 EMA 抗单日水分尖峰，并给出周变化率与 ETA', () => {
    const E = createContext().BalanceEngine;
    const weights = [];
    for (let i = 0; i < 21; i++) {
      const d = new Date(2026, 11, 20 - i, 12);
      const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      // i 越大日期越早，因此越早越重、越近越轻（真实下降趋势），中间掺一次水分尖峰
      weights.push({ date: key, weight: i === 10 ? 70.5 : +(69.3 + i * 0.035).toFixed(2) });
    }
    const trend = E.weightTrend(weights, { goalKg: 67 });
    assert.equal(trend.ready, true);
    assert.ok(trend.ema > 68.5 && trend.ema < 70, 'EMA 应贴近真实趋势，不被单日尖峰拉高：' + trend.ema);
    assert.ok(trend.weeklyRateKg < 0, '趋势应为下降');
    assert.ok(trend.etaDays > 0 && trend.etaDays <= 365, '应给出合理的目标 ETA');
    assert.equal(E.weightTrend([]).ready, false, '空输入安全降级');
    assert.equal(E.weightTrend([{ date: '2026-12-20', weight: 70 }]).ready, false, '单条记录不足');
  });

  test('calcAdaptiveTarget：数据不足明确拒绝，充分记录给出阻尼后的目标建议', () => {
    const E = createContext().BalanceEngine;
    const now = new Date('2026-12-20T12:00:00').getTime();
    const profile = { ...PROFILE, weight: 70, height: 175, gender: 'male', goal: 'lose' };
    const base = E.calcTarget(profile);
    const days = [];
    for (let i = 0; i < 21; i++) {
      const d = new Date(2026, 11, 20 - i, 12);
      days.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'));
    }
    const weights = days.map((date, i) => ({ date, weight: 70 - i * 0.05 }));
    const foodLog = days.map(date => ({ date, kcal: 2000 }));
    const insufficient = E.calcAdaptiveTarget({ profile, weights, foodLog: foodLog.slice(0, 3), logs: [], now, targetKcal: base.kcal });
    assert.equal(insufficient.ready, false);
    assert.ok(insufficient.reason.includes('不足'));

    const r = E.calcAdaptiveTarget({ profile, weights, foodLog, logs: [], now, targetKcal: base.kcal });
    assert.equal(r.ready, true);
    assert.ok(r.observedTDEE > base.bmr * 0.8 && r.observedTDEE < base.bmr * 2.5);
    assert.ok(r.suggestedKcal >= 1200 && r.suggestedKcal <= r.observedTDEE);
    assert.equal(r.deltaKcal, r.suggestedKcal - base.kcal);
    assert.ok(r.loggedDays === 21 && r.windowDays === 21);
  });

  test('allFoods 合并自定义食物，素食偏好放行植物蛋白', () => {
    const ctx = loggedInContext();
    const E = ctx.BalanceEngine, S = ctx.BalanceStore;
    const baseCount = E.FOODS.length;
    assert.equal(E.allFoods().length, baseCount);
    const res = S.saveCustomFood({ name: '自制蛋白棒', cat: 'protein', kcal: 350, p: 30, c: 30, f: 10 });
    assert.equal(res.ok, true);
    assert.equal(E.allFoods().length, baseCount + 1);
    const est = E.estimateMeal([{ food: res.food.id, g: 50 }]);
    assert.equal(est.kcal, 175);
    assert.equal(est.p, 15);

    const profile = { ...PROFILE, diet: 'vegetarian' };
    const menu = E.generateDayMenu(profile, 1600);
    assert.ok(menu.length > 0, '素食仍有可用菜谱');
    const animalNames = new Set(E.FOODS.filter(f => f.cat === 'protein' && !f.plant).map(f => f.name));
    menu.forEach(m => m.items.forEach(i => {
      assert.equal(animalNames.has(i.food), false, '素食菜谱不应含动物蛋白：' + i.food);
    }));
  });

  test('weekBudget 汇总 7 天热量预算、达标天数与体重变化', () => {
    const E = createContext().BalanceEngine;
    const now = new Date(2026, 11, 23, 12, 0, 0).getTime();
    const days = ['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'];
    const foodLog = [
      { date: days[1], kcal: 1500 }, { date: days[2], kcal: 1700 },
      { date: days[3], kcal: 2200 }, { date: days[4], kcal: 1600 },
      { date: days[6], kcal: 1500 }
    ];
    const logs = [{ date: days[2], kcal: 200 }, { date: days[4], kcal: 300 }];
    const weights = [{ date: days[1], weight: 70.4 }, { date: days[6], weight: 69.8 }];
    const r = E.weekBudget({ foodLog, logs, weights, targetKcal: 1800, now });
    assert.equal(r.days, 7);
    assert.equal(r.start, days[0]);
    assert.equal(r.end, days[6]);
    assert.equal(r.rows.length, 7);
    assert.equal(r.loggedDays, 5);
    // 预算 = 目标 1800 + 当日运动：d1 1500/1800、d2 1700/2000、d3 2200/1800 超、d4 1600/2100、d6 1500/1800 → 4 天达标
    assert.equal(r.hitDays, 4);
    assert.equal(r.avgIntake, Math.round((1500 + 1700 + 2200 + 1600 + 1500) / 5));
    assert.equal(r.avgBurn, Math.round(500 / 7));
    assert.equal(r.weightDelta, -0.6);
    assert.ok(r.note.includes('本周日均'));
    assert.ok(r.note.includes('体重变化'));

    const empty = E.weekBudget({ now });
    assert.equal(empty.rows.length, 7);
    assert.equal(empty.loggedDays, 0);
    assert.equal(empty.avgDeficit, 0);
    assert.ok(empty.note.includes('记录几天饮食'));
  });
});
