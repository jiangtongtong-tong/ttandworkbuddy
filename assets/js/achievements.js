/**
 * balance · 成就徽章与等级系统（纯规则 + 成就墙 UI）
 * 依赖 store.js、insights-logic.js；徽章进度完全由本机真实记录推导，不额外写库。
 */
(function (global) {
  'use strict';

  const S = () => global.BalanceStore;
  const L = () => global.BalanceInsightsLogic;
  const TIERS = [
    { id: 'bronze', label: '铜', color: '#c88a5b' },
    { id: 'silver', label: '银', color: '#8fa3b0' },
    { id: 'gold', label: '金', color: '#d3a05b' },
    { id: 'platinum', label: '铂金', color: '#7a93c9' }
  ];
  const LEVELS = [
    { level: 1, name: '启程者', min: 0 }, { level: 2, name: '轻食新手', min: 120 },
    { level: 3, name: '规律打卡', min: 320 }, { level: 4, name: '自律进阶', min: 620 },
    { level: 5, name: '习惯养成', min: 1050 }, { level: 6, name: '健康管理师', min: 1650 },
    { level: 7, name: '身心塑造者', min: 2450 }, { level: 8, name: '长期主义', min: 3500 },
    { level: 9, name: '生活艺术家', min: 4800 }, { level: 10, name: 'balance 大师', min: 6500 }
  ];

  /** 48 枚真实成就规则：metric 对应 evaluate 中的指标键 */
  const BADGES = [
    { id: 'first_food', name: '第一餐', icon: '🍽️', category: '饮食', tier: 'bronze', xp: 20, metric: 'foodEntries', threshold: 1, desc: '记录第一笔饮食' },
    { id: 'food_10', name: '饮食观察家', icon: '📒', category: '饮食', tier: 'bronze', xp: 40, metric: 'foodEntries', threshold: 10, desc: '累计记录 10 笔饮食' },
    { id: 'food_50', name: '餐盘记录员', icon: '🥗', category: '饮食', tier: 'silver', xp: 90, metric: 'foodEntries', threshold: 50, desc: '累计记录 50 笔饮食' },
    { id: 'food_150', name: '饮食年鉴', icon: '📚', category: '饮食', tier: 'gold', xp: 180, metric: 'foodEntries', threshold: 150, desc: '累计记录 150 笔饮食' },
    { id: 'food_days_7', name: '七日不断档', icon: '📅', category: '饮食', tier: 'silver', xp: 110, metric: 'activeFoodDays', threshold: 7, desc: '累计 7 天记录饮食' },
    { id: 'food_days_30', name: '月度记录者', icon: '🗓️', category: '饮食', tier: 'gold', xp: 240, metric: 'activeFoodDays', threshold: 30, desc: '累计 30 天记录饮食' },
    { id: 'protein_3', name: '蛋白意识', icon: '🥩', category: '饮食', tier: 'bronze', xp: 60, metric: 'proteinDays', threshold: 3, desc: '3 天蛋白质达到目标 80%' },
    { id: 'protein_15', name: '增肌餐盘', icon: '💪', category: '饮食', tier: 'gold', xp: 200, metric: 'proteinDays', threshold: 15, desc: '15 天蛋白质达到目标 80%' },
    { id: 'fiber_3', name: '蔬果加分', icon: '🥦', category: '饮食', tier: 'bronze', xp: 55, metric: 'fiberDays', threshold: 3, desc: '3 天膳食纤维达到 25g' },
    { id: 'fiber_15', name: '高纤维达人', icon: '🌿', category: '饮食', tier: 'silver', xp: 160, metric: 'fiberDays', threshold: 15, desc: '15 天膳食纤维达到 25g' },
    { id: 'custom_food', name: '自建食谱库', icon: '🧪', category: '饮食', tier: 'bronze', xp: 45, metric: 'customFoods', threshold: 1, desc: '添加 1 个自定义食物' },
    { id: 'custom_food_10', name: '食物研究员', icon: '🔬', category: '饮食', tier: 'silver', xp: 120, metric: 'customFoods', threshold: 10, desc: '添加 10 个自定义食物' },
    { id: 'template_3', name: '常吃模板', icon: '⭐', category: '饮食', tier: 'bronze', xp: 50, metric: 'mealTemplates', threshold: 3, desc: '收藏 3 个常吃餐次模板' },
    { id: 'atlas_10', name: '图鉴探索者', icon: '📖', category: '饮食', tier: 'bronze', xp: 35, metric: 'atlasLogs', threshold: 1, desc: '从食物图鉴记入一餐' },

    { id: 'first_sport', name: '迈出第一步', icon: '🏃', category: '运动', tier: 'bronze', xp: 30, metric: 'sportSessions', threshold: 1, desc: '完成第一次运动打卡' },
    { id: 'sport_10', name: '十次打卡', icon: '👟', category: '运动', tier: 'silver', xp: 100, metric: 'sportSessions', threshold: 10, desc: '累计 10 次运动打卡' },
    { id: 'sport_50', name: '运动常客', icon: '🏅', category: '运动', tier: 'gold', xp: 260, metric: 'sportSessions', threshold: 50, desc: '累计 50 次运动打卡' },
    { id: 'sport_150', name: '百炼成钢', icon: '🏆', category: '运动', tier: 'platinum', xp: 500, metric: 'sportSessions', threshold: 150, desc: '累计 150 次运动打卡' },
    { id: 'burn_1000', name: '千卡达人', icon: '🔥', category: '运动', tier: 'bronze', xp: 65, metric: 'totalBurn', threshold: 1000, desc: '累计运动消耗 1000 kcal' },
    { id: 'burn_5000', name: '五千卡俱乐部', icon: '⚡', category: '运动', tier: 'silver', xp: 170, metric: 'totalBurn', threshold: 5000, desc: '累计运动消耗 5000 kcal' },
    { id: 'burn_20000', name: '能量引擎', icon: '🚀', category: '运动', tier: 'gold', xp: 340, metric: 'totalBurn', threshold: 20000, desc: '累计运动消耗 20000 kcal' },
    { id: 'minutes_600', name: '十分钟累积', icon: '⏱️', category: '运动', tier: 'silver', xp: 130, metric: 'totalMinutes', threshold: 600, desc: '累计运动 600 分钟' },
    { id: 'minutes_3000', name: '五十小时', icon: '🕰️', category: '运动', tier: 'gold', xp: 300, metric: 'totalMinutes', threshold: 3000, desc: '累计运动 3000 分钟' },
    { id: 'distance_50', name: '五十公里', icon: '🗺️', category: '运动', tier: 'silver', xp: 140, metric: 'totalDistance', threshold: 50, desc: '累计运动距离 50 km' },
    { id: 'distance_200', name: '城市漫游者', icon: '🌍', category: '运动', tier: 'gold', xp: 280, metric: 'totalDistance', threshold: 200, desc: '累计运动距离 200 km' },
    { id: 'single_500', name: '单次高强度', icon: '💥', category: '运动', tier: 'silver', xp: 120, metric: 'maxBurn', threshold: 500, desc: '单次运动消耗 500 kcal' },
    { id: 'plan_week', name: '周期训练者', icon: '📋', category: '运动', tier: 'silver', xp: 120, metric: 'planGenerated', threshold: 1, desc: '生成一份周期化训练计划' },
    { id: 'lab_log', name: '按计划执行', icon: '✅', category: '运动', tier: 'silver', xp: 100, metric: 'labLogs', threshold: 1, desc: '从训练计划完成一次打卡' },

    { id: 'water_1', name: '第一杯水', icon: '💧', category: '饮水', tier: 'bronze', xp: 20, metric: 'waterEntries', threshold: 1, desc: '记录第一笔饮水' },
    { id: 'water_day_3', name: '补水三日', icon: '🥤', category: '饮水', tier: 'bronze', xp: 70, metric: 'waterGoalDays', threshold: 3, desc: '3 天达成饮水目标' },
    { id: 'water_day_15', name: '饮水习惯', icon: '🌊', category: '饮水', tier: 'silver', xp: 160, metric: 'waterGoalDays', threshold: 15, desc: '15 天达成饮水目标' },
    { id: 'water_day_60', name: '水润日常', icon: '💠', category: '饮水', tier: 'gold', xp: 300, metric: 'waterGoalDays', threshold: 60, desc: '60 天达成饮水目标' },
    { id: 'water_liters_100', name: '百升补水', icon: '🚰', category: '饮水', tier: 'gold', xp: 220, metric: 'totalWaterLiters', threshold: 100, desc: '累计饮水 100 升' },

    { id: 'weight_1', name: '称一称', icon: '⚖️', category: '体重', tier: 'bronze', xp: 25, metric: 'weightEntries', threshold: 1, desc: '记录第一次体重' },
    { id: 'weight_10', name: '趋势观察', icon: '📈', category: '体重', tier: 'silver', xp: 100, metric: 'weightEntries', threshold: 10, desc: '累计 10 次体重记录' },
    { id: 'weight_50', name: '长期追踪', icon: '📊', category: '体重', tier: 'gold', xp: 220, metric: 'weightEntries', threshold: 50, desc: '累计 50 次体重记录' },
    { id: 'weight_down_2', name: '轻盈起步', icon: '🍃', category: '体重', tier: 'silver', xp: 130, metric: 'weightLossKg', threshold: 2, desc: '较最高记录减轻 2 kg' },
    { id: 'weight_down_5', name: '蜕变五公斤', icon: '🦋', category: '体重', tier: 'gold', xp: 280, metric: 'weightLossKg', threshold: 5, desc: '较最高记录减轻 5 kg' },
    { id: 'body_metric', name: '围度记录', icon: '📏', category: '体重', tier: 'bronze', xp: 55, metric: 'bodyMetrics', threshold: 1, desc: '记录一次腰围或体脂' },

    { id: 'menu_1', name: '第一份菜谱', icon: '🍱', category: '计划', tier: 'bronze', xp: 50, metric: 'menuGenerated', threshold: 1, desc: '生成一份 AI 菜谱' },
    { id: 'menu_10', name: '菜谱收藏家', icon: '📗', category: '计划', tier: 'silver', xp: 150, metric: 'menuGenerated', threshold: 10, desc: '累计生成 10 份菜谱' },
    { id: 'done_recipe_3', name: '知行合一', icon: '🍳', category: '计划', tier: 'bronze', xp: 70, metric: 'doneRecipes', threshold: 3, desc: '标记完成 3 道菜谱' },
    { id: 'done_recipe_20', name: '厨房实践家', icon: '👨‍🍳', category: '计划', tier: 'gold', xp: 240, metric: 'doneRecipes', threshold: 20, desc: '标记完成 20 道菜谱' },
    { id: 'bookmark_3', name: '灵感收藏', icon: '🔖', category: '计划', tier: 'bronze', xp: 50, metric: 'bookmarks', threshold: 3, desc: '收藏 3 条内容' },
    { id: 'shopping_1', name: '清单备料', icon: '🛒', category: '计划', tier: 'bronze', xp: 40, metric: 'shoppingItems', threshold: 1, desc: '加入 1 项食材到购物清单' },

    { id: 'post_1', name: '社区首秀', icon: '✍️', category: '社区', tier: 'bronze', xp: 50, metric: 'ownPosts', threshold: 1, desc: '发布第一篇社区笔记' },
    { id: 'post_10', name: '分享达人', icon: '📣', category: '社区', tier: 'silver', xp: 170, metric: 'ownPosts', threshold: 10, desc: '发布 10 篇社区笔记' },
    { id: 'comment_1', name: '友善交流', icon: '💬', category: '社区', tier: 'bronze', xp: 35, metric: 'ownComments', threshold: 1, desc: '发表第一条评论' },
    { id: 'following_3', name: '同路人', icon: '🤝', category: '社区', tier: 'bronze', xp: 45, metric: 'following', threshold: 3, desc: '关注 3 位社区作者' },
    { id: 'challenge_join', name: '加入挑战', icon: '🎯', category: '挑战', tier: 'bronze', xp: 55, metric: 'challengeJoined', threshold: 1, desc: '加入 1 个打卡挑战' },
    { id: 'challenge_30', name: '挑战三十天', icon: '🏁', category: '挑战', tier: 'gold', xp: 260, metric: 'challengeCheckins', threshold: 30, desc: '累计完成 30 次挑战打卡' },
    { id: 'streak_7', name: '连续七日', icon: '🔥', category: '习惯', tier: 'silver', xp: 180, metric: 'maxStreak', threshold: 7, desc: '任意记录连续 7 天' },
    { id: 'streak_30', name: '习惯成自然', icon: '🌱', category: '习惯', tier: 'gold', xp: 400, metric: 'maxStreak', threshold: 30, desc: '任意记录连续 30 天' },
    { id: 'score_85', name: '健康优等生', icon: '🌟', category: '综合', tier: 'gold', xp: 260, metric: 'bestScore', threshold: 85, desc: '健康评分达到 85 分' },
    { id: 'export_1', name: '数据掌控者', icon: '💾', category: '综合', tier: 'silver', xp: 80, metric: 'exports', threshold: 1, desc: '导出一次健康数据' }
  ];

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function tierOf(id) { return TIERS.find(t => t.id === id) || TIERS[0]; }

  /** 从本机记录推导所有成就指标 */
  function collectMetrics() {
    const store = S();
    const lg = L();
    const foods = store && store.getFoodLog ? store.getFoodLog() : [];
    // 运动类徽章按历史累计统计，需读取全量打卡日志而非仅今日
    const logs = store && store.getLog ? store.getLog() : [];
    const waters = store && store.getWaterLog ? store.getWaterLog() : [];
    const weights = store && store.getWeights ? store.getWeights() : [];
    const series = lg && lg.dailySeries ? lg.dailySeries({ days: 90, foods, logs, waters, weights }) : [];
    const goal = store && store.getKcalGoal ? (store.getKcalGoal() || 1800) : 1800;
    const waterGoal = store && store.getWaterGoal ? store.getWaterGoal() : 2000;
    const foodDays = [...new Set(foods.map(e => e.date).filter(Boolean))];
    const sportLogs = logs.filter(e => e.type === 'sport' || e.kind === 'sport' || Number(e.minutes) > 0);
    const activeDates = [...new Set([
      ...foodDays,
      ...sportLogs.map(e => e.date),
      ...waters.map(e => e.date),
      ...weights.map(e => e.date)
    ].filter(Boolean))].sort();
    let maxStreak = 0, cur = 0, prev = '';
    for (const d of activeDates) {
      cur = (prev && lg && lg.shiftDate(prev, 1) === d) ? cur + 1 : 1;
      maxStreak = Math.max(maxStreak, cur);
      prev = d;
    }
    const weightNums = weights.map(w => Number(w.weight)).filter(n => n > 0);
    const maxWeight = weightNums.length ? Math.max(...weightNums) : 0;
    const minWeight = weightNums.length ? Math.min(...weightNums) : 0;
    const challenge = store && store.getChallengeState ? store.getChallengeState() : { joined: {}, created: [] };
    const joined = challenge && challenge.joined || {};
    const challengeCheckins = Object.keys(joined).reduce((s, k) => s + ((joined[k] && joined[k].checkins || []).length), 0);
    const score = lg && lg.healthScore ? lg.healthScore({ series: series.slice(-14), foods, logs, targetKcal: goal, waterGoal }) : { total: 0 };
    const posts = store && store.getPosts ? store.getPosts() : [];
    const sportPosts = store && store.getSportPosts ? store.getSportPosts() : [];
    const ownComments = [...posts, ...sportPosts].reduce((s, p) => s + ((p.comments || []).length), 0);
    const me = store && store.currentUser ? store.currentUser() : '';
    const isMine = p => !!(p.own || (me && p.author === me));
    const saved = store && store.getBadges ? store.getBadges() : {};

    return {
      foodEntries: foods.length,
      activeFoodDays: foodDays.length,
      proteinDays: series.filter((d, i) => {
        const entries = foods.filter(f => f.date === d.date);
        const p = entries.reduce((a, e) => a + (Number(e.p) || 0), 0);
        return d.intake > 0 && p >= goal * 0.24 * 0.8;
      }).length,
      fiberDays: series.filter(d => d.fiber >= 25).length,
      customFoods: store && store.getCustomFoods ? store.getCustomFoods().length : 0,
      mealTemplates: store && store.getMealTemplates ? store.getMealTemplates().length : 0,
      atlasLogs: foods.filter(e => e.source === 'atlas').length,
      sportSessions: sportLogs.length,
      totalBurn: sportLogs.reduce((s, e) => s + (Number(e.kcal) || 0), 0),
      totalMinutes: sportLogs.reduce((s, e) => s + (Number(e.minutes) || 0), 0),
      totalDistance: sportLogs.reduce((s, e) => s + (Number(e.distance) || 0), 0),
      maxBurn: sportLogs.reduce((m, e) => Math.max(m, Number(e.kcal) || 0), 0),
      planGenerated: global.BalanceWorkoutLab && global.BalanceWorkoutLab.state && global.BalanceWorkoutLab.state.plan ? 1 : 0,
      labLogs: sportLogs.filter(e => e.source === 'workout-lab').length,
      waterEntries: waters.length,
      waterGoalDays: series.filter(d => d.water >= waterGoal).length,
      totalWaterLiters: Math.round(waters.reduce((s, e) => s + (Number(e.ml != null ? e.ml : e.amount) || 0), 0) / 1000),
      weightEntries: weights.length,
      weightLossKg: maxWeight && minWeight && maxWeight > minWeight ? Math.round((maxWeight - minWeight) * 10) / 10 : 0,
      bodyMetrics: store && store.getBodyMetrics ? store.getBodyMetrics().length : 0,
      menuGenerated: store && store.getMenu ? (store.getMenu() ? 1 : 0) : 0,
      doneRecipes: store && store.getDoneRecipes ? store.getDoneRecipes().length : 0,
      bookmarks: store && store.getBookmarks ? store.getBookmarks().length : 0,
      shoppingItems: store && store.getShoppingList ? store.getShoppingList().length : 0,
      ownPosts: posts.filter(isMine).length + sportPosts.filter(isMine).length,
      ownComments,
      following: store && store.getFollowing ? store.getFollowing().length : 0,
      challengeJoined: Object.keys(joined).length,
      challengeCheckins,
      maxStreak,
      bestScore: score.total || 0,
      exports: Object.keys(saved).filter(k => k.indexOf('export') >= 0).length
    };
  }

  /** 评估全部徽章与经验等级 */
  function evaluate(metrics) {
    const m = metrics || collectMetrics();
    const items = BADGES.map(b => {
      const current = Math.max(0, Number(m[b.metric]) || 0);
      const unlocked = current >= b.threshold;
      return {
        ...b,
        current: Math.min(current, b.threshold),
        progress: clamp(Math.round(current / b.threshold * 100), 0, 100),
        unlocked,
        tierLabel: tierOf(b.tier).label,
        tierColor: tierOf(b.tier).color
      };
    });
    const xp = items.filter(i => i.unlocked).reduce((s, i) => s + i.xp, 0);
    const levelObj = levelFromXP(xp);
    return { items, xp, unlockedCount: items.filter(i => i.unlocked).length, total: items.length, ...levelObj };
  }

  function levelFromXP(xp) {
    const n = Math.max(0, Number(xp) || 0);
    let cur = LEVELS[0], next = null;
    for (let i = 0; i < LEVELS.length; i++) {
      if (n >= LEVELS[i].min) { cur = LEVELS[i]; next = LEVELS[i + 1] || null; }
    }
    const span = next ? next.min - cur.min : 1;
    return { level: cur.level, levelName: cur.name, xp: n, nextLevelXP: next ? next.min : null, levelProgress: next ? clamp(Math.round((n - cur.min) / span * 100), 0, 100) : 100 };
  }

  function render() {
    const root = document.querySelector('#insAchievements');
    if (!root) return;
    const res = evaluate();
    const cats = ['全部', '饮食', '运动', '饮水', '体重', '计划', '社区', '挑战', '习惯', '综合'];
    const currentCat = state.category || '全部';
    const list = currentCat === '全部' ? res.items : res.items.filter(i => i.category === currentCat);
    root.innerHTML =
      '<div class="ins-card"><div class="ins-card-head"><b>成就与等级</b><small>已解锁 ' + res.unlockedCount + ' / ' + res.total + ' 枚</small></div>' +
        '<div class="ach-level">' +
          '<span class="ach-level-badge">Lv.' + res.level + '</span>' +
          '<div><b>' + esc(res.levelName) + '</b><small>累计 ' + res.xp + ' XP' + (res.nextLevelXP ? ' · 距下一级还需 ' + (res.nextLevelXP - res.xp) + ' XP' : ' · 已满级') + '</small>' +
          '<div class="ins-bar"><i style="width:' + res.levelProgress + '%"></i></div></div>' +
        '</div>' +
        '<div class="ach-tabs">' + cats.map(c =>
          '<button type="button" class="ach-tab' + (currentCat === c ? ' active' : '') + '" data-ach-cat="' + esc(c) + '">' + esc(c) + '</button>').join('') + '</div>' +
        '<div class="ach-grid">' + list.map(b =>
          '<div class="ach-card' + (b.unlocked ? ' unlocked' : '') + '" style="--ach-color:' + esc(b.tierColor) + '">' +
            '<span class="ach-icon">' + esc(b.icon) + '</span>' +
            '<div class="ach-info"><b>' + esc(b.name) + '</b><small>' + esc(b.desc) + '</small>' +
              '<div class="ach-prog"><i style="width:' + b.progress + '%"></i></div>' +
              '<span class="ach-meta">' + esc(b.tierLabel) + ' · ' + b.current + '/' + b.threshold + ' · +' + b.xp + ' XP</span>' +
            '</div>' +
          '</div>').join('') + '</div>' +
      '</div>';
  }

  const state = { category: '全部', bound: false };
  function bind() {
    if (state.bound) return;
    state.bound = true;
    document.addEventListener('click', e => {
      const btn = e.target.closest('[data-ach-cat]');
      if (!btn) return;
      state.category = btn.getAttribute('data-ach-cat');
      render();
    });
  }

  global.BalanceAchievements = { BADGES, LEVELS, TIERS, state, collectMetrics, evaluate, levelFromXP, render, bind };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})(window);
