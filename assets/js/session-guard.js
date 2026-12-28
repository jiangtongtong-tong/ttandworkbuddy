/**
 * 入口会话一致性守卫：不自动登录任何账号，也不因外部入口误清已登录会话。
 * 仅清理「有本地会话但缺少后端令牌」的陈旧状态；令牌有效性由服务端 /api/me 校验。
 */
(function () {
  'use strict';
  try {
    var session = localStorage.getItem('balance_session');
    var token = localStorage.getItem('balance_backend_token');
    if (session && !token) {
      // 旧版本地缓存或异常残留：没有服务端令牌，不能视为已登录
      localStorage.removeItem('balance_session');
      try { sessionStorage.removeItem('balance_active'); } catch (e) {}
    } else if (session && token) {
      try { sessionStorage.setItem('balance_active', '1'); } catch (e) {}
    }
  } catch (e) {}
})();
