/**
 * balance · 用户端举报客户端（不含任何管理后台逻辑）
 * 负责社区举报跳转、举报提交、本机隐藏发言读取与「我的举报」入口。
 * 管理员界面独立在 admin.html / admin-console.js，用户端与管理端职责完全分离。
 */
(function (global) {
  'use strict';

  const REPORTS_KEY = 'balance_reports';
  const HIDDEN_KEY = 'balance_hidden_posts';
  const REASONS = ['垃圾广告 / 引流', '不友善 / 人身攻击', '虚假健康信息', '隐私或侵权', '违禁或违法内容', '其他违规'];
  const REPORT_STATUS = {
    pending: '待处理', deleted: '已删除发言', hidden: '已下架发言',
    ignored: '已忽略', author_disabled: '已下架作者账号', resolved: '已核实处置'
  };

  function read(key, fallback) {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; }
    catch (e) { return fallback; }
  }
  function write(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; }
    catch (e) { return false; }
  }
  function backend() { return global.BalanceBackend; }
  function store() { return global.BalanceStore; }
  function app() { return global.BalanceApp; }
  function toast(msg, type) { const a = app(); if (a && a.showToast) a.showToast(msg, type || ''); }
  function hasBackend() { const B = backend(); return !!(B && B.available() && B.token()); }

  function getReports() {
    const list = read(REPORTS_KEY, []);
    return Array.isArray(list) ? list : [];
  }
  function saveReports(list) { write(REPORTS_KEY, list.slice(0, 300)); return list; }
  function getHiddenIds() { const list = read(HIDDEN_KEY, []); return Array.isArray(list) ? list : []; }
  function isHidden(id) { return getHiddenIds().indexOf(String(id)) >= 0; }

  function openReportDialog(info) {
    const S = store();
    if (!S || !S.currentUser()) { toast('请先登录后再举报', 'warn'); return; }
    if (S.isAdmin && S.isAdmin()) { toast('管理员请直接在管理后台处理违规内容', 'warn'); return; }
    const params = new URLSearchParams(location.search);
    const src = info || {};
    ['board', 'postId', 'rawId', 'title', 'content', 'author'].forEach(k => {
      if (src[k] != null && String(src[k])) params.set(k, String(src[k]));
    });
    if (src.offline) params.set('offline', '1');
    location.href = 'report.html?' + params.toString();
  }
  function openMyReports() {
    location.href = 'report.html' + location.search + '#my-reports';
  }

  /** 由 report.html 调用；有后端时写入共享数据库，管理员台实时可见 */
  async function addReport(info) {
    const S = store();
    const reporter = (S && S.currentUser()) || '';
    const reason = String((info && info.reason) || '').trim();
    const detail = String((info && info.detail) || '').trim();
    if (!reason) return { ok: false, msg: '请选择举报原因' };
    if (detail.length < 10) return { ok: false, msg: '请填写至少 10 个字的具体说明，便于管理员核实' };
    if (info && info.confirm !== true) return { ok: false, msg: '请阅读并勾选举报承诺' };
    const base = {
      board: 'community',
      postId: String(info.postId || ''),
      rawId: String(info.rawId || info.postId || ''),
      offline: !!info.offline,
      title: String(info.title || '社区发言').slice(0, 120),
      content: String(info.content || '').slice(0, 600),
      author: String(info.author || '').slice(0, 40),
      reason,
      tags: Array.isArray(info.tags) ? info.tags.slice(0, 8) : [],
      detail: detail.slice(0, 500),
      evidence: String(info.evidence || '').slice(0, 300),
      contact: String(info.contact || '').slice(0, 80),
      confirm: true
    };
    if (hasBackend()) {
      const r = await backend().addReport(base);
      if (r.ok) {
        // 同步本人举报列表，便于「我的举报记录」即时展示
        try {
          const mine = await backend().myReports();
          if (mine && mine.ok && Array.isArray(mine.reports)) saveReports(mine.reports);
        } catch (e) {}
      }
      return r;
    }
    const reports = getReports();
    const dup = reports.some(r => r.status === 'pending' && r.reporter === reporter
      && String(r.postId) === String(base.postId) && r.reason === reason);
    if (dup) return { ok: false, msg: '你已举报过这篇内容，管理员正在处理' };
    const at = new Date().toISOString();
    const row = Object.assign({}, base, {
      id: 'r' + Date.now() + Math.random().toString(36).slice(2, 7),
      reporter: reporter || '未登录用户', at, status: 'pending',
      history: [{ status: 'pending', at, note: '用户提交举报' }]
    });
    reports.unshift(row);
    saveReports(reports);
    return { ok: true, msg: '举报已提交', report: row };
  }

  global.BalanceReportClient = {
    REASONS, REPORT_STATUS, REPORTS_KEY, HIDDEN_KEY,
    getReports, getHiddenIds, isHidden,
    openReportDialog, openMyReports, addReport
  };
})(window);
