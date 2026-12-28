/**
 * balance · 后端 API 客户端
 * 统一走同源 /api/*，服务端持久化账号、帖子、订单、举报，并强制校验管理员权限。
 */
(function (global) {
  'use strict';
  const TOKEN_KEY = 'balance_backend_token';
  // 清除旧版本遗留的分享码缓存，防止不同入口凭证冲突引发网关 403/404
  try { localStorage.removeItem('balance_share_query'); } catch (e) {}

  /** 令牌三处冗余：localStorage / sessionStorage / Cookie，兼容受限 WebView 与存储被清场景 */
  function readCookie(name) {
    try {
      const pairs = String(document.cookie || '').split(';');
      for (let i = 0; i < pairs.length; i++) {
        const kv = pairs[i].trim();
        const eq = kv.indexOf('=');
        if (eq > 0 && kv.slice(0, eq) === name) return decodeURIComponent(kv.slice(eq + 1));
      }
    } catch (e) {}
    return '';
  }
  // 登录会话代次：页面离开/登出后，晚到的旧登录响应不得覆盖新会话令牌
  let authEpoch = 0;
  function invalidate() { authEpoch++; setToken(''); }
  function writeCookie(name, val) {
    try {
      const secure = location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = name + '=' + encodeURIComponent(val || '') + '; Path=/; Max-Age=' + (val ? 604800 : 0) + '; SameSite=Lax' + secure;
    } catch (e) {}
  }
  function setToken(t) {
    try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch (e) {}
    try { if (t) sessionStorage.setItem(TOKEN_KEY, t); else sessionStorage.removeItem(TOKEN_KEY); } catch (e) {}
    writeCookie(TOKEN_KEY, t || '');
  }
  function token() {
    let t = '';
    try { t = localStorage.getItem(TOKEN_KEY) || ''; } catch (e) {}
    if (!t) { try { t = sessionStorage.getItem(TOKEN_KEY) || ''; } catch (e) {} }
    if (!t) t = readCookie(TOKEN_KEY);
    if (t) setToken(t);
    return t;
  }
  /** 只读当前入口页的分享码，绝不缓存或改写地址栏：不同入口的凭证可能不同，旧缓存会导致网关拒绝 */
  function shareParams() {
    const out = {};
    try {
      const p = new URLSearchParams(location.search);
      ['sharecode', 'sitecode'].forEach(k => { const v = p.get(k); if (v) out[k] = v; });
    } catch (e) {}
    return out;
  }
  function querySuffix() {
    const q = shareParams();
    const parts = Object.keys(q).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(q[k]));
    return parts.length ? (parts.join('&')) : '';
  }
  function apiURL(path) {
    const suffix = querySuffix();
    if (!suffix) return '/api' + path;
    return '/api' + path + (path.indexOf('?') >= 0 ? '&' : '?') + suffix;
  }
  function withShare(url) {
    const suffix = querySuffix();
    if (!suffix) return url;
    const i = String(url || '').indexOf('?');
    return String(url) + (i >= 0 ? '&' : '?') + suffix;
  }
  function available() {
    return (location.protocol === 'http:' || location.protocol === 'https:');
  }
  /**
   * 构造自适应候选请求，兼容平台直连、Cookie 授权与分享码代理三种入口。
   * 只读当前页凭证，绝不缓存旧分享码或改写地址栏；顺序按当前入口是否带分享码动态决定。
   */
  function buildCandidates(path, opts, t) {
    const body = opts.body == null ? undefined : JSON.stringify(opts.body);
    const suffix = querySuffix();
    const withQ = suffix ? ((path.indexOf('?') >= 0 ? '&' : '?') + suffix) : '';
    const jsonHeaders = { 'Content-Type': 'application/json' };
    // 使用应用自定义令牌头，避免与线上分享码代理占用的 Authorization 头冲突
    if (t) jsonHeaders['x-balance-token'] = t;
    const plainHeaders = {};
    // 公开接口降级时去掉自定义头与 JSON 类型，成为不触发预检的「简单请求」
    if (t && !/^\/(login|register|logout|health)$/.test(path)) plainHeaders['x-balance-token'] = t;
    const list = [];
    const push = (url, headers, label) => {
      if (!list.some(x => x.url === url && x.label.split('+')[1] === label.split('+')[1])) {
        list.push({ url, headers, body, credentials: 'same-origin', label });
      }
    };
    if (withQ) {
      // 当次入口自带分享码：优先使用当次凭证，避免无码请求被网关拒绝
      push('/api' + path + withQ, jsonHeaders, 'share+json');
      push('/api' + path + withQ, plainHeaders, 'share+simple');
      push('/api' + path, jsonHeaders, 'cookie+json');
    } else {
      // 平台预览 / 应用卡入口：先让平台自行注入凭证（Cookie），再尝试简单请求
      push('/api' + path, jsonHeaders, 'cookie+json');
      push('/api' + path, plainHeaders, 'cookie+simple');
      // 若同站跳转链 referrer 带有分享码，仅作当次兜底，不落盘缓存
      try {
        const ref = document.referrer ? new URL(document.referrer) : null;
        const rsc = ref && ref.searchParams.get('sharecode');
        if (rsc) push('/api' + path + (path.indexOf('?') >= 0 ? '&' : '?') + 'sharecode=' + encodeURIComponent(rsc), jsonHeaders, 'referrer+json');
      } catch (e) {}
    }
    if (!list.length) list.push({ url: '/api' + path, headers: jsonHeaders, body, credentials: 'same-origin', label: 'direct+json' });
    return list;
  }
  /** 登录/注册的最终兜底：表单编码简单请求，彻底避开预检与自定义头限制 */
  function xhrFormFallback(path, opts) {
    if (typeof XMLHttpRequest === 'undefined' || typeof URLSearchParams === 'undefined') return Promise.resolve(null);
    const suffix = querySuffix();
    const url = '/api' + path + (suffix ? ((path.indexOf('?') >= 0 ? '&' : '?') + suffix) : '');
    const params = new URLSearchParams();
    if (opts.body && typeof opts.body === 'object') {
      Object.keys(opts.body).forEach(k => params.append(k, String(opts.body[k] == null ? '' : opts.body[k])));
    }
    return new Promise(resolve => {
      try {
        const xhr = new XMLHttpRequest();
        xhr.open(opts.method || 'POST', url, true);
        xhr.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded;charset=UTF-8');
        xhr.onload = () => {
          try { resolve({ status: xhr.status, data: JSON.parse(xhr.responseText) }); }
          catch (e) { resolve(null); }
        };
        xhr.onerror = () => resolve(null);
        xhr.ontimeout = () => resolve(null);
        xhr.send(params.toString());
      } catch (e) { resolve(null); }
    });
  }
  async function api(path, options) {
    if (!available()) return { ok: false, code: 'no_backend', msg: '后端服务不可用' };
    // 页内登录门控期间不发起业务请求，避免未登录产生无谓 401；认证与健康检查不受影响
    if (global.BALANCE_AUTH_GATED && !/^\/(login|register|health)$/.test(path)) {
      return { ok: false, code: 'unauthorized', msg: '请先登录' };
    }
    const opts = Object.assign({ method: 'GET', body: null }, options || {});
    const candidates = buildCandidates(path, opts, token());
    let last = null, sawUnauthorized = false, onlyAuthOrNetwork = true;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      let res;
      try {
        res = await fetch(c.url, {
          method: opts.method,
          headers: c.headers,
          body: c.body,
          credentials: c.credentials
        });
      } catch (e) {
        last = { ok: false, code: 'network', msg: '无法连接后端服务，请检查网络后重试', mode: c.label, url: c.url };
        continue;
      }
      let data;
      try {
        data = await res.json();
      } catch (e) {
        // 网关 403/404/405/5xx 常返回 HTML；任何异常状态都继续尝试下一种连接方式
        onlyAuthOrNetwork = false;
        last = {
          ok: false,
          code: 'http_' + res.status,
          msg: res.status === 403
            ? '访问凭证已失效，请从完整分享链接重新打开页面'
            : '后端暂时不可用（' + res.status + '），请稍后重试',
          mode: c.label,
          url: c.url
        };
        continue;
      }
      // 401 不再立即中断：先尝试其余候选，避免单个入口的代理误判把有效令牌清掉
      if (res.status === 401 && data && data.code === 'unauthorized') {
        sawUnauthorized = true;
        last = Object.assign({ ok: false, code: 'unauthorized', mode: c.label, url: c.url }, data);
        continue;
      }
      // 业务响应（含 JSON 格式的错误码）直接交给调用方处理，不再降级重试
      if (res.status >= 200 && res.status < 300) {
        return data && typeof data === 'object' ? data : { ok: false, msg: '服务返回异常' };
      }
      onlyAuthOrNetwork = false;
      last = Object.assign({ ok: false, code: 'http_' + res.status, mode: c.label, url: c.url },
        typeof data === 'object' ? data : { msg: '后端暂时不可用（' + res.status + '）' });
      if (res.status === 405 || res.status === 404 || res.status === 403 || res.status >= 500) continue;
      return last;
    }
    // 登录/注册最后一道兜底：若所有 fetch 候选均被网关或预检拦截，改用表单编码简单请求
    if ((path === '/login' || path === '/register') && (!last || last.code !== 'unauthorized')) {
      const fb = await xhrFormFallback(path, opts);
      if (fb && fb.status >= 200 && fb.status < 300 && fb.data && typeof fb.data === 'object') return fb.data;
    }
    // 仅当所有候选都确认未授权（且无网关/服务异常）时，才清理本地令牌
    if (sawUnauthorized && onlyAuthOrNetwork) setToken('');
    if (!last) last = { ok: false, code: 'network', msg: '无法连接后端服务，请稍后重试' };
    if (last.code === 'network' || String(last.code || '').indexOf('http_') === 0) {
      try {
        localStorage.setItem('balance_last_api_error', JSON.stringify({
          path, code: last.code, mode: last.mode, url: last.url, tried: candidates.length, at: Date.now()
        }));
      } catch (e) {}
    }
    return last;
  }
  const post = (path, body) => api(path, { method: 'POST', body: body || {} });

  function readLocal(key, fallback) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
  }
  function writeLocal(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }

  async function syncLocal() {
    const legacy = readLocal('balance_sport_posts', []);
    let posts = readLocal('balance_posts', []);
    // 全新环境首次登录：先以统一社区的示例动态初始化，再与服务端共享
    if ((!Array.isArray(posts) || !posts.length) && global.BalanceData && global.BalanceData.SEED_POSTS) {
      posts = global.BalanceData.SEED_POSTS.map(p => Object.assign({}, p, {
        comments: (p.comments || []).map(c => Object.assign({}, c)), liked: false
      }));
      writeLocal('balance_posts', posts);
    }
    if (Array.isArray(legacy) && legacy.length) {
      legacy.forEach(p => {
        if (p && !posts.some(x => String(x.id) === String(p.id))) {
          posts.push(Object.assign({}, p, { category: '运动', board: 'community' }));
        }
      });
      writeLocal('balance_posts', posts);
      try { localStorage.removeItem('balance_sport_posts'); } catch (e) {}
    }
    return post('/sync', {
      posts,
      orders: readLocal('balance_market_orders', []),
      reports: readLocal('balance_reports', [])
    });
  }

  /** 用服务端共享数据刷新本机展示层；空数组同样覆盖，保证管理员删除/下架能同步到用户端 */
  function applyState(st) {
    if (!st || !st.ok) return;
    if (Array.isArray(st.posts)) writeLocal('balance_posts', st.posts);
    try { localStorage.removeItem('balance_sport_posts'); } catch (e) {}
    if (Array.isArray(st.hiddenPostIds)) writeLocal('balance_hidden_posts', st.hiddenPostIds);
    if (Array.isArray(st.deletedPostIds)) writeLocal('balance_deleted_posts', st.deletedPostIds);
    if (Array.isArray(st.orders)) writeLocal('balance_market_orders', st.orders);
    if (Array.isArray(st.reports)) writeLocal('balance_reports', st.reports);
  }

  /** 读取管理员下架 / 删除的发言 ID（同时兼容 offline- 前缀与原始 ID） */
  function removedIds() {
    return (readLocal('balance_hidden_posts', []) || [])
      .concat(readLocal('balance_deleted_posts', []) || [])
      .map(x => String(x));
  }

  async function boot() {
    if (!available() || !token()) return { ok: false, skipped: true };
    let st = await api('/state');
    if (!st.ok) {
      if (st.code === 'unauthorized') setToken('');
      return st;
    }
    const emptyServer = !(st.posts && st.posts.length);
    if (emptyServer) {
      await syncLocal();
      st = await api('/state');
    }
    applyState(st);
    return st;
  }

  /** 本地写操作后异步回写到后端，失败不阻塞界面 */
  function push(path, body) {
    if (!available() || !token()) return Promise.resolve({ ok: false, skipped: true });
    return post(path, body);
  }

  global.BalanceBackend = {
    token, setToken, available, api, apiURL, withShare, querySuffix, post, boot, syncLocal, applyState, removedIds, push,
    health: () => api('/health'),
    invalidate,
    login: async (name, pass) => {
      const epoch = authEpoch;
      const r = await post('/login', { name, pass });
      if (epoch !== authEpoch) return { ok: false, code: 'stale', msg: '登录请求已过期，请重试' };
      if (r.ok && r.token) setToken(r.token);
      return r;
    },
    register: async (name, pass) => {
      const epoch = authEpoch;
      const r = await post('/register', { name, pass });
      if (epoch !== authEpoch) return { ok: false, code: 'stale', msg: '注册请求已过期，请重试' };
      if (r.ok && r.token) setToken(r.token);
      return r;
    },
    logout: async () => {
      const epoch = authEpoch;
      const r = await post('/logout');
      if (epoch === authEpoch) invalidate();
      return r;
    },
    me: () => api('/me'),
    state: () => api('/state'),
    myReports: () => api('/reports/mine'),
    syncPosts: (board, action, postObj) => push('/posts', { board, action, post: postObj, postId: postObj && postObj.id }),
    syncPostAction: (board, action, postId) => push('/posts', { board, action, postId }),
    syncOrder: (action, order) => push('/orders', { action, order }),
    syncReports: (reports) => push('/sync', { reports: reports || readLocal('balance_reports', []) }),
    addReport: (info) => post('/reports', info),
    /* 管理员接口（服务端强制校验角色） */
    overview: () => api('/admin/overview'),
    pulse: () => api('/admin/pulse'),
    ship: (orderNo, carrier, trackingNo) => post('/admin/ship', { orderNo, carrier, trackingNo }),
    orderStatus: (orderNo, status, note) => post('/admin/order', { orderNo, status, note }),
    handleReport: (reportId, action, note) => post('/admin/report', { reportId, action, note }),
    adminPost: (board, postId, action, note) => post('/admin/post', { board, postId, action, note }),
    adminAccount: (name, action, removePosts, note) => post('/admin/account', { name, action, removePosts: !!removePosts, note }),
    adminResetPassword: (name, pass) => post('/admin/account', { name, action: 'reset_password', pass })
  };
})(window);
