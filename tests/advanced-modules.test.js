/**
 * 进阶工具模块：食物图鉴 / 训练动作库 / 数据洞察 / 成就等级 / 周备餐 / 子导航
 * 覆盖静态数据完整性、全部纯函数、UI 渲染与事件绑定。
 */
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createContext, loggedInContext } = require('./helpers');

function adv(options = {}) {
  return createContext(Object.assign({ loadAdvanced: true }, options));
}
function plain(x) { return JSON.parse(JSON.stringify(x)); }

describe('静态数据构建产物完整性', () => {
  test('食物图鉴含 361 条唯一记录与 11 个分类，营养自洽', () => {
    const c = adv();
    const D = c.BalanceFoodAtlasData;
    assert.ok(D, 'BalanceFoodAtlasData 应存在');
    const foods = D.FOODS;
    assert.equal(foods.length, 361);
    assert.equal(new Set(foods.map(f => f.id)).size, foods.length);
    assert.equal(Object.keys(D.CATEGORIES).length, 11);
    for (const f of foods) {
      assert.ok(f.id && f.name && f.cat && D.CATEGORIES[f.cat], '分类合法: ' + f.id);
      assert.ok(f.kcal >= 0 && f.kcal < 1000, '热量合理: ' + f.id);
      assert.ok(f.p >= 0 && f.c >= 0 && f.f >= 0 && f.fiber >= 0);
      const macro = f.p * 4 + Math.max(0, f.c - f.fiber) * 4 + f.fiber * 2 + f.f * 9;
      assert.ok(Math.abs(macro - f.kcal) <= Math.max(45, f.kcal * 0.28), '宏量自洽: ' + f.id + ' ' + macro + ' vs ' + f.kcal);
      assert.ok(f.perServing && f.servingG > 0 && Array.isArray(f.allergens) && Array.isArray(f.goals));
      assert.ok(['低GI', '中低GI', '中GI', '高GI', '不适用'].includes(f.giLevel));
    }
  });

  test('训练动作库含 215 个唯一动作与 10 个分类，MET 与难度合法', () => {
    const c = adv();
    const D = c.BalanceWorkoutLibraryData;
    assert.ok(D, 'BalanceWorkoutLibraryData 应存在');
    const list = D.EXERCISES;
    assert.equal(list.length, 215);
    assert.equal(new Set(list.map(e => e.id)).size, list.length);
    assert.equal(Object.keys(D.CATEGORIES).length, 10);
    for (const e of list) {
      assert.ok(e.id && e.name && D.CATEGORIES[e.category], '分类合法: ' + e.id);
      assert.ok(!/^\s/.test(e.id), 'ID 不含前导空格: ' + e.id);
      assert.ok(e.met >= 1.5 && e.met <= 15, 'MET 合理: ' + e.id);
      assert.ok(e.difficultyLevel >= 1 && e.difficultyLevel <= 4);
      assert.ok(e.caloriesPerMin70 > 0 && e.intensity && e.warmup && e.cooldown);
      assert.ok(Array.isArray(e.contraindications) && Array.isArray(e.substitutions));
    }
  });
});

