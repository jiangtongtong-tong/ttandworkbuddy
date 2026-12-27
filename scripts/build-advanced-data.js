#!/usr/bin/env node
/**
 * balance · 进阶静态数据构建器（零第三方依赖）
 *
 * 将 scripts/data-source/ 下人工整理的真实营养与动作源表展开为可直接被
 * 浏览器 <script> 加载的静态 IIFE 模块，附带派生指标、分级、搭配与替代建议。
 * 生成物提交入库，运行时不依赖本脚本；本脚本仅用于可复现地重建数据。
 *
 * 用法：node scripts/build-advanced-data.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { FOOD_SOURCE } = require('./data-source/foods');
const { EXERCISE_SOURCE } = require('./data-source/exercises');

const ROOT = path.resolve(__dirname, '..');
const OUT_FOODS = path.join(ROOT, 'assets/js/food-atlas-data.js');
const OUT_WORKOUTS = path.join(ROOT, 'assets/js/workout-library-data.js');

// ---------- 通用校验 ----------
function assert(cond, msg) {
  if (!cond) throw new Error('数据校验失败：' + msg);
}
function uniqueIds(rows, kind) {
  const seen = new Set();
  for (const row of rows) {
    assert(row.length === 14, kind + ' ' + String(row[0]) + ' 字段数应为 14，实际 ' + row.length);
    const id = String(row[0]).trim();
    assert(id && id === row[0], kind + ' id 不能为空或含首尾空格');
    assert(!seen.has(id), kind + ' id 重复：' + id);
    seen.add(id);
  }
}
function split(v) {
  return String(v || '').split('|').map(s => s.trim()).filter(Boolean);
}
function round1(n) { return Math.round(n * 10) / 10; }
function round2(n) { return Math.round(n * 100) / 100; }
function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
function q(s) { return JSON.stringify(String(s)); }

// ---------- 分类元数据 ----------
const FOOD_CATEGORIES = {
  protein:  { label: '畜禽蛋类', color: '#e07a5f', storage: '冷藏 0-4℃，熟食 2 日内食用', icon: '🥩' },
  seafood:  { label: '水产海鲜', color: '#4f9ec4', storage: '鲜活现做；冷冻 -18℃ 不超过 1 个月', icon: '🐟' },
  soy:      { label: '豆类与豆制品', color: '#8ab17d', storage: '豆腐冷藏 2 日内；干豆阴凉干燥密封', icon: '🫘' },
  grain:    { label: '谷物主食', color: '#d3a05b', storage: '阴凉干燥密封，防霉防虫', icon: '🌾' },
  tuber:    { label: '薯类与根茎', color: '#c88a5b', storage: '阴凉通风避光，发芽马铃薯不可食用', icon: '🍠' },
  vegetable:{ label: '蔬菜菌菇', color: '#57a773', storage: '冷藏保湿，叶菜 2-3 日内食用', icon: '🥦' },
  fruit:    { label: '新鲜水果', color: '#e8918a', storage: '常温或冷藏；切开后尽快食用', icon: '🍎' },
  dairy:    { label: '奶制品', color: '#7eb6d9', storage: '冷藏 0-4℃，开封后 3 日内', icon: '🥛' },
  nut:      { label: '坚果种子', color: '#b08b63', storage: '密封避光防潮，开封后 1 个月内', icon: '🥜' },
  fat:      { label: '油脂与调味', color: '#c9a24b', storage: '避光阴凉，油脂远离灶台', icon: '🫒' },
  drink:    { label: '饮品与汤底', color: '#84b8c9', storage: '现制现饮；开封饮品冷藏不超过 24 小时', icon: '🥤' }
};

const WORKOUT_CATEGORIES = {
  chest:      { label: '胸部', color: '#e07a5f', phase: '力量增肌期', jointImpact: '中' },
  back:       { label: '背部', color: '#4f9ec4', phase: '力量增肌期', jointImpact: '中' },
  legs:       { label: '腿部与臀', color: '#8ab17d', phase: '力量基础期', jointImpact: '高' },
  shoulders:  { label: '肩部', color: '#d3a05b', phase: '力量增肌期', jointImpact: '中' },
  arms:       { label: '手臂', color: '#b88cc9', phase: '孤立强化期', jointImpact: '低' },
  core:       { label: '核心稳定', color: '#57a773', phase: '全程基础', jointImpact: '低' },
  cardio:     { label: '有氧耐力', color: '#e8918a', phase: '减脂与心肺期', jointImpact: '中高' },
  mobility:   { label: '柔韧活动度', color: '#84b8c9', phase: '热身与放松', jointImpact: '低' },
  rehab:      { label: '康复激活', color: '#7eb6d9', phase: '恢复与激活', jointImpact: '低' },
  functional: { label: '功能复合', color: '#c9a24b', phase: '进阶整合期', jointImpact: '高' }
};

// ---------- 食物派生 ----------
/** 按类别给出微量营养素近似值（估算，用于营养结构参考，非检测值） */
function estimateMicros(cat, fiber, kcal) {
  const table = {
    protein: [58, 260, 14, 1.4, 0],
    seafood: [62, 320, 38, 1.1, 0],
    soy:     [8, 180, 95, 2.2, 0],
    grain:   [6, 120, 26, 1.8, 0],
    tuber:   [8, 380, 28, 1.2, 8],
    vegetable:[28, 280, 46, 1.5, 24],
    fruit:   [5, 180, 16, 0.5, 32],
    dairy:   [46, 150, 115, 0.2, 1],
    nut:     [4, 480, 110, 2.9, 0],
    fat:     [3, 30, 18, 0.3, 0],
    drink:   [12, 90, 20, 0.3, 4]
  };
  const base = table[cat] || [10, 100, 20, 0.5, 0];
  const factor = clamp(kcal / 120, 0.35, 2.4);
  const fiberBoost = clamp(fiber / 5, 0, 2);
  return {
    sodium: Math.round(base[0] * factor),
    potassium: Math.round(base[1] * factor),
    calcium: Math.round(base[2] * (cat === 'dairy' ? 1 : factor * 0.8 + fiberBoost * 0.2)),
    iron: round1(base[3] * factor),
    vitaminC: Math.round(base[4] * (0.7 + fiberBoost * 0.3))
  };
}
function giLevel(gi) {
  if (!gi) return '不适用';
  if (gi <= 35) return '低GI';
  if (gi <= 55) return '中低GI';
  if (gi <= 70) return '中GI';
  return '高GI';
}
function levelOf(value, thresholds) {
  for (const [max, label] of thresholds) if (value < max) return label;
  return thresholds[thresholds.length - 1][1];
}
function buildFood(row, all) {
  const [id, name, cat, kcal, p, c, f, fiber, gi, servingG, unit, allergensRaw, tagsRaw, cookRaw] = row;
  assert(Object.prototype.hasOwnProperty.call(FOOD_CATEGORIES, cat), '未知食物分类 ' + cat + ' (' + id + ')');
  for (const [idx, key] of [[3,'kcal'],[4,'p'],[5,'c'],[6,'f'],[7,'fiber'],[9,'servingG']]) {
    assert(Number.isFinite(row[idx]) && row[idx] >= 0, id + ' ' + key + ' 必须为非负数字');
  }
  assert(gi >= 0 && gi <= 100, id + ' gi 超范围');
  // 可利用碳水按 4 kcal/g、膳食纤维按 2 kcal/g 折算，检验营养表自洽性
  const macroKcal = p * 4 + Math.max(0, c - fiber) * 4 + fiber * 2 + f * 9;
  assert(Math.abs(macroKcal - kcal) <= Math.max(45, kcal * 0.28), id + ' 宏量与热量偏差过大：' + macroKcal + ' vs ' + kcal);
  const ratio = servingG / 100;
  const micros = estimateMicros(cat, fiber, kcal);
  const allergens = split(allergensRaw);
  const tags = split(tagsRaw);
  const cooking = split(cookRaw);
  const category = FOOD_CATEGORIES[cat];

  const proteinRatio = kcal > 0 ? round1((p * 4 / kcal) * 100) : 0;
  const carbRatio = kcal > 0 ? round1((c * 4 / kcal) * 100) : 0;
  const fatRatio = kcal > 0 ? round1((f * 9 / kcal) * 100) : 0;
  const calorieDensity = round2(kcal / 100);
  const nutrientDensity = kcal > 0 ? clamp(round1((p * 1.6 + fiber * 2.2 + micros.potassium / 140 + micros.calcium / 160 + micros.vitaminC / 25) / (kcal / 100)), 0, 99) : 0;
  const satietyScore = Math.round(clamp(p * 2.4 + fiber * 4.5 + (100 - gi) * 0.12 - f * 0.35, 0, 100));

  const goals = [];
  if (proteinRatio >= 25) goals.push('增肌');
  if (kcal <= 70 && fiber >= 1.5) goals.push('减脂');
  if (gi > 0 && gi <= 55 && fiber >= 2) goals.push('控糖');
  if (fiber >= 5) goals.push('高纤维');
  if (micros.iron >= 2) goals.push('补铁');
  if (micros.calcium >= 100) goals.push('补钙');
  if (!goals.length) goals.push('日常均衡');

  const sameCat = all.filter(x => x[2] === cat && x[0] !== id);
  const alternatives = sameCat
    .map(x => ({ id: x[0], name: x[1], diff: Math.abs(x[3] - kcal) }))
    .sort((a, b) => a.diff - b.diff).slice(0, 3).map(x => x.id);
  const pairingCats = { protein: ['grain','vegetable'], seafood: ['grain','vegetable'], soy: ['grain','vegetable'],
    grain: ['protein','vegetable'], tuber: ['protein','vegetable'], vegetable: ['protein','grain'],
    fruit: ['dairy','nut'], dairy: ['grain','fruit'], nut: ['fruit','dairy'], fat: ['vegetable','protein'], drink: ['protein','grain'] };
  const pairings = (pairingCats[cat] || []).flatMap(pc =>
    all.filter(x => x[2] === pc).sort((a, b) => b[4] - a[4]).slice(0, 2).map(x => x[0]));

  const giLv = giLevel(gi);
  const proteinLv = levelOf(p, [[10,'低蛋白'],[20,'中蛋白'],[999,'高蛋白']]);
  const fiberLv = levelOf(fiber, [[2,'低纤维'],[6,'中纤维'],[999,'高纤维']]);
  const fatLv = levelOf(f, [[3,'低脂'],[12,'中脂'],[999,'高脂']]);
  const sodiumLv = levelOf(micros.sodium, [[120,'低钠'],[400,'中钠'],[999,'高钠']]);
  const keywords = [name, category.label, ...tags, ...allergens].join(' ');

  return {
    id, name, cat, categoryLabel: category.label, categoryColor: category.color, icon: category.icon,
    kcal, p, c, f, fiber, gi, giLevel: giLv,
    sodium: micros.sodium, potassium: micros.potassium, calcium: micros.calcium, iron: micros.iron, vitaminC: micros.vitaminC,
    servingG, unit, allergens, tags, cooking, storage: category.storage,
    perServing: {
      grams: servingG,
      kcal: Math.round(kcal * ratio),
      p: round1(p * ratio),
      c: round1(c * ratio),
      f: round1(f * ratio),
      fiber: round1(fiber * ratio)
    },
    proteinRatio, carbRatio, fatRatio, calorieDensity, nutrientDensity, satietyScore,
    proteinLevel: proteinLv, fiberLevel: fiberLv, fatLevel: fatLv, sodiumLevel: sodiumLv,
    goals, alternatives, pairings, keywords,
    note: proteinRatio >= 30
      ? '高蛋白占比（' + proteinRatio + '%），适合作为训练后或正餐优质蛋白来源。'
      : (gi >= 70 ? '升糖指数较高，建议搭配高纤维蔬菜与蛋白质同食以平滑血糖。'
        : (fiber >= 5 ? '膳食纤维丰富（每 100g ' + fiber + 'g），饱腹感较好。'
          : '可作为日常均衡饮食组成部分，按一份 ' + servingG + 'g 估算摄入。'))
  };
}

