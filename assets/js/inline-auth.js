/**
 * balance · 共享入口页内登录/注册
 * 未登录时在共享链接当前页显示登录视图，不跳转 login.html、不改写地址栏；
 * 成功后原地重载进入主应用，保持 ?sharecode=... 不变。
 */
(function () {
  'use strict';
  if (!document.documentElement.classList.contains('auth-gate')) return;

  const S = window.BalanceStore;
  const B = window.BalanceBackend;
  const form = document.getElementById('loginForm');
  if (!form || !S) return;

  const nameEl = document.getElementById('loginName');
  const passEl = document.getElementById('loginPass');
  const errEl = document.getElementById('loginError');
  const errText = document.getElementById('loginErrorText');
  const titleEl = document.getElementById('loginTitle');
  const subEl = document.getElementById('loginSub');
  const submitEl = document.getElementById('loginSubmit');
  const submitText = document.getElementById('loginSubmitText');
  const toggleEl = document.getElementById('loginToggle');
  const hintEl = document.getElementById('loginHintText');
  const pwdHint = document.getElementById('loginPwdHint');
  const eyeEl = document.getElementById('loginEye');
  const tabLogin = document.getElementById('tabLogin');
  const tabRegister = document.getElementById('tabRegister');
  let mode = 'login';
  let busy = false;

  // 页内登录要求重新认证，旧会话与旧代次响应均不保留
  if (S.currentUser()) S.logout();
  if (B && B.invalidate) B.invalidate();
  else if (B && B.setToken) B.setToken('');
  nameEl.focus();

  function showError(msg) {
    errText.textContent = msg || '';
    errEl.hidden = !msg;
  }
  function setMode(next) {
    if (busy) return;
    mode = next;
    showError('');
    const isReg = mode === 'register';
    titleEl.textContent = isReg ? '创建账号' : '欢迎回来';
    subEl.textContent = isReg ? '注册后自动登录，开始你的健康管理。' : '登录 balance，继续你的健康管理计划。';
    submitText.textContent = isReg ? '注册' : '登录';
    hintEl.textContent = isReg ? '已有账号？' : '还没有账号？';
    toggleEl.textContent = isReg ? '返回登录' : '注册新账号';
    pwdHint.textContent = isReg ? '至少 6 位' : '';
    passEl.setAttribute('autocomplete', isReg ? 'new-password' : 'current-password');
    tabLogin.classList.toggle('active', !isReg);
    tabRegister.classList.toggle('active', isReg);
    nameEl.focus();
  }
  toggleEl.addEventListener('click', function () { setMode(mode === 'login' ? 'register' : 'login'); });
  tabLogin.addEventListener('click', function () { setMode('login'); });
  tabRegister.addEventListener('click', function () { setMode('register'); });
  eyeEl.addEventListener('click', function () {
    const show = passEl.type === 'password';
    passEl.type = show ? 'text' : 'password';
    eyeEl.textContent = show ? '🙈' : '👁';
    eyeEl.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
  });
  nameEl.addEventListener('input', function () { if (!errEl.hidden) showError(''); });
  passEl.addEventListener('input', function () { if (!errEl.hidden) showError(''); });

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    showError('');
    const name = nameEl.value.trim();
    const pass = passEl.value;
    const check = S.checkPassword(pass);
    if (!check.ok) { showError(check.msg); passEl.focus(); return; }
    const nameCheck = S.checkName(name);
    if (!nameCheck.ok) { showError(nameCheck.msg); nameEl.focus(); return; }
    busy = true;
    submitEl.disabled = true;
    submitText.textContent = mode === 'register' ? '注册中…' : '登录中…';
    try {
      let res;
      if (B && B.available()) {
        res = mode === 'register' ? await B.register(name, pass) : await B.login(name, pass);
        if (res.ok && res.user) {
          S.setSession(res.user.name, res.user.role);
          // 认证成功后解除门控，允许随后同步服务端共享数据；主界面仍保持隐藏直至原地重载
          window.BALANCE_AUTH_GATED = false;
          // 以服务端共享数据覆盖本机缓存，避免管理员已删除/下架的发言因本机旧缓存复活
          if (res.user.role !== 'admin') {
            try {
              const st = await B.state();
              if (st && st.ok && !(st.posts && st.posts.length)) await B.syncLocal();
              const fresh = await B.state();
              if (fresh && fresh.ok) B.applyState(fresh);
            } catch (e2) {}
          }
        }
      } else {
        res = mode === 'register' ? S.register(name, pass) : S.login(name, pass);
      }
      if (!res.ok) {
        const code = String(res.code || '');
        let msg = res.msg || '登录失败，请检查账号密码';
        if (code === 'network' || code === 'no_backend' || code.indexOf('http_') === 0) {
          msg = '登录暂不可用，请稍后重试';
        }
        showError(msg);
        return;
      }
      // 管理员进入独立治理台；普通用户留在当前共享链接地址原地重载
      if (S.currentRole() === 'admin') {
        const suffix = (B && B.querySuffix && B.querySuffix()) ? ('?' + B.querySuffix()) : location.search;
        location.replace('admin.html' + suffix);
        return;
      }
      location.reload();
    } catch (err) {
      showError('网络异常，请稍后重试');
    } finally {
      busy = false;
      submitEl.disabled = false;
      submitText.textContent = mode === 'register' ? '注册' : '登录';
    }
  });
})();