describe('食物图鉴纯逻辑与页面', () => {
  test('calcFoodPortion 与 sumNutrition 计算克数换算与汇总', () => {
    const A = adv().BalanceFoodAtlas;
    const f = A.byId('chicken_breast');
    assert.ok(f, '存在鸡胸肉');
    const p = A.calcFoodPortion(f, 150);
    assert.equal(p.grams, 150);
    assert.equal(p.kcal, Math.round(f.kcal * 1.5));
    assert.equal(A.calcFoodPortion(null, 100).kcal, 0);
    assert.equal(A.calcFoodPortion(f, 99999).grams, 5000);
    const sum = A.sumNutrition([{ id: 'chicken_breast', grams: 100 }, { id: 'brown_rice', grams: 100 }]);
    assert.equal(sum.kcal, Math.round(f.kcal + A.byId('brown_rice').kcal));
    assert.equal(A.sumNutrition(['chicken_breast']).grams, f.servingG);
  });

  test('searchFoods 支持关键词、分类、GI、目标、过敏原与热量筛选及排序', () => {
    const A = adv().BalanceFoodAtlas;
    const all = A.searchFoods({ category: 'all', gi: 'all', goal: 'all', maxKcal: '', query: '' });
    assert.equal(all.length, 361);
    assert.ok(all.every((x, i) => i === 0 || all[i - 1].kcal <= x.kcal));
    const protein = A.searchFoods({ category: 'protein', gi: 'all', goal: 'all', maxKcal: '', query: '' });
    assert.ok(protein.length > 0 && protein.every(f => f.cat === 'protein'));
    const low = A.searchFoods({ category: 'all', gi: '低GI', goal: 'all', maxKcal: 120, query: '' });
    assert.ok(low.every(f => f.giLevel === '低GI' && f.kcal <= 120));
    const byName = A.searchFoods({ query: '鸡胸', category: 'all', gi: 'all', goal: 'all', maxKcal: '' });
    assert.ok(byName.length > 0 && byName.some(f => f.name.includes('鸡胸')));
    const desc = A.searchFoods({ sort: 'kcal-desc' });
    assert.ok(desc[0].kcal >= desc[desc.length - 1].kcal);
  });

  test('excludeAllergens / filterByGoals / recommendByGap / buildDailyGap', () => {
    const A = adv().BalanceFoodAtlas;
    const safe = A.excludeAllergens(null, ['奶类', '花生']);
    assert.ok(safe.length > 0 && safe.every(f => !f.allergens.some(a => a === '奶类' || a === '花生')));
    const lose = A.filterByGoals(null, ['减脂']);
    assert.ok(lose.length > 0 && lose.every(f => f.goals.includes('减脂')));
    assert.equal(A.filterByGoals(null, ['all']).length, 361);
    const rec = A.recommendByGap({ kcal: 500, p: 40, fiber: 10 }, 5);
    assert.equal(rec.length, 5);
    assert.ok(rec.every(f => f.id && f.name));
    const gap = A.buildDailyGap({ kcal: 900, p: 40, c: 100, f: 20, fiber: 8 }, { kcal: 1800, p: 110, c: 210, f: 55, fiber: 25 });
    assert.equal(gap.kcal, 900);
    assert.equal(gap.p, 70);
    assert.equal(gap.fiber, 17);
    assert.equal(gap.over, false);
    assert.equal(gap.ratio, 50);
    assert.equal(A.buildDailyGap({ kcal: 2100 }, { kcal: 1800 }).over, true);
  });

  test('buildSampleDay、groupByCategory 与 compareFoods 结构完整', () => {
    const A = adv().BalanceFoodAtlas;
    const day = A.buildSampleDay(1800, ['奶类']);
    assert.equal(day.length, 4);
    assert.ok(day.every(m => m.meal && Array.isArray(m.foods) && m.targetKcal > 0));
    const groups = A.groupByCategory(null);
    assert.equal(Object.keys(groups).length, 11);
    assert.equal(Object.values(groups).reduce((s, g) => s + g.count, 0), 361);
    const cmp = A.compareFoods(['chicken_breast', 'brown_rice', 'broccoli']);
    assert.equal(cmp.length, 3);
    assert.ok(cmp.every(x => x.per100.kcal >= 0 && x.perServing.grams > 0 && Array.isArray(x.goals)));
  });

  test('食物图鉴渲染、详情弹窗与筛选交互可用', () => {
    const c = adv();
    const A = c.BalanceFoodAtlas;
    A.render();
    const root = c.document.querySelector('#faRoot');
    assert.ok(root.innerHTML.includes('食物图鉴') || root.innerHTML.includes('fa-'));
    A.openDetail('chicken_breast');
    const ov = c.document.querySelector('#faOverlay');
    assert.ok(ov.innerHTML.includes('鸡胸肉') && ov.hidden === false);
    A.closeOverlay();
    assert.equal(ov.innerHTML, '');
    assert.equal(ov.hidden, true);
    c.document.dispatch('click', { target: { closest() { return null; } }, preventDefault() {} });
  });
});

