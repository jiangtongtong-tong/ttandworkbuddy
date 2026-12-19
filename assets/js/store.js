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
    KCAL_GOAL: 'balance_kcal_goal',
    WATER: 'balance_water',
    WATER_GOAL: 'balance_water_goal',
    FAVORITES: 'balance_favorites',
    SHOPPING: 'balance_shopping',
    THEME: 'balance_theme',
    RECIPE_DONE: 'balance_recipe_done',
    BADGES: 'balance_badges'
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

  // 内置演示账号：写死在前端，任何人任何设备打开链接都能登录，方便演示
  const DEMO_ACCOUNT = { name: 'demo', pass: 'demo123456' };

  // 密码长度要求：必须大于 6 位（至少 7 位）
  const MIN_PASSWORD_LEN = 7;
  function checkPassword(password) {
    if (typeof password !== 'string' || password.length <= 6) {
      return { ok: false, msg: '密码必须大于 6 位（至少 7 位）' };
    }
    return { ok: true };
  }

  /** 本地用户名：1-24 位，排除会污染对象原型的特殊键 */
  function checkName(name) {
    if (typeof name !== 'string' || name.trim().length < 1 || name.length > 24) {
      return { ok: false, msg: '用户名需为 1-24 位字符' };
    }
    const forbidden = ['__proto__', 'prototype', 'constructor'];
    if (forbidden.indexOf(name.trim()) >= 0) return { ok: false, msg: '用户名不合法' };
    return { ok: true };
  }

  const Store = {
    // ---- 用户 ----
    getUsers() { return read(KEY.USERS, {}); },
    minPasswordLength: MIN_PASSWORD_LEN,
    checkPassword: checkPassword,
    checkName: checkName,
    register(name, password) {
      const nameCheck = checkName(name);
      if (!nameCheck.ok) return nameCheck;
      const pwdCheck = checkPassword(password);
      if (!pwdCheck.ok) return pwdCheck;
      name = name.trim();
      const users = this.getUsers();
      if (users[name]) return { ok: false, msg: '该用户名已存在' };
      users[name] = { name, pass: hash(password), createdAt: Date.now() };
      write(KEY.USERS, users);
      this.setSession(name);
      return { ok: true, user: { name } };
    },
    login(name, password) {
      const nameCheck = checkName(name);
      if (!nameCheck.ok) return nameCheck;
      const pwdCheck = checkPassword(password);
      if (!pwdCheck.ok) return pwdCheck;
      name = name.trim();
      // 内置演示账号：任何设备打开链接都能登录，不依赖本机 users 表
      if (name === DEMO_ACCOUNT.name && password === DEMO_ACCOUNT.pass) {
        this.setSession(name);
        return { ok: true, user: { name } };
      }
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
    /** 当前数据隔离身份：优先 WorkBuddy 云账号，其次本地账号，最后 guest */
    dataUserId() {
      try {
        const C = global.BalanceCommunityCloud;
        const u = C && typeof C.user === 'function' ? C.user() : null;
        if (u && u.id) return 'cloud:' + u.id;
      } catch (e) { /* 云组件未加载时忽略 */ }
      return this.currentUser() || 'guest';
    },
    _userKey(base) { return base + '::' + this.dataUserId(); },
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
    addPostComment(postId, comment) {
      const posts = this.getPosts();
      const p = posts.find(x => x.id === postId);
      if (!p) return posts;
      p.comments = p.comments || [];
      p.comments.push(comment);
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

    /** 本地帖子的通用互动切换：like / save / share，状态写回本机 */
    toggleInteraction(board, postId, cat) {
      const isSport = board === 'sport';
      const posts = isSport ? this.getSportPosts() : this.getPosts();
      const p = posts.find(x => String(x.id) === String(postId));
      if (!p) return posts;
      if (cat === 'like') {
        p.liked = !p.liked;
        p.likes = Math.max(0, (Number(p.likes) || 0) + (p.liked ? 1 : -1));
      } else if (cat === 'save') {
        p.saved = !p.saved;
        p.saves = Math.max(0, (Number(p.saves) || 0) + (p.saved ? 1 : -1));
      } else if (cat === 'share') {
        p.shared = !p.shared;
        p.shares = Math.max(0, (Number(p.shares) || 0) + (p.shared ? 1 : -1));
      }
      write(isSport ? KEY.SPORT_POSTS : KEY.POSTS, posts);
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

    // ---- 饮水打卡（按日期保存每次饮水，可撤销）----
    getWaterLog() { return read(this._userKey(KEY.WATER), []); },
    addWater(amount, date) {
      const day = date || localDate();
      const ml = Math.max(1, Math.min(2000, Math.round(Number(amount) || 0)));
      const log = this.getWaterLog();
      log.push({ id: 'w' + Date.now() + Math.random().toString(36).slice(2, 6), date: day, ml, time: localTime() });
      write(this._userKey(KEY.WATER), log.slice(-500));
      return log;
    },
    deleteWater(id) {
      const log = this.getWaterLog().filter(e => e.id !== id);
      write(this._userKey(KEY.WATER), log);
      return log;
    },
    getWaterByDate(date) {
      const day = date || localDate();
      return this.getWaterLog().filter(e => e.date === day);
    },
    getWaterGoal() { return read(this._userKey(KEY.WATER_GOAL), 2000); },
    setWaterGoal(ml) {
      const goal = Math.max(500, Math.min(6000, Math.round(Number(ml) || 2000)));
      write(this._userKey(KEY.WATER_GOAL), goal);
      return goal;
    },

    // ---- 菜谱收藏（保存完整快照，避免原菜单被换掉后丢失）----
    getFavorites() { return read(this._userKey(KEY.FAVORITES), []); },
    toggleFavorite(recipe) {
      if (!recipe || !recipe.name) return this.getFavorites();
      const list = this.getFavorites();
      const index = list.findIndex(r => r.name === recipe.name && r.meal === recipe.meal);
      if (index >= 0) list.splice(index, 1);
      else list.unshift({ ...recipe, savedAt: Date.now(), items: (recipe.items || []).map(i => ({ ...i })), steps: (recipe.steps || []).slice() });
      write(this._userKey(KEY.FAVORITES), list.slice(0, 100));
      return list;
    },
    isFavorite(recipe) {
      return this.getFavorites().some(r => r.name === recipe.name && r.meal === recipe.meal);
    },
    removeFavorite(name, meal) {
      const list = this.getFavorites().filter(r => !(r.name === name && r.meal === meal));
      write(this._userKey(KEY.FAVORITES), list);
      return list;
    },

    // ---- 购物清单（同名食材合并克数，勾选状态单独持久化）----
    getShoppingList() { return read(this._userKey(KEY.SHOPPING), []); },
    saveShoppingList(items) { write(this._userKey(KEY.SHOPPING), items); return items; },
    addShoppingItems(recipes) {
      const list = this.getShoppingList();
      for (const recipe of recipes || []) {
        for (const item of recipe.items || []) {
          const name = String(item.food || '').trim();
          if (!name) continue;
          const existing = list.find(i => i.name === name);
          if (existing) existing.grams += Math.max(0, Number(item.grams) || 0);
          else list.push({ id: 's' + Date.now() + Math.random().toString(36).slice(2, 7), name, grams: Math.max(0, Number(item.grams) || 0), checked: false });
        }
      }
      return this.saveShoppingList(list);
    },
    toggleShopping(id) {
      const list = this.getShoppingList().map(i => i.id === id ? { ...i, checked: !i.checked } : i);
      return this.saveShoppingList(list);
    },
    deleteShopping(id) {
      const list = this.getShoppingList().filter(i => i.id !== id);
      return this.saveShoppingList(list);
    },
    clearShopping(checkedOnly) {
      const list = checkedOnly ? this.getShoppingList().filter(i => !i.checked) : [];
      return this.saveShoppingList(list);
    },

    // ---- 主题偏好（浏览器级设置，不按用户隔离）----
    // 兼容旧值 light/dark；新增 system 表示跟随设备外观
    getTheme() {
      const t = read(KEY.THEME, null);
      return t === 'dark' || t === 'light' || t === 'system' ? t : 'system';
    },
    setTheme(mode) {
      const t = mode === 'dark' || mode === 'light' || mode === 'system' ? mode : 'system';
      write(KEY.THEME, t);
      return t;
    },

    // ---- 成就：完成食谱与徽章（按用户隔离）----
    getDoneRecipes() {
      const list = read(this._userKey(KEY.RECIPE_DONE), []);
      return Array.isArray(list) ? list : [];
    },
    isRecipeDone(recipe) {
      if (!recipe || !recipe.name) return false;
      const key = recipe.name + '|' + (recipe.meal || '');
      return this.getDoneRecipes().some(r => r.key === key);
    },
    markRecipeDone(recipe) {
      if (!recipe || !recipe.name) return this.getDoneRecipes();
      const key = recipe.name + '|' + (recipe.meal || '');
      const list = this.getDoneRecipes();
      const entry = {
        key, name: recipe.name, meal: recipe.meal || '',
        kcal: recipe.kcal || 0, doneAt: Date.now()
      };
      const i = list.findIndex(r => r.key === key);
      if (i >= 0) list[i] = entry; else list.unshift(entry);
      write(this._userKey(KEY.RECIPE_DONE), list.slice(0, 100));
      return list;
    },
    getBadges() {
      const badges = read(this._userKey(KEY.BADGES), {});
      return badges && typeof badges === 'object' && !Array.isArray(badges) ? badges : {};
    },
    unlockBadge(id, at) {
      const badges = this.getBadges();
      if (!id || badges[id]) return false;
      badges[id] = Number(at) || Date.now();
      write(this._userKey(KEY.BADGES), badges);
      return true;
    },

    /** 导出当前账号的个人数据快照（不含社区共享内容） */
    exportData() {
      return {
        exportedAt: new Date().toISOString(),
        user: this.dataUserId(),
        theme: this.getTheme(),
        plan: this.getPlan(), menu: this.getMenu(), menuVersion: this.getMenuVersion(),
        exercise: this.getExercise(), logs: this.getLog(), foodLog: this.getFoodLog(),
        weights: this.getWeights(), weightGoal: this.getWeightGoal(), kcalGoal: this.getKcalGoal(),
        waterLog: this.getWaterLog(), waterGoal: this.getWaterGoal(),
        favorites: this.getFavorites(), shopping: this.getShoppingList(),
        doneRecipes: this.getDoneRecipes(), badges: this.getBadges()
      };
    },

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
