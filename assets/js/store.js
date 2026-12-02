/**
 * balance · 本地存储 + 用户体系
 * 使用 localStorage 持久化。本地版为演示用的账号系统（密码仅做前端哈希，不作为真实安全凭据）。
 */
(function (global) {
  'use strict';

  const KEY = {
    USERS: 'balance_users',
    SESSION: 'balance_session',
    PLAN: 'balance_plan',
    MENU: 'balance_menu',
    MENU_VERSION: 'balance_menu_version',
    EXERCISE: 'balance_exercise',
    POSTS: 'balance_posts',
    SPORT_POSTS: 'balance_sport_posts',
    LOG: 'balance_log',
    FOODLOG: 'balance_foodlog',
    WEIGHT: 'balance_weight',
    WEIGHT_GOAL: 'balance_weight_goal',
    KCAL_GOAL: 'balance_kcal_goal'
  };

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }
  function remove(key) { try { localStorage.removeItem(key); } catch (e) {} }

  /** 本地日期/时间：避免用 toISOString() 的 UTC 日期导致中国用户在早上看到“昨天” */
  function localDate(d) {
    d = d || new Date();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }
  function localTime(d) {
    d = d || new Date();
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  // 简单字符串哈希（仅用于本地演示，非安全凭据）
  function hash(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) { h = (h << 5) - h + str.charCodeAt(i); h |= 0; }
    return 'h' + Math.abs(h).toString(36);
  }

  // 密码长度要求：必须大于 6 位（至少 7 位）
  const MIN_PASSWORD_LEN = 7;
  function checkPassword(password) {
    if (typeof password !== 'string' || password.length <= 6) {
      return { ok: false, msg: '密码必须大于 6 位（至少 7 位）' };
    }
    return { ok: true };
  }

  const Store = {
    // ---- 用户 ----
    getUsers() { return read(KEY.USERS, {}); },
    minPasswordLength: MIN_PASSWORD_LEN,
    checkPassword: checkPassword,
    register(name, password) {
      const pwdCheck = checkPassword(password);
      if (!pwdCheck.ok) return pwdCheck;
      const users = this.getUsers();
      if (users[name]) return { ok: false, msg: '该用户名已存在' };
      users[name] = { name, pass: hash(password), createdAt: Date.now() };
      write(KEY.USERS, users);
      this.setSession(name);
      return { ok: true, user: { name } };
    },
    login(name, password) {
      const pwdCheck = checkPassword(password);
      if (!pwdCheck.ok) return pwdCheck;
      const users = this.getUsers();
      if (!users[name]) return { ok: false, msg: '用户不存在' };
      if (users[name].pass !== hash(password)) return { ok: false, msg: '密码错误' };
      this.setSession(name);
      return { ok: true, user: { name } };
    },
    setSession(name) { write(KEY.SESSION, { name, at: Date.now() }); },
    logout() { remove(KEY.SESSION); },
    currentUser() { const s = read(KEY.SESSION, null); return s ? s.name : null; },
    requireAuth() {
      const u = this.currentUser();
      if (!u) { global.BalanceApp && global.BalanceApp.showToast('请先登录', 'warn'); global.BalanceApp && global.BalanceApp.openAuth(); return false; }
      return true;
    },

    // ---- 分用户数据 ----
    _userKey(base) { return base + '::' + (this.currentUser() || 'guest'); },
    savePlan(plan) { return write(this._userKey(KEY.PLAN), plan); },
    getPlan() { return read(this._userKey(KEY.PLAN), null); },
    saveMenu(menu, version) {
      const ok = write(this._userKey(KEY.MENU), menu);
      if (version != null) write(this._userKey(KEY.MENU_VERSION), version);
      return ok;
    },
    getMenu() { return read(this._userKey(KEY.MENU), null); },
    getMenuVersion() { return read(this._userKey(KEY.MENU_VERSION), 0); },
    saveExercise(ex) { return write(this._userKey(KEY.EXERCISE), ex); },
    getExercise() { return read(this._userKey(KEY.EXERCISE), null); },

    // ---- 饮食社区（全局共享，本地版）----
    getPosts() {
      let posts = read(KEY.POSTS, null);
      if (!posts) {
        posts = (global.BalanceData.SEED_POSTS || []).map(p => ({ ...p }));
        write(KEY.POSTS, posts);
      }
      return posts;
    },
    addPost(post) {
      const posts = this.getPosts();
      posts.unshift(post);
      write(KEY.POSTS, posts);
      return posts;
    },
    /** 点赞可切换，避免只能加不能取消 */
    toggleLike(postId) {
      const posts = this.getPosts();
      const p = posts.find(x => x.id === postId);
      if (!p) return posts;
      p.liked = !p.liked;
      p.likes = Math.max(0, (Number(p.likes) || 0) + (p.liked ? 1 : -1));
      write(KEY.POSTS, posts);
      return posts;
    },

    // ---- 运动分享社区 ----
    getSportPosts() {
      let posts = read(KEY.SPORT_POSTS, null);
      if (!posts) {
        posts = (global.BalanceData.SEED_SPORT_POSTS || []).map(p => ({
          ...p, comments: (p.comments || []).map(c => ({ ...c })), liked: false
        }));
        write(KEY.SPORT_POSTS, posts);
      }
      return posts;
    },
    addSportPost(post) {
      const posts = this.getSportPosts();
      posts.unshift(post);
      write(KEY.SPORT_POSTS, posts.slice(0, 100));
      return posts;
    },
    toggleSportLike(postId) {
      const posts = this.getSportPosts();
      const p = posts.find(x => x.id === postId);
      if (!p) return posts;
      p.liked = !p.liked;
      p.likes = Math.max(0, (Number(p.likes) || 0) + (p.liked ? 1 : -1));
      write(KEY.SPORT_POSTS, posts);
      return posts;
    },
    addSportComment(postId, comment) {
      const posts = this.getSportPosts();
      const p = posts.find(x => x.id === postId);
      if (!p) return posts;
      p.comments = p.comments || [];
      p.comments.push(comment);
      write(KEY.SPORT_POSTS, posts);
      return posts;
    },

    // ---- 运动打卡日志（个人，按用户隔离，仅本地）----
    getLog() { return read(this._userKey(KEY.LOG), []); },
    addLog(entry) {
      const log = this.getLog();
      log.unshift(entry);
      write(this._userKey(KEY.LOG), log.slice(0, 120));
      return log;
    },
    deleteLog(id) {
      const log = this.getLog().filter(e => e.id !== id);
      write(this._userKey(KEY.LOG), log);
      return log;
    },
    getTodayLogs() {
      const today = localDate();
      return this.getLog().filter(e => e.date === today);
    },
    getTodayLog() { return this.getTodayLogs()[0] || null; },

    // ---- 饮食日记（个人，按用户隔离）----
    getFoodLog() { return read(this._userKey(KEY.FOODLOG), []); },
    addFoodEntry(entry) {
      const log = this.getFoodLog();
      log.unshift(entry);
      write(this._userKey(KEY.FOODLOG), log.slice(0, 200));
      return log;
    },
    deleteFoodEntry(id) {
      const log = this.getFoodLog().filter(e => e.id !== id);
      write(this._userKey(KEY.FOODLOG), log);
      return log;
    },
    getFoodsByDate(date) { return this.getFoodLog().filter(e => e.date === (date || localDate())); },

    // ---- 体重记录（个人，按用户隔离）----
    getWeights() { return read(this._userKey(KEY.WEIGHT), []); },
    addWeight(entry) {
      const list = this.getWeights().filter(w => w.date !== entry.date); // 同一天覆盖
      list.push(entry);
      list.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
      write(this._userKey(KEY.WEIGHT), list.slice(-180));
      return list;
    },
    deleteWeight(date) {
      const list = this.getWeights().filter(w => w.date !== date);
      write(this._userKey(KEY.WEIGHT), list);
      return list;
    },
    getWeightGoal() { return read(this._userKey(KEY.WEIGHT_GOAL), null); },
    setWeightGoal(kg) { write(this._userKey(KEY.WEIGHT_GOAL), Number(kg) || null); },
    getKcalGoal() { return read(this._userKey(KEY.KCAL_GOAL), null); },
    setKcalGoal(kcal) { write(this._userKey(KEY.KCAL_GOAL), Number(kcal) || null); },

    resetAll() {
      Object.values(KEY).forEach(k => {
        // 社区内容是共享示例数据，重置个人数据时保留
        if (k === KEY.POSTS || k === KEY.SPORT_POSTS) return;
        remove(k);
        try {
          Object.keys(localStorage).forEach(lk => { if (lk.indexOf(k + '::') === 0) localStorage.removeItem(lk); });
        } catch (e) {}
      });
    }
  };

  global.BalanceStore = Store;
})(window);