describe('训练动作库与周期化计划', () => {
  test('searchExercises 按分类、难度、器械和排序筛选', () => {
    const W = adv().BalanceWorkoutLab;
    assert.equal(W.searchExercises({ category: 'all', difficulty: 'all', equipment: 'all', injuries: [] }).length, 215);
    const chest = W.searchExercises({ category: 'chest', difficulty: 'all', equipment: 'all', injuries: [] });
    assert.ok(chest.length > 0 && chest.every(e => e.category === 'chest'));
    const byMet = W.searchExercises({ sort: 'met-desc', category: 'all', difficulty: 'all', equipment: 'all', injuries: [] });
    assert.ok(byMet[0].met >= byMet[byMet.length - 1].met);
    assert.ok(W.searchExercises({ query: '深蹲', category: 'all', difficulty: 'all', equipment: 'all', injuries: [] }).length > 0);
  });

  test('isSafeFor 与 substitutionFor 对伤病做安全筛查与替代', () => {
    const W = adv().BalanceWorkoutLab;
    const ex = W.byId('squat_barbell');
    assert.ok(ex);
    assert.equal(W.isSafeFor(null, ['腰椎']), false);
    assert.equal(W.isSafeFor(ex, []), true);
    const risky = W.searchExercises({ category: 'all', difficulty: 'all', equipment: 'all', injuries: [] })
      .find(e => e.contraindications.some(t => t.includes('膝')));
    assert.ok(risky);
    assert.equal(W.isSafeFor(risky, ['膝']), false);
    const alt = W.substitutionFor(risky.id, ['膝']);
    assert.ok(alt === null || (alt.id !== risky.id && W.isSafeFor(alt, ['膝'])));
  });

  test('estimate1RM / sessionVolume / calcSessionCalories 计算正确', () => {
    const W = adv().BalanceWorkoutLab;
    assert.equal(W.estimate1RM(0, 5), 0);
    assert.equal(W.estimate1RM(100, 5), Math.round(100 * (1 + 5 / 30) * 10) / 10);
    const day = { items: [{ exerciseId: 'squat_barbell', sets: 3 }, { exerciseId: 'bench_press_barbell', sets: 4 }] };
    const v = W.sessionVolume(day);
    assert.ok(v.sets === 7 && v.volume > 0 && v.minutes > 0);
    assert.equal(W.sessionVolume(null).sets, 0);
    assert.ok(W.calcSessionCalories(day, 70) > 0);
    assert.ok(W.calcSessionCalories(null, 70) > 0);
  });

  test('generatePeriodizedPlan 生成 3/4/5/6 天安全计划并检测肌群均衡', () => {
    const W = adv().BalanceWorkoutLab;
    for (const d of [3, 4, 5, 6]) {
      const plan = W.generatePeriodizedPlan({ weeks: 8, daysPerWeek: d, goal: 'fat-loss', level: '初级', injuries: ['膝'] });
      assert.equal(plan.daysPerWeek, d);
      assert.equal(plan.days.length, d);
      assert.ok(plan.estimatedWeeklyKcal > 0);
      assert.ok(plan.balance && typeof plan.balance.score === 'number');
      for (const day of plan.days) {
        assert.ok(day.items.length > 0);
        for (const it of day.items) {
          const ex = W.byId(it.exerciseId);
          assert.ok(ex, '动作存在: ' + it.exerciseId);
          assert.equal(W.isSafeFor(ex, ['膝']), true, '伤病安全: ' + it.exerciseId);
        }
      }
    }
    assert.equal(W.detectMuscleBalance(null).score, 0);
  });

  test('progressionForWeek 分三阶段渐进超负荷，planAdherence 计算执行率', () => {
    const W = adv().BalanceWorkoutLab;
    assert.equal(W.progressionForWeek(3, 1, 12).phase, '适应期');
    assert.equal(W.progressionForWeek(3, 6, 12).phase, '强化期');
    assert.equal(W.progressionForWeek(3, 11, 12).phase, '冲刺期');
    assert.ok(W.progressionForWeek(3, 12, 12).sets > W.progressionForWeek(3, 1, 12).sets);
    const a = W.planAdherence([{ type: 'sport' }, { minutes: 30 }], 4, 1);
    assert.equal(a.done, 2);
    assert.equal(a.expected, 4);
    assert.equal(a.rate, 50);
  });

  test('训练计划 UI 渲染、详情和事件委托可用', () => {
    const c = adv();
    const W = c.BalanceWorkoutLab;
    W.state.plan = W.generatePeriodizedPlan({ weeks: 8, daysPerWeek: 4, level: '初级' });
    W.render();
    assert.ok(c.document.querySelector('#wlRoot').innerHTML.includes('wl-'));
    W.openDetail('squat_barbell');
    assert.ok(c.document.querySelector('#wlOverlay').innerHTML.includes('杠铃深蹲'));
    W.closeOverlay();
    assert.equal(c.document.querySelector('#wlOverlay').innerHTML, '');
    c.document.dispatch('click', { target: { closest() { return null; } }, preventDefault() {} });
    c.document.dispatch('keydown', { key: 'Escape' });
  });
});