// ---------- 动作派生 ----------
const DIFFICULTY_MET = { '入门': 1, '初级': 2, '中级': 3, '高级': 4 };
function buildExercise(row, all) {
  const [id, name, category, muscle, secondary, equipment, difficulty, met, sets, reps, restSec, cuesRaw, mistakesRaw, contraRaw] = row;
  assert(Object.prototype.hasOwnProperty.call(WORKOUT_CATEGORIES, category), '未知动作分类 ' + category + ' (' + id + ')');
  assert(Number.isFinite(met) && met >= 1 && met <= 16, id + ' MET 超范围');
  assert(DIFFICULTY_MET[difficulty], id + ' 未知难度 ' + difficulty);
  const cat = WORKOUT_CATEGORIES[category];
  const cues = split(cuesRaw);
  const mistakes = split(mistakesRaw);
  const contraindications = split(contraRaw);
  const secondaryList = split(secondary);
  const strengthType = ['cardio','mobility','rehab'].includes(category) ? '非力量'
    : (['functional'].includes(category) ? '复合功能' : (['arms','core'].includes(category) ? '孤立/稳定' : '复合力量'));
  const intensity = met >= 9 ? '高强度' : (met >= 6 ? '中高强度' : (met >= 4 ? '中等强度' : '低强度'));
  const unilateral = /单臂|单腿|交替|每侧|单侧|保加利亚|土耳其|哥萨克| pistol|弓步|Cossack|农夫|提箱/i.test(name) ? '单侧/交替' : '双侧对称';
  const requiresSpotter = /卧推|深蹲|硬拉|推举|倒立|引体|双杠|抓举|翻站/i.test(name) && DIFFICULTY_MET[difficulty] >= 3;
  const jointImpact = cat.jointImpact;
  const riskLevel = contraindications.length ? '需注意' : (DIFFICULTY_MET[difficulty] >= 4 ? '进阶谨慎' : '常规');
  const warmup = category === 'mobility' || category === 'rehab'
    ? '无需专门热身，先做 2 分钟轻度活动与深呼吸'
    : '5 分钟动态热身 + 1-2 组轻重量递增预热';
  const cooldown = category === 'cardio'
    ? '5 分钟低强度放松走 + 下肢静态拉伸各 30 秒'
    : '目标肌群静态拉伸 30 秒 × 2 组 + 关节活动度放松';
  const progression = DIFFICULTY_MET[difficulty] >= 4
    ? '先稳定动作质量与全幅度，再每周增加 1-2 次或 2.5% 负重'
    : '能稳定完成目标组次上限后，先增加 1 组，再小幅增加负重或缩短间歇';
  const tempo = category === 'cardio' ? '持续节奏' : (category === 'mobility' || category === 'rehab' ? '2-1-2 缓慢控制' : '2-0-1 离心 2 秒');
  const substitutions = all
    .filter(x => x[0] !== id && x[2] === category && x[3] === muscle)
    .slice(0, 3).map(x => x[0]);
  const caloriesPerMin70 = round1(met * 3.5 * 70 / 200);
  const targetMuscles = [muscle, ...secondaryList];

  return {
    id, name, category, categoryLabel: cat.label, categoryColor: cat.color,
    muscle, secondary: secondaryList, targetMuscles, equipment,
    difficulty, difficultyLevel: DIFFICULTY_MET[difficulty],
    met, intensity, strengthType, unilateral, requiresSpotter, riskLevel,
    sets, reps, restSec, tempo,
    caloriesPerMin70, phase: cat.phase, jointImpact,
    warmup, cooldown, progression,
    cues, mistakes, contraindications, substitutions,
    categoriesForPlan: [category],
    tags: [cat.label, muscle, equipment, difficulty, strengthType],
    keywords: [name, cat.label, muscle, equipment, ...secondaryList].join(' ')
  };
}

