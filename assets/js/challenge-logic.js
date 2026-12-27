/**
 * balance · 打卡挑战纯逻辑
 * 无 DOM / 无存储副作用，所有状态由调用方传入，便于单元测试与离线运行。
 */
(function (global) {
  'use strict';

  const CATEGORIES = {
    all: { label: '全部', icon: '✦' },
    food: { label: '饮食', icon: '🥗' },
    sport: { label: '运动', icon: '🏃' },
    habit: { label: '习惯', icon: '◉' }
  };

  const CHALLENGES = [
    {
      id: 'food7', title: '7 天轻食打卡', icon: '🥗', category: 'food', days: 7,
      topic: '今日轻食', board: 'food', badge: '轻食达人', color: '#30b26e',
      desc: '每天记录一餐均衡轻食，把好好吃饭变成不需要意志力的日常。',
      task: '当日有饮食记录，或手动完成一次轻食打卡',
      autoType: 'food', baseMembers: 1286, featured: true
    },
    {
      id: 'sport21', title: '21 天运动习惯养成', icon: '🏃', category: 'sport', days: 21,
      topic: '坚持打卡', board: 'sport', badge: '自律之星', color: '#2f74d0',
      desc: '连续三周动起来，哪怕只是快走 20 分钟，也比原地纠结更接近目标。',
      task: '当日完成一次运动打卡，或手动补录',
      autoType: 'sport', baseMembers: 2140, featured: true
    },
    {
      id: 'water14', title: '14 天饮水达标', icon: '💧', category: 'habit', days: 14,
      topic: '饮水打卡', board: 'food', badge: '水润计划', color: '#2aa6c9',
      desc: '用两周建立稳定的补水节奏，餐前一杯水，代谢与饱腹感都更稳定。',
      task: '当日饮水达到目标量（默认 2000ml），或手动打卡',
      autoType: 'water', baseMembers: 964, featured: false
    },
    {
      id: 'sugar14', title: '14 天控糖轻挑战', icon: '🍯', category: 'food', days: 14,
      topic: '控糖日记', board: 'food', badge: '控糖达人', color: '#d98a3c',
      desc: '暂时告别含糖饮料与甜点，重新感受食物本身的味道。',
      task: '当日记录饮食并避开含糖饮品，或手动打卡',
      autoType: 'food', baseMembers: 812, featured: false
    },
    {
      id: 'run10', title: '10 次跑步打卡', icon: '👟', category: 'sport', days: 10,
      topic: '跑步打卡', board: 'sport', badge: '跑者勋章', color: '#7a6bd6',
      desc: '不追求配速，只累计十次出发；每次跑完都离 10 公里更近一步。',
      task: '当日有跑步/慢走类运动打卡，或手动补录',
      autoType: 'sport', baseMembers: 1538, featured: false
    },
    {
      id: 'steps30', title: '30 天步履不停', icon: '👣', category: 'sport', days: 30,
      topic: '步行日常', board: 'sport', badge: '步履不停', color: '#d1687c',
      desc: '把通勤、午休和饭后散步都算进来，一个月后回头看会很有成就感。',
      task: '当日完成一次运动或步行打卡，或手动补录',
      autoType: 'sport', baseMembers: 1756, featured: false
    }
  ];

  const MEMBER_NAMES = ['小林', 'Amy', '大熊', 'Nina', '阿哲', '小雨', '晨晨', '沐沐', '一诺', '子晴', '阿宇', '可心'];

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /** 本地日期字符串 YYYY-MM-DD，避免 UTC 时区偏移 */
  function dateKey(d) {
    const date = d ? new Date(d) : new Date();
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function parseDate(key) {
    const p = String(key || '').split('-').map(Number);
    if (p.length !== 3 || p.some(x => !Number.isFinite(x))) return new Date();
    return new Date(p[0], p[1] - 1, p[2]);
  }

  function addDays(key, n) {
    const d = parseDate(key);
    d.setDate(d.getDate() + n);
    return dateKey(d);
  }

  function diffDays(fromKey, toKey) {
    const a = parseDate(fromKey), b = parseDate(toKey);
    return Math.round((b - a) / 86400000);
  }

  function lastNDays(today, n) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) out.push(addDays(today, -i));
    return out;
  }

  function normalizeState(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const joined = src.joined && typeof src.joined === 'object' && !Array.isArray(src.joined) ? src.joined : {};
    const created = Array.isArray(src.created) ? src.created : [];
    const cleanJoined = {};
    Object.keys(joined).forEach(id => {
      const e = joined[id];
      if (!e || typeof e !== 'object') return;
      cleanJoined[id] = {
        joinedAt: typeof e.joinedAt === 'string' ? e.joinedAt : dateKey(),
        checkins: Array.isArray(e.checkins) ? Array.from(new Set(e.checkins.filter(x => /^\d{4}-\d{2}-\d{2}$/.test(String(x))))).sort() : [],
        notes: e.notes && typeof e.notes === 'object' ? e.notes : {}
      };
    });
    return { joined: cleanJoined, created: created.filter(x => x && typeof x.id === 'string' && typeof x.title === 'string') };
  }

  function allChallenges(state) {
    const st = normalizeState(state);
    return CHALLENGES.concat(st.created.map(c => Object.assign({ custom: true, baseMembers: 0, badge: '自定义成就', color: '#1d1d1f' }, c)));
  }

  function getChallenge(list, id) {
    return (list || []).find(c => c.id === id) || null;
  }

  /** 当前连续天数 + 历史最长连续天数 */
  function calcStreak(dates, today) {
    const set = new Set((dates || []).map(String));
    const sorted = Array.from(set).sort();
    let best = 0, run = 0, prev = null;
    sorted.forEach(d => {
      run = prev && diffDays(prev, d) === 1 ? run + 1 : 1;
      if (run > best) best = run;
      prev = d;
    });
    const anchor = set.has(today) ? today : addDays(today, -1);
    let current = 0;
    let cursor = anchor;
    while (set.has(cursor)) { current++; cursor = addDays(cursor, -1); }
    return { current, best };
  }

  function calcProgress(challenge, entry, today) {
    const days = Math.max(1, Number(challenge && challenge.days) || 7);
    const dates = entry && Array.isArray(entry.checkins) ? entry.checkins : [];
    const done = dates.length;
    const streak = calcStreak(dates, today);
    return {
      joined: !!entry,
      done,
      total: days,
      remaining: Math.max(0, days - done),
      percent: Math.min(100, Math.round(done / days * 100)),
      streak: streak.current,
      bestStreak: streak.best,
      todayDone: dates.indexOf(today) >= 0,
      completed: done >= days
    };
  }

  /** 最近 weeks*7 天的打卡格子，标注加入前 / 未打卡 / 已打卡 */
  function buildCalendar(entry, today, weeks) {
    const count = Math.max(1, Number(weeks) || 4) * 7;
    const days = lastNDays(today, count);
    const joinedAt = entry && entry.joinedAt ? entry.joinedAt : null;
    const done = new Set(entry && Array.isArray(entry.checkins) ? entry.checkins : []);
    return days.map(d => ({
      date: d,
      day: parseDate(d).getDate(),
      state: done.has(d) ? 'done' : (joinedAt && d < joinedAt ? 'before' : 'missed')
    }));
  }

  /** 结合当日真实记录判断挑战是否自动达标 */
  function checkinEligible(challenge, todayData) {
    const d = todayData || {};
    const type = challenge && challenge.autoType;
    if (type === 'food') {
      const count = Array.isArray(d.foodLog) ? d.foodLog.length : Number(d.food) || 0;
      return { ok: count > 0, hint: count > 0 ? '已检测到今日饮食记录' : '今日暂无饮食记录，可去首页记录或手动补卡' };
    }
    if (type === 'sport') {
      const count = Array.isArray(d.logs) ? d.logs.length : Number(d.sport) || 0;
      return { ok: count > 0, hint: count > 0 ? '已检测到今日运动打卡' : '今日暂无运动记录，可去运动打卡或手动补卡' };
    }
    if (type === 'water') {
      const ml = Number(d.water) || 0;
      const goal = Number(d.waterGoal) || 2000;
      return { ok: ml >= goal, hint: ml >= goal ? '今日饮水已达标' : '今日饮水 ' + ml + '/' + goal + 'ml，可去健康工具补水或手动补卡' };
    }
    return { ok: true, hint: '完成后即可打卡' };
  }

  function hashText(str) {
    let h = 2166136261;
    for (let i = 0; i < String(str).length; i++) {
      h ^= String(str).charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Math.abs(h);
  }

  /** 模拟同路人进度 + 当前用户真实进度排序（演示数据，不含真实他人隐私） */
  function rankMembers(challenge, entry, today, limit) {
    const total = Math.max(1, Number(challenge && challenge.days) || 7);
    const count = Math.min(12, Math.max(4, Number(limit) || 8));
    const seed = hashText((challenge && challenge.id) || 'challenge');
    const list = [];
    for (let i = 0; i < count; i++) {
      const name = MEMBER_NAMES[(seed + i * 5) % MEMBER_NAMES.length];
      const done = Math.min(total, ((seed >> (i % 12)) + i * 3) % (total + 2));
      const streak = Math.min(done, 1 + ((seed + i * 7) % Math.max(1, Math.min(done, 7))));
      list.push({ name: name, avatar: name.charAt(0), done: done, streak: streak, isMe: false });
    }
    const prog = calcProgress(challenge, entry, today);
    if (entry) list.push({ name: '我', avatar: '我', done: prog.done, streak: prog.streak, isMe: true });
    list.sort((a, b) => b.done - a.done || b.streak - a.streak || (a.isMe ? 1 : -1));
    return list.map((m, i) => Object.assign({ rank: i + 1, percent: Math.min(100, Math.round(m.done / total * 100)) }, m));
  }

  function filterChallenges(list, state, opts) {
    const st = normalizeState(state);
    const o = opts || {};
    const q = String(o.query || '').trim().toLowerCase();
    return (list || []).filter(c => {
      const entry = st.joined[c.id] || null;
      const prog = calcProgress(c, entry, o.today || dateKey());
      if (o.category && o.category !== 'all') {
        if (o.category === 'mine' ? !c.custom : c.category !== o.category) return false;
      }
      if (o.status === 'joined' && !prog.joined) return false;
      if (o.status === 'todo' && prog.joined) return false;
      if (o.status === 'done' && !prog.completed) return false;
      if (o.status === 'active' && (!prog.joined || prog.completed)) return false;
      if (q && (c.title + ' ' + c.desc + ' ' + (c.topic || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }

  function overview(list, state, today) {
    const st = normalizeState(state);
    let totalCheckins = 0, active = 0, completed = 0, bestStreak = 0, todayDone = 0, todayTotal = 0;
    const dayCounts = {};
    (list || []).forEach(c => {
      const entry = st.joined[c.id];
      if (!entry) return;
      const prog = calcProgress(c, entry, today);
      totalCheckins += prog.done;
      if (prog.completed) completed++; else active++;
      if (prog.bestStreak > bestStreak) bestStreak = prog.bestStreak;
      if (prog.todayDone) todayDone++;
      todayTotal++;
      entry.checkins.forEach(d => { dayCounts[d] = (dayCounts[d] || 0) + 1; });
    });
    const week = lastNDays(today, 7).map(d => ({ date: d, count: dayCounts[d] || 0 }));
    const weekDays = week.filter(x => x.count > 0).length;
    return { totalCheckins, active, completed, bestStreak, joined: active + completed, todayDone, todayTotal, weekDays, weekRate: Math.round(weekDays / 7 * 100), dayCounts };
  }

  function validateCustom(input) {
    const x = input || {};
    const title = String(x.title || '').trim();
    const task = String(x.task || '').trim();
    const days = Number(x.days);
    const category = CATEGORIES[x.category] ? x.category : 'habit';
    if (title.length < 2 || title.length > 24) return { ok: false, msg: '挑战名称需 2–24 个字' };
    if (!Number.isInteger(days) || days < 3 || days > 60) return { ok: false, msg: '挑战天数需为 3–60 天' };
    if (task.length > 60) return { ok: false, msg: '每日要求不超过 60 个字' };
    return {
      ok: true,
      data: {
        title,
        days,
        category,
        task: task || '每天完成一次打卡',
        icon: ['✦', '🥗', '🏃', '💧', '📖', '🧘'][Math.max(0, ['✦', '🥗', '🏃', '💧', '📖', '🧘'].indexOf(x.icon))] || '✦',
        desc: '自定义挑战：' + title,
        topic: title,
        board: category === 'food' ? 'food' : 'sport',
        badge: '自定义成就'
      }
    };
  }

  function makeCustom(input, today) {
    const v = validateCustom(input);
    if (!v.ok) return v;
    const d = v.data;
    const id = 'custom-' + hashText(d.title + '|' + (today || dateKey()) + '|' + Math.random()).toString(36);
    return {
      ok: true,
      challenge: Object.assign({}, d, {
        id, custom: true, autoType: 'manual', baseMembers: 0,
        color: '#1d1d1f', joinedAt: today || dateKey()
      })
    };
  }

  global.BalanceChallengeLogic = {
    CATEGORIES, CHALLENGES, MEMBER_NAMES,
    pad2, dateKey, parseDate, addDays, diffDays, lastNDays,
    normalizeState, allChallenges, getChallenge,
    calcStreak, calcProgress, buildCalendar, checkinEligible,
    rankMembers, filterChallenges, overview, validateCustom, makeCustom, hashText
  };
})(window);