describe('数据洞察纯逻辑与图表', () => {
  const L = () => adv().BalanceInsightsLogic;

  test('本地日期工具与移动平均 / EMA / 相关系数', () => {
    const l = L();
    assert.equal(l.dateKey(new Date(2026, 11, 27, 23, 50)), '2026-12-27');
    assert.equal(l.shiftDate('2026-12-31', 1), '2027-01-01');
    assert.deepEqual(plain(l.lastNDays('2026-12-27', 3)), ['2026-12-25', '2026-12-26', '2026-12-27']);
    assert.deepEqual(plain(l.movingAverage([1, 2, 3, 4], 2)), [1, 1.5, 2.5, 3.5]);
    const ema = l.ema([10, 10, 10], 7);
    assert.equal(ema.length, 3);
    assert.equal(ema[0], 10);
    assert.equal(l.correlation([1, 2], [1, 2]), null);
    assert.equal(l.correlation([1, 2, 3], [1, 2, 3]), 1);
    assert.equal(l.correlation([1, 2, 3], [1, 1, 1]), null);
  });

  test('dailySeries 按日期聚合饮食/运动/饮水/体重', () => {
    const l = L();
    const end = '2026-12-27';
    const s = l.dailySeries({
      endDate: end, days: 3,
      foods: [{ date: end, kcal: 1500, p: 100, c: 150, f: 45, fiber: 20 }],
      logs: [{ date: end, type: 'sport', kcal: 350, minutes: 40 }],
      waters: [{ date: end, ml: 2200 }],
      weights: [{ date: end, weight: 65.4 }]
    });
    assert.equal(s.length, 3);
    assert.equal(s[2].date, end);
    assert.equal(s[2].intake, 1500);
    assert.equal(s[2].burn, 350);
    assert.equal(s[2].net, 1150);
    assert.equal(s[2].water, 2200);
    assert.equal(s[2].weight, 65.4);
    assert.equal(s[2].workouts, 1);
  });

  test('macroDistribution / trainingDistribution / goalAchievementRate / detectAnomalies', () => {
    const l = L();
    const m = l.macroDistribution([{ p: 25, c: 50, f: 10 }]);
    assert.equal(m.totalKcal, 25 * 4 + 50 * 4 + 10 * 9);
    assert.equal(m.proteinPct + m.carbPct + m.fatPct, 100);
    assert.equal(l.macroDistribution([]).proteinPct, 0);
    const td = l.trainingDistribution([
      { type: 'sport', sport: '跑步', kcal: 300, minutes: 30, distance: 5 },
      { type: 'sport', sport: '跑步', kcal: 200, minutes: 20, distance: 3 },
      { minutes: 15, name: '瑜伽', kcal: 90 }
    ]);
    assert.equal(td.length, 2);
    assert.equal(td[0].name, '跑步');
    assert.equal(td[0].sessions, 2);
    // 兼容真实打卡日志的 typeLabel / typeId 字段
    const td2 = l.trainingDistribution([
      { typeLabel: '跑步', minutes: 30, kcal: 300 },
      { typeLabel: '跑步', minutes: 32, kcal: 320 },
      { typeId: 'yoga', minutes: 25, kcal: 110 }
    ]);
    assert.equal(td2.length, 2);
    assert.equal(td2.find(x => x.name === '跑步').sessions, 2);
    const series = l.lastNDays('2026-12-27', 3).map((d, i) => ({ date: d, intake: 1800, burn: 200, water: 2000, net: 1600 }));
    const r = l.goalAchievementRate(series, 1800, 2000);
    assert.equal(r.kcalRate, 100);
    assert.equal(r.waterRate, 100);
    const an = l.detectAnomalies([{ date: '2026-12-27', intake: 3000, burn: 800, water: 500 }], 1800);
    assert.ok(an.length >= 3 && an.some(x => x.level === 'warn') && an.some(x => x.level === 'good'));
  });

  test('forecastWeight / healthScore / weeklyReport / 导出', () => {
    const l = L();
    assert.equal(l.forecastWeight([{ date: '2026-12-25', weight: 70 }]).ready, false);
    const fc = l.forecastWeight([
      { date: '2026-12-21', weight: 71 }, { date: '2026-12-23', weight: 70.5 }, { date: '2026-12-27', weight: 69.5 }
    ], 14);
    assert.equal(fc.ready, true);
    assert.equal(fc.trend, '下降');
    assert.ok(fc.projected < fc.current);
    const series = l.lastNDays('2026-12-27', 7).map(d => ({ date: d, intake: 1800, burn: 300, net: 1500, water: 2200, fiber: 26 }));
    const score = l.healthScore({
      series, targetKcal: 1800, waterGoal: 2000,
      foods: series.map(s => ({ ...s, p: 35, c: 50, f: 12 })),
      logs: series.map(s => ({ ...s, type: 'sport', kcal: 300, minutes: 30 }))
    });
    assert.ok(score.total > 0 && score.total <= 100);
    assert.equal(score.parts.length, 5);
    const rep = l.weeklyReport({ series, targetKcal: 1800, waterGoal: 2000 });
    assert.equal(rep.days, 7);
    assert.ok(rep.range.includes('~') && rep.advice);
    const csv = l.exportCSV(series);
    assert.ok(csv.startsWith('\uFEFF日期,摄入kcal') && csv.split('\n').length === 8);
    const txt = l.exportReportText(rep, series);
    assert.ok(txt.includes('balance · 健康数据周报') && txt.includes('每日明细'));
  });

  test('洞察 UI 渲染与 SVG 图表输出有效', () => {
    const c = adv();
    const U = c.BalanceInsightsUI;
    const line = U.svgLineChart([{ date: '2026-12-26', intake: 1700, burn: 300 }, { date: '2026-12-27', intake: 1800, burn: 400 }],
      { keys: ['intake', 'burn'], title: '趋势' });
    assert.ok(line.startsWith('<svg') && line.includes('</svg>') && line.includes('1700'));
    const donut = U.svgDonut([{ label: '蛋白', value: 30, color: '#4f9ec4' }, { label: '其余', value: 70, color: '#ddd' }], { center: 30 });
    assert.ok(donut.includes('<svg') && donut.includes('30'));
    const radar = U.svgRadar([{ name: '热量', score: 80 }, { name: '饮水', score: 90 }, { name: '蛋白', score: 70 }, { name: '纤维', score: 60 }, { name: '运动', score: 75 }]);
    assert.ok(radar.includes('<svg') && radar.includes('热量'));
    U.render();
    assert.ok(c.document.querySelector('#insRoot').innerHTML.includes('数据洞察中心'));
    assert.ok(c.document.querySelector('#insAchievements').innerHTML.includes('成就与等级'));
    c.document.dispatch('click', { target: { closest() { return null; } }, preventDefault() {} });
  });
});

