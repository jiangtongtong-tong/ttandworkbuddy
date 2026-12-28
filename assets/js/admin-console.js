/**
 * balance · 独立管理台（仅管理员可见，不含任何减肥 / 健康管理功能）
 * 模块：工作台总览 / 账号管理 / 言论举报处理 / 货物进度 / 操作日志
 * 与用户端共用同源后端数据：举报、发言、订单、账号状态双向实时连通。
 */
(function (global) {
  'use strict';

  const MODULES = {
    overview: '工作台总览',
    accounts: '账号管理',
    reports: '言论举报处理',
    logistics: '货物进度',
    audit: '操作日志'
  };
  const CARRIERS = ['顺丰速运', '京东物流', '中通快递', '圆通速递', '韵达快递', '邮政EMS'];
  const REPORT_STATUS = {
    pending: '待处理', deleted: '已删除发言', hidden: '已下架发言',
    ignored: '已忽略', author_disabled: '已下架作者账号', resolved: '已核实处置'
  };
  const ORDER_STATUS = { paid: '待发货', shipped: '运输中', completed: '已完成' };
  const AUDIT_ACTIONS = ['全部操作', '发货', '订单完成', '处理举报', '下架发言', '删除发言', '下架账号', '恢复账号', '删除账号', '重置密码'];

  const filters = {
    accountQuery: '', accountStatus: 'all',
    reportTab: 'pending', postQuery: '',
    orderQuery: '', orderStatus: 'all',
    auditAction: '全部操作'
  };
  let data = null;
  let currentModule = 'overview';
  let pollTimer = null;
  let lastSignature = '';
  let lastStats = null;
  let syncAt = '';
  const expandedAccounts = new Set();

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.from((root || document).querySelectorAll(sel)); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function B() { return global.BalanceBackend; }
  function S() { return global.BalanceStore; }
  function fmtTime(v) { return String(v || '').replace('T', ' ').slice(0, 16); }
  function fmtClock(v) {
    if (!v) return '—';
    const d = new Date(v);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString('zh-CN', { hour12: false });
  }
  function toast(msg, type) {
    const wrap = $('#admToastWrap');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'adm-toast' + (type ? ' ' + type : '');
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }
  function tag(text, cls) { return '<span class="adm-tag ' + (cls || '') + '">' + esc(text) + '</span>'; }
  function empty(text) { return '<div class="adm-empty">' + esc(text) + '</div>'; }

  /* ---------- 弹窗 ---------- */
  function closeModal() { const m = $('#admModal'); if (m) { m.hidden = true; m.innerHTML = ''; } }
  function openModal(title, html) {
    const m = $('#admModal');
    m.innerHTML = '<div class="adm-dialog" role="dialog" aria-modal="true">' +
      '<div class="adm-dialog-head"><h3>' + esc(title) + '</h3><button type="button" class="adm-btn ghost sm" data-adm-close>✕</button></div>' +
      html + '</div>';
    m.hidden = false;
    m.onclick = e => { if (e.target === m || e.target.closest('[data-adm-close]')) closeModal(); };
    return m;
  }
  function askNote(title, message, confirmText, onConfirm, requireNote, placeholder) {
    const m = openModal(title,
      '<p>' + message + '</p>' +
      '<label class="adm-field">' + (requireNote ? '处理说明（必填，至少 2 字）' : '备注（选填）') +
        '<input type="text" id="admActionNote" maxlength="200" placeholder="' + esc(placeholder || '填写处理依据或结果') + '" /></label>' +
      '<div class="adm-dialog-actions"><button type="button" class="adm-btn ghost" data-adm-close>取消</button>' +
      '<button type="button" class="adm-btn primary" id="admActionConfirm">' + esc(confirmText) + '</button></div>');
    const input = $('#admActionNote', m);
    if (input) input.focus();
    $('#admActionConfirm', m).addEventListener('click', async () => {
      const note = input ? input.value.trim() : '';
      if (requireNote && note.length < 2) { toast('请填写至少 2 个字处理说明', 'warn'); input.focus(); return; }
      const btn = $('#admActionConfirm', m);
      btn.disabled = true; btn.textContent = '处理中…';
      try { await onConfirm(note); closeModal(); }
      catch (e) { toast((e && e.message) || '操作失败', 'warn'); btn.disabled = false; btn.textContent = confirmText; }
    });
  }

  /* ---------- 鉴权与数据 ---------- */
  async function guard() {
    const S0 = S();
    if (!S0 || !S0.currentUser()) { location.replace('/' + location.search); return false; }
    const me = await B().me();
    if (!me.ok || me.code === 'unauthorized') {
      B().setToken(''); S0.logout();
      location.replace('/' + location.search);
      return false;
    }
    if (!me.user || me.user.role !== 'admin') {
      S0.setSession(me.user.name, 'user');
      location.replace('/' + location.search);
      return false;
    }
    S0.setSession(me.user.name, 'admin');
    $('#admWho').textContent = me.user.name + ' · 管理员';
    return true;
  }
  function updateBadges(st) {
    const s = st || (data && data.stats) || {};
    const map = {
      admBadgeAccounts: s.disabledAccounts || 0,
      admBadgeReports: s.pendingReports || 0,
      admBadgeLogistics: s.pendingShip || 0
    };
    Object.keys(map).forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = map[id] > 0 ? String(map[id]) : '';
      el.hidden = map[id] <= 0;
    });
  }
  function setSyncStatus(ok) {
    const txt = $('#admSyncText');
    const dot = $('.adm-live-dot', $('.adm-sync-status'));
    if (txt) txt.textContent = ok ? ('已同步 ' + (syncAt || fmtClock(new Date().toISOString()))) : '同步失败';
    if (dot) dot.classList.toggle('off', !ok);
  }
  async function loadData(silent) {
    const res = await B().overview();
    if (!res.ok) {
      setSyncStatus(false);
      if (!silent) toast(res.msg || '管理数据加载失败', 'warn');
      return false;
    }
    data = res;
    syncAt = fmtClock(res.serverTime || res.updatedAt || new Date().toISOString());
    lastStats = res.stats || {};
    lastSignature = JSON.stringify(lastStats) + '|' + (res.stats && res.stats.lastEventAt || '');
    updateBadges(res.stats);
    setSyncStatus(true);
    return true;
  }
  async function reloadAndRender() {
    const ok = await loadData(true);
    if (ok) render();
  }
  async function poll() {
    if (!data) return;
    try {
      const r = await B().pulse();
      if (!r.ok || !r.stats) { setSyncStatus(false); return; }
      const sig = JSON.stringify(r.stats) + '|' + (r.lastEventAt || '');
      syncAt = fmtClock(r.updatedAt || new Date().toISOString());
      setSyncStatus(true);
      updateBadges(r.stats);
      if (sig === lastSignature) return;
      const prev = lastStats || {};
      const extraRep = Math.max(0, (r.stats.pendingReports || 0) - (prev.pendingReports || 0));
      const extraOrd = Math.max(0, (r.stats.pendingShip || 0) - (prev.pendingShip || 0));
      lastSignature = sig;
      const active = document.activeElement;
      const editing = active && $('#admContent').contains(active) && /INPUT|TEXTAREA|SELECT/.test(active.tagName);
      if (!editing && $('#admModal').hidden) {
        await loadData(true);
        render();
      } else {
        lastStats = r.stats;
      }
      if (extraRep > 0) toast('收到 ' + extraRep + ' 条新举报，已同步到「言论举报处理」', 'warn');
      if (extraOrd > 0) toast('收到 ' + extraOrd + ' 笔待发货订单，已同步到「货物进度」');
    } catch (e) { setSyncStatus(false); }
  }
  function startPolling() { if (!pollTimer) pollTimer = setInterval(poll, 5000); }

  /* ---------- 数据视图 ---------- */
  function allPosts() {
    return ((data && data.posts) || []).map(p => Object.assign({ board: 'community' }, p));
  }
  function hiddenIds() { return (data && data.hiddenPostIds) || []; }
  function postText(p) { return String(p.text || p.rawText || p.content || ''); }
  function postTitle(p) { return String(p.title || (p.stats && p.stats.title) || postText(p).slice(0, 70) || '社区发言'); }
  function orderGoods(o) { return (o.items || []).map(i => esc(i.name) + ' ×' + (i.qty || 1)).join('、'); }
  function orderProgress(status) {
    const steps = [['paid', '已下单'], ['shipped', '已发货'], ['completed', '已完成']];
    const rank = status === 'completed' ? 3 : status === 'shipped' ? 2 : 1;
    return '<div class="adm-progress">' + steps.map((s, i) =>
      '<span class="' + (i + 1 <= rank ? 'on' : '') + '">' + s[1] + '</span>').join('<i></i>') + '</div>';
  }
  function statusBadge(status) {
    const cls = status === 'completed' ? 'ok' : status === 'shipped' ? 'info' : 'warn';
    return tag(ORDER_STATUS[status] || '待发货', cls);
  }

  /* ---------- 模块一：工作台总览 ---------- */
  function renderOverview() {
    const st = (data && data.stats) || {};
    const activity = (data && data.recentActivity) || [];
    const todos = [
      { module: 'reports', num: st.pendingReports || 0, label: '待处理举报', desc: '用户提交的违规内容需核实处置', cls: 'alert', action: '去处理 →' },
      { module: 'logistics', num: st.pendingShip || 0, label: '待发货订单', desc: '填写承运公司与真实运单号后同步用户物流', cls: 'warn', action: '去发货 →' },
      { module: 'accounts', num: st.disabledAccounts || 0, label: '已下架账号', desc: '被下架账号当前无法登录，可按需恢复', cls: 'ok', action: '查看账号 →' }
    ];
    return '<div class="adm-kpis">' +
        '<div class="adm-kpi"><b>' + (st.accounts || 0) + '</b><span>注册账号</span><small>今日新增 ' + (st.todayRegisters || 0) + '</small></div>' +
        '<div class="adm-kpi"><b>' + (st.posts || 0) + '</b><span>社区发言</span><small>饮食与运动统一社区</small></div>' +
        '<div class="adm-kpi ' + ((st.pendingReports || 0) ? 'alert' : '') + '"><b>' + (st.pendingReports || 0) + '</b><span>待处理举报</span><small>累计 ' + (st.reports || 0) + ' 条 · 今日 ' + (st.todayReports || 0) + '</small></div>' +
        '<div class="adm-kpi ' + ((st.pendingShip || 0) ? 'warn' : '') + '"><b>' + (st.pendingShip || 0) + '</b><span>待发货订单</span><small>运输中 ' + (st.shipped || 0) + ' · 已完成 ' + (st.completed || 0) + '</small></div>' +
      '</div>' +
      '<div class="adm-grid two">' +
        '<section class="adm-card">' +
          '<div class="adm-card-head"><div><span class="adm-kicker">TO DO</span><h2>待办中心</h2></div></div>' +
          '<div class="adm-todo-list">' + todos.map(t =>
            '<div class="adm-todo"><div class="adm-todo-main"><b><span class="adm-todo-num ' + t.cls + '">' + t.num + '</span>' + esc(t.label) + '</b><span>' + esc(t.desc) + '</span></div>' +
            '<button type="button" class="adm-btn ' + (t.num ? 'primary' : 'ghost') + '" data-go="' + t.module + '">' + t.action + '</button></div>').join('') +
          '</div>' +
        '</section>' +
        '<section class="adm-card">' +
          '<div class="adm-card-head"><div><span class="adm-kicker">CONNECTED</span><h2>系统联动状态</h2></div></div>' +
          '<div class="adm-feed">' +
            '<div class="adm-feed-row"><div><b>与健康管理同源</b><p>用户端发帖、举报、下单写入共享后端；本台每 5 秒自动同步，待办角标实时更新。</p></div>' + tag('已连通', 'ok') + '</div>' +
            '<div class="adm-feed-row"><div><b>处置即时生效</b><p>删除/下架发言、发货填单号、处理举报、下架账号会同步到用户端界面与会话校验。</p></div>' + tag('实时生效', 'ok') + '</div>' +
            '<div class="adm-feed-row"><div><b>密码加密与审计</b><p>全站密码 scrypt + 随机盐单向存储，管理员不可查看明文；' + (st.audits || 0) + ' 条操作留痕。</p></div>' + tag('安全基线', 'info') + '</div>' +
          '</div>' +
        '</section>' +
      '</div>' +
      '<section class="adm-card">' +
        '<div class="adm-card-head"><div><span class="adm-kicker">ACTIVITY</span><h2>最新动态</h2></div>' +
          '<button type="button" class="adm-link" data-go="audit">查看全部操作日志 →</button></div>' +
        (activity.length ? '<div class="adm-feed">' + activity.map(a =>
          '<div class="adm-feed-row"><div><b>' + esc(a.title) + '</b><p>' + esc(a.detail || '') + '</p></div>' +
          '<div style="text-align:right;white-space:nowrap">' + tag(a.badge || '', a.type === 'report' ? 'bad' : a.type === 'order' ? 'info' : '') +
          '<div><time>' + esc(fmtTime(a.at)) + '</time></div>' +
          '<button type="button" class="adm-link" data-go="' + esc(a.module) + '">查看 →</button></div></div>').join('') + '</div>'
          : empty('暂无动态。用户提交举报或订单后会显示在这里。')) +
      '</section>';
  }

  /* ---------- 模块二：账号管理 ---------- */
  function renderAccounts() {
    const accounts = (data && data.accounts) || [];
    const posts = allPosts();
    const orders = (data && data.orders) || [];
    const reports = (data && data.reports) || [];
    const me = S() && S().currentUser();
    const q = filters.accountQuery.toLowerCase();
    const list = accounts.filter(a => {
      if (q && String(a.name).toLowerCase().indexOf(q) < 0) return false;
      if (filters.accountStatus === 'disabled' && a.status !== 'disabled') return false;
      if (filters.accountStatus === 'active' && a.status === 'disabled') return false;
      if (filters.accountStatus === 'admin' && a.role !== 'admin') return false;
      return true;
    });
    const rows = list.map(a => {
      const myPosts = posts.filter(p => p.author === a.name);
      const myOrders = orders.filter(o => o.owner_name === a.name ||
        (o.shipping && o.shipping.address && o.shipping.address.receiver === a.name));
      const myReports = reports.filter(r => r.reporter === a.name);
      const spend = myOrders.reduce((s, o) => s + (Number(o.total) || 0), 0);
      const disabled = a.status === 'disabled';
      const isMe = a.name === me;
      return '<div class="adm-row" data-acc="' + esc(a.name) + '">' +
        '<div class="adm-row-main"><b>' + esc(a.name) +
          (a.role === 'admin' ? tag('管理员', 'info') : tag('普通用户', '')) +
          (disabled ? tag('已下架', 'bad') : tag('正常', 'ok')) + '</b>' +
          '<span>注册 ' + esc(fmtTime(a.createdAt) || '—') + ' · 最近登录 ' + esc(fmtTime(a.lastLoginAt) || '未登录') +
          ' · 密码 ' + (a.passwordProtected ? '<span class="adm-mono">scrypt 加密存储（不可查看）</span>' : '—') + '</span>' +
          '<small>发言 ' + myPosts.length + ' 条 · 订单 ' + myOrders.length + ' 笔 · 消费 ¥' + spend.toFixed(0) +
          ' · 提交举报 ' + myReports.length + ' 次</small></div>' +
        '<div class="adm-row-actions">' +
          '<button type="button" class="adm-btn ghost sm" data-acc-detail="' + esc(a.name) + '">查看明细</button>' +
          (isMe ? '' : (disabled
            ? '<button type="button" class="adm-btn ghost sm" data-acc-enable="' + esc(a.name) + '">恢复</button>'
            : '<button type="button" class="adm-btn ghost sm" data-acc-disable="' + esc(a.name) + '">下架</button>')) +
          (isMe ? '' : '<button type="button" class="adm-btn ghost sm" data-acc-reset="' + esc(a.name) + '">重置密码</button>') +
          (isMe ? '' : '<button type="button" class="adm-btn danger sm" data-acc-delete="' + esc(a.name) + '">删除</button>') +
        '</div>' +
        '<div class="adm-detail-panel" data-acc-panel="' + esc(a.name) + '" hidden></div></div>';
    }).join('');

    return '<section class="adm-card">' +
      '<div class="adm-card-head"><div><span class="adm-kicker">ACCOUNTS</span><h2>全部注册账号（' + accounts.length + '）</h2></div>' +
        '<span class="adm-tag ok">scrypt + 随机盐加密</span></div>' +
      '<p class="adm-desc">管理员仅做治理，不查看任何明文密码或哈希；可查看账号的发言、购买物品与举报记录，执行下架、恢复、重置密码或删除。下架与重置密码会使该账号旧会话立即失效。</p>' +
      '<div class="adm-toolbar">' +
        '<input type="search" class="adm-search" id="admAccQuery" placeholder="搜索用户名…" value="' + esc(filters.accountQuery) + '" />' +
        '<div class="adm-chips">' + [['all', '全部'], ['active', '正常'], ['disabled', '已下架'], ['admin', '管理员']].map(x =>
          '<button type="button" class="adm-chip' + (filters.accountStatus === x[0] ? ' on' : '') + '" data-acc-filter="' + x[0] + '">' + x[1] + '</button>').join('') +
        '</div></div>' +
      (rows ? '<div class="adm-list">' + rows + '</div>' : empty('没有符合条件的账号。')) +
      '</section>';
  }

  /* ---------- 模块三：言论举报处理 ---------- */
  function renderReports() {
    const reports = (data && data.reports) || [];
    const pending = reports.filter(r => r.status === 'pending');
    const handled = reports.filter(r => r.status !== 'pending');
    const q = filters.postQuery.toLowerCase();
    const posts = allPosts().filter(p =>
      (!q || (postTitle(p) + ' ' + p.author + ' ' + postText(p)).toLowerCase().indexOf(q) >= 0));

    const pendingRows = pending.map(r =>
      '<div class="adm-row"><div class="adm-row-main"><b>' + esc(r.reason) + ' · ' + esc(r.title) + '</b>' +
        '<span>balance 社区 · 被举报人 ' + esc(r.author || '未知') +
        ' · 举报人 ' + esc(r.reporter) + ' · ' + esc(fmtTime(r.at)) + '</span>' +
        (r.content ? '<p class="adm-quote">「' + esc(String(r.content).slice(0, 400)) + '」</p>' : '') +
        (r.tags && r.tags.length ? '<div class="adm-tags">' + r.tags.map(t => '<em>' + esc(t) + '</em>').join('') + '</div>' : '') +
        '<small>举报说明：' + esc(r.detail || '') +
          (r.evidence ? ' ｜ 证据：' + esc(r.evidence) : '') +
          (r.contact ? ' ｜ 联系方式：' + esc(r.contact) : '') + '</small></div>' +
        '<div class="adm-row-actions">' +
          '<button type="button" class="adm-btn primary sm" data-report-act="delete" data-report-id="' + esc(r.id) + '">删除发言</button>' +
          '<button type="button" class="adm-btn ghost sm" data-report-act="hide" data-report-id="' + esc(r.id) + '">下架发言</button>' +
          '<button type="button" class="adm-btn ghost sm" data-report-act="disable_author" data-report-id="' + esc(r.id) + '">下架作者</button>' +
          '<button type="button" class="adm-btn ghost sm" data-report-act="resolve" data-report-id="' + esc(r.id) + '">已核实</button>' +
          '<button type="button" class="adm-btn ghost sm" data-report-act="ignore" data-report-id="' + esc(r.id) + '">忽略</button>' +
        '</div></div>').join('');

    const handledRows = handled.map(r =>
      '<div class="adm-row"><div class="adm-row-main"><b>' + esc(r.reason) + ' · ' + esc(r.title) + ' ' +
        tag(REPORT_STATUS[r.status] || r.status, r.status === 'pending' ? 'warn' : 'ok') + '</b>' +
        '<span>举报人 ' + esc(r.reporter) + ' · 处理人 ' + esc(r.handler || '—') + ' · ' + esc(fmtTime(r.handledAt)) + '</span>' +
        '<small>' + esc(r.detail || '') + (r.handleNote ? ' ｜ 处理结论：' + esc(r.handleNote) : '') + '</small></div></div>').join('');

    const postRows = posts.map(p =>
      '<div class="adm-row"><div class="adm-row-main"><b>' + esc(postTitle(p)) + '</b>' +
        '<span>' + (p.category === '运动' ? '🏃 运动' : '🥗 饮食') + ' · 作者 ' + esc(p.author || '未知') +
        ' · ' + esc(p.time || fmtTime(p.created_at)) +
        (hiddenIds().indexOf(String(p.id)) >= 0 ? ' ' + tag('已下架', 'bad') : '') + '</span>' +
        '<p class="adm-quote">' + esc(postText(p).slice(0, 280) || '（无文字内容）') + '</p></div>' +
        '<div class="adm-row-actions">' +
          '<button type="button" class="adm-btn ghost sm" data-post-act="hide" data-board="' + esc(p.board) + '" data-post-id="' + esc(p.id) + '">下架</button>' +
          '<button type="button" class="adm-btn danger sm" data-post-act="delete" data-board="' + esc(p.board) + '" data-post-id="' + esc(p.id) + '">删除</button>' +
        '</div></div>').join('');

    return '<section class="adm-card">' +
      '<div class="adm-card-head"><div><span class="adm-kicker">REPORTS</span><h2>待处理举报（' + pending.length + '）</h2></div>' +
        '<button type="button" class="adm-btn ghost sm" data-adm-sync>↻ 立即同步</button></div>' +
      '<p class="adm-desc">用户在社区或举报中心提交的举报会实时出现在下方；处置结论会同步回用户「我的举报记录」。处理需填写说明并写入操作日志。</p>' +
      (pendingRows ? '<div class="adm-list">' + pendingRows + '</div>' : empty('当前没有待处理举报。用户提交后将自动出现在这里。')) +
      '</section>' +
      '<section class="adm-card">' +
      '<div class="adm-card-head"><div><span class="adm-kicker">MODERATION</span><h2>社区发言巡查（' + posts.length + '）</h2></div></div>' +
      '<div class="adm-toolbar">' +
        '<input type="search" class="adm-search" id="admPostQuery" placeholder="搜索标题、作者或正文…" value="' + esc(filters.postQuery) + '" />' +
      '</div>' +
      (postRows ? '<div class="adm-list">' + postRows + '</div>' : empty('暂无社区发言。')) +
      '</section>' +
      (handled.length ? '<section class="adm-card"><div class="adm-card-head"><div><span class="adm-kicker">ARCHIVE</span><h2>已处理举报（' + handled.length + '）</h2></div></div>' +
        '<div class="adm-list">' + handledRows + '</div></section>' : '');
  }

  /* ---------- 模块四：货物进度 ---------- */
  function renderLogistics() {
    const orders = (data && data.orders) || [];
    const pending = orders.filter(o => !o.status || o.status === 'paid');
    const shipped = orders.filter(o => o.status === 'shipped');
    const completed = orders.filter(o => o.status === 'completed');
    const q = filters.orderQuery.toLowerCase();
    const list = orders.filter(o => {
      if (filters.orderStatus !== 'all' && (o.status || 'paid') !== filters.orderStatus) return false;
      if (!q) return true;
      const addr = ((o.shipping || {}).address) || {};
      const t = ((o.shipping || {}).tracking) || {};
      const hay = [o.order_no, o.owner_name, addr.receiver, addr.phone, t.tracking_no, orderGoods(o)].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    const rows = list.map(o => {
      const sh = o.shipping || {};
      const addr = sh.address || {};
      const t = sh.tracking || {};
      const status = o.status || 'paid';
      return '<div class="adm-row"><div class="adm-row-main"><b>' + esc(o.order_no) + ' ' + statusBadge(status) + '</b>' +
        orderProgress(status) +
        '<span>购买人 ' + esc(o.owner_name || addr.receiver || '用户') +
          (addr.receiver ? ' · 收货人 ' + esc(addr.receiver) : '') +
          (addr.phone ? ' · ' + esc(addr.phone) : '') +
          (addr.address ? ' · ' + esc(addr.address) : '') + '</span>' +
        '<small>' + orderGoods(o) + ' · 实付 ¥' + esc(o.total) + ' · 下单 ' + esc(fmtTime(o.created_at)) +
          (t.tracking_no ? ' · ' + esc(t.carrier || '快递') + ' ' + esc(t.tracking_no) : ' · 暂未填写运单号') + '</small>' +
        (Array.isArray(o.timeline) && o.timeline.length
          ? '<small class="adm-mono">进度：' + o.timeline.slice(-3).map(x => esc(fmtTime(x.at)) + ' ' + esc(x.note || x.status)).join(' → ') + '</small>' : '') +
        '</div><div class="adm-row-actions">' +
          '<button type="button" class="adm-btn ' + (status === 'paid' ? 'primary' : 'ghost') + ' sm" data-admin-ship="' + esc(o.order_no) + '">' +
            (status === 'paid' ? '填写单号发货' : (t.tracking_no ? '修改运单号' : '补填运单号')) + '</button>' +
          (status === 'shipped' ? '<button type="button" class="adm-btn ghost sm" data-admin-complete="' + esc(o.order_no) + '">标记已完成</button>' : '') +
        '</div></div>';
    }).join('');

    return '<section class="adm-card">' +
      '<div class="adm-card-head"><div><span class="adm-kicker">LOGISTICS</span><h2>订单物流总览（' + orders.length + '）</h2></div>' +
        '<label class="adm-btn ghost sm">上传单号文件<input type="file" id="admWaybillFile" accept=".txt,.csv,text/plain" hidden /></label></div>' +
      '<p class="adm-desc">与用户端「运动集市」订单实时连通。填写真实承运公司与运单号后，购买者立即看到发货与物流进度；批量文件每行格式「订单号,运单号」或「订单号,承运公司,运单号」。</p>' +
      '<div class="adm-toolbar">' +
        '<input type="search" class="adm-search" id="admOrderQuery" placeholder="搜索订单号、购买人、商品或运单号…" value="' + esc(filters.orderQuery) + '" />' +
        '<div class="adm-chips">' + [
          ['all', '全部 ' + orders.length], ['paid', '待发货 ' + pending.length],
          ['shipped', '运输中 ' + shipped.length], ['completed', '已完成 ' + completed.length]
        ].map(x => '<button type="button" class="adm-chip' + (filters.orderStatus === x[0] ? ' on' : '') + '" data-order-filter="' + x[0] + '">' + x[1] + '</button>').join('') +
        '</div></div>' +
      (rows ? '<div class="adm-list">' + rows + '</div>' : empty('当前筛选条件下没有订单。')) +
      '</section>';
  }

  /* ---------- 模块五：操作日志 ---------- */
  function renderAudit() {
    const logs = (data && data.audit) || [];
    const acts = [AUDIT_ACTIONS[0]].concat(Array.from(new Set(logs.map(a => a.action))));
    const list = logs.filter(a => filters.auditAction === '全部操作' || a.action === filters.auditAction);
    return '<section class="adm-card">' +
      '<div class="adm-card-head"><div><span class="adm-kicker">AUDIT LOG</span><h2>管理员操作日志（' + logs.length + '）</h2></div></div>' +
      '<p class="adm-desc">所有发货、举报处置、发言治理与账号操作均留痕，便于追溯与复核。</p>' +
      '<div class="adm-toolbar"><div class="adm-chips">' + acts.map(act =>
        '<button type="button" class="adm-chip' + (filters.auditAction === act ? ' on' : '') + '" data-audit-act="' + esc(act) + '">' + esc(act) + '</button>').join('') +
        '</div></div>' +
      (list.length ? '<div class="adm-list">' + list.map(a =>
        '<div class="adm-row"><div class="adm-row-main"><b>' + esc(a.action) + ' · ' + esc(a.target) + '</b>' +
        '<span>操作人 ' + esc(a.actor) + ' · ' + esc(fmtTime(a.at)) + '</span>' +
        (a.detail ? '<small>' + esc(a.detail) + '</small>' : '') + '</div></div>').join('') + '</div>'
        : empty('暂无操作记录。')) +
      '</section>';
  }

  /* ---------- 渲染与事件 ---------- */
  function render() {
    const content = $('#admContent');
    if (!content || !data) return;
    $('#admTitle').textContent = MODULES[currentModule];
    $('#admCrumb').textContent = MODULES[currentModule];
    $$('.adm-nav-item').forEach(b => b.classList.toggle('active', b.getAttribute('data-module') === currentModule));
    content.innerHTML = currentModule === 'accounts' ? renderAccounts()
      : currentModule === 'reports' ? renderReports()
      : currentModule === 'logistics' ? renderLogistics()
      : currentModule === 'audit' ? renderAudit()
      : renderOverview();
    bindModuleEvents();
    if (currentModule === 'accounts') {
      expandedAccounts.forEach(name => {
        const panel = $$('[data-acc-panel]', content).find(el => el.getAttribute('data-acc-panel') === name);
        if (panel) renderAccountDetail(name, panel);
      });
    }
  }
  function go(module, prefill) {
    if (!MODULES[module]) return;
    currentModule = module;
    if (prefill) Object.assign(filters, prefill);
    location.hash = module;
    $('#admLayout').classList.remove('menu-open');
    $('#admSideMask').hidden = true;
    render();
    window.scrollTo(0, 0);
  }
  function keepFocus(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.focus();
    try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) {}
  }

  function renderAccountDetail(name, panel) {
    if (!panel) return;
    const posts = allPosts().filter(p => p.author === name);
    const orders = ((data && data.orders) || []).filter(o => o.owner_name === name ||
      (o.shipping && o.shipping.address && o.shipping.address.receiver === name));
    const reps = ((data && data.reports) || []).filter(r => r.reporter === name || r.author === name);
    panel.hidden = false;
    panel.innerHTML =
      '<div class="adm-detail-block"><b>TA 的社区发言（' + posts.length + '）</b>' +
        (posts.length ? '<div class="adm-list">' + posts.map(p =>
          '<div class="adm-row"><div class="adm-row-main"><b>' + esc(postTitle(p)) + '</b>' +
          '<span>' + (p.category === '运动' ? '🏃 运动' : '🥗 饮食') + ' · ' + esc(p.time || fmtTime(p.created_at)) + '</span>' +
          '<p class="adm-quote">' + esc(postText(p).slice(0, 240)) + '</p></div></div>').join('') + '</div>'
          : '<p class="adm-desc">暂无发言</p>') + '</div>' +
      '<div class="adm-detail-block"><b>TA 的购买物品 / 订单（' + orders.length + '）</b>' +
        (orders.length ? '<div class="adm-list">' + orders.map(o =>
          '<div class="adm-row"><div class="adm-row-main"><b>' + esc(o.order_no) + ' · ¥' + esc(o.total) + ' ' + statusBadge(o.status || 'paid') + '</b>' +
          '<span>' + orderGoods(o) + '</span>' +
          '<small>下单 ' + esc(fmtTime(o.created_at)) +
          (((o.shipping || {}).tracking || {}).tracking_no ? ' · ' + esc(o.shipping.tracking.carrier || '') + ' ' + esc(o.shipping.tracking.tracking_no) : ' · 暂未发货') + '</small></div>' +
          '<div class="adm-row-actions"><button type="button" class="adm-btn ghost sm" data-jump-order="' + esc(o.order_no) + '">去处理物流 →</button></div></div>').join('') + '</div>'
          : '<p class="adm-desc">暂无购买记录</p>') + '</div>' +
      '<div class="adm-detail-block"><b>相关举报（' + reps.length + '）</b>' +
        (reps.length ? '<div class="adm-list">' + reps.map(r =>
          '<div class="adm-row"><div class="adm-row-main"><b>' + esc(r.reason) + ' · ' + esc(r.title) + ' ' +
          tag(REPORT_STATUS[r.status] || r.status, r.status === 'pending' ? 'warn' : 'ok') + '</b>' +
          '<small>' + esc(r.detail || '') + '</small></div>' +
          '<div class="adm-row-actions"><button type="button" class="adm-btn ghost sm" data-go="reports">去举报队列 →</button></div></div>').join('') + '</div>'
          : '<p class="adm-desc">暂无相关举报</p>') + '</div>';
    $$('[data-jump-order]', panel).forEach(j => j.addEventListener('click', () => go('logistics', { orderQuery: j.getAttribute('data-jump-order'), orderStatus: 'all' })));
    $$('[data-go]', panel).forEach(j => j.addEventListener('click', () => go(j.getAttribute('data-go'))));
  }

  function bindModuleEvents() {
    const root = $('#admContent');
    $$('[data-go]', root).forEach(b => b.addEventListener('click', () => go(b.getAttribute('data-go'))));
    $$('[data-adm-sync]', root).forEach(b => b.addEventListener('click', () => reloadAndRender().then(() => toast('已与用户端数据同步'))));

    /* 账号管理 */
    const accQ = $('#admAccQuery');
    if (accQ) accQ.addEventListener('input', () => { filters.accountQuery = accQ.value; render(); keepFocus('admAccQuery'); });
    $$('[data-acc-filter]', root).forEach(b => b.addEventListener('click', () => { filters.accountStatus = b.getAttribute('data-acc-filter'); render(); }));
    $$('[data-acc-detail]', root).forEach(b => b.addEventListener('click', () => {
      const name = b.getAttribute('data-acc-detail');
      const panel = $$('[data-acc-panel]', root).find(el => el.getAttribute('data-acc-panel') === name);
      if (!panel) return;
      if (!panel.hidden) { panel.hidden = true; expandedAccounts.delete(name); return; }
      expandedAccounts.add(name);
      renderAccountDetail(name, panel);
    }));
    $$('[data-acc-disable]', root).forEach(b => b.addEventListener('click', () => {
      const name = b.getAttribute('data-acc-disable');
      askNote('下架账号 · ' + esc(name), '下架后该账号立即无法登录，其社区发言与订单数据保留。确定下架？请填写操作依据。',
        '确认下架', async note => {
          const r = await B().adminAccount(name, 'disable', false, note);
          if (!r.ok) throw new Error(r.msg || '操作失败');
          await reloadAndRender(); toast('账号 ' + name + ' 已下架，会话已失效', 'ok');
        }, true);
    }));
    $$('[data-acc-enable]', root).forEach(b => b.addEventListener('click', async () => {
      const name = b.getAttribute('data-acc-enable');
      const r = await B().adminAccount(name, 'enable', false);
      if (!r.ok) { toast(r.msg || '操作失败', 'warn'); return; }
      await reloadAndRender(); toast('账号 ' + name + ' 已恢复', 'ok');
    }));
    $$('[data-acc-reset]', root).forEach(b => b.addEventListener('click', () => {
      const name = b.getAttribute('data-acc-reset');
      const m = openModal('重置密码 · ' + esc(name),
        '<p>为账号 <b>' + esc(name) + '</b> 设置新密码。新密码会以 scrypt + 随机盐单向加密存储，管理员亦无法查看；该账号所有旧会话将立即失效，需用新密码重新登录。</p>' +
        '<label class="adm-field">新密码（至少 6 位）<input type="password" id="admNewPass" minlength="6" maxlength="64" autocomplete="new-password" placeholder="请输入新密码" /></label>' +
        '<label class="adm-field">确认新密码<input type="password" id="admNewPass2" minlength="6" maxlength="64" autocomplete="new-password" placeholder="再次输入新密码" /></label>' +
        '<div class="adm-dialog-actions"><button type="button" class="adm-btn ghost" data-adm-close>取消</button>' +
        '<button type="button" class="adm-btn primary" id="admResetConfirm">确认重置</button></div>');
      $('#admResetConfirm', m).addEventListener('click', async () => {
        const p1 = $('#admNewPass', m).value;
        const p2 = $('#admNewPass2', m).value;
        if (p1.length < 6) { toast('新密码至少 6 位', 'warn'); return; }
        if (p1 !== p2) { toast('两次输入的密码不一致', 'warn'); return; }
        const res = await B().adminResetPassword(name, p1);
        if (!res.ok) { toast(res.msg || '重置失败', 'warn'); return; }
        closeModal(); await reloadAndRender();
        toast('账号 ' + name + ' 密码已加密重置，旧会话已失效', 'ok');
      });
    }));
    $$('[data-acc-delete]', root).forEach(b => b.addEventListener('click', () => {
      const name = b.getAttribute('data-acc-delete');
      const m = openModal('删除账号 · ' + esc(name),
        '<p>删除后该账号及登录会话将永久移除，不可恢复。是否同时删除 TA 发布的社区发言？</p>' +
        '<label class="adm-check"><input type="checkbox" id="admDelPosts" /> 同时删除该账号的社区发言</label>' +
        '<div class="adm-dialog-actions"><button type="button" class="adm-btn ghost" data-adm-close>取消</button>' +
        '<button type="button" class="adm-btn danger" id="admDelConfirm">确认删除账号</button></div>');
      $('#admDelConfirm', m).addEventListener('click', async () => {
        const removePosts = !!$('#admDelPosts', m).checked;
        const r = await B().adminAccount(name, 'delete', removePosts);
        if (!r.ok) { toast(r.msg || '删除失败', 'warn'); return; }
        closeModal(); await reloadAndRender(); toast('账号 ' + name + ' 已删除', 'ok');
      });
    }));

    /* 举报处理 */
    const pq = $('#admPostQuery');
    if (pq) pq.addEventListener('input', () => { filters.postQuery = pq.value; render(); keepFocus('admPostQuery'); });
    $$('[data-report-act]', root).forEach(b => b.addEventListener('click', () => {
      const id = b.getAttribute('data-report-id');
      const act = b.getAttribute('data-report-act');
      const r = ((data && data.reports) || []).find(x => String(x.id) === String(id));
      if (!r) return;
      const labels = {
        delete: '删除该发言', hide: '下架该发言', disable_author: '下架作者账号 ' + (r.author || ''),
        resolve: '标记已核实处置', ignore: '忽略该举报'
      };
      askNote('处理举报 · ' + labels[act],
        '举报原因：' + esc(r.reason) + '；举报人：' + esc(r.reporter) + '<br />说明：' + esc(r.detail || '') +
        '<br />确认「' + esc(labels[act]) + '」？处理结果会同步至用户「我的举报记录」。',
        '确认处理', async note => {
          const res = await B().handleReport(id, act, note);
          if (!res.ok) throw new Error(res.msg || '处理失败');
          await reloadAndRender();
          toast('举报已处理：' + (act === 'delete' ? '发言已彻底删除' : act === 'hide' ? '发言已从用户端下架' : '状态已同步') + '，用户端 10 秒内同步', 'ok');
        }, act !== 'ignore');
    }));
    $$('[data-post-act]', root).forEach(b => b.addEventListener('click', () => {
      const id = b.getAttribute('data-post-id');
      const board = b.getAttribute('data-board');
      const act = b.getAttribute('data-post-act');
      askNote(act === 'hide' ? '下架发言' : '删除发言',
        '确定' + (act === 'hide' ? '下架' : '删除') + '这条社区发言？用户端列表会同步更新。',
        act === 'hide' ? '确认下架' : '确认删除', async note => {
          const r = await B().adminPost(board, id, act, note);
          if (!r.ok) throw new Error(r.msg || '操作失败');
          await reloadAndRender(); toast(act === 'hide' ? '发言已下架' : '发言已删除', 'ok');
        }, false);
    }));

    /* 货物进度 */
    const oq = $('#admOrderQuery');
    if (oq) oq.addEventListener('input', () => { filters.orderQuery = oq.value; render(); keepFocus('admOrderQuery'); });
    $$('[data-order-filter]', root).forEach(b => b.addEventListener('click', () => { filters.orderStatus = b.getAttribute('data-order-filter'); render(); }));
    $$('[data-admin-ship]', root).forEach(b => b.addEventListener('click', () => openShipDialog(b.getAttribute('data-admin-ship'))));
    $$('[data-admin-complete]', root).forEach(b => b.addEventListener('click', () => {
      const no = b.getAttribute('data-admin-complete');
      askNote('订单完成 · ' + esc(no), '确认该订单已签收并完成？用户端订单进度将更新为「已完成」。',
        '确认完成', async note => {
          const r = await B().orderStatus(no, 'completed', note || '物流签收，订单完成');
          if (!r.ok) throw new Error(r.msg || '操作失败');
          await reloadAndRender(); toast('订单 ' + no + ' 已完成', 'ok');
        }, false);
    }));
    const file = $('#admWaybillFile');
    if (file) file.addEventListener('change', e => {
      const f = e.target.files && e.target.files[0];
      if (f) handleWaybillFile(f);
      e.target.value = '';
    });

    /* 操作日志 */
    $$('[data-audit-act]', root).forEach(b => b.addEventListener('click', () => { filters.auditAction = b.getAttribute('data-audit-act'); render(); }));
  }

  function openShipDialog(orderNo) {
    const o = ((data && data.orders) || []).find(x => String(x.order_no) === String(orderNo)) || {};
    const cur = ((o.shipping || {}).tracking) || {};
    const addr = ((o.shipping || {}).address) || {};
    const m = openModal('填写物流单号 · ' + esc(orderNo),
      '<p>购买人：' + esc(o.owner_name || addr.receiver || '用户') +
      (addr.phone ? ' · ' + esc(addr.phone) : '') +
      (addr.address ? '<br />收货地址：' + esc(addr.address) : '') +
      '<br />商品：' + orderGoods(o) + '</p>' +
      '<form id="admShipForm">' +
        '<label class="adm-field">承运公司<select id="admCarrier">' +
          CARRIERS.map(c => '<option value="' + esc(c) + '"' + (cur.carrier === c ? ' selected' : '') + '>' + esc(c) + '</option>').join('') +
        '</select></label>' +
        '<label class="adm-field">真实运单号<input type="text" id="admTrackingNo" maxlength="60" placeholder="请输入快递单号" value="' + esc(cur.tracking_no || '') + '" required /></label>' +
        '<p class="adm-desc">保存后订单进入「运输中」，购买者可在「运动集市 → 我的订单 / 物流」立即看到该单号。</p>' +
        '<div class="adm-dialog-actions"><button type="button" class="adm-btn ghost" data-adm-close>取消</button>' +
        '<button type="submit" class="adm-btn primary">确认发货</button></div>' +
      '</form>');
    $('#admTrackingNo', m).focus();
    $('#admShipForm', m).addEventListener('submit', async e => {
      e.preventDefault();
      const carrier = $('#admCarrier', m).value;
      const no = $('#admTrackingNo', m).value.trim();
      if (!no) { toast('请填写运单号', 'warn'); return; }
      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true; btn.textContent = '保存中…';
      try {
        const r = await B().ship(orderNo, carrier, no);
        if (!r.ok) throw new Error(r.msg || '发货失败');
        closeModal(); await reloadAndRender();
        toast('订单 ' + orderNo + ' 已发货：' + carrier + ' ' + no, 'ok');
      } catch (err) {
        toast(err && err.message || '发货失败', 'warn');
        btn.disabled = false; btn.textContent = '确认发货';
      }
    });
  }
  function parseWaybillFile(text) {
    const rows = [];
    String(text || '').split(/[\r\n]+/).forEach(raw => {
      const line = raw.trim();
      if (!line || line.indexOf('#') === 0) return;
      const parts = line.split(/[,，\t]+/).map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) return;
      if (parts.length >= 3) rows.push({ orderNo: parts[0], carrier: parts[1], trackingNo: parts[2] });
      else rows.push({ orderNo: parts[0], carrier: '', trackingNo: parts[1] });
    });
    return rows;
  }
  async function handleWaybillFile(file) {
    let text = '';
    try { text = await file.text(); } catch (e) { toast('读取单号文件失败', 'warn'); return; }
    const rows = parseWaybillFile(text);
    if (!rows.length) { toast('未解析到有效单号，请按「订单号,运单号」每行一条填写', 'warn'); return; }
    let ok = 0; const fails = [];
    for (const r of rows) {
      const res = await B().ship(r.orderNo, r.carrier || CARRIERS[0], r.trackingNo);
      if (res.ok) ok++; else fails.push(r.orderNo + '（' + (res.msg || '失败') + '）');
    }
    await reloadAndRender();
    toast('批量发货完成：成功 ' + ok + ' 单' + (fails.length ? '，失败 ' + fails.length + ' 单：' + fails.slice(0, 3).join('、') : ''), ok ? 'ok' : 'warn');
  }

  /* ---------- 启动 ---------- */
  async function init() {
    document.addEventListener('click', e => {
      const item = e.target.closest('.adm-nav-item[data-module]');
      if (item) { go(item.getAttribute('data-module')); return; }
      const logo = e.target.closest('.adm-logo[data-module]');
      if (logo) { e.preventDefault(); go(logo.getAttribute('data-module')); }
    });
    $('#admMenuBtn').addEventListener('click', () => {
      $('#admLayout').classList.toggle('menu-open');
      $('#admSideMask').hidden = !$('#admLayout').classList.contains('menu-open');
    });
    $('#admSideMask').addEventListener('click', () => {
      $('#admLayout').classList.remove('menu-open');
      $('#admSideMask').hidden = true;
    });
    $('#admSyncBtn').addEventListener('click', async () => {
      const btn = $('#admSyncBtn');
      btn.disabled = true; btn.textContent = '同步中…';
      try { await reloadAndRender(); toast('已与用户端数据同步', 'ok'); }
      finally { btn.disabled = false; btn.textContent = '↻ 立即同步'; }
    });
    $('#admLogoutBtn').addEventListener('click', async () => {
      try { await B().logout(); } catch (e) {}
      S().logout();
      location.replace('/' + location.search);
    });
    const hashMod = (location.hash || '').slice(1);
    if (MODULES[hashMod]) currentModule = hashMod;
    if (!(await guard())) return;
    const ok = await loadData(true);
    if (!ok) {
      $('#admContent').innerHTML = '<div class="adm-loading">管理数据加载失败，请点击右上角「立即同步」或刷新页面重试。</div>';
      startPolling();
      return;
    }
    render();
    startPolling();
  }

  global.BalanceAdminConsole = { init, go, reloadAndRender, parseWaybillFile, MODULES };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
