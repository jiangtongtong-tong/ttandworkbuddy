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
    BADGES: 'balance_badges',
    CUSTOM_FOODS: 'balance_custom_foods',
    MEAL_TEMPLATES: 'balance_meal_templates',
    BODY_METRICS: 'balance_body_metrics',
    FORUM_FOLLOWING: 'balance_forum_following',
    FORUM_SAVED: 'balance_forum_saved',
    FORUM_COMMENT_LIKES: 'balance_forum_comment_likes',
    FORUM_DRAFT: 'balance_forum_draft',
    CHALLENGES: 'balance_challenges'
  };

  const SCHEMA_VERSION = 1;
  const CUSTOM_FOOD_CATS = ['protein', 'carb', 'veg', 'fat', 'dairy'];
  const IMPORT_LIMITS = {
    logs: 120, foodLog: 200, weights: 180, waterLog: 500,
    favorites: 100, shopping: 200, doneRecipes: 100, menu: 20,
    customFoods: 100, mealTemplates: 50, bodyMetrics: 180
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
  /** 管理员下架/删除过的发言 ID（同时兼容 offline- 前缀与原始 ID） */
  function removedPostIds() {
    const B = global.BalanceBackend;
    const fromBackend = B && typeof B.removedIds === 'function' ? B.removedIds() : [];
    const local = read('balance_hidden_posts', []).concat(read('balance_deleted_posts', []));
    return fromBackend.concat(local).map(String);
  }
  function isRemovedPost(row) {
    if (!row) return false;
    const ids = removedPostIds();
    const raw = String(row.id == null ? '' : row.id).replace(/^offline-/, '');
    const variants = [row.id, row.rawId, raw].filter(Boolean).map(String);
    return variants.some(v => ids.indexOf(v) >= 0);
  }
  function visiblePosts(rows) {
    return (Array.isArray(rows) ? rows : []).filter(r => !isRemovedPost(r));
  }
  /** 本地社区发言变更后异步回写共享后端，失败不阻塞界面；已处置的发言绝不回传 */
  function syncPost(board, action, post) {
    if (isRemovedPost(post)) return;
    const B = global.BalanceBackend;
    if (B && B.syncPosts) { try { B.syncPosts(board, action, post).catch(() => {}); } catch (e) {} }
  }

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

  // 内置账号仅作本地角色识别；密码统一由服务端 scrypt 哈希校验，前端不保存任何明文密码
  const DEMO_ACCOUNT = { name: 'demo', role: 'user' };
  const ADMIN_ACCOUNT = { name: 'gly', role: 'admin' };

  // 密码长度要求：至少 6 位
  const MIN_PASSWORD_LEN = 6;
  function checkPassword(password) {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD_LEN) {
      return { ok: false, msg: '密码至少 6 位' };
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
    isRemovedPost, removedPostIds,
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
      users[name] = { name, pass: hash(password), createdAt: Date.now(), role: 'user' };
      write(KEY.USERS, users);
      this.setSession(name, 'user');
      return { ok: true, user: { name, role: 'user' } };
    },
    login(name, password) {
      const nameCheck = checkName(name);
      if (!nameCheck.ok) return nameCheck;
      const pwdCheck = checkPassword(password);
      if (!pwdCheck.ok) return pwdCheck;
      name = name.trim();
      // 内置账号密码由服务端加密校验；纯离线打开时需连接服务端登录
      if (name === DEMO_ACCOUNT.name || name === ADMIN_ACCOUNT.name) {
        return { ok: false, msg: '内置账号需连接服务端登录，请通过在线站点登录' };
      }
      const users = this.getUsers();
      if (!users[name]) return { ok: false, msg: '用户不存在或密码错误' };
      if (users[name].pass !== hash(password)) return { ok: false, msg: '用户不存在或密码错误' };
      const role = users[name].role === 'admin' ? 'admin' : 'user';
      this.setSession(name, role);
      return { ok: true, user: { name, role } };
    },
    setSession(name, role) {
      write(KEY.SESSION, { name, role: role === 'admin' ? 'admin' : 'user', at: Date.now() });
      try { sessionStorage.setItem('balance_active', '1'); } catch (e) {}
    },
    logout() {
      remove(KEY.SESSION);
      try { sessionStorage.removeItem('balance_active'); } catch (e) {}
    },
    currentUser() { const s = read(KEY.SESSION, null); return s ? s.name : null; },
    currentRole() {
      const s = read(KEY.SESSION, null);
      if (!s) return 'guest';
      if (s.name === ADMIN_ACCOUNT.name || s.role === 'admin') return 'admin';
      const u = this.getUsers()[s.name];
      if (u && u.role === 'admin') return 'admin';
      return 'user';
    },
    isAdmin() { return this.currentRole() === 'admin'; },
    requireAuth() {
      if (this.currentUser()) return true;
      if (global.location) global.location.replace('/' + global.location.search);
      return false;
    },

    // ---- 分用户数据 ----
    /** 当前数据隔离身份：以共享入口页内登录的账号为准，未登录时为 guest */
    dataUserId() {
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

    // ---- 统一社区（饮食 + 运动共用同一份发言，category 区分）----
    getPosts() {
      let posts = read(KEY.POSTS, null);
      if (!posts) {
        posts = (global.BalanceData.SEED_POSTS || []).map(p => ({
          ...p, comments: (p.comments || []).map(c => ({ ...c })), liked: false
        }));
        write(KEY.POSTS, posts);
      }
      // 历史版本把运动发言存在独立键中：一次性迁移到统一社区，之后不再产生双表
      const legacy = read('balance_sport_posts', null);
      if (Array.isArray(legacy) && legacy.length) {
        legacy.forEach(p => {
          if (p && !posts.some(x => String(x.id) === String(p.id))) {
            p.category = '运动';
            posts.push(p);
          }
        });
        remove('balance_sport_posts');
      } else if (legacy !== null) {
        remove('balance_sport_posts');
      }
      const clean = visiblePosts(posts);
      if (clean.length !== posts.length) write(KEY.POSTS, clean);
      return clean;
    },
    addPost(post) {
      const posts = this.getPosts();
      posts.unshift(Object.assign({ category: '饮食', board: 'community' }, post));
      write(KEY.POSTS, posts.slice(0, 500));
      syncPost('community', 'add', post);
      return posts;
    },
    addPostComment(postId, comment) {
      const posts = this.getPosts();
      const p = posts.find(x => String(x.id) === String(postId));
      if (!p) return posts;
      p.comments = p.comments || [];
      p.comments.push(comment);
      write(KEY.POSTS, posts);
      syncPost('community', 'update', p);
      return posts;
    },
    /** 点赞可切换，避免只能加不能取消 */
    toggleLike(postId) {
      const posts = this.getPosts();
      const p = posts.find(x => String(x.id) === String(postId));
      if (!p) return posts;
      p.liked = !p.liked;
      p.likes = Math.max(0, (Number(p.likes) || 0) + (p.liked ? 1 : -1));
      write(KEY.POSTS, posts);
      syncPost('community', 'update', p);
      return posts;
    },

    /** 本地帖子的通用互动切换：like / save / share，状态写回本机 */
    toggleInteraction(board, postId, cat) {
      const posts = this.getPosts();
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
      write(KEY.POSTS, posts);
      syncPost('community', 'update', p);
      return posts;
    },

    // ---- 社区论坛增强状态（按用户隔离，容量受限）----
    getFollowing() {
      const list = read(this._userKey(KEY.FORUM_FOLLOWING), []);
      return Array.isArray(list) ? list.slice(0, 200) : [];
    },
    toggleFollow(author) {
      const name = String(author || '').trim().slice(0, 40);
      if (!name) return this.getFollowing();
      const list = this.getFollowing();
      const idx = list.indexOf(name);
      if (idx >= 0) list.splice(idx, 1);
      else { list.unshift(name); if (list.length > 200) list.length = 200; }
      write(this._userKey(KEY.FORUM_FOLLOWING), list);
      return list;
    },
    getBookmarks() {
      const list = read(this._userKey(KEY.FORUM_SAVED), []);
      return Array.isArray(list) ? list.slice(0, 300) : [];
    },
    toggleBookmark(postId) {
      const id = String(postId || '');
      if (!id) return this.getBookmarks();
      const list = this.getBookmarks();
      const idx = list.indexOf(id);
      if (idx >= 0) list.splice(idx, 1);
      else { list.unshift(id); if (list.length > 300) list.length = 300; }
      write(this._userKey(KEY.FORUM_SAVED), list);
      return list;
    },
    getCommentLikes() {
      const list = read(this._userKey(KEY.FORUM_COMMENT_LIKES), []);
      return Array.isArray(list) ? list.slice(0, 500) : [];
    },
    toggleCommentLike(key) {
      const k = String(key || '').slice(0, 120);
      if (!k) return this.getCommentLikes();
      const list = this.getCommentLikes();
      const idx = list.indexOf(k);
      if (idx >= 0) list.splice(idx, 1);
      else { list.unshift(k); if (list.length > 500) list.length = 500; }
      write(this._userKey(KEY.FORUM_COMMENT_LIKES), list);
      return list;
    },
    getForumDraft(board) {
      const all = read(this._userKey(KEY.FORUM_DRAFT), {});
      return (all && all[board]) || null;
    },
    setForumDraft(board, draft) {
      const all = read(this._userKey(KEY.FORUM_DRAFT), {}) || {};
      if (!draft || !String(draft.text || '').trim() && !draft.image) delete all[board];
      else all[board] = { text: String(draft.text || '').slice(0, 1000), title: String(draft.title || '').slice(0, 40), tags: (draft.tags || []).slice(0, 6), at: Date.now() };
      write(this._userKey(KEY.FORUM_DRAFT), all);
      return all[board] || null;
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
    /** 逐项编辑饮食日记（仅修改白名单字段，合法性校验通过才写回） */
    updateFoodEntry(id, patch) {
      const log = this.getFoodLog();
      const i = log.findIndex(e => String(e.id) === String(id));
      if (i < 0) return { ok: false, msg: '未找到该条记录' };
      const src = patch || {};
      const next = { ...log[i] };
      if (src.name !== undefined) {
        const name = String(src.name).trim();
        if (!name || name.length > 40) return { ok: false, msg: '食物名称需为 1-40 位字符' };
        next.name = name;
      }
      const ranges = [['kcal', 0, 5000], ['p', 0, 500], ['c', 0, 500], ['f', 0, 500]];
      for (const [k, min, max] of ranges) {
        if (src[k] === undefined) continue;
        const n = Number(src[k]);
        if (!Number.isFinite(n) || n < min || n > max) return { ok: false, msg: k + ' 数值超出合理范围' };
        next[k] = k === 'kcal' ? Math.round(n) : Math.round(n * 10) / 10;
      }
      log[i] = next;
      return { ok: write(this._userKey(KEY.FOODLOG), log), log };
    },
    getFoodsByDate(date) { return this.getFoodLog().filter(e => e.date === (date || localDate())); },

    // ---- 自定义食物库（个人，按用户隔离，与内置库共同用于估算与补记）----
    getCustomFoods() {
      const list = read(this._userKey(KEY.CUSTOM_FOODS), []);
      return Array.isArray(list) ? list : [];
    },
    saveCustomFood(food) {
      const src = food || {};
      const name = String(src.name || '').trim();
      if (!name || name.length > 24) return { ok: false, msg: '食物名称需为 1-24 位字符' };
      const cat = CUSTOM_FOOD_CATS.indexOf(src.cat) >= 0 ? src.cat : 'protein';
      const ranges = [['kcal', 0, 2000], ['p', 0, 500], ['c', 0, 500], ['f', 0, 500]];
      const vals = {};
      for (const [k, min, max] of ranges) {
        const n = Number(src[k]);
        if (!Number.isFinite(n) || n < min || n > max) return { ok: false, msg: '请填写合理的热量与宏量营养素' };
        vals[k] = k === 'kcal' ? Math.round(n) : Math.round(n * 10) / 10;
      }
      const list = this.getCustomFoods();
      const id = src.id ? String(src.id) : 'cf' + Date.now() + Math.random().toString(36).slice(2, 6);
      const entry = { id, name, cat, ...vals, unit: '100g', custom: true };
      const i = list.findIndex(x => x.id === id);
      if (i >= 0) list[i] = entry; else list.unshift(entry);
      const ok = write(this._userKey(KEY.CUSTOM_FOODS), list.slice(0, 100));
      return { ok, food: entry, msg: ok ? '' : '保存失败，请检查浏览器存储空间' };
    },
    deleteCustomFood(id) {
      const list = this.getCustomFoods().filter(x => x.id !== id);
      write(this._userKey(KEY.CUSTOM_FOODS), list);
      return list;
    },

    // ---- 常吃餐模板（个人，按用户隔离，用于饮食日记一键复用）----
    getMealTemplates() {
      const list = read(this._userKey(KEY.MEAL_TEMPLATES), []);
      return Array.isArray(list) ? list : [];
    },
    saveMealTemplate(tpl) {
      const src = tpl || {};
      const name = String(src.name || '').trim();
      if (!name || name.length > 40) return { ok: false, msg: '食物名称需为 1-40 位字符' };
      const meal = ['早餐', '午餐', '加餐', '晚餐'].indexOf(src.meal) >= 0 ? src.meal : '加餐';
      const ranges = [['kcal', 0, 5000], ['p', 0, 500], ['c', 0, 500], ['f', 0, 500]];
      const vals = {};
      for (const [k, min, max] of ranges) {
        const n = Number(src[k]);
        if (!Number.isFinite(n) || n < min || n > max) return { ok: false, msg: '请填写合理的热量与宏量营养素' };
        vals[k] = k === 'kcal' ? Math.round(n) : Math.round(n * 10) / 10;
      }
      const list = this.getMealTemplates();
      const id = src.id ? String(src.id) : 'mt' + Date.now() + Math.random().toString(36).slice(2, 6);
      const entry = { id, name, meal, ...vals };
      const i = list.findIndex(x => x.name === name && (x.meal || '加餐') === meal);
      if (i >= 0) list[i] = { ...entry, id: list[i].id || id };
      else list.unshift(entry);
      const ok = write(this._userKey(KEY.MEAL_TEMPLATES), list.slice(0, 50));
      return { ok, template: entry, msg: ok ? '' : '保存失败，请检查浏览器存储空间' };
    },
    deleteMealTemplate(id) {
      const list = this.getMealTemplates().filter(x => String(x.id) !== String(id));
      write(this._userKey(KEY.MEAL_TEMPLATES), list);
      return list;
    },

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

    // ---- 围度与体脂（个人，按用户隔离，同日同指标覆盖）----
    getBodyMetrics() {
      const list = read(this._userKey(KEY.BODY_METRICS), []);
      return Array.isArray(list) ? list : [];
    },
    addBodyMetric(entry) {
      const src = entry || {};
      const date = String(src.date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, msg: '请选择有效日期' };
      const ranges = [['waist', 40, 250], ['hip', 40, 250], ['chest', 40, 250], ['bodyFat', 3, 70]];
      const vals = {};
      for (const [k, min, max] of ranges) {
        if (src[k] === '' || src[k] == null) continue;
        const n = Number(src[k]);
        if (!Number.isFinite(n) || n < min || n > max) return { ok: false, msg: k + ' 数值超出合理范围' };
        vals[k] = Math.round(n * 10) / 10;
      }
      if (!Object.keys(vals).length) return { ok: false, msg: '请至少填写一项围度或体脂率' };
      const list = this.getBodyMetrics();
      const i = list.findIndex(x => x.date === date);
      const item = i >= 0 ? { ...list[i], ...vals, date } : { date, ...vals };
      if (i >= 0) list[i] = item; else list.push(item);
      list.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
      const ok = write(this._userKey(KEY.BODY_METRICS), list.slice(-180));
      return { ok, list, msg: ok ? '' : '保存失败，请检查浏览器存储空间' };
    },
    deleteBodyMetric(date, metric) {
      const list = this.getBodyMetrics().map(x => {
        if (x.date !== date) return x;
        if (!metric) return null;
        const next = { ...x };
        delete next[metric];
        return Object.keys(next).length > 1 ? next : null;
      }).filter(Boolean);
      write(this._userKey(KEY.BODY_METRICS), list);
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

    /** ---------- 打卡挑战（按用户隔离） ---------- */
    getChallengeState() {
      const raw = read(this._userKey(KEY.CHALLENGES), null);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { joined: {}, created: [] };
      return {
        joined: raw.joined && typeof raw.joined === 'object' && !Array.isArray(raw.joined) ? raw.joined : {},
        created: Array.isArray(raw.created) ? raw.created : []
      };
    },
    saveChallengeState(state) {
      if (!state || typeof state !== 'object' || Array.isArray(state)) return false;
      const joined = state.joined && typeof state.joined === 'object' && !Array.isArray(state.joined) ? state.joined : {};
      const created = Array.isArray(state.created) ? state.created.slice(0, 20) : [];
      return write(this._userKey(KEY.CHALLENGES), { joined, created });
    },
    joinChallenge(id, at) {
      if (!id) return false;
      const st = this.getChallengeState();
      if (st.joined[id]) return true;
      st.joined[id] = { joinedAt: at || localDate(), checkins: [], notes: {} };
      return this.saveChallengeState(st);
    },
    leaveChallenge(id) {
      const st = this.getChallengeState();
      if (!st.joined[id]) return false;
      delete st.joined[id];
      return this.saveChallengeState(st);
    },
    checkinChallenge(id, date, note) {
      const st = this.getChallengeState();
      const e = st.joined[id];
      if (!e) return { ok: false, msg: '请先加入挑战' };
      const key = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? String(date) : localDate();
      e.checkins = Array.isArray(e.checkins) ? e.checkins : [];
      if (e.checkins.indexOf(key) >= 0) return { ok: false, msg: '今天已经打过卡啦', duplicate: true };
      e.checkins.push(key);
      e.checkins.sort();
      if (e.checkins.length > 120) e.checkins = e.checkins.slice(-120);
      if (note) {
        e.notes = e.notes && typeof e.notes === 'object' ? e.notes : {};
        e.notes[key] = String(note).slice(0, 60);
      }
      return { ok: this.saveChallengeState(st), date: key, state: st };
    },
    createChallenge(challenge) {
      if (!challenge || !challenge.id || !challenge.title) return false;
      const st = this.getChallengeState();
      if (!Array.isArray(st.created)) st.created = [];
      if (st.created.some(c => c.id === challenge.id)) return true;
      st.created.push(challenge);
      if (st.created.length > 20) st.created = st.created.slice(-20);
      st.joined[challenge.id] = { joinedAt: challenge.joinedAt || localDate(), checkins: [], notes: {} };
      return this.saveChallengeState(st);
    },

    /** 导出当前账号的个人数据快照（不含账号表、会话与社区共享内容） */
    exportData() {
      return {
        schemaVersion: SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        user: this.dataUserId(),
        theme: this.getTheme(),
        plan: this.getPlan(), menu: this.getMenu(), menuVersion: this.getMenuVersion(),
        exercise: this.getExercise(), logs: this.getLog(), foodLog: this.getFoodLog(),
        weights: this.getWeights(), weightGoal: this.getWeightGoal(), kcalGoal: this.getKcalGoal(),
        waterLog: this.getWaterLog(), waterGoal: this.getWaterGoal(),
        favorites: this.getFavorites(), shopping: this.getShoppingList(),
        doneRecipes: this.getDoneRecipes(), badges: this.getBadges(),
        customFoods: this.getCustomFoods(),
        mealTemplates: this.getMealTemplates(), bodyMetrics: this.getBodyMetrics(),
        challenges: this.getChallengeState()
      };
    },

    /**
     * 从导出快照恢复当前账号的个人数据。
     * 先全量校验再写入，任何字段不合法都不会破坏现有数据；只写当前用户命名空间。
     * options.mode: 'merge'（默认，按 id/日期去重合并）| 'replace'（覆盖当前账号）
     */
    importData(snapshot, options) {
      const errors = [];
      if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
        return { ok: false, errors: ['文件内容不是有效的数据快照对象'] };
      }
      if (snapshot.schemaVersion != null && Number(snapshot.schemaVersion) > SCHEMA_VERSION) {
        return { ok: false, errors: [' snapshot 版本高于当前程序，请升级后再导入'.trim() ] };
      }
      const mode = options && options.mode === 'replace' ? 'replace' : 'merge';
      const arrayFields = {
        [KEY.LOG]: 'logs', [KEY.FOODLOG]: 'foodLog', [KEY.WEIGHT]: 'weights', [KEY.WATER]: 'waterLog',
        [KEY.FAVORITES]: 'favorites', [KEY.SHOPPING]: 'shopping', [KEY.RECIPE_DONE]: 'doneRecipes', [KEY.MENU]: 'menu',
        [KEY.CUSTOM_FOODS]: 'customFoods', [KEY.MEAL_TEMPLATES]: 'mealTemplates', [KEY.BODY_METRICS]: 'bodyMetrics'
      };
      const objectFields = {
        [KEY.PLAN]: 'plan', [KEY.EXERCISE]: 'exercise', [KEY.BADGES]: 'badges',
        [KEY.CHALLENGES]: 'challenges'
      };
      const pending = {};
      const imported = {};

      Object.keys(arrayFields).forEach(key => {
        const field = arrayFields[key];
        if (snapshot[field] === undefined) return;
        if (snapshot[field] === null && key === KEY.MENU) {
          pending[key] = null; imported[field] = 0; return; // 尚未生成菜谱时允许为 null
        }
        if (!Array.isArray(snapshot[field])) { errors.push(field + ' 必须是数组'); return; }
        const items = snapshot[field].filter(x => x && typeof x === 'object' && !Array.isArray(x));
        // 自定义食物涉及后续热量估算，导入时过滤掉名称/营养值非法的条目
        const clean = key === KEY.CUSTOM_FOODS
          ? items.filter(x => typeof x.name === 'string' && x.name.trim() && x.name.length <= 24 &&
              Number(x.kcal) >= 0 && Number(x.kcal) <= 2000 &&
              Number(x.p) >= 0 && Number(x.p) <= 500 &&
              Number(x.c) >= 0 && Number(x.c) <= 500 &&
              Number(x.f) >= 0 && Number(x.f) <= 500)
          : key === KEY.MEAL_TEMPLATES
          ? items.filter(x => typeof x.name === 'string' && x.name.trim() && x.name.length <= 40 &&
              Number(x.kcal) >= 0 && Number(x.kcal) <= 5000 &&
              Number(x.p) >= 0 && Number(x.p) <= 500 &&
              Number(x.c) >= 0 && Number(x.c) <= 500 &&
              Number(x.f) >= 0 && Number(x.f) <= 500)
          : key === KEY.BODY_METRICS
          ? items.filter(x => /^\d{4}-\d{2}-\d{2}$/.test(String(x.date || '').slice(0, 10)) &&
              (x.waist == null || (Number(x.waist) >= 40 && Number(x.waist) <= 250)) &&
              (x.hip == null || (Number(x.hip) >= 40 && Number(x.hip) <= 250)) &&
              (x.chest == null || (Number(x.chest) >= 40 && Number(x.chest) <= 250)) &&
              (x.bodyFat == null || (Number(x.bodyFat) >= 3 && Number(x.bodyFat) <= 70)))
          : items;
        pending[key] = clean;
        imported[field] = clean.length;
      });
      Object.keys(objectFields).forEach(key => {
        const field = objectFields[key];
        if (snapshot[field] === undefined) return;
        const v = snapshot[field];
        if (v === null) { pending[key] = null; imported[field] = 0; return; }
        if (!v || typeof v !== 'object' || Array.isArray(v)) { errors.push(field + ' 必须是对象'); return; }
        if (key === KEY.CHALLENGES && v.joined && (typeof v.joined !== 'object' || Array.isArray(v.joined))) {
          errors.push('challenges.joined 必须是对象'); return;
        }
        pending[key] = v;
        imported[field] = 1;
      });

      // 标量目标：带范围校验，拒绝非法值
      const scalarRules = {
        [KEY.MENU_VERSION]: ['menuVersion', v => Number.isInteger(v) && v >= 0, 'menuVersion 必须是非负整数'],
        [KEY.WEIGHT_GOAL]: ['weightGoal', v => v === null || (v >= 20 && v <= 300), 'weightGoal 需在 20–300 kg 之间'],
        [KEY.KCAL_GOAL]: ['kcalGoal', v => v === null || (v >= 800 && v <= 6000), 'kcalGoal 需在 800–6000 kcal 之间'],
        [KEY.WATER_GOAL]: ['waterGoal', v => v === null || (v >= 500 && v <= 6000), 'waterGoal 需在 500–6000 ml 之间']
      };
      Object.keys(scalarRules).forEach(key => {
        const [field, valid, msg] = scalarRules[key];
        if (snapshot[field] === undefined) return;
        const v = snapshot[field];
        if (!valid(v)) { errors.push(msg); return; }
        pending[key] = v;
        imported[field] = v === null ? 0 : 1;
      });
      if (errors.length) return { ok: false, errors };

      // 按业务键去重合并，保留项目既有的同日覆盖 / 最新在前 / 容量上限语义
      const frontKeys = [KEY.LOG, KEY.FOODLOG, KEY.FAVORITES, KEY.SHOPPING, KEY.RECIPE_DONE, KEY.CUSTOM_FOODS, KEY.MEAL_TEMPLATES];
      function mergeList(key, incoming, identity) {
        const limit = IMPORT_LIMITS[arrayFields[key]];
        const old = mode === 'replace' ? [] : (read(this._userKey(key), []) || []);
        const map = new Map();
        const put = item => {
          const id = identity(item);
          map.set(id != null ? id : '__row' + map.size, item);
        };
        const has = item => {
          const id = identity(item);
          return id != null && map.has(id);
        };
        if (frontKeys.indexOf(key) >= 0) {
          // 最新在前：导入项优先且排在前面，再补本地不重复项
          incoming.forEach(put);
          old.forEach(item => { if (!has(item)) put(item); });
        } else {
          // 追加在末尾：本地在前，导入项覆盖同键并追加
          old.forEach(put);
          incoming.forEach(put);
        }
        const list = Array.from(map.values());
        return key === KEY.WEIGHT || key === KEY.BODY_METRICS
          ? list.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0).slice(-limit)
          : frontKeys.indexOf(key) >= 0 ? list.slice(0, limit) : list.slice(-limit);
      }
      const idOf = x => x.id != null ? String(x.id) : null;
      const merged = {};
      Object.keys(arrayFields).forEach(key => {
        if (pending[key] == null) return;
        const identity = key === KEY.WEIGHT || key === KEY.BODY_METRICS ? x => String(x.date || '')
          : key === KEY.FAVORITES || key === KEY.MEAL_TEMPLATES ? x => String(x.name || '') + '|' + (x.meal || '')
          : key === KEY.SHOPPING ? x => String(x.id || x.name || '')
          : key === KEY.RECIPE_DONE ? x => String(x.key || '')
          : idOf;
        merged[key] = mergeList.call(this, key, pending[key], identity);
        imported[arrayFields[key]] = merged[key].length;
      });

      Object.keys(pending).forEach(key => {
        const value = merged[key] !== undefined ? merged[key] : pending[key];
        write(this._userKey(key), value);
      });
      return { ok: true, imported, errors: [] };
    },

    /**
     * 清空个人数据。默认仅清理当前账号/身份的数据命名空间，保留账号表、会话、主题与社区内容；
     * 传 'all' 时才清空本机所有用户的个人数据。
     */
    resetAll(scope) {
      const personalKeys = Object.values(KEY).filter(k =>
        k !== KEY.USERS && k !== KEY.SESSION && k !== KEY.THEME &&
        k !== KEY.POSTS
      );
      if (scope === 'all') {
        personalKeys.forEach(k => {
          remove(k);
          try {
            Object.keys(localStorage).forEach(lk => { if (lk.indexOf(k + '::') === 0) localStorage.removeItem(lk); });
          } catch (e) {}
        });
        return;
      }
      const uid = this.dataUserId();
      personalKeys.forEach(k => remove(k + '::' + uid));
    }
  };

  global.BalanceStore = Store;
})(window);