describe('成就徽章与等级系统', () => {
  test('55 枚徽章、10 个等级、4 档 tier 定义完整', () => {
    const A = adv().BalanceAchievements;
    assert.equal(A.BADGES.length, 55);
    assert.equal(A.LEVELS.length, 10);
    assert.equal(A.TIERS.length, 4);
    assert.equal(new Set(A.BADGES.map(b => b.id)).size, 55);
    assert.ok(A.BADGES.every(b => b.id && b.name && b.metric && b.threshold > 0 && b.xp > 0));
  });

  test('evaluate 与 levelFromXP 根据真实指标推导解锁与等级', () => {
    const A = adv().BalanceAchievements;
    const zero = A.evaluate({});
    assert.equal(zero.unlockedCount, 0);
    assert.equal(zero.level, 1);
    assert.equal(zero.total, 55);
    assert.equal(A.levelFromXP(0).levelName, '启程者');
    assert.equal(A.levelFromXP(6500).level, 10);
    assert.equal(A.levelFromXP(99999).levelProgress, 100);
    const rich = A.evaluate({
      foodEntries: 200, activeFoodDays: 40, proteinDays: 20, fiberDays: 20,
      sportSessions: 160, totalBurn: 25000, totalMinutes: 3500, totalDistance: 250,
      waterEntries: 100, waterGoalDays: 70, totalWaterLiters: 120,
      weightEntries: 60, weightLossKg: 6, maxStreak: 40, bestScore: 90
    });
    assert.ok(rich.unlockedCount >= 25);
    assert.ok(rich.xp > 3000);
    assert.ok(rich.level >= 6);
  });

  test('collectMetrics 从本机记录读取且 render 可渲染成就墙', () => {
    const c = loggedInContext({ loadAdvanced: true });
    const A = c.BalanceAchievements;
    const m = A.collectMetrics();
    assert.equal(typeof m.foodEntries, 'number');
    assert.equal(typeof m.sportSessions, 'number');
    assert.equal(typeof m.maxStreak, 'number');
    A.state.category = '饮食';
    A.render();
    assert.ok(c.document.querySelector('#insAchievements').innerHTML.includes('成就与等级'));
    A.state.category = '全部';
    A.bind();
    c.document.dispatch('click', { target: { closest() { return null; } } });
  });
});