// ---------- 生成静态模块 ----------
function foodModule(rows) {
  const lines = [
    '/**',
    ' * balance · 离线食物营养图鉴（自动生成，请勿手工编辑）',
    ' * 生成命令：node scripts/build-advanced-data.js',
    ' * 源表：scripts/data-source/foods.js；共 ' + rows.length + ' 种食物，营养为每 100g 可食部近似值。',
    ' * 微量营养素为按类别与热量估算的参考值，不构成医疗建议。',
    ' */',
    '(function (global) {',
    "  'use strict';",
    '',
    '  const CATEGORIES = ' + JSON.stringify(FOOD_CATEGORIES, null, 2).split('\n').map(l => '  ' + l).join('\n') + ';',
    '',
    '  const FOODS = ['
  ];
  for (const r of rows) {
    const o = buildFood(r, rows);
    lines.push('    {');
    lines.push('      id: ' + q(o.id) + ',');
    lines.push('      name: ' + q(o.name) + ',');
    lines.push('      cat: ' + q(o.cat) + ',');
    lines.push('      categoryLabel: ' + q(o.categoryLabel) + ',');
    lines.push('      categoryColor: ' + q(o.categoryColor) + ',');
    lines.push('      icon: ' + q(o.icon) + ',');
    lines.push('      kcal: ' + o.kcal + ',');
    lines.push('      p: ' + o.p + ',');
    lines.push('      c: ' + o.c + ',');
    lines.push('      f: ' + o.f + ',');
    lines.push('      fiber: ' + o.fiber + ',');
    lines.push('      gi: ' + o.gi + ',');
    lines.push('      giLevel: ' + q(o.giLevel) + ',');
    lines.push('      sodium: ' + o.sodium + ',');
    lines.push('      potassium: ' + o.potassium + ',');
    lines.push('      calcium: ' + o.calcium + ',');
    lines.push('      iron: ' + o.iron + ',');
    lines.push('      vitaminC: ' + o.vitaminC + ',');
    lines.push('      servingG: ' + o.servingG + ',');
    lines.push('      unit: ' + q(o.unit) + ',');
    lines.push('      allergens: ' + JSON.stringify(o.allergens) + ',');
    lines.push('      tags: ' + JSON.stringify(o.tags) + ',');
    lines.push('      cooking: ' + JSON.stringify(o.cooking) + ',');
    lines.push('      storage: ' + q(o.storage) + ',');
    lines.push('      perServing: {');
    lines.push('        grams: ' + o.perServing.grams + ',');
    lines.push('        kcal: ' + o.perServing.kcal + ',');
    lines.push('        p: ' + o.perServing.p + ',');
    lines.push('        c: ' + o.perServing.c + ',');
    lines.push('        f: ' + o.perServing.f + ',');
    lines.push('        fiber: ' + o.perServing.fiber);
    lines.push('      },');
    lines.push('      proteinRatio: ' + o.proteinRatio + ',');
    lines.push('      carbRatio: ' + o.carbRatio + ',');
    lines.push('      fatRatio: ' + o.fatRatio + ',');
    lines.push('      calorieDensity: ' + o.calorieDensity + ',');
    lines.push('      nutrientDensity: ' + o.nutrientDensity + ',');
    lines.push('      satietyScore: ' + o.satietyScore + ',');
    lines.push('      proteinLevel: ' + q(o.proteinLevel) + ',');
    lines.push('      fiberLevel: ' + q(o.fiberLevel) + ',');
    lines.push('      fatLevel: ' + q(o.fatLevel) + ',');
    lines.push('      sodiumLevel: ' + q(o.sodiumLevel) + ',');
    lines.push('      goals: ' + JSON.stringify(o.goals) + ',');
    lines.push('      alternatives: ' + JSON.stringify(o.alternatives) + ',');
    lines.push('      pairings: ' + JSON.stringify(o.pairings) + ',');
    lines.push('      keywords: ' + q(o.keywords) + ',');
    lines.push('      note: ' + q(o.note));
    lines.push('    },');
  }
  lines.push('  ];', '', '  global.BalanceFoodAtlasData = { CATEGORIES, FOODS };', '})(window);', '');
  return lines.join('\n');
}

