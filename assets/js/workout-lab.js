/**
 * balance · 训练动作库与周期化计划（纯逻辑 + 独立页面 UI）
 * 依赖 workout-library-data.js、store.js、app.js。
 * 所有热量与容量均为估算，动作建议不替代专业教练或医疗意见。
 */
(function (global) {
  'use strict';

  const DATA = () => global.BalanceWorkoutLibraryData;
  const S = () => global.BalanceStore;
  const A = () => global.BalanceApp;
  const exercises = () => (DATA() ? DATA().EXERCISES : []);
  const categories = () => (DATA() ? DATA().CATEGORIES : {});
  const byId = id => exercises().find(e => e.id === id) || null;

  const state = {
    query: '', category: 'all', difficulty: 'all', equipment: 'all',
    safeOnly: true, injuries: [], sort: 'difficulty',
    plan: null, activeDay: 0, detailId: '', bound: false
  };

  const INJURY_KEYWORDS = {
    膝关节: ['膝', '深蹲', '弓步', '跳', '跑', '踏步', '阶'],
    腰椎: ['硬拉', '俯身', '深蹲', '超伸', '背伸', '早安', '俄罗斯', '药球'],
    肩关节: ['卧推', '推举', '倒立', '引体', '双杠', '飞鸟', '直立划船', '抓举'],
    腕关节: ['俯卧撑', '平板', '倒立', '臂屈伸', '熊爬', '爬行'],
    跟腱: ['提踵', '跳绳', '跳箱', '波比', '跑步', '冲刺']
  };

  // ---------- 纯逻辑 ----------
  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function round1(n) { return Math.round(n * 10) / 10; }

  /** 按关键词 / 分类 / 难度 / 器械 / 伤病安全筛选动作 */
  function searchExercises(options) {
    const o = options || {};
    const q = String(o.query || state.query || '').trim().toLowerCase();
    const cat = o.category || state.category;
    const diff = o.difficulty || state.difficulty;
    const equip = o.equipment || state.equipment;
    const injuries = o.injuries || state.injuries;
    let list = exercises().filter(e => {
      if (cat !== 'all' && e.category !== cat) return false;
      if (diff !== 'all' && e.difficulty !== diff) return false;
      if (equip !== 'all' && e.equipment !== equip) return false;
      if (q && e.keywords.toLowerCase().indexOf(q) < 0) return false;
      if (injuries && injuries.length && o.safeOnly !== false && state.safeOnly) {
        if (!isSafeFor(e, injuries)) return false;
      }
      return true;
    });
    const comparators = {
      'difficulty': (a, b) => a.difficultyLevel - b.difficultyLevel || b.met - a.met,
      'met-desc': (a, b) => b.met - a.met,
      'calories-desc': (a, b) => b.caloriesPerMin70 - a.caloriesPerMin70,
      'name': (a, b) => a.name.localeCompare(b.name, 'zh-CN')
    };
    return list.slice().sort(comparators[o.sort || state.sort] || comparators.difficulty);
  }

  /** 伤病关键词筛查：标题、禁忌与动作类型同时判断 */
  function isSafeFor(ex, injuries) {
    if (!ex) return false;
    const text = [ex.name, ex.categoryLabel, ex.muscle, ...ex.contraindications].join(' ');
    for (const inj of (injuries || [])) {
      const keys = INJURY_KEYWORDS[inj] || [inj];
      if (keys.some(k => text.indexOf(k) >= 0)) return false;
      if (ex.contraindications.some(c => c.indexOf(inj) >= 0)) return false;
    }
    return true;
  }

  /** 为受限动作寻找同肌群、同类别的安全替代 */
  function substitutionFor(exerciseId, injuries) {
    const ex = byId(exerciseId);
    if (!ex) return null;
    const candidates = ex.substitutions.map(byId).filter(Boolean);
    const safe = candidates.find(x => isSafeFor(x, injuries));
    if (safe) return safe;
    return exercises().find(x => x.id !== ex.id && x.category === ex.category && x.muscle === ex.muscle && isSafeFor(x, injuries)) || null;
  }

  /** Epley 公式估算 1RM */
  function estimate1RM(weight, reps) {
    const w = Number(weight) || 0;
    const r = clamp(Number(reps) || 1, 1, 30);
    if (w <= 0) return 0;
    return round1(w * (1 + r / 30));
  }

  /** 单周训练量（组数 × 次数中值 × 强度权重） */
  function sessionVolume(day) {
    const items = (day && day.items) || [];
    let sets = 0, reps = 0, volume = 0, minutes = 0;
    for (const it of items) {
      const ex = byId(it.exerciseId);
      if (!ex) continue;
      const s = clamp(Number(it.sets) || 3, 1, 10);
      const r = Number(String(ex.reps).split('-')[0]) || 10;
      sets += s;
      reps += s * r;
      volume += s * r * ex.difficultyLevel;
      minutes += s * (r * 3 + ex.restSec) / 60;
    }
    return { sets, reps, volume: Math.round(volume), minutes: Math.round(minutes) };
  }

  /** 计算一次训练消耗（按体重与 MET） */
  function calcSessionCalories(day, weightKg) {
    const w = clamp(Number(weightKg) || 65, 35, 180);
    const mins = sessionVolume(day).minutes || 30;
    const avgMet = (day && day.items || []).reduce((s, it) => {
      const ex = byId(it.exerciseId);
      return s + (ex ? ex.met : 5);
    }, 0) / Math.max(1, (day && day.items || []).length);
    const met = clamp(avgMet || 5, 2, 12);
    return Math.round(met * 3.5 * w / 200 * mins);
  }

  /** 肌群覆盖均衡检测（返回不足与过度肌群） */
  function detectMuscleBalance(plan) {
    const counts = {};
    for (const day of ((plan && plan.days) || [])) {
      for (const it of (day.items || [])) {
        const ex = byId(it.exerciseId);
        if (!ex || ex.strengthType === '非力量') continue;
        counts[ex.muscle] = (counts[ex.muscle] || 0) + (it.sets || 3);
      }
    }
    const keys = ['胸大肌', '背阔肌', '股四头肌', '臀大肌', '三角肌中束', '肱二头肌', '肱三头肌', '腹横肌'];
    const under = [], balanced = [], over = [];
    for (const k of keys) {
      const n = counts[k] || 0;
      const ideal = (plan && plan.daysPerWeek || 3) * 2;
      if (n < ideal * 0.5) under.push({ muscle: k, sets: n });
      else if (n > ideal * 2.5) over.push({ muscle: k, sets: n });
      else balanced.push({ muscle: k, sets: n });
    }
    return { counts, under, balanced, over, score: clamp(Math.round(balanced.length / keys.length * 100), 0, 100) };
  }

  /** 按周数施加渐进超负荷（组数 / 次数 / 间歇） */
  function progressionForWeek(baseSets, week, totalWeeks) {
    const phase = week <= Math.ceil(totalWeeks / 3) ? '适应期'
      : (week <= Math.ceil(totalWeeks * 2 / 3) ? '强化期' : '冲刺期');
    let sets = baseSets;
    if (phase === '强化期') sets += 1;
    if (phase === '冲刺期') sets += 2;
    if (week === totalWeeks) sets += 1; // 峰值周
    return { phase, sets: clamp(sets, 2, 8), repDelta: phase === '冲刺期' ? -1 : 0, restDelta: phase === '适应期' ? 15 : -10 };
  }

  const SPLITS = {
    3: [
      { name: '全身 A', cats: ['legs', 'chest', 'back', 'core'] },
      { name: '全身 B', cats: ['legs', 'shoulders', 'arms', 'core'] },
      { name: '全身 C', cats: ['cardio', 'mobility', 'core', 'legs'] }
    ],
    4: [
      { name: '上肢推', cats: ['chest', 'shoulders', 'arms'] },
      { name: '下肢力量', cats: ['legs', 'core'] },
      { name: '上肢拉', cats: ['back', 'arms', 'shoulders'] },
      { name: '下肢+有氧', cats: ['legs', 'cardio', 'core'] }
    ],
    5: [
      { name: '胸+三头', cats: ['chest', 'arms'] },
      { name: '背+二头', cats: ['back', 'arms'] },
      { name: '腿部力量', cats: ['legs', 'core'] },
      { name: '肩+核心', cats: ['shoulders', 'core'] },
      { name: '有氧+活动度', cats: ['cardio', 'mobility', 'rehab'] }
    ],
    6: [
      { name: '推 A', cats: ['chest', 'shoulders', 'arms'] },
      { name: '拉 A', cats: ['back', 'arms'] },
      { name: '腿 A', cats: ['legs', 'core'] },
      { name: '推 B', cats: ['shoulders', 'chest', 'arms'] },
      { name: '拉 B', cats: ['back', 'core'] },
      { name: '腿 B + 有氧', cats: ['legs', 'cardio', 'mobility'] }
    ]
  };

  /** 生成周期化训练计划（4 / 8 / 12 周） */
  function generatePeriodizedPlan(options) {
    const o = options || {};
    const weeks = clamp(Number(o.weeks) || 8, 2, 16);
    const daysPerWeek = clamp(Number(o.daysPerWeek) || 4, 2, 6);
    const goal = o.goal || 'fat-loss';
    const injuries = o.injuries || [];
    const level = o.level || '初级';
    const maxDiff = level === '入门' ? 1 : (level === '初级' ? 2 : (level === '中级' ? 3 : 4));
    const split = (SPLITS[daysPerWeek] || SPLITS[4]).slice();
    const needCardio = goal === 'fat-loss' || goal === 'endurance';
    const days = split.map((slot, idx) => {
      const baseCats = slot.cats.slice();
      if (needCardio && !baseCats.includes('cardio')) baseCats.push('cardio');
      const picked = [];
      const perCat = 2;
      for (const cat of baseCats) {
        const pool = exercises().filter(e => e.category === cat && e.difficultyLevel <= maxDiff && isSafeFor(e, injuries))
          .sort((a, b) => (goal === 'strength' ? b.difficultyLevel - a.difficultyLevel : b.met - a.met) || a.id.localeCompare(b.id));
        for (const ex of pool.slice(0, perCat)) {
          if (!picked.some(p => p.exerciseId === ex.id)) picked.push({ exerciseId: ex.id, sets: cat === 'cardio' ? 1 : 3 });
        }
      }
      // 有伤病时用安全替代补齐空缺
      const resolved = picked.map(it => {
        let ex = byId(it.exerciseId);
        if (!ex || !isSafeFor(ex, injuries)) {
          const alt = substitutionFor(it.exerciseId, injuries);
          if (alt) return { exerciseId: alt.id, sets: it.sets, substituted: true };
          return null;
        }
        return it;
      }).filter(Boolean);
      return {
        index: idx, name: slot.name, focus: baseCats.map(c => (categories()[c] || {}).label || c),
        items: resolved.slice(0, 7),
        activeRecovery: idx === daysPerWeek - 1 && goal === 'fat-loss'
      };
    });
    return {
      goal, weeks, daysPerWeek, level, injuries: injuries.slice(),
      createdAt: Date.now(), days,
      balance: detectMuscleBalance({ days, daysPerWeek }),
      estimatedWeeklyKcal: days.reduce((s, d) => s + calcSessionCalories(d, 65), 0)
    };
  }

  /** 按训练日志统计执行率 */
  function planAdherence(logs, daysPerWeek, weeks) {
    const list = logs || [];
    const sportLogs = list.filter(l => l && (l.type === 'sport' || l.kind === 'sport' || l.minutes));
    const expected = Math.max(1, (daysPerWeek || 4) * (weeks || 1));
    const done = sportLogs.length;
    return { done, expected, rate: clamp(Math.round(done / expected * 100), 0, 100) };
  }

  // ---------- UI ----------
  const $ = sel => document.querySelector(sel);
  const EQUIPMENTS = ['自重', '哑铃', '杠铃', '固定器械', '龙门架', '弹力带', '壶铃', '瑜伽垫'];
  const GOALS = [['fat-loss', '减脂塑形'], ['muscle', '增肌 hypertrophy'], ['strength', '力量提升'], ['endurance', '有氧耐力']];
  const LEVELS = ['入门', '初级', '中级', '高级'];

  function overviewHTML(list) {
    const cardio = list.filter(e => e.category === 'cardio').length;
    const strength = list.filter(e => e.strengthType === '复合力量').length;
    const safe = list.filter(e => e.contraindications.length === 0).length;
    return '<div class="wl-overview">' +
      '<div class="wl-oval"><b>' + list.length + '</b><span>匹配动作</span></div>' +
      '<div class="wl-oval"><b>' + strength + '</b><span>复合力量动作</span></div>' +
      '<div class="wl-oval"><b>' + cardio + '</b><span>有氧动作</span></div>' +
      '<div class="wl-oval"><b>' + safe + '</b><span>无明确禁忌</span></div>' +
    '</div>';
  }

  function exerciseCardHTML(e) {
    return '<article class="wl-card" data-ex="' + esc(e.id) + '" tabindex="0" style="--wl-color:' + esc(e.categoryColor) + '">' +
      '<div class="wl-card-top"><span class="wl-cat">' + esc(e.categoryLabel) + '</span><span class="wl-diff">' + esc(e.difficulty) + '</span></div>' +
      '<h3>' + esc(e.name) + '</h3>' +
      '<div class="wl-meta"><span>目标：' + esc(e.muscle) + '</span><span>器械：' + esc(e.equipment) + '</span></div>' +
      '<div class="wl-stats"><b>MET ' + e.met + '</b><span>' + e.caloriesPerMin70 + ' kcal/分(70kg)</span><span>' + esc(e.sets) + ' 组 × ' + esc(e.reps) + '</span></div>' +
      (e.contraindications.length ? '<div class="wl-warn">⚠ ' + esc(e.contraindications.slice(0, 2).join('、')) + '</div>' : '<div class="wl-safe">✓ 无常见禁忌</div>') +
    '</article>';
  }

  function planHTML(plan) {
    if (!plan) return '<div class="wl-plan-empty"><b>尚未生成训练计划</b><p>选择目标、周数与每周天数，系统将按你的器械与安全条件自动编排周期化方案。</p></div>';
    const bal = plan.balance || detectMuscleBalance(plan);
    const week = state.activeDay < 0 ? 1 : Math.floor(state.activeDay / plan.days.length) + 1;
    const prog = progressionForWeek(3, week, plan.weeks);
    return '<div class="wl-plan">' +
      '<div class="wl-plan-head"><div><p class="eyebrow">PERIODIZED PLAN · ' + esc(prog.phase) + '（第 ' + week + '/' + plan.weeks + ' 周）</p>' +
      '<h3>' + esc(GOALS.find(g => g[0] === plan.goal)[1]) + ' · 每周 ' + plan.daysPerWeek + ' 练</h3>' +
      '<p class="wl-muted">预计每周训练消耗约 ' + plan.estimatedWeeklyKcal + ' kcal · 肌群均衡度 ' + bal.score + ' / 100</p></div>' +
      '<div class="wl-week-nav"><button type="button" data-act="prev-week"' + (week <= 1 ? ' disabled' : '') + '>← 上周</button>' +
      '<button type="button" data-act="next-week"' + (week >= plan.weeks ? ' disabled' : '') + '>下周 →</button>' +
      '<button type="button" data-act="regen">重新生成</button></div></div>' +
      (bal.under.length ? '<div class="wl-balance">⚠ 覆盖不足肌群：' + bal.under.map(x => esc(x.muscle) + '(' + x.sets + '组)').join('、') + '，建议增加对应动作</div>' : '') +
      '<div class="wl-days">' + plan.days.map((d, i) => {
        const vol = sessionVolume(d);
        return '<div class="wl-day' + (Math.floor(state.activeDay / plan.days.length) + 1 === week && state.activeDay % plan.days.length === i ? ' active' : '') + '" data-day="' + i + '">' +
          '<div class="wl-day-head"><b>Day ' + (i + 1) + ' · ' + esc(d.name) + '</b><span>' + vol.minutes + ' 分钟 · ' + vol.sets + ' 组 · ' + calcSessionCalories(d, 65) + ' kcal</span></div>' +
          '<div class="wl-day-focus">' + d.focus.map(x => '<i>' + esc(x) + '</i>').join('') + '</div>' +
          '<ol class="wl-day-list">' + d.items.map(it => {
            const ex = byId(it.exerciseId);
            if (!ex) return '';
            return '<li><span>' + esc(ex.name) + (it.substituted ? ' <em>(已替代)</em>' : '') + '</span>' +
              '<small>' + (prog.phase === '适应期' ? it.sets : Math.min(8, it.sets + (prog.phase === '冲刺期' ? 2 : 1))) + ' 组 × ' + ex.reps + ' · 休 ' + Math.max(20, ex.restSec + prog.restDelta) + 's</small>' +
              '<button type="button" class="wl-item-open" data-ex="' + esc(ex.id) + '">动作要点</button></li>';
          }).join('') + '</ol>' +
          '<button type="button" class="btn wl-log-btn" data-log-day="' + i + '">✓ 完成本次训练</button>' +
        '</div>';
      }).join('') + '</div>' +
    '</div>';
  }

  function detailHTML(ex) {
    return '<div class="wl-detail" data-id="' + esc(ex.id) + '">' +
      '<button type="button" class="fa-close" data-act="close" aria-label="关闭">✕</button>' +
      '<div class="fa-detail-head"><span class="fa-icon large" style="--fa-color:' + esc(ex.categoryColor) + '">🏋️</span>' +
      '<div><p class="eyebrow">' + esc(ex.categoryLabel) + ' · ' + esc(ex.difficulty) + ' · ' + esc(ex.intensity) + '</p>' +
      '<h2>' + esc(ex.name) + '</h2><div class="fa-badges">' + ex.tags.map(t => '<i>' + esc(t) + '</i>').join('') + '</div></div></div>' +
      '<div class="wl-detail-grid">' +
        '<div><b>目标肌群</b><p>' + esc(ex.targetMuscles.join('、')) + '</p></div>' +
        '<div><b>器械与建议</b><p>' + esc(ex.equipment) + ' · ' + esc(ex.sets) + ' 组 × ' + esc(ex.reps) + ' · 休息 ' + ex.restSec + ' 秒</p></div>' +
        '<div><b>代谢当量</b><p>MET ' + ex.met + ' · 约 ' + ex.caloriesPerMin70 + ' kcal/分钟（70kg）</p></div>' +
        '<div><b>训练节奏 / 风险</b><p>' + esc(ex.tempo) + ' · ' + esc(ex.riskLevel) + ' · 关节冲击：' + esc(ex.jointImpact) + '</p></div>' +
      '</div>' +
      '<div class="wl-detail-cols">' +
        '<div class="wl-list-box"><h4>✓ 动作要点</h4><ul>' + ex.cues.map(c => '<li>' + esc(c) + '</li>').join('') + '</ul></div>' +
        '<div class="wl-list-box warn"><h4>⚠ 常见错误</h4><ul>' + ex.mistakes.map(c => '<li>' + esc(c) + '</li>').join('') + '</ul></div>' +
        '<div class="wl-list-box danger"><h4>⛔ 禁忌提示</h4>' + (ex.contraindications.length ? '<ul>' + ex.contraindications.map(c => '<li>' + esc(c) + '</li>').join('') + '</ul>' : '<p>无明确禁忌，仍需量力而行</p>') + '</div>' +
      '</div>' +
      '<div class="wl-detail-cols">' +
        '<div class="wl-list-box"><h4>热身</h4><p>' + esc(ex.warmup) + '</p></div>' +
        '<div class="wl-list-box"><h4>放松</h4><p>' + esc(ex.cooldown) + '</p></div>' +
        '<div class="wl-list-box"><h4>进阶建议</h4><p>' + esc(ex.progression) + '</p></div>' +
      '</div>' +
      (ex.substitutions.length ? '<div class="wl-subs"><b>同肌群替代动作：</b>' + ex.substitutions.map(id => {
        const s = byId(id);
        return s ? '<button type="button" data-open="' + esc(s.id) + '">' + esc(s.name) + '</button>' : '';
      }).join('') + '</div>' : '') +
    '</div>';
  }

  function render() {
    const root = $('#wlRoot');
    if (!root) return;
    const list = searchExercises();
    const limit = state.limit || 24;
    const shown = list.slice(0, limit);
    const injuries = state.injuries;
    root.innerHTML =
      '<div class="wl-hero"><div><p class="eyebrow">TRAINING LAB</p><h2>动作库与周期化训练</h2>' +
      '<p class="wl-muted">' + exercises().length + ' 个训练动作，支持器械 / 难度 / 伤病安全筛查与 2–16 周渐进计划编排。</p></div>' +
      '<button type="button" class="btn" data-act="toggle-plan">' + (state.plan ? '查看 / 更新计划' : '生成训练计划') + '</button></div>' +
      '<div class="wl-generator"' + (state.plan || state.generatorOpen ? '' : ' hidden') + '>' +
        '<div class="wl-form-row">' +
          '<label>训练目标<select id="wlGoal">' + GOALS.map(g => '<option value="' + g[0] + '"' + (state.genGoal === g[0] ? ' selected' : '') + '>' + g[1] + '</option>').join('') + '</select></label>' +
          '<label>周期周数<select id="wlWeeks">' + [4, 8, 12].map(w => '<option value="' + w + '"' + (state.genWeeks === w ? ' selected' : '') + '>' + w + ' 周</option>').join('') + '</select></label>' +
          '<label>每周天数<select id="wlDays">' + [3, 4, 5, 6].map(d => '<option value="' + d + '"' + (state.genDays === d ? ' selected' : '') + '>' + d + ' 天</option>').join('') + '</select></label>' +
          '<label>训练水平<select id="wlLevel">' + LEVELS.map(l => '<option value="' + l + '"' + (state.genLevel === l ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' +
        '</div>' +
        '<div class="wl-injury-row"><b>伤病 / 不适部位（自动排除高风险动作）：</b>' +
          Object.keys(INJURY_KEYWORDS).map(k =>
            '<label class="wl-check"><input type="checkbox" data-injury="' + esc(k) + '"' + (injuries.indexOf(k) >= 0 ? ' checked' : '') + ' /> ' + esc(k) + '</label>').join('') +
        '</div>' +
        '<button type="button" class="btn" data-act="generate">生成周期化计划</button>' +
      '</div>' +
      planHTML(state.plan) +
      '<div class="wl-section-head"><h3>动作图鉴</h3><span>按分类、难度、器械与禁忌筛选</span></div>' +
      '<div class="wl-search-row">' +
        '<input type="search" id="wlSearch" class="wl-search" placeholder="搜索动作、肌群或器械" value="' + esc(state.query) + '" />' +
        '<label><input type="checkbox" id="wlSafeOnly"' + (state.safeOnly ? ' checked' : '') + ' /> 仅显示安全动作</label>' +
      '</div>' +
      '<div class="wl-pills">' + [['all', '全部']].concat(Object.keys(categories()).map(k => [k, categories()[k].label])).map(o =>
        '<button type="button" class="wl-pill' + (state.category === o[0] ? ' active' : '') + '" data-cat="' + o[0] + '">' + o[1] + '</button>').join('') + '</div>' +
      '<div class="wl-filters">' +
        '<select data-filter="difficulty"><option value="all">全部难度</option>' + LEVELS.map(l => '<option value="' + l + '"' + (state.difficulty === l ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>' +
        '<select data-filter="equipment"><option value="all">全部器械</option>' + EQUIPMENTS.map(e => '<option value="' + e + '"' + (state.equipment === e ? ' selected' : '') + '>' + e + '</option>').join('') + '</select>' +
        '<select data-filter="sort">' + [['difficulty','按难度'],['met-desc','强度最高'],['calories-desc','消耗最高'],['name','按名称']].map(o =>
          '<option value="' + o[0] + '"' + (state.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select>' +
      '</div>' +
      overviewHTML(list) +
      (shown.length ? '<div class="wl-grid">' + shown.map(exerciseCardHTML).join('') + '</div>' +
        (shown.length < list.length ? '<div class="fa-more"><button type="button" data-act="more">加载更多（剩余 ' + (list.length - shown.length) + ' 项）</button></div>' : '')
        : '<div class="fa-empty"><b>无匹配动作</b><p>请放宽器械 / 难度条件或取消伤病筛查。</p></div>');
  }

  function showOverlay(html) {
    const el = $('#wlOverlay');
    if (!el) return;
    el.innerHTML = html;
    el.hidden = false;
    const app = A();
    if (app && app.lockScroll) app.lockScroll('workout-lab');
    else document.body.classList.add('ch-lock');
  }
  function closeOverlay() {
    const el = $('#wlOverlay');
    if (!el) return;
    el.hidden = true;
    el.innerHTML = '';
    const app = A();
    if (app && app.unlockScroll) app.unlockScroll('workout-lab');
    else document.body.classList.remove('ch-lock');
    state.detailId = '';
  }
  function openDetail(id) {
    const ex = byId(id);
    if (!ex) return;
    state.detailId = id;
    showOverlay(detailHTML(ex));
  }
  function toast(msg) {
    const app = A();
    if (app && app.showToast) app.showToast(msg);
  }

  function logDay(index) {
    const plan = state.plan;
    const day = plan && plan.days[index];
    const store = S();
    if (!day || !store || !store.addLog) { toast('请先生成训练计划'); return; }
    const kcal = calcSessionCalories(day, 65);
    const mins = sessionVolume(day).minutes || 30;
    const now = new Date();
    store.addLog({
      id: 'wl_' + Date.now(),
      type: 'sport',
      sport: day.name,
      minutes: mins,
      kcal,
      distance: 0,
      date: now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0'),
      time: String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0'),
      source: 'workout-lab'
    });
    toast('已完成 ' + day.name + '，记录 ' + kcal + ' kcal');
    render();
  }

  function bind() {
    if (state.bound) return;
    state.bound = true;
    state.genGoal = state.genGoal || 'fat-loss';
    state.genWeeks = state.genWeeks || 8;
    state.genDays = state.genDays || 4;
    state.genLevel = state.genLevel || '初级';
    state.generatorOpen = false;
    const root = $('#wlRoot');
    const overlay = $('#wlOverlay');
    if (root) {
      root.addEventListener('input', e => {
        if (e.target.id === 'wlSearch') {
          state.query = e.target.value;
          state.limit = 24;
          const pos = e.target.selectionStart;
          render();
          const next = $('#wlSearch');
          if (next) { next.focus(); next.setSelectionRange(pos, pos); }
        }
      });
      root.addEventListener('change', e => {
        const sel = e.target.closest('[data-filter]');
        if (sel) { state[sel.getAttribute('data-filter')] = sel.value; state.limit = 24; render(); return; }
        if (e.target.id === 'wlSafeOnly') { state.safeOnly = e.target.checked; state.limit = 24; render(); return; }
        const inj = e.target.closest('[data-injury]');
        if (inj) {
          const k = inj.getAttribute('data-injury');
          const idx = state.injuries.indexOf(k);
          if (inj.checked && idx < 0) state.injuries.push(k);
          if (!inj.checked && idx >= 0) state.injuries.splice(idx, 1);
          render();
        }
      });
      root.addEventListener('click', e => {
        const pill = e.target.closest('[data-cat]');
        if (pill) { state.category = pill.getAttribute('data-cat'); state.limit = 24; render(); return; }
        const ex = e.target.closest('[data-ex]');
        if (ex) { openDetail(ex.getAttribute('data-ex')); return; }
        const log = e.target.closest('[data-log-day]');
        if (log) { logDay(Number(log.getAttribute('data-log-day'))); return; }
        const act = e.target.closest('[data-act]');
        if (!act) return;
        const key = act.getAttribute('data-act');
        if (key === 'toggle-plan') { state.generatorOpen = !state.generatorOpen; render(); }
        else if (key === 'generate') {
          state.genGoal = ($('#wlGoal') || {}).value || state.genGoal;
          state.genWeeks = Number(($('#wlWeeks') || {}).value) || state.genWeeks;
          state.genDays = Number(($('#wlDays') || {}).value) || state.genDays;
          state.genLevel = ($('#wlLevel') || {}).value || state.genLevel;
          state.plan = generatePeriodizedPlan({
            goal: state.genGoal, weeks: state.genWeeks, daysPerWeek: state.genDays,
            level: state.genLevel, injuries: state.injuries
          });
          state.activeDay = 0;
          state.generatorOpen = false;
          toast('已生成 ' + state.plan.weeks + ' 周训练计划');
          render();
        }
        else if (key === 'regen') { state.generatorOpen = true; render(); }
        else if (key === 'prev-week' && state.plan) { state.activeDay = Math.max(0, state.activeDay - state.plan.days.length); render(); }
        else if (key === 'next-week' && state.plan) { state.activeDay = Math.min((state.plan.weeks - 1) * state.plan.days.length, state.activeDay + state.plan.days.length); render(); }
        else if (key === 'more') { state.limit = (state.limit || 24) + 24; render(); }
      });
    }
    if (overlay) {
      overlay.addEventListener('click', e => {
        if (e.target === overlay) { closeOverlay(); return; }
        const open = e.target.closest('[data-open]');
        if (open) { openDetail(open.getAttribute('data-open')); return; }
        const act = e.target.closest('[data-act]');
        if (act && act.getAttribute('data-act') === 'close') closeOverlay();
      });
    }
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && overlay && !overlay.hidden) closeOverlay();
    });
  }

  function boot() {
    bind();
    const app = A();
    if (!app || app.__workoutLabBound) { render(); return; }
    app.__workoutLabBound = true;
    const orig = app.goPage;
    app.goPage = function (id, push) {
      const result = orig.call(this, id, push);
      if (id === 'workout-lab') render();
      else if (state.detailId) closeOverlay();
      return result;
    };
    if ((location.hash || '').slice(1) === 'workout-lab') render();
  }

  global.BalanceWorkoutLab = {
    state, render, openDetail, closeOverlay, bind, byId,
    searchExercises, isSafeFor, substitutionFor, estimate1RM, sessionVolume,
    calcSessionCalories, detectMuscleBalance, progressionForWeek, generatePeriodizedPlan, planAdherence
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
