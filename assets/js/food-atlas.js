/**
 * balance · 离线食物营养图鉴（纯逻辑 + 独立页面 UI）
 * 依赖 food-atlas-data.js、store.js、app.js（仅 UI 层 toast / goPage 包装）。
 * 所有营养值为每 100g 可食部近似估算，不构成医疗建议。
 */
(function (global) {
  'use strict';

  const DATA = () => global.BalanceFoodAtlasData;
  const S = () => global.BalanceStore;
  const A = () => global.BalanceApp;
  const foods = () => (DATA() ? DATA().FOODS : []);
  const categories = () => (DATA() ? DATA().CATEGORIES : {});

  const state = {
    query: '', category: 'all', gi: 'all', goal: 'all', allergen: '',
    sort: 'kcal-asc', maxKcal: '', compare: [], detailId: '', page: 1,
    pageSize: 24, bound: false
  };

  // ---------- 纯逻辑 ----------
  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function round1(n) { return Math.round(n * 10) / 10; }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function byId(id) { return foods().find(f => f.id === id) || null; }

  /** 按克数计算实际摄入营养（百分数换算并保留一位小数） */
  function calcFoodPortion(food, grams) {
    if (!food) return { grams: 0, kcal: 0, p: 0, c: 0, f: 0, fiber: 0, sodium: 0, potassium: 0 };
    const g = clamp(Number(grams) || 0, 0, 5000);
    const k = g / 100;
    return {
      grams: g,
      kcal: Math.round(food.kcal * k),
      p: round1(food.p * k),
      c: round1(food.c * k),
      f: round1(food.f * k),
      fiber: round1(food.fiber * k),
      sodium: Math.round(food.sodium * k),
      potassium: Math.round(food.potassium * k)
    };
  }

  /** 汇总多条食物摄入记录 */
  function sumNutrition(items) {
    const total = { grams: 0, kcal: 0, p: 0, c: 0, f: 0, fiber: 0, sodium: 0, potassium: 0 };
    for (const it of (items || [])) {
      const food = typeof it === 'string' ? byId(it) : (it.food || byId(it.id));
      const grams = typeof it === 'string' ? (food ? food.servingG : 0) : (it.grams || (food ? food.servingG : 0));
      const part = calcFoodPortion(food, grams);
      for (const key of Object.keys(total)) total[key] += part[key];
    }
    total.kcal = Math.round(total.kcal);
    for (const key of ['p', 'c', 'f', 'fiber']) total[key] = round1(total[key]);
    return total;
  }

  /** 多条件筛选：关键词 / 分类 / GI / 目标 / 过敏原 / 热量上限 */
  function searchFoods(options) {
    const o = options || {};
    const q = String(o.query || state.query || '').trim().toLowerCase();
    const cat = o.category || state.category;
    const gi = o.gi || state.gi;
    const goal = o.goal || state.goal;
    const maxKcal = o.maxKcal !== undefined ? o.maxKcal : state.maxKcal;
    const excludeAllergens = o.excludeAllergens || (state.allergen ? [state.allergen] : []);
    let list = foods().filter(f => {
      if (cat && cat !== 'all' && f.cat !== cat) return false;
      if (gi && gi !== 'all' && f.giLevel !== gi) return false;
      if (goal && goal !== 'all' && f.goals.indexOf(goal) < 0) return false;
      if (maxKcal !== '' && maxKcal != null && f.kcal > Number(maxKcal)) return false;
      if (q && f.keywords.toLowerCase().indexOf(q) < 0 && f.name.toLowerCase().indexOf(q) < 0) return false;
      if (excludeAllergens.length && f.allergens.some(a => excludeAllergens.indexOf(a) >= 0)) return false;
      return true;
    });
    const sort = o.sort || state.sort;
    const comparators = {
      'kcal-asc': (a, b) => a.kcal - b.kcal,
      'kcal-desc': (a, b) => b.kcal - a.kcal,
      'protein-desc': (a, b) => b.p - a.p,
      'fiber-desc': (a, b) => b.fiber - a.fiber,
      'density-desc': (a, b) => b.nutrientDensity - a.nutrientDensity,
      'satiety-desc': (a, b) => b.satietyScore - a.satietyScore,
      'gi-asc': (a, b) => (a.gi || 999) - (b.gi || 999),
      'name': (a, b) => a.name.localeCompare(b.name, 'zh-CN')
    };
    list = list.slice().sort(comparators[sort] || comparators['kcal-asc']);
    return list;
  }

  /** 剔除指定过敏原 */
  function excludeAllergens(list, allergens) {
    const bad = new Set(allergens || []);
    if (!bad.size) return (list || foods()).slice();
    return (list || foods()).filter(f => !f.allergens.some(a => bad.has(a)));
  }

  /** 按适宜目标筛选 */
  function filterByGoals(list, goals) {
    const wanted = Array.isArray(goals) ? goals : [goals];
    if (!wanted.length || wanted.indexOf('all') >= 0) return (list || foods()).slice();
    return (list || foods()).filter(f => wanted.some(g => f.goals.indexOf(g) >= 0));
  }

  /** 按当前缺口推荐最合适食物（蛋白 / 纤维 / 低热量 / 低GI 加权） */
  function recommendByGap(gap, limit) {
    const g = gap || {};
    const needKcal = Number(g.kcal) || 0;
    const needProtein = Number(g.p) || 0;
    const needFiber = Number(g.fiber) || 0;
    return foods().map(f => {
      let score = f.nutrientDensity * 0.4 + f.satietyScore * 0.3;
      if (needProtein > 0) score += clamp(f.p / Math.max(needProtein, 10), 0, 2) * 30;
      if (needFiber > 0) score += clamp(f.fiber / Math.max(needFiber, 5), 0, 2) * 22;
      if (needKcal > 0) score -= clamp(f.kcal / Math.max(needKcal, 100), 0, 3) * 12;
      if (f.gi >= 70) score -= 12;
      return { food: f, score: Math.round(score) };
    }).sort((a, b) => b.score - a.score).slice(0, limit || 8).map(x => x.food);
  }

  /** 计算当前摄入与目标之间的缺口 */
  function buildDailyGap(current, target) {
    const c = current || {}, t = target || {};
    const keys = ['kcal', 'p', 'c', 'f', 'fiber'];
    const gap = {};
    for (const k of keys) gap[k] = round1((Number(t[k]) || 0) - (Number(c[k]) || 0));
    gap.over = gap.kcal < 0;
    gap.ratio = t.kcal > 0 ? Math.round((Number(c.kcal) || 0) / t.kcal * 100) : 0;
    return gap;
  }

  /** 结合目标与忌口生成一天四餐候选（不依赖 AI） */
  function buildSampleDay(target, allergens) {
    const kcalGoal = clamp(Number(target && target.kcal) || 1800, 1200, 3500);
    const safe = excludeAllergens(foods(), allergens || []);
    const slots = [
      { name: '早餐', cats: ['grain', 'dairy', 'fruit'], share: 0.25 },
      { name: '午餐', cats: ['protein', 'grain', 'vegetable'], share: 0.35 },
      { name: '晚餐', cats: ['seafood', 'tuber', 'vegetable'], share: 0.30 },
      { name: '加餐', cats: ['fruit', 'nut'], share: 0.10 }
    ];
    return slots.map(slot => {
      const pool = safe.filter(f => slot.cats.indexOf(f.cat) >= 0).sort((a, b) => b.nutrientDensity - a.nutrientDensity);
      const picked = [];
      let sum = 0;
      const goal = kcalGoal * slot.share;
      for (const f of pool) {
        if (sum >= goal || picked.length >= 3) break;
        if (picked.indexOf(f.id) >= 0) continue;
        picked.push(f.id);
        sum += calcFoodPortion(f, f.servingG).kcal;
      }
      return { meal: slot.name, targetKcal: Math.round(goal), actualKcal: Math.round(sum), foods: picked };
    });
  }

  /** 按分类统计 */
  function groupByCategory(list) {
    const map = {};
    for (const f of (list || foods())) {
      if (!map[f.cat]) map[f.cat] = { cat: f.cat, label: f.categoryLabel, count: 0, avgKcal: 0, total: 0 };
      map[f.cat].count++;
      map[f.cat].total += f.kcal;
    }
    for (const k of Object.keys(map)) map[k].avgKcal = Math.round(map[k].total / map[k].count);
    return map;
  }

  /** 两食物横向对比（以每 100g 与每份双口径） */
  function compareFoods(ids) {
    const picked = (ids || []).map(byId).filter(Boolean).slice(0, 3);
    return picked.map(f => ({
      id: f.id, name: f.name, per100: calcFoodPortion(f, 100),
      perServing: calcFoodPortion(f, f.servingG),
      giLevel: f.giLevel, proteinLevel: f.proteinLevel, fiberLevel: f.fiberLevel,
      nutrientDensity: f.nutrientDensity, satietyScore: f.satietyScore,
      goals: f.goals, allergens: f.allergens
    }));
  }

  // ---------- UI ----------
  const $ = sel => document.querySelector(sel);
  const ALLERGENS = ['蛋类', '奶类', '大豆', '花生', '坚果', '小麦', '麸质', '鱼类', '甲壳类', '贝类', '芝麻'];
  const GI_OPTIONS = [['all', '全部 GI'], ['低GI', '低 GI'], ['中低GI', '中低 GI'], ['中GI', '中 GI'], ['高GI', '高 GI']];
  const GOAL_OPTIONS = [['all', '全部目标'], ['减脂', '减脂'], ['增肌', '增肌'], ['控糖', '控糖'], ['高纤维', '高纤维'], ['补铁', '补铁'], ['补钙', '补钙']];
  const SORT_OPTIONS = [
    ['kcal-asc', '热量从低到高'], ['kcal-desc', '热量从高到低'], ['protein-desc', '蛋白质最高'],
    ['fiber-desc', '膳食纤维最高'], ['density-desc', '营养密度最高'], ['satiety-desc', '饱腹感最强'],
    ['gi-asc', '升糖指数最低'], ['name', '按名称']
  ];

  function catPills() {
    const cats = categories();
    return '<button type="button" class="fa-pill' + (state.category === 'all' ? ' active' : '') + '" data-cat="all">全部 ' + foods().length + '</button>' +
      Object.keys(cats).map(k =>
        '<button type="button" class="fa-pill' + (state.category === k ? ' active' : '') + '" data-cat="' + esc(k) + '">' +
        '<span>' + cats[k].icon + '</span>' + esc(cats[k].label) + '</button>').join('');
  }

  function filterBarHTML() {
    return '<div class="fa-filters">' +
      '<label>升糖指数<select class="fa-select" data-filter="gi">' +
        GI_OPTIONS.map(o => '<option value="' + o[0] + '"' + (state.gi === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') +
      '</select></label>' +
      '<label>饮食目标<select class="fa-select" data-filter="goal">' +
        GOAL_OPTIONS.map(o => '<option value="' + o[0] + '"' + (state.goal === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') +
      '</select></label>' +
      '<label>排除过敏原<select class="fa-select" data-filter="allergen">' +
        '<option value="">不排除</option>' +
        ALLERGENS.map(a => '<option value="' + esc(a) + '"' + (state.allergen === a ? ' selected' : '') + '>' + esc(a) + '</option>').join('') +
      '</select></label>' +
      '<label>热量上限<select class="fa-select" data-filter="maxKcal">' +
        [['', '不限'], ['100', '≤100 kcal'], ['200', '≤200 kcal'], ['400', '≤400 kcal'], ['600', '≤600 kcal']].map(o =>
          '<option value="' + o[0] + '"' + (String(state.maxKcal) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') +
      '</select></label>' +
      '<label>排序<select class="fa-select" data-filter="sort">' +
        SORT_OPTIONS.map(o => '<option value="' + o[0] + '"' + (state.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') +
      '</select></label>' +
    '</div>';
  }

  function cardHTML(f) {
    const inCompare = state.compare.indexOf(f.id) >= 0;
    return '<article class="fa-card" data-food="' + esc(f.id) + '" tabindex="0" style="--fa-color:' + esc(f.categoryColor) + '">' +
      '<div class="fa-card-head">' +
        '<span class="fa-icon">' + esc(f.icon) + '</span>' +
        '<span class="fa-cat">' + esc(f.categoryLabel) + '</span>' +
        '<button type="button" class="fa-compare' + (inCompare ? ' active' : '') + '" data-compare="' + esc(f.id) + '" aria-label="加入对比">' + (inCompare ? '✓' : '＋') + '</button>' +
      '</div>' +
      '<h3>' + esc(f.name) + '</h3>' +
      '<div class="fa-kcal"><b>' + f.kcal + '</b><small>kcal / 100g</small></div>' +
      '<div class="fa-macros">' +
        '<span>蛋白 <b>' + f.p + 'g</b></span>' +
        '<span>碳水 <b>' + f.c + 'g</b></span>' +
        '<span>脂肪 <b>' + f.f + 'g</b></span>' +
      '</div>' +
      '<div class="fa-badges">' +
        '<i>' + esc(f.giLevel) + '</i>' +
        '<i>' + esc(f.proteinLevel) + '</i>' +
        '<i>' + esc(f.fiberLevel) + '</i>' +
      '</div>' +
      '<div class="fa-card-foot"><span>一份 ' + esc(f.unit) + ' · ' + f.perServing.kcal + ' kcal</span><span class="fa-open">详情 →</span></div>' +
    '</article>';
  }

  function overviewHTML(list) {
    const g = groupByCategory(list);
    const avg = list.length ? Math.round(list.reduce((s, f) => s + f.kcal, 0) / list.length) : 0;
    const highProtein = list.filter(f => f.proteinLevel === '高蛋白').length;
    const lowGi = list.filter(f => f.giLevel === '低GI' || f.giLevel === '中低GI').length;
    return '<div class="fa-overview">' +
      '<div class="fa-oval"><b>' + list.length + '</b><span>当前匹配食物</span></div>' +
      '<div class="fa-oval"><b>' + avg + '</b><span>平均 kcal / 100g</span></div>' +
      '<div class="fa-oval"><b>' + highProtein + '</b><span>高蛋白食材</span></div>' +
      '<div class="fa-oval"><b>' + lowGi + '</b><span>低 / 中低 GI</span></div>' +
      '<div class="fa-oval"><b>' + Object.keys(g).length + '</b><span>覆盖食物分类</span></div>' +
    '</div>';
  }

  function compareHTML() {
    if (state.compare.length < 2) return '';
    const rows = compareFoods(state.compare);
    return '<div class="fa-compare-panel">' +
      '<div class="fa-compare-head"><b>食物横向对比（' + rows.length + ' 项）</b>' +
      '<button type="button" class="fa-clear-compare" data-act="clear-compare">清空对比</button></div>' +
      '<div class="fa-compare-grid">' + rows.map(r =>
        '<div class="fa-compare-col"><h4>' + esc(r.name) + '</h4>' +
        '<div class="fa-compare-kcal">' + r.per100.kcal + ' <small>kcal/100g</small></div>' +
        '<table><tbody>' +
        '<tr><td>一份热量</td><td>' + r.perServing.kcal + ' kcal</td></tr>' +
        '<tr><td>蛋白质</td><td>' + r.per100.p + ' g</td></tr>' +
        '<tr><td>碳水化合物</td><td>' + r.per100.c + ' g</td></tr>' +
        '<tr><td>脂肪</td><td>' + r.per100.f + ' g</td></tr>' +
        '<tr><td>膳食纤维</td><td>' + r.per100.fiber + ' g</td></tr>' +
        '<tr><td>钠 / 钾</td><td>' + r.per100.sodium + ' / ' + (r.per100.potassium || Math.round(r.per100.potassium)) + ' mg</td></tr>' +
        '<tr><td>升糖指数</td><td>' + esc(r.giLevel) + '</td></tr>' +
        '<tr><td>营养密度</td><td>' + r.nutrientDensity + ' / 100</td></tr>' +
        '<tr><td>饱腹感</td><td>' + r.satietyScore + ' / 100</td></tr>' +
        '<tr><td>过敏原</td><td>' + (r.allergens.length ? esc(r.allergens.join('、')) : '无常见过敏原') + '</td></tr>' +
        '</tbody></table></div>').join('') +
      '</div></div>';
  }

  function render() {
    const root = $('#faRoot');
    if (!root) return;
    const list = searchFoods();
    const shown = list.slice(0, state.page * state.pageSize);
    const gap = currentGap();
    root.innerHTML =
      '<div class="fa-hero">' +
        '<div><p class="eyebrow">OFFLINE NUTRITION ATLAS</p><h2>离线食物营养图鉴</h2>' +
        '<p class="fa-sub">' + foods().length + ' 种常见食材，按热量、蛋白、纤维、GI 与过敏原精准筛选；全部本地可用，不依赖网络。</p></div>' +
        '<div class="fa-hero-tools"><input type="search" id="faSearch" class="fa-search" placeholder="搜索食材、分类或标签，如 鸡胸 / 低GI / 补钙" value="' + esc(state.query) + '" />' +
        '<button type="button" class="fa-reset" data-act="reset">重置筛选</button></div>' +
      '</div>' +
      overviewHTML(list) +
      (gap ? '<div class="fa-gap-bar"><b>今日营养缺口</b><span>热量 ' + gap.kcal + ' kcal · 蛋白 ' + gap.p + ' g · 纤维 ' + gap.fiber + ' g</span>' +
        '<button type="button" data-act="gap-rec">按缺口推荐</button></div>' : '') +
      '<div class="fa-pills">' + catPills() + '</div>' +
      filterBarHTML() +
      compareHTML() +
      (shown.length
        ? '<div class="fa-grid">' + shown.map(cardHTML).join('') + '</div>' +
          (shown.length < list.length ? '<div class="fa-more"><button type="button" data-act="more">加载更多（剩余 ' + (list.length - shown.length) + ' 项）</button></div>' : '')
        : '<div class="fa-empty"><b>没有匹配的食物</b><p>试试放宽热量上限、GI 或过敏原条件。</p><button type="button" data-act="reset">重置筛选</button></div>');
  }

  function currentGap() {
    const store = S();
    if (!store || !store.getFoodsByDate) return null;
    const entries = store.getFoodsByDate();
    if (!entries.length) return null;
    const cur = { kcal: 0, p: 0, c: 0, f: 0, fiber: 0 };
    for (const e of entries) {
      cur.kcal += Number(e.kcal) || 0;
      cur.p += Number(e.p) || 0;
      cur.c += Number(e.c) || 0;
      cur.f += Number(e.f) || 0;
      cur.fiber += Number(e.fiber) || 0;
    }
    const plan = store.getPlan ? store.getPlan() : null;
    const target = plan && plan.target ? plan.target : { kcal: 1800 };
    return buildDailyGap(cur, { kcal: store.getKcalGoal ? (store.getKcalGoal() || target.kcal) : target.kcal, p: 100, c: 220, f: 55, fiber: 25 });
  }

  function macroBarHTML(label, value, max, color) {
    const pct = clamp(Math.round(value / Math.max(max, 1) * 100), 0, 100);
    return '<div class="fa-mbar"><div class="fa-mbar-top"><span>' + esc(label) + '</span><b>' + value + ' / ' + max + '</b></div>' +
      '<div class="fa-mbar-track"><i style="width:' + pct + '%;background:' + esc(color) + '"></i></div></div>';
  }

  function detailHTML(food, grams) {
    const g = calcFoodPortion(food, grams);
    const pairings = food.pairings.map(byId).filter(Boolean);
    const alternatives = food.alternatives.map(byId).filter(Boolean);
    return '<div class="fa-detail" data-id="' + esc(food.id) + '">' +
      '<button type="button" class="fa-close" data-act="close" aria-label="关闭">✕</button>' +
      '<div class="fa-detail-head">' +
        '<span class="fa-icon large">' + esc(food.icon) + '</span>' +
        '<div><p class="eyebrow">' + esc(food.categoryLabel) + ' · ' + esc(food.giLevel) + '</p><h2>' + esc(food.name) + '</h2>' +
        '<div class="fa-badges">' + food.tags.map(t => '<i>#' + esc(t) + '</i>').join('') + '</div></div>' +
      '</div>' +
      '<div class="fa-detail-body">' +
        '<div class="fa-detail-main">' +
          '<div class="fa-portion"><label>摄入克数（g）<input type="number" id="faGrams" min="1" max="5000" step="5" value="' + g.grams + '" /></label>' +
            '<div class="fa-portion-kcal"><b>' + g.kcal + '</b><span>kcal</span></div></div>' +
          '<div class="fa-bars">' +
            macroBarHTML('蛋白质', g.p, 50, '#4f9ec4') +
            macroBarHTML('碳水化合物', g.c, 100, '#d3a05b') +
            macroBarHTML('脂肪', g.f, 40, '#e07a5f') +
            macroBarHTML('膳食纤维', g.fiber, 20, '#57a773') +
          '</div>' +
          '<div class="fa-micro-grid">' +
            '<div><b>' + g.sodium + ' mg</b><span>钠 (' + esc(food.sodiumLevel) + ')</span></div>' +
            '<div><b>' + g.potassium + ' mg</b><span>钾</span></div>' +
            '<div><b>' + food.calcium + ' mg</b><span>钙 / 100g</span></div>' +
            '<div><b>' + food.iron + ' mg</b><span>铁 / 100g</span></div>' +
            '<div><b>' + food.vitaminC + ' mg</b><span>维C / 100g</span></div>' +
            '<div><b>' + food.nutrientDensity + '</b><span>营养密度评分</span></div>' +
          '</div>' +
          '<p class="fa-note">💡 ' + esc(food.note) + '</p>' +
          '<div class="fa-detail-actions">' +
            '<button type="button" class="btn" data-act="log">记入今日饮食</button>' +
            '<button type="button" class="btn ghost" data-act="compare-one" data-id="' + esc(food.id) + '">加入对比</button>' +
          '</div>' +
        '</div>' +
        '<aside class="fa-detail-side">' +
          '<div class="fa-side-box"><h4>推荐搭配</h4>' +
            (pairings.length ? pairings.map(p => '<button type="button" class="fa-link-row" data-open="' + esc(p.id) + '">' + esc(p.name) + '<small>' + p.kcal + ' kcal</small></button>').join('') : '<p class="fa-muted">暂无</p>') +
          '</div>' +
          '<div class="fa-side-box"><h4>相近替代</h4>' +
            (alternatives.length ? alternatives.map(p => '<button type="button" class="fa-link-row" data-open="' + esc(p.id) + '">' + esc(p.name) + '<small>' + p.kcal + ' kcal</small></button>').join('') : '<p class="fa-muted">暂无</p>') +
          '</div>' +
          '<div class="fa-side-box"><h4>烹饪与储存</h4>' +
            '<p class="fa-muted">做法：' + esc(food.cooking.join(' / ')) + '</p>' +
            '<p class="fa-muted">储存：' + esc(food.storage) + '</p>' +
            '<p class="fa-muted">过敏原：' + (food.allergens.length ? esc(food.allergens.join('、')) : '无常见过敏原') + '</p>' +
          '</div>' +
        '</aside>' +
      '</div>' +
    '</div>';
  }

  function openDetail(id) {
    const food = byId(id);
    if (!food) return;
    state.detailId = id;
    showOverlay(detailHTML(food, food.servingG));
  }

  function showOverlay(html) {
    const el = $('#faOverlay');
    if (!el) return;
    el.innerHTML = html;
    el.hidden = false;
    const app = A();
    if (app && app.lockScroll) app.lockScroll('food-atlas');
    else document.body.classList.add('ch-lock');
  }
  function closeOverlay() {
    const el = $('#faOverlay');
    if (!el) return;
    el.hidden = true;
    el.innerHTML = '';
    const app = A();
    if (app && app.unlockScroll) app.unlockScroll('food-atlas');
    else document.body.classList.remove('ch-lock');
    state.detailId = '';
  }

  function toast(msg) {
    const app = A();
    if (app && app.showToast) { app.showToast(msg); return; }
    const wrap = $('#toastWrap');
    if (!wrap) return;
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    wrap.appendChild(t);
    setTimeout(() => t.remove(), 2600);
  }

  function localDate() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function logCurrentFood() {
    const food = byId(state.detailId);
    const input = $('#faGrams');
    if (!food || !input) return;
    const grams = clamp(Number(input.value) || food.servingG, 1, 5000);
    const part = calcFoodPortion(food, grams);
    const store = S();
    if (!store || !store.addFoodEntry) { toast('本地存储不可用'); return; }
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    store.addFoodEntry({
      id: 'fa_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      name: food.name + ' ' + grams + 'g',
      meal: hh < 10 ? '早餐' : (hh < 15 ? '午餐' : (hh < 20 ? '晚餐' : '加餐')),
      time: hh + ':' + mm,
      date: localDate(),
      kcal: part.kcal, p: part.p, c: part.c, f: part.f,
      fiber: part.fiber, source: 'atlas'
    });
    toast('已记入 ' + part.kcal + ' kcal');
    closeOverlay();
  }

  function bind() {
    if (state.bound) return;
    state.bound = true;
    const root = $('#faRoot');
    const overlay = $('#faOverlay');
    if (root) {
      root.addEventListener('input', e => {
        if (e.target.id === 'faSearch') {
          state.query = e.target.value;
          state.page = 1;
          const pos = e.target.selectionStart;
          render();
          const next = $('#faSearch');
          if (next) { next.focus(); next.setSelectionRange(pos, pos); }
        }
      });
      root.addEventListener('change', e => {
        const sel = e.target.closest('[data-filter]');
        if (!sel) return;
        state[sel.getAttribute('data-filter')] = sel.value;
        state.page = 1;
        render();
      });
      root.addEventListener('click', e => {
        const pill = e.target.closest('[data-cat]');
        if (pill) { state.category = pill.getAttribute('data-cat'); state.page = 1; render(); return; }
        const cmp = e.target.closest('[data-compare]');
        if (cmp) {
          e.stopPropagation();
          const id = cmp.getAttribute('data-compare');
          const idx = state.compare.indexOf(id);
          if (idx >= 0) state.compare.splice(idx, 1);
          else if (state.compare.length >= 3) { toast('最多同时对比 3 种食物'); return; }
          else state.compare.push(id);
          render();
          return;
        }
        const act = e.target.closest('[data-act]');
        if (act) {
          const key = act.getAttribute('data-act');
          if (key === 'reset') {
            state.query = ''; state.category = 'all'; state.gi = 'all'; state.goal = 'all';
            state.allergen = ''; state.maxKcal = ''; state.sort = 'kcal-asc'; state.page = 1; render();
          } else if (key === 'more') { state.page++; render(); }
          else if (key === 'clear-compare') { state.compare = []; render(); }
          else if (key === 'gap-rec') {
            const gap = currentGap();
            const rec = recommendByGap(gap, 8);
            state.compare = rec.slice(0, 3).map(f => f.id);
            toast('已按缺口选出 ' + rec.length + ' 种推荐，可在下方查看');
            render();
          }
          return;
        }
        const card = e.target.closest('[data-food]');
        if (card) openDetail(card.getAttribute('data-food'));
      });
      root.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          const card = e.target.closest('[data-food]');
          if (card) { e.preventDefault(); openDetail(card.getAttribute('data-food')); }
        }
      });
    }
    if (overlay) {
      overlay.addEventListener('click', e => {
        if (e.target === overlay) { closeOverlay(); return; }
        const open = e.target.closest('[data-open]');
        if (open) { openDetail(open.getAttribute('data-open')); return; }
        const act = e.target.closest('[data-act]');
        if (!act) return;
        const key = act.getAttribute('data-act');
        if (key === 'close') closeOverlay();
        else if (key === 'log') logCurrentFood();
        else if (key === 'compare-one') {
          const id = act.getAttribute('data-id');
          if (state.compare.indexOf(id) < 0) {
            if (state.compare.length >= 3) state.compare.shift();
            state.compare.push(id);
            toast('已加入对比');
          }
          closeOverlay();
          render();
        }
      });
    }
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && overlay && !overlay.hidden) closeOverlay();
    });
  }

  function boot() {
    bind();
    const app = A();
    if (!app || app.__foodAtlasBound) { render(); return; }
    app.__foodAtlasBound = true;
    const orig = app.goPage;
    app.goPage = function (id, push) {
      const result = orig.call(this, id, push);
      if (id === 'food-atlas') render();
      else if (state.detailId) closeOverlay();
      return result;
    };
    if ((location.hash || '').slice(1) === 'food-atlas') render();
  }

  global.BalanceFoodAtlas = {
    state, render, openDetail, closeOverlay, bind,
    byId, calcFoodPortion, sumNutrition, searchFoods, excludeAllergens, filterByGoals,
    recommendByGap, buildDailyGap, buildSampleDay, groupByCategory, compareFoods
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
