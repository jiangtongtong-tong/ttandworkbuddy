/**
 * 入口会话守卫：点击网址打开时不自动恢复上次登录的账号，必须先登录。
 * 仅在「本次登录成功后的同站跳转」或「当前页面刷新」时保留已登录态。
 */
(function () {
  'use strict';
  try {
    var active = false;
    try { active = sessionStorage.getItem('balance_active') === '1'; } catch (e) {}
    var fromSite = !!document.referrer && document.referrer.indexOf(location.origin) === 0;
    var reloaded = false;
    try {
      var nav = performance.getEntriesByType && performance.getEntriesByType('navigation');
      reloaded = !!(nav && nav[0] && nav[0].type === 'reload');
    } catch (e) {}
    if (!active || (!fromSite && !reloaded)) {
      localStorage.removeItem('balance_session');
      localStorage.removeItem('balance_backend_token');
      try { sessionStorage.removeItem('balance_active'); } catch (e) {}
    }
  } catch (e) {}
})();
