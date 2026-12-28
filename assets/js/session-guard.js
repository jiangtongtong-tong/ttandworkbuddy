/**
 * 入口会话一致性守卫：不自动登录任何账号，也不因外部入口误清已登录会话。
 * 1) 令牌从 localStorage / sessionStorage / Cookie 任一处恢复并回填；
 * 2) 仅清理「有本地会话但三处令牌均缺失」的陈旧状态；
 * 3) 当前页缺少分享码而同站 referrer 带有分享码时，补一次分享码，防止站内跳转丢码触发网关 403。
 */
(function () {
  'use strict';
  try {
    var TOKEN_KEY = 'balance_backend_token';
    function cookieToken() {
      var pairs = String(document.cookie || '').split(';');
      for (var i = 0; i < pairs.length; i++) {
        var kv = pairs[i].trim();
        var eq = kv.indexOf('=');
        if (eq > 0 && kv.slice(0, eq) === TOKEN_KEY) return decodeURIComponent(kv.slice(eq + 1));
      }
      return '';
    }
    var token = '';
    try { token = localStorage.getItem(TOKEN_KEY) || ''; } catch (e) {}
    if (!token) { try { token = sessionStorage.getItem(TOKEN_KEY) || ''; } catch (e) {} }
    if (!token) token = cookieToken();

    var session = null;
    try { session = localStorage.getItem('balance_session'); } catch (e) {}
    if (session && !token) {
      // 旧版本地缓存或异常残留：没有服务端令牌，不能视为已登录
      try { localStorage.removeItem('balance_session'); } catch (e) {}
      try { sessionStorage.removeItem('balance_active'); } catch (e) {}
    } else if (session && token) {
      try { localStorage.setItem(TOKEN_KEY, token); } catch (e) {}
      try { sessionStorage.setItem(TOKEN_KEY, token); sessionStorage.setItem('balance_active', '1'); } catch (e) {}
    }

    var q = new URLSearchParams(location.search || '');
    if (!q.get('sharecode') && !q.get('sitecode') && document.referrer) {
      var ref = new URL(document.referrer);
      if (ref.origin === location.origin) {
        var sc = ref.searchParams.get('sharecode');
        var key = 'sharecode';
        if (!sc) { sc = ref.searchParams.get('sitecode'); key = 'sitecode'; }
        var lastFix = 0;
        try { lastFix = Number(sessionStorage.getItem('balance_share_fix_at') || 0); } catch (e) {}
        if (sc && Date.now() - lastFix > 5000) {
          try { sessionStorage.setItem('balance_share_fix_at', String(Date.now())); } catch (e) {}
          q.set(key, sc);
          location.replace(location.pathname + '?' + q.toString() + (location.hash || ''));
        }
      }
    }
  } catch (e) {}
})();