function workoutModule(rows) {
  const lines = [
    '/**',
    ' * balance · 训练动作库（自动生成，请勿手工编辑）',
    ' * 生成命令：node scripts/build-advanced-data.js',
    ' * 源表：scripts/data-source/exercises.js；共 ' + rows.length + ' 个动作。',
    ' * 热量系数以 70kg 成人 MET 估算，动作建议不替代专业教练或医疗意见。',
    ' */',
    '(function (global) {',
    "  'use strict';",
    '',
    '  const CATEGORIES = ' + JSON.stringify(WORKOUT_CATEGORIES, null, 2).split('\n').map(l => '  ' + l).join('\n') + ';',
    '',
    '  const EXERCISES = ['
  ];
  for (const r of rows) {
    const o = buildExercise(r, rows);
    lines.push('    {');
    lines.push('      id: ' + q(o.id) + ',');
    lines.push('      name: ' + q(o.name) + ',');
    lines.push('      category: ' + q(o.category) + ',');
    lines.push('      categoryLabel: ' + q(o.categoryLabel) + ',');
    lines.push('      categoryColor: ' + q(o.categoryColor) + ',');
    lines.push('      muscle: ' + q(o.muscle) + ',');
    lines.push('      secondary: ' + JSON.stringify(o.secondary) + ',');
    lines.push('      targetMuscles: ' + JSON.stringify(o.targetMuscles) + ',');
    lines.push('      equipment: ' + q(o.equipment) + ',');
    lines.push('      difficulty: ' + q(o.difficulty) + ',');
    lines.push('      difficultyLevel: ' + o.difficultyLevel + ',');
    lines.push('      met: ' + o.met + ',');
    lines.push('      intensity: ' + q(o.intensity) + ',');
    lines.push('      strengthType: ' + q(o.strengthType) + ',');
    lines.push('      unilateral: ' + q(o.unilateral) + ',');
    lines.push('      requiresSpotter: ' + o.requiresSpotter + ',');
    lines.push('      riskLevel: ' + q(o.riskLevel) + ',');
    lines.push('      sets: ' + q(o.sets) + ',');
    lines.push('      reps: ' + q(o.reps) + ',');
    lines.push('      restSec: ' + o.restSec + ',');
    lines.push('      tempo: ' + q(o.tempo) + ',');
    lines.push('      caloriesPerMin70: ' + o.caloriesPerMin70 + ',');
    lines.push('      phase: ' + q(o.phase) + ',');
    lines.push('      jointImpact: ' + q(o.jointImpact) + ',');
    lines.push('      warmup: ' + q(o.warmup) + ',');
    lines.push('      cooldown: ' + q(o.cooldown) + ',');
    lines.push('      progression: ' + q(o.progression) + ',');
    lines.push('      cues: ' + JSON.stringify(o.cues) + ',');
    lines.push('      mistakes: ' + JSON.stringify(o.mistakes) + ',');
    lines.push('      contraindications: ' + JSON.stringify(o.contraindications) + ',');
    lines.push('      substitutions: ' + JSON.stringify(o.substitutions) + ',');
    lines.push('      categoriesForPlan: ' + JSON.stringify(o.categoriesForPlan) + ',');
    lines.push('      tags: ' + JSON.stringify(o.tags) + ',');
    lines.push('      keywords: ' + q(o.keywords));
    lines.push('    },');
  }
  lines.push('  ];', '', '  global.BalanceWorkoutLibraryData = { CATEGORIES, EXERCISES };', '})(window);', '');
  return lines.join('\n');
}

// ---------- 主流程 ----------
function main() {
  uniqueIds(FOOD_SOURCE, '食物');
  uniqueIds(EXERCISE_SOURCE, '动作');
  const foods = foodModule(FOOD_SOURCE);
  const workouts = workoutModule(EXERCISE_SOURCE);
  fs.writeFileSync(OUT_FOODS, foods, 'utf8');
  fs.writeFileSync(OUT_WORKOUTS, workouts, 'utf8');
  console.log('✓ 食物图鉴：' + FOOD_SOURCE.length + ' 条，' + foods.split('\n').length + ' 行 -> ' + path.relative(ROOT, OUT_FOODS));
  console.log('✓ 动作库：' + EXERCISE_SOURCE.length + ' 条，' + workouts.split('\n').length + ' 行 -> ' + path.relative(ROOT, OUT_WORKOUTS));
}
if (require.main === module) main();
module.exports = { buildFood, buildExercise, main };
