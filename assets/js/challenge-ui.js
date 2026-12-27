/**
 * balance · 打卡挑战中心 UI
 * 从社区侧栏独立的完整模块：总览热力日历、分类/状态筛选、挑战卡片、
 * 详情弹窗（打卡日历 / 记录 / 排行榜 / 话题联动）、自定义挑战。
 * 依赖 challenge-logic、store、app（包装 goPage），排在 app.js 之后。
 */
(function (global) {
  'use strict';

  const L = global.BalanceChallengeLogic;
  const S = () => global.BalanceStore;
  const A = () => global.BalanceApp;
  const $ = sel => document.querySelector(sel);

  const state = {
    category: 'all',
    status: 'all',
    query: '',
    detail: null,
    createdOpen: false
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function today() { return L.dateKey(); }

  function todayData() {
    const st = S();
    const day = today();
    const foodLog = (st && st.getFoodLog ? st.getFoodLog() : []).filter(x => String(x.date || '').slice(0, 10) === day);
    const logs = (st && st.getLog ? st.getLog() : []).filter(x => String(x.date || '').slice(0, 10) === day);
    const waterLog = (st && st.getWaterLog ? st.getWaterLog() : []).filter(x => String(x.date || '').slice(0, 10) === day);
    const water = waterLog.reduce((sum, x) => sum + (Number(x.ml) || 0), 0);
    return { foodLog, logs, food: foodLog.length, sport: logs.length, water, waterGoal: (st && st.getWaterGoal ? st.getWaterGoal() : 2000) || 2000 };
  }

  function ensureOverlay() {
    let el = $('#chOverlay');
    if (!el) {
      el = document.createElement('div');
      el.id = 'chOverlay';
      el.className = 'ch-overlay';
      el.hidden = true;
      document.body.appendChild(el);
    }
    return el;
  }

  function lock() { const app = A(); if (app && app.lockScroll) app.lockScroll('challenge'); else document.body.classList.add('ch-lock'); }
  function unlock() { const app = A(); if (app && app.unlockScroll) app.unlockScroll('challenge'); else document.body.classList.remove('ch-lock'); }

  function closeOverlay() {
    const el = $('#chOverlay');
    if (el) { el.hidden = true; el.innerHTML = ''; }
    state.detail = null;
    state.createdOpen = false;
    unlock();
  }

  function headHTML(ov) {
    return '<div class="section-head reveal visible">' +
      '<p class="eyebrow">打卡挑战 · Challenges</p>' +
      '<h2>把坚持，变成看得见的进度</h2>' +
      '<p class="section-desc">从一餐轻食、一次运动到每日饮水，加入挑战、逐日打卡，和同路人一起把好习惯留下来。</p>' +
      '</div>' +
      '<div class="ch-overview">' +
        '<div class="ch-overview-stats">' +
          '<div class="ch-stat"><b>' + ov.totalCheckins + '</b><span>累计打卡</span></div>' +
          '<div class="ch-stat"><b>' + ov.bestStreak + '<i>天</i></b><span>最长连续</span></div>' +
          '<div class="ch-stat"><b>' + ov.active + '</b><span>进行中</span></div>' +
          '<div class="ch-stat"><b>' + ov.completed + '</b><span>已完成</span></div>' +
        '</div>' +
        '<div class="ch-heat-card">' +
          '<div class="ch-heat-head"><b>近 28 天坚持足迹</b>' +
            '<small>今日已打卡 ' + ov.todayDone + '/' + ov.todayTotal + ' · 本周活跃 ' + ov.weekDays + '/7 天</small></div>' +
          '<div class="ch-heat-grid">' + heatHTML() + '</div>' +
          '<div class="ch-heat-legend"><span>少</span><i class="lv0"></i><i class="lv1"></i><i class="lv2"></i><i class="lv3"></i><span>多</span></div>' +
        '</div>' +
      '</div>';
  }

  function heatHTML() {
    const st = L.normalizeState(S().getChallengeState());
    const ov = L.overview(L.allChallenges(st), st, today());
    const days = L.lastNDays(today(), 28);
    return days.map(d => {
      const n = ov.dayCounts[d] || 0;
      const lv = n === 0 ? 0 : n === 1 ? 1 : n === 2 ? 2 : 3;
      return '<span class="ch-heat-cell lv' + lv + '" title="' + d + ' · ' + n + ' 次打卡" aria-label="' + d + ' ' + n + ' 次打卡"></span>';
    }).join('');
  }

  function filterHTML(list) {
    const cats = [{ key: 'all', label: '全部挑战' }, { key: 'food', label: '🥗 饮食' }, { key: 'sport', label: '🏃 运动' }, { key: 'habit', label: '◉ 习惯' }, { key: 'mine', label: '✦ 自定义' }];
    const statuses = [{ key: 'all', label: '全部状态' }, { key: 'todo', label: '未加入' }, { key: 'active', label: '进行中' }, { key: 'done', label: '已完成' }];
    return '<div class="ch-toolbar">' +
      '<div class="ch-tabs">' + cats.map(c => '<button type="button" class="ch-tab' + (state.category === c.key ? ' active' : '') + '" data-cat="' + c.key + '">' + c.label + '</button>').join('') + '</div>' +
      '<div class="ch-tools">' +
        '<input type="text" id="chSearch" class="ch-search" placeholder="搜索挑战或话题…" value="' + esc(state.query) + '" maxlength="30" aria-label="搜索挑战" />' +
        '<select id="chStatus" class="ch-status" aria-label="按状态筛选">' + statuses.map(s => '<option value="' + s.key + '"' + (state.status === s.key ? ' selected' : '') + '>' + s.label + '</option>').join('') + '</select>' +
        '<button type="button" class="btn-dark ch-create-btn" data-create>＋ 新建挑战</button>' +
      '</div>' +
    '</div>' +
    '<div class="ch-count-line">共 ' + list.length + ' 个挑战 · 点击卡片查看打卡日历与同路人排行</div>';
  }

  function cardHTML(c, st, data) {
    const entry = st.joined[c.id] || null;
    const prog = L.calcProgress(c, entry, today());
    const elig = L.checkinEligible(c, data);
    const cat = L.CATEGORIES[c.category] || L.CATEGORIES.habit;
    let tag = '未加入', tagCls = '';
    if (prog.completed) { tag = '✓ 已完成'; tagCls = ' done'; }
    else if (prog.joined) { tag = '进行中 ' + prog.done + '/' + prog.total; tagCls = ' joined'; }
    const btn = !prog.joined
      ? '<button type="button" class="ch-btn primary" data-join="' + esc(c.id) + '">加入挑战</button>'
      : prog.completed
      ? '<button type="button" class="ch-btn done" data-detail="' + esc(c.id) + '">查看成就</button>'
      : prog.todayDone
      ? '<button type="button" class="ch-btn checked" data-detail="' + esc(c.id) + '">✓ 今日已打卡</button>'
      : '<button type="button" class="ch-btn primary" data-checkin="' + esc(c.id) + '">' + (elig.ok ? '今日打卡' : '手动补卡') + '</button>';
    return '<article class="ch-card' + (prog.completed ? ' completed' : '') + '" style="--ch-color:' + esc(c.color || '#1d1d1f') + '" data-detail="' + esc(c.id) + '" tabindex="0" role="button">' +
      '<div class="ch-card-top">' +
        '<span class="ch-card-icon">' + esc(c.icon || '✦') + '</span>' +
        '<span class="ch-card-tags"><span class="ch-tag">' + esc(cat.icon + ' ' + cat.label) + '</span><span class="ch-tag status' + tagCls + '">' + esc(tag) + '</span></span>' +
      '</div>' +
      '<h3>' + esc(c.title) + '</h3>' +
      '<p class="ch-card-desc">' + esc(c.desc) + '</p>' +
      '<div class="ch-card-meta"><span>目标 ' + c.days + ' 天</span><span>🏅 ' + esc(c.badge || '坚持勋章') + '</span>' + (c.baseMembers ? '<span>' + c.baseMembers + ' 人参与</span>' : '<span>自定义</span>') + '</div>' +
      (prog.joined ? '<div class="ch-progress"><div class="ch-progress-bar"><i style="width:' + prog.percent + '%"></i></div><small>已完成 ' + prog.done + '/' + prog.total + ' 天 · 连续 ' + prog.streak + ' 天</small></div>' : '') +
      '<div class="ch-card-foot">' + btn + '<button type="button" class="ch-btn ghost" data-detail="' + esc(c.id) + '">详情 →</button></div>' +
    '</article>';
  }

  function render() {
    const root = $('#challengeRoot');
    if (!root || !L) return;
    const st = L.normalizeState(S().getChallengeState());
    const list = L.allChallenges(st);
    const ov = L.overview(list, st, today());
    const data = todayData();
    const filtered = L.filterChallenges(list, st, { category: state.category, status: state.status, query: state.query, today: today() });
    root.innerHTML = headHTML(ov) + filterHTML(filtered) +
      (filtered.length ? '<div class="ch-grid">' + filtered.map(c => cardHTML(c, st, data)).join('') + '</div>'
        : '<div class="ch-empty"><b>这里还没有挑战</b><p>换个筛选条件，或自己创建一个 3–60 天的小目标。</p><button type="button" class="btn-dark" data-create>＋ 新建挑战</button></div>');
    if (root.querySelectorAll) root.querySelectorAll('.reveal').forEach(el => el.classList.add('visible'));
  }

  function calendarHTML(entry) {
    const cells = L.buildCalendar(entry, today(), 5);
    const wd = ['一', '二', '三', '四', '五', '六', '日'];
    return '<div class="ch-cal-head">' + wd.map(d => '<span>' + d + '</span>').join('') + '</div>' +
      '<div class="ch-cal-grid">' + cells.map(c =>
        '<span class="ch-cal-cell ' + c.state + '" title="' + c.date + (c.state === 'done' ? ' 已打卡' : '') + '">' + c.day + '</span>').join('') + '</div>' +
      '<div class="ch-cal-legend"><span><i class="done"></i>已打卡</span><span><i class="missed"></i>未打卡</span><span><i class="before"></i>加入前</span></div>';
  }

  function detailHTML(c, st, data) {
    const entry = st.joined[c.id] || null;
    const prog = L.calcProgress(c, entry, today());
    const elig = L.checkinEligible(c, data);
    const ranks = L.rankMembers(c, entry, today(), 8);
    const cat = L.CATEGORIES[c.category] || L.CATEGORIES.habit;
    const notes = entry && entry.notes ? entry.notes : {};
    const checkins = entry && entry.checkins ? entry.checkins.slice().reverse() : [];
    const myRank = ranks.find(r => r.isMe);
    const action = !prog.joined
      ? '<button type="button" class="ch-btn primary block" data-join="' + esc(c.id) + '">加入挑战，开始第 1 天</button>'
      : prog.completed
      ? '<button type="button" class="ch-btn done block" disabled>✓ 挑战已完成，已解锁「' + esc(c.badge || '坚持勋章') + '」</button>'
      : prog.todayDone
      ? '<button type="button" class="ch-btn checked block" disabled>✓ 今日已打卡，明天继续</button>'
      : '<button type="button" class="ch-btn primary block" data-checkin="' + esc(c.id) + '">' + (elig.ok ? '✓ 完成今日打卡' : '手动补卡（今日尚未检测到记录）') + '</button>';
    return '<div class="ch-modal" role="dialog" aria-modal="true" aria-label="' + esc(c.title) + '" style="--ch-color:' + esc(c.color || '#1d1d1f') + '">' +
      '<button type="button" class="ch-close" data-close aria-label="关闭">✕</button>' +
      '<div class="ch-modal-main">' +
        '<div class="ch-modal-hero"><span class="ch-card-icon large">' + esc(c.icon || '✦') + '</span>' +
          '<div><div class="ch-modal-tags"><span class="ch-tag">' + esc(cat.icon + ' ' + cat.label) + '</span>' + (c.custom ? '<span class="ch-tag">自定义</span>' : '') + '</div>' +
          '<h2>' + esc(c.title) + '</h2><p>' + esc(c.desc) + '</p></div></div>' +
        '<div class="ch-rule-box"><div><b>每日任务</b><p>' + esc(c.task || '每天完成一次打卡') + '</p></div>' +
          '<div><b>达标奖励</b><p>🏅 ' + esc(c.badge || '坚持勋章') + ' · 共 ' + c.days + ' 天</p></div></div>' +
        (prog.joined ? '<div class="ch-detail-sec"><h4>我的打卡日历</h4>' + calendarHTML(entry) + '</div>' : '') +
        '<div class="ch-detail-sec"><h4>打卡记录 <span>' + checkins.length + '</span></h4>' +
          (checkins.length ? '<div class="ch-log-list">' + checkins.map(d =>
            '<div class="ch-log"><span class="ch-log-dot"></span><b>' + esc(d) + '</b>' + (notes[d] ? '<small>' + esc(notes[d]) + '</small>' : '<small>完成打卡</small>') + '</div>').join('') + '</div>'
            : '<p class="ch-muted">还没有打卡记录，加入后从今天开始吧。</p>') + '</div>' +
      '</div>' +
      '<aside class="ch-modal-side">' +
        '<div class="ch-side-panel">' +
          '<div class="ch-side-prog"><b>' + (prog.joined ? prog.done + '<i>/' + prog.total + ' 天</i>' : '—') + '</b><small>' + (prog.joined ? '完成率 ' + prog.percent + '% · 连续 ' + prog.streak + ' 天' : '尚未加入') + '</small>' +
            '<div class="ch-progress-bar"><i style="width:' + prog.percent + '%"></i></div></div>' +
          (prog.joined ? '<p class="ch-eligible' + (elig.ok ? ' ok' : '') + '">' + (elig.ok ? '✓ ' : 'ℹ ') + esc(elig.hint) + '</p>' : '<p class="ch-eligible">加入后可每日打卡，系统会自动读取你的饮食、运动与饮水记录。</p>') +
          action +
          (prog.joined ? '<button type="button" class="ch-quit" data-leave="' + esc(c.id) + '">退出挑战</button>' : '') +
          (c.topic ? '<button type="button" class="ch-topic-btn" data-topic-go="' + esc(c.board || (c.category === 'food' ? 'food' : 'sport')) + '" data-topic="' + esc(c.topic) + '"># ' + esc(c.topic) + ' · 去社区分享 →</button>' : '') +
        '</div>' +
        '<div class="ch-side-panel"><div class="ch-side-title">🏆 同路人排行' + (myRank ? '<small>你在第 ' + myRank.rank + ' 位</small>' : '') + '</div>' +
          '<div class="ch-rank-list">' + ranks.map(r =>
            '<div class="ch-rank' + (r.isMe ? ' me' : '') + '"><i>' + r.rank + '</i><span class="ch-rank-avatar">' + esc(r.avatar) + '</span>' +
            '<span class="ch-rank-name">' + esc(r.name) + '</span><small>' + r.done + ' 天</small></div>').join('') + '</div>' +
          '<p class="ch-rank-note">排行中的同路人为演示数据，你的进度来自本机真实打卡。</p>' +
        '</div>' +
      '</aside>' +
    '</div>';
  }

  function openDetail(id) {
    const st = L.normalizeState(S().getChallengeState());
    const c = L.getChallenge(L.allChallenges(st), id);
    if (!c) return;
    state.detail = id;
    const el = ensureOverlay();
    el.innerHTML = detailHTML(c, st, todayData());
    el.hidden = false;
    lock();
  }

  function renderDetail() {
    if (!state.detail || state.createdOpen) return;
    openDetail(state.detail);
  }

  function createHTML() {
    return '<div class="ch-modal ch-modal-create" role="dialog" aria-modal="true" aria-label="新建挑战">' +
      '<button type="button" class="ch-close" data-close aria-label="关闭">✕</button>' +
      '<div class="ch-create-body"><p class="eyebrow">自定义挑战</p><h2>给自己定一个小目标</h2>' +
        '<p class="section-desc">创建后会立即加入，支持每日打卡、日历与进度追踪，数据只保存在当前账号。</p>' +
        '<form id="chCreateForm">' +
          '<label>挑战名称<input type="text" id="chNewTitle" maxlength="24" placeholder="例如：每天阅读 15 分钟" required /></label>' +
          '<div class="ch-form-row"><label>分类<select id="chNewCat"><option value="habit">◉ 习惯</option><option value="food">🥗 饮食</option><option value="sport">🏃 运动</option></select></label>' +
            '<label>坚持天数<input type="number" id="chNewDays" min="3" max="60" value="21" required /></label></div>' +
          '<label>每日要求（选填）<input type="text" id="chNewTask" maxlength="60" placeholder="例如：睡前阅读 15 分钟并打卡" /></label>' +
          '<div class="ch-icon-pick"><span>选择图标</span><div>' + ['✦', '🥗', '🏃', '💧', '📖', '🧘'].map((ic, i) =>
            '<button type="button" class="ch-icon-opt' + (i === 0 ? ' active' : '') + '" data-icon="' + ic + '">' + ic + '</button>').join('') + '</div></div>' +
          '<div class="ch-form-foot"><button type="button" class="btn-outline" data-close>取消</button><button type="submit" class="btn-dark">创建并加入</button></div>' +
        '</form></div></div>';
  }

  function openCreate() {
    state.createdOpen = true;
    state.detail = null;
    const el = ensureOverlay();
    el.innerHTML = createHTML();
    el.hidden = false;
    lock();
    const input = $('#chNewTitle');
    if (input && input.focus) input.focus();
  }

  function doJoin(id) {
    if (!S().joinChallenge(id, today())) { A().showToast('加入失败，请重试'); return; }
    A().showToast('✓ 已加入挑战，从今天开始吧');
    render();
    renderDetail();
  }

  function doCheckin(id) {
    const st = L.normalizeState(S().getChallengeState());
    if (!st.joined[id]) S().joinChallenge(id, today());
    const r = S().checkinChallenge(id, today());
    if (!r.ok) { A().showToast(r.msg || '打卡失败'); return; }
    const c = L.getChallenge(L.allChallenges(r.state), id);
    const prog = L.calcProgress(c, r.state.joined[id], today());
    if (prog.completed && S().unlockBadge && S().unlockBadge('challenge-' + id, Date.now())) {
      A().showToast('🎉 挑战完成，已解锁「' + c.badge + '」徽章');
    } else {
      A().showToast('✓ 打卡成功，已连续 ' + prog.streak + ' 天');
    }
    render();
    renderDetail();
  }

  function doLeave(id) {
    if (!global.confirm('确定退出这个挑战吗？已有的打卡记录将被清除。')) return;
    if (!S().leaveChallenge(id)) return;
    A().showToast('已退出挑战');
    closeOverlay();
    render();
  }

  function goCommunityTopic(board, topic) {
    const page = board === 'food' ? 'community' : 'sport-community';
    if (A() && A().goPage) A().goPage(page, true);
    const ui = global.BalanceCommunityForumUI;
    if (ui && ui.focusTag) ui.focusTag(board === 'food' ? 'food' : 'sport', topic);
  }

  function submitCreate(e) {
    e.preventDefault();
    const iconBtn = document.querySelector('.ch-icon-opt.active');
    const res = L.makeCustom({
      title: $('#chNewTitle').value,
      category: $('#chNewCat').value,
      days: $('#chNewDays').value,
      task: $('#chNewTask').value,
      icon: iconBtn ? iconBtn.getAttribute('data-icon') : '✦'
    }, today());
    if (!res.ok) { A().showToast(res.msg); return; }
    if (!S().createChallenge(res.challenge)) { A().showToast('创建失败，请重试'); return; }
    closeOverlay();
    state.category = 'all';
    state.status = 'all';
    state.query = '';
    render();
    A().showToast('✓ 已创建「' + res.challenge.title + '」并自动加入');
    openDetail(res.challenge.id);
  }

  function bind() {
    const root = $('#challengeRoot');
    if (!root || root.dataset.bound) return;
    root.dataset.bound = '1';
    root.addEventListener('click', e => {
      const cat = e.target.closest('[data-cat]');
      if (cat) { state.category = cat.getAttribute('data-cat'); render(); return; }
      const create = e.target.closest('[data-create]');
      if (create) { openCreate(); return; }
      const join = e.target.closest('[data-join]');
      if (join) { e.stopPropagation(); doJoin(join.getAttribute('data-join')); return; }
      const checkin = e.target.closest('[data-checkin]');
      if (checkin) { e.stopPropagation(); doCheckin(checkin.getAttribute('data-checkin')); return; }
      const detail = e.target.closest('[data-detail]');
      if (detail) { openDetail(detail.getAttribute('data-detail')); return; }
    });
    root.addEventListener('change', e => {
      if (e.target.id === 'chStatus') { state.status = e.target.value; render(); }
    });
    root.addEventListener('input', e => {
      if (e.target.id !== 'chSearch') return;
      state.query = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const next = $('#chSearch');
      if (next) { next.focus(); if (next.setSelectionRange) next.setSelectionRange(pos, pos); }
    });
    root.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('.ch-card[data-detail]');
      if (card && e.target === card) { e.preventDefault(); openDetail(card.getAttribute('data-detail')); }
    });

    const overlay = ensureOverlay();
    overlay.addEventListener('click', e => {
      if (e.target === overlay || e.target.closest('[data-close]')) { closeOverlay(); return; }
      const join = e.target.closest('[data-join]');
      if (join) { doJoin(join.getAttribute('data-join')); return; }
      const checkin = e.target.closest('[data-checkin]');
      if (checkin) { doCheckin(checkin.getAttribute('data-checkin')); return; }
      const leave = e.target.closest('[data-leave]');
      if (leave) { doLeave(leave.getAttribute('data-leave')); return; }
      const topic = e.target.closest('[data-topic-go]');
      if (topic) {
        const t = topic.getAttribute('data-topic');
        closeOverlay();
        goCommunityTopic(topic.getAttribute('data-topic-go'), t);
        return;
      }
      const icon = e.target.closest('[data-icon]');
      if (icon) {
        document.querySelectorAll('.ch-icon-opt').forEach(b => b.classList.remove('active'));
        icon.classList.add('active');
      }
    });
    overlay.addEventListener('submit', e => {
      if (e.target.id === 'chCreateForm') submitCreate(e);
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !$('#chOverlay').hidden) closeOverlay();
    });
  }

  function boot() {
    bind();
    const app = A();
    if (!app || app.__challengeBound) { render(); return; }
    app.__challengeBound = true;
    const orig = app.goPage;
    app.goPage = function (id, push) {
      const result = orig.call(this, id, push);
      if (id === 'challenges') {
        state.category = 'all';
        state.status = 'all';
        state.query = '';
        bind();
        render();
      } else if (state.detail || state.createdOpen) closeOverlay();
      return result;
    };
    if ((location.hash || '').slice(1) === 'challenges') render();
  }

  global.BalanceChallengeUI = { render, openDetail, openCreate, closeOverlay, state, todayData, bind };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