describe('周备餐规划与进阶子导航', () => {
  test('generatePrepPlan 生成指定天数/人数并排除过敏原', () => {
    const c = adv();
    const M = c.BalanceMealPrep;
    const plan = M.generatePrepPlan({ days: 5, people: 2, kcal: 2000, goal: '减脂', allergens: ['奶类'] });
    assert.equal(plan.dayList.length, 5);
    assert.equal(plan.people, 2);
    for (const d of plan.dayList) {
      assert.equal(d.meals.length, 4);
      for (const meal of d.meals) {
        for (const it of meal.items) {
          const f = c.BalanceFoodAtlasData.FOODS.find(x => x.id === it.id);
          assert.ok(f && !f.allergens.includes('奶类'), '排除过敏原: ' + it.id);
        }
      }
    }
    const sugar = M.generatePrepPlan({ days: 3, people: 1, kcal: 1600, goal: '控糖' });
    assert.equal(sugar.dayList.length, 3);
  });

  test('mealNutrition / mergeShoppingList / nutritionGaps / batchSchedule / substituteFor', () => {
    const c = adv();
    const M = c.BalanceMealPrep;
    const plan = M.generatePrepPlan({ days: 3, people: 1, kcal: 1800, goal: '减脂' });
    const n = M.mealNutrition(plan.dayList[0].meals[0], 2);
    assert.equal(n.kcal, M.mealNutrition(plan.dayList[0].meals[0], 1).kcal * 2);
    const list = M.mergeShoppingList(plan, 1);
    assert.ok(list.length > 0 && list.every(s => s.items.length > 0));
    assert.ok(list.every(s => s.items.every(i => i.grams > 0 && i.name)));
    const gaps = M.nutritionGaps(plan, { kcal: 1800, p: 100, c: 220, f: 55, fiber: 25 }, 1);
    assert.ok(typeof gaps.avg.kcal === 'number' && typeof gaps.gap.kcal === 'number' && gaps.proteinPct >= 0);
    const sched = M.batchSchedule(plan);
    assert.equal(sched.length, 4);
    assert.ok(sched.every(s => s.step >= 1 && s.minutes > 0));
    const sub = M.substituteFor('chicken_breast', ['奶类']);
    assert.ok(sub === null || sub.id !== 'chicken_breast');
    assert.equal(M.substituteFor('not_exist', []), null);
  });

  test('周备餐页面渲染与事件绑定可用', () => {
    const c = loggedInContext({ loadAdvanced: true });
    const M = c.BalanceMealPrep;
    M.render();
    assert.ok(c.document.querySelector('#mpRoot').innerHTML.includes('mp-'));
    c.document.dispatch('click', { target: { closest() { return null; } }, preventDefault() {} });
  });

  test('进阶工具子导航覆盖五个页面且可渲染', () => {
    const c = adv();
    const U = c.BalanceAdvancedUI;
    assert.deepEqual(plain(U.PAGES.map(p => p.id)), ['food-atlas', 'workout-lab', 'insights', 'meal-prep', 'challenges']);
    const html = U.subnavHTML('insights');
    assert.ok(html.includes('adv-subnav') && html.includes('data-adv-page="insights"') && html.includes('class="adv-subnav-btn active"'));
    U.mount();
    c.document.dispatch('click', { target: { closest() { return null; } } });
    c.document.dispatch('click', { target: { closest(sel) { return sel === '[data-adv-page]' ? { getAttribute() { return 'insights'; } } : null; } } });
  });
});
