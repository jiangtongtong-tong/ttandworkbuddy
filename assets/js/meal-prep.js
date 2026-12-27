/**
 * balance · 周备餐与智能购物规划（纯逻辑 + 独立页面 UI）
 * 依赖 food-atlas-data.js / food-atlas.js / store.js / app.js。
 */
(function (global) {
  'use strict';

  const A = () => global.BalanceApp;
  const S = () => global.BalanceStore;
  const FA = () => global.BalanceFoodAtlas;
  const DATA = () => global.BalanceFoodAtlasData;

  const SECTIONS = [
    { id: 'produce', label: '蔬果区', cats: ['vegetable', 'fruit', 'tuber'] },
    { id: 'protein', label: '肉蛋水产', cats: ['protein', 'seafood', 'soy'] },
    { id: 'staple', label: '主食谷物', cats: ['grain', 'tuber'] },
    { id: 'dairy', label: '乳品豆饮', cats: ['dairy', 'soy'] },
    { id: 'pantry', label: '干货调味', cats: ['nut', 'fat', 'drink'] }
  ];

  const state = { plan: null, scale: 1, checked: {}, bound: false };

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function round1(n) { return Math.round(n * 10) / 10; }
  function $(sel) { return document.querySelector(sel); }
  function allFoods() { return DATA() ? DATA().FOODS : []; }
  function byId(id) { return allFoods().find(f => f.id === id) || null; }

  // ---------- 纯逻辑 ----------
  /** 按目标热量、忌口与餐次生成一周备餐计划 */
  function generatePrepPlan(options) {
    const o = options || {};
    const days = clamp(Number(o.days) || 7, 1, 7);
    const people = clamp(Number(o.people) || 1, 1, 6);
    const kcal = clamp(Number(o.kcal) || 1800, 1200, 3500);
    const allergens = o.allergens || [];
    const goal = o.goal || '减脂';
    const safe = FA() && FA().excludeAllergens
      ? FA().excludeAllergens(allFoods(), allergens)
      : allFoods().filter(f => !f.allergens.some(a => allergens.indexOf(a) >= 0));
    const slots = [
      { meal: '早餐', share: 0.25, cats: ['grain', 'dairy', 'fruit', 'soy'] },
      { meal: '午餐', share: 0.35, cats: ['protein', 'grain', 'vegetable', 'seafood'] },
      { meal: '晚餐', share: 0.30, cats: ['seafood', 'tuber', 'vegetable', 'soy', 'protein'] },
      { meal: '加餐', share: 0.10, cats: ['fruit', 'nut', 'dairy'] }
    ];
    const dayNames = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    const dayList = [];
    for (let d = 0; d < days; d++) {
      const meals = slots.map((slot, si) => {
        const pool = safe.filter(f => slot.cats.indexOf(f.cat) >= 0 && (goal !== '控糖' || f.gi <= 60))
          .sort((a, b) => (b.nutrientDensity - a.nutrientDensity) || a.id.localeCompare(b.id));
        // 每天轮换起点，避免一周菜单重复
        const offset = (d * 3 + si * 2) % Math.max(1, pool.length);
        const picked = [];
        for (let k = 0; k < 3 && (offset + k) < pool.length; k++) picked.push(pool[offset + k].id);
        const items = picked.map(id => {
          const f = byId(id);
          const baseGrams = f.cat === 'nut' || f.cat === 'fat' ? Math.min(20, f.servingG) : f.servingG;
          return { id, grams: Math.round(baseGrams * people) };
        });
        return { meal: slot.meal, targetKcal: Math.round(kcal * slot.share * people), items };
      });
      dayList.push({ index: d, label: dayNames[d], meals });
    }
    return { days, people, kcal, goal, allergens: allergens.slice(), dayList, createdAt: Date.now() };
  }

  /** 计算某餐或某天营养 */
  function mealNutrition(meal, scale) {
    const k = scale || 1;
    const total = { kcal: 0, p: 0, c: 0, f: 0, fiber: 0, grams: 0 };
    for (const it of (meal.items || [])) {
      const f = byId(it.id);
      if (!f) continue;
      const ratio = it.grams * k / 100;
      total.kcal += f.kcal * ratio;
      total.p += f.p * ratio; total.c += f.c * ratio; total.f += f.f * ratio; total.fiber += f.fiber * ratio;
      total.grams += it.grams * k;
    }
    total.kcal = Math.round(total.kcal);
    for (const key of ['p', 'c', 'f', 'fiber']) total[key] = round1(total[key]);
    total.grams = Math.round(total.grams);
    return total;
  }

  /** 合并整周购物清单，按超市分区归类 */
  function mergeShoppingList(plan, scale) {
    const map = {};
    const k = scale || 1;
    for (const day of ((plan && plan.dayList) || [])) {
      for (const meal of day.meals) {
        for (const it of meal.items) {
          const f = byId(it.id);
          if (!f) continue;
          const grams = Math.round(it.grams * k);
          const sec = SECTIONS.find(s => s.cats.indexOf(f.cat) >= 0) || SECTIONS[SECTIONS.length - 1];
          if (!map[sec.id]) map[sec.id] = { id: sec.id, label: sec.label, items: [] };
          let row = map[sec.id].items.find(x => x.id === f.id);
          if (!row) { row = { id: f.id, name: f.name, grams: 0, unit: f.unit, cat: f.cat }; map[sec.id].items.push(row); }
          row.grams += grams;
        }
      }
    }
    return SECTIONS.map(s => map[s.id] || { id: s.id, label: s.label, items: [] })
      .filter(s => s.items.length)
      .map(s => ({ ...s, items: s.items.map(r => ({ ...r, grams: Math.round(r.grams) })) }));
  }

  /** 对比每日平均营养与目标之间的缺口 */
  function nutritionGaps(plan, target, scale) {
    const t = target || {};
    const k = scale || 1;
    const days = (plan && plan.dayList) || [];
    const avg = { kcal: 0, p: 0, c: 0, f: 0, fiber: 0 };
    for (const day of days) {
      for (const meal of day.meals) {
        const n = mealNutrition(meal, k);
        for (const key of Object.keys(avg)) avg[key] += n[key];
      }
    }
    if (days.length) for (const key of Object.keys(avg)) avg[key] = round1(avg[key] / days.length);
    const goal = { kcal: (t.kcal || plan.kcal || 1800) * k, p: (t.p || 100) * k, c: (t.c || 220) * k, f: (t.f || 55) * k, fiber: (t.fiber || 25) * k };
    const gap = {};
    for (const key of Object.keys(avg)) gap[key] = round1(goal[key] - avg[key]);
    return { avg, goal, gap, proteinPct: goal.kcal ? Math.round(avg.p * 4 / goal.kcal * 100) : 0 };
  }

  /** 备餐批次时间线（按可提前 prepared 的餐次生成） */
  function batchSchedule(plan) {
    const days = (plan && plan.dayList) || [];
    if (!days.length) return [];
    const allItems = [];
    for (const day of days) for (const meal of day.meals) for (const it of meal.items) {
      const f = byId(it.id);
      if (f) allItems.push({ ...it, meal: meal.meal, day: day.label, food: f });
    }
    const signature = it => it.id + ':' + it.grams;
    const counts = {};
    for (const it of allItems) counts[signature(it)] = (counts[signature(it)] || 0) + 1;
    const top = allItems.slice().sort((a, b) => (counts[signature(b)] - counts[signature(a)]) || (b.food.nutrientDensity - a.food.nutrientDensity));
    const unique = [];
    const seen = new Set();
    for (const it of top) {
      if (seen.has(it.id)) continue;
      seen.add(it.id); unique.push(it);
    }
    return [
      { step: 1, title: '采购与分装', minutes: 35, text: '按购物清单分区采购，回家后先洗切蔬菜、分装蛋白与主食。', items: unique.slice(0, 4).map(x => x.food.name) },
      { step: 2, title: '批量预处理主食与蛋白', minutes: 40, text: '一次煮足 2-3 天米饭 / 藜麦 / 红薯，鸡胸与鱼类按份煎烤后冷却分盒。', items: unique.filter(x => ['grain','tuber','protein','seafood'].includes(x.food.cat)).slice(0, 5).map(x => x.food.name) },
      { step: 3, title: '快炒与凉拌蔬菜', minutes: 25, text: '叶菜建议当餐现做；西兰花、彩椒、菌菇可焯水后冷藏 2 天。', items: unique.filter(x => x.food.cat === 'vegetable').slice(0, 4).map(x => x.food.name) },
      { step: 4, title: '贴标与冷藏', minutes: 10, text: '标注日期与加热方式，熟食冷藏不超过 72 小时，需要更久的立即冷冻。', items: [] }
    ];
  }

  /** 过敏原替代建议 */
  function substituteFor(id, allergens) {
    const f = byId(id);
    if (!f) return null;
    return allFoods().find(x => x.cat === f.cat && x.id !== f.id &&
      Math.abs(x.kcal - f.kcal) <= 60 && !x.allergens.some(a => (allergens || []).indexOf(a) >= 0)) || null;
  }

  // ---------- UI ----------
  function cardHTML(meal) {
    const n = mealNutrition(meal, state.scale);
    return '<div class="mp-meal"><div class="mp-meal-head"><b>' + esc(meal.meal) + '</b><span>' + n.kcal + ' kcal · 蛋白 ' + n.p + 'g</span></div>' +
      '<ul>' + meal.items.map(it => {
        const f = byId(it.id);
        if (!f) return '';
        const part = FA() ? FA().calcFoodPortion(f, it.grams * state.scale) : { kcal: Math.round(f.kcal * it.grams * state.scale / 100) };
        return '<li><span>' + esc(f.name) + '</span><small>' + Math.round(it.grams * state.scale) + 'g · ' + part.kcal + ' kcal</small></li>';
      }).join('') + '</ul></div>';
  }

  function render() {
    const root = $('#mpRoot');
    if (!root) return;
    const store = S();
    const plan = state.plan;
    const target = store && store.getPlan ? ((store.getPlan() || {}).target || {}) : {};
    const gaps = plan ? nutritionGaps(plan, target, state.scale) : null;
    const shopping = plan ? mergeShoppingList(plan, state.scale) : [];
    const schedule = plan ? batchSchedule(plan) : [];
    const allergens = ['蛋类', '奶类', '大豆', '花生', '坚果', '小麦', '麸质', '鱼类', '甲壳类', '贝类'];

    root.innerHTML =
      '<div class="mp-hero"><div><p class="eyebrow">WEEKLY MEAL PREP</p><h2>周备餐与购物规划</h2>' +
      '<p class="mp-muted">按热量目标与忌口自动编排一周餐单，合并同类食材、分区生成购物清单，并给出备餐时间线。</p></div>' +
      '<button type="button" class="btn" data-act="toggle-gen">' + (plan ? '重新规划' : '生成周备餐') + '</button></div>' +
      '<div class="mp-generator"' + (plan ? ' hidden' : '') + '>' +
        '<div class="mp-form">' +
          '<label>规划天数<select id="mpDays">' + [3, 5, 7].map(n => '<option value="' + n + '"' + (n === 7 ? ' selected' : '') + '>' + n + ' 天</option>').join('') + '</select></label>' +
          '<label>用餐人数<select id="mpPeople">' + [1, 2, 3, 4].map(n => '<option value="' + n + '">' + n + ' 人</option>').join('') + '</select></label>' +
          '<label>每日目标热量<select id="mpKcal">' + [1500, 1800, 2100, 2400].map(n => '<option value="' + n + '"' + (n === 1800 ? ' selected' : '') + '>' + n + ' kcal</option>').join('') + '</select></label>' +
          '<label>饮食目标<select id="mpGoal">' + ['减脂', '增肌', '控糖', '均衡'].map(g => '<option value="' + g + '">' + g + '</option>').join('') + '</select></label>' +
        '</div>' +
        '<div class="mp-allergens"><b>忌口 / 过敏原排除：</b>' + allergens.map(a =>
          '<label class="wl-check"><input type="checkbox" value="' + esc(a) + '" /> ' + esc(a) + '</label>').join('') + '</div>' +
        '<button type="button" class="btn" data-act="generate">生成备餐计划</button>' +
      '</div>' +
      (plan ? '<div class="mp-toolbar">' +
        '<span>已生成 <b>' + plan.days + ' 天 × ' + plan.people + ' 人</b> · ' + esc(plan.goal) + ' · 每日 ' + plan.kcal + ' kcal</span>' +
        '<label>份数缩放 <select id="mpScale">' + [0.5, 1, 1.5, 2].map(s => '<option value="' + s + '"' + (state.scale === s ? ' selected' : '') + '>' + (s * 100) + '%</option>').join('') + '</select></label>' +
        '<button type="button" data-act="clear">清除计划</button>' +
      '</div>' +
      '<div class="mp-summary">' +
        '<div class="mp-sum-box"><b>' + gaps.avg.kcal + '</b><span>日均热量 kcal</span></div>' +
        '<div class="mp-sum-box"><b>' + gaps.avg.p + ' g</b><span>日均蛋白（' + gaps.proteinPct + '%）</span></div>' +
        '<div class="mp-sum-box"><b>' + gaps.avg.fiber + ' g</b><span>日均纤维</span></div>' +
        '<div class="mp-sum-box"><b>' + shopping.reduce((s, sec) => s + sec.items.length, 0) + '</b><span>合并后食材种类</span></div>' +
      '</div>' +
      '<div class="mp-gaps">' + (Math.abs(gaps.gap.kcal) <= 150 ? '✓ 日均热量贴合目标' : (gaps.gap.kcal > 0 ? '⚠ 日均热量低于目标 ' + gaps.gap.kcal + ' kcal，可增加加餐' : '⚠ 日均热量高于目标 ' + Math.abs(gaps.gap.kcal) + ' kcal，可减少主食份量')) +
        ' · 蛋白缺口 ' + gaps.gap.p + ' g · 纤维缺口 ' + gaps.gap.fiber + ' g</div>' +
      '<div class="mp-section-head"><h3>一周餐单</h3><span>按天与餐次展开</span></div>' +
      '<div class="mp-days">' + plan.dayList.map(day =>
        '<div class="mp-day"><div class="mp-day-head"><b>' + esc(day.label) + '</b><span>合计 ' + day.meals.reduce((s, m) => s + mealNutrition(m, state.scale).kcal, 0) + ' kcal</span></div>' +
        '<div class="mp-meals">' + day.meals.map(cardHTML).join('') + '</div></div>').join('') + '</div>' +
      '<div class="mp-two">' +
        '<div class="mp-panel"><div class="mp-panel-head"><h3>分区购物清单</h3><button type="button" data-act="to-shopping">整单加入购物清单</button></div>' +
          shopping.map(sec => '<div class="mp-shop-sec"><h4>' + esc(sec.label) + ' <small>' + sec.items.length + ' 项</small></h4>' +
            '<ul>' + sec.items.map(it => '<li><label class="mp-check"><input type="checkbox" data-shop="' + esc(it.id) + '"' +
              (state.checked[it.id] ? ' checked' : '') + ' /> ' + esc(it.name) + '</label><span>' + it.grams + 'g</span></li>').join('') + '</ul></div>').join('') +
        '</div>' +
        '<div class="mp-panel"><div class="mp-panel-head"><h3>备餐时间线</h3><span>建议周末集中处理</span></div>' +
          '<ol class="mp-timeline">' + schedule.map(s =>
            '<li><span class="mp-step">' + s.step + '</span><div><b>' + esc(s.title) + ' · ' + s.minutes + ' 分钟</b><p>' + esc(s.text) + '</p>' +
            (s.items.length ? '<small>' + s.items.map(esc).join('、') + '</small>' : '') + '</div></li>').join('') + '</ol>' +
        '</div>' +
      '</div>' : '<div class="fa-empty"><b>还没有备餐计划</b><p>填写天数、人数与忌口，一键生成可执行的周餐单与购物清单。</p></div>');
  }

  function toast(msg) {
    const app = A();
    if (app && app.showToast) app.showToast(msg);
  }

  function bind() {
    if (state.bound) return;
    state.bound = true;
    const root = $('#mpRoot');
    if (!root) return;
    root.addEventListener('change', e => {
      if (e.target.id === 'mpScale') { state.scale = Number(e.target.value) || 1; render(); return; }
      const shop = e.target.closest('[data-shop]');
      if (shop) state.checked[shop.getAttribute('data-shop')] = shop.checked;
    });
    root.addEventListener('click', e => {
      const act = e.target.closest('[data-act]');
      if (!act) return;
      const key = act.getAttribute('data-act');
      if (key === 'toggle-gen') {
        const gen = root.querySelector('.mp-generator');
        if (gen) gen.hidden = !gen.hidden;
        return;
      }
      if (key === 'generate') {
        const allergens = Array.from(root.querySelectorAll('.mp-allergens input:checked')).map(x => x.value);
        state.plan = generatePrepPlan({
          days: Number(($('#mpDays') || {}).value) || 7,
          people: Number(($('#mpPeople') || {}).value) || 1,
          kcal: Number(($('#mpKcal') || {}).value) || 1800,
          goal: ($('#mpGoal') || {}).value || '减脂',
          allergens
        });
        state.checked = {};
        toast('已生成 ' + state.plan.days + ' 天备餐计划');
        render();
      } else if (key === 'clear') {
        state.plan = null; state.checked = {}; state.scale = 1; render();
      } else if (key === 'to-shopping') {
        const store = S();
        if (!store || !store.addShoppingItems) { toast('本地存储不可用'); return; }
        const list = mergeShoppingList(state.plan, state.scale).flatMap(s => s.items)
          .filter(it => state.checked[it.id] !== false);
        store.addShoppingItems([{ items: list.map(it => ({ food: it.name, grams: it.grams })) }]);
        toast('已加入 ' + list.length + ' 项食材到购物清单');
      }
    });
  }

  function boot() {
    bind();
    const app = A();
    if (!app || app.__mealPrepBound) { render(); return; }
    app.__mealPrepBound = true;
    const orig = app.goPage;
    app.goPage = function (id, push) {
      const result = orig.call(this, id, push);
      if (id === 'meal-prep') render();
      return result;
    };
    if ((location.hash || '').slice(1) === 'meal-prep') render();
  }

  global.BalanceMealPrep = {
    state, render, bind, generatePrepPlan, mealNutrition,
    mergeShoppingList, nutritionGaps, batchSchedule, substituteFor
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
