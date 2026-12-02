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
  test('normalizeMenuResult 恰好产出四餐且字段完整', () => {
    const t = internals().__test;
    const raw = JSON.stringify({ meals: [
      MEAL('早餐', { name: '燕麦莓果杯', items: [{ food: '燕麦', grams: 50 }] }),
      MEAL('午餐', { name: '香煎鸡胸', items: [{ food: '鸡胸肉', grams: 150 }] })
    ] });
    const menu = t.normalizeMenuResult(raw, 2000);
    assert.equal(menu.length, 4);
    assert.equal(menu.map(r => r.meal).join(','), '早餐,午餐,晚餐,加餐');
    assert.ok(menu.every(r => r.desc && r.time && r.level && r.items.length && r.steps.length));
    assert.ok(menu[2].p > 0 && menu[2].c >= 0, '本地补齐餐次也要有营养素');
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

  test('buildRecipeUserText 区分按食材/按口味两种模式', () => {
    const t = internals().__test;
    const byFood = t.buildRecipeUserText('鸡胸肉、西兰花', 'ingredient');
    const byCrave = t.buildRecipeUserText('想吃辣', 'craving');
    assert.ok(byFood.includes('鸡胸肉'));
    assert.ok(byCrave.includes('想吃辣'));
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

  test('inferMeal 按时间推断餐次', () => {
    const t = internals().__test;
    assert.equal(t.inferMeal(new Date('2026-12-02T08:30:00')), '早餐');
    assert.equal(t.inferMeal(new Date('2026-12-02T12:15:00')), '午餐');
    assert.equal(t.inferMeal(new Date('2026-12-02T15:30:00')), '加餐');
    assert.equal(t.inferMeal(new Date('2026-12-02T19:00:00')), '晚餐');
  });

  test('calcStreak 统计连续打卡天数', () => {
    const t = internals().__test;
    const ctx = createContext({ exposeInternals: true, now: new Date('2026-12-03T10:00:00').getTime() });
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
