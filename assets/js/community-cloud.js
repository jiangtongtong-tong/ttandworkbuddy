/**
 * balance · 云端社区数据层
 * 基于 WorkBuddy Cloud Service：Auth（WorkBuddy 账号）/ Database / Storage。
 * 数据模型：单表 community_feed，kind = post | comment | reaction。
 *  - 所有行公开可读（RLS read_all），写入仅本人（RLS owner_id = auth.uid()）。
 *  - 图片上传到 shared/<uid>/posts/...，展示用短时效签名 URL。
 *  - 定位坐标永不上传；分享只带汇总数据。
 */
(function (global) {
  'use strict';

  const TABLE = 'community_feed';
  const SIGN_TTL = 3600; // 签名 URL 有效期（秒），SDK 允许 1-3600
  const MAX_POSTS = 120;

  let cloud = null;
  let session = null;       // 当前 WorkBuddy session
  let initTried = false;
  let callbacks = [];       // 认证状态变化订阅

  function client() {
    if (cloud) return cloud;
    if (initTried) return null;
    initTried = true;
    try {
      const C = global.BalanceCloudConfig;
      const SDK = global.WorkBuddyCloud;
      if (!C || !SDK || typeof SDK.createWorkBuddyCloud !== 'function') return null;
      cloud = SDK.createWorkBuddyCloud({
        endpoint: C.endpoint,
        oauthRelayBaseUrl: C.oauthRelayBaseUrl,
        publishableKey: C.publishableKey,
        storage: global.localStorage
      });
      return cloud;
    } catch (e) {
      console.warn('[community-cloud] 初始化失败', e);
      return null;
    }
  }

  function emit() { callbacks.forEach(fn => { try { fn(session); } catch (e) {} }); }

  const Cloud = {
    /** SDK 客户端（AI 识别等模块可复用同一个实例） */
    client: client,

    onAuthChange(fn) { if (typeof fn === 'function') callbacks.push(fn); },

    /** 解析OAuth回调 / 恢复会话；应在 App.init 之前 await */
    async restore() {
      const c = client();
      if (!c || !c.auth) return null;
      const url = new URL(location.href);
      const hasCode = url.searchParams.has('code');
      const hasError = url.searchParams.has('error');
      try {
        if (hasCode || hasError) {
          const provider = url.searchParams.get('provider');
          if (provider && provider !== 'workbuddy') {
            console.warn('[community-cloud] 非预期登录来源', provider);
          } else if (typeof c.auth.handleWorkBuddyCallback === 'function') {
            const res = await c.auth.handleWorkBuddyCallback();
            if (res && res.error) console.warn('[community-cloud] 回调失败', res.error.message || res.error.kind);
            session = (res && res.data) || null;
          }
          // 清掉一次性参数，避免刷新后重放
          for (const k of ['code', 'state', 'provider']) url.searchParams.delete(k);
          history.replaceState(null, '', url.pathname + url.search + url.hash);
        }
        if (!session) {
          const res = await c.auth.getSession();
          session = (res && res.data) || null;
        }
      } catch (e) {
        console.warn('[community-cloud] 会话恢复失败', e);
        session = null;
      }
      emit();
      return session;
    },

    /** 触发 WorkBuddy 账号登录（同标签页跳转） */
    async signIn() {
      const c = client();
      if (!c || !c.auth) return { ok: false, msg: '登录组件未就绪' };
      try {
        const back = new URL(location.href);
        back.pathname = '/';
        for (const k of ['code', 'state', 'provider']) back.searchParams.delete(k);
        const res = await c.auth.signInWithOAuth({
          provider: 'workbuddy',
          redirectTo: back.toString()
        });
        if (res && res.error) return { ok: false, msg: res.error.message || '登录失败' };
        if (!res || !res.data || !res.data.url) return { ok: false, msg: '未获取到登录地址' };
        location.assign(res.data.url);
        return { ok: true };
      } catch (e) {
        return { ok: false, msg: e && e.message ? e.message : '登录失败' };
      }
    },

    async signOut() {
      const c = client();
      if (c && c.auth) {
        try { await c.auth.signOut(); } catch (e) {}
      }
      session = null;
      emit();
    },

    isLoggedIn() { return !!(session && session.user); },
    user() {
      if (!session || !session.user) return null;
      const u = session.user;
      return {
        id: u.id || '',
        name: u.name || 'balance 用户',
        avatarUrl: u.avatarUrl || ''
      };
    },
    requireLogin() { return this.isLoggedIn(); },

    /** 读取两个社区的全部动态、评论与互动 */
    async loadAll() {
      const c = client();
      if (!c || !c.database) return [];
      try {
        const res = await c.database.from(TABLE).select('*')
          .order('created_at', { ascending: false })
          .limit(600);
        if (res && res.error) throw res.error;
        return (res && res.data) || [];
      } catch (e) {
        console.warn('[community-cloud] 读取失败', e);
        throw e;
      }
    },

    /** 发布笔记；row 不得包含 owner_id（由数据库 auth.uid() 填充） */
    async addPost(board, data) {
      const c = client();
      if (!c || !c.database) throw new Error('云组件未就绪');
      const user = this.user();
      if (!user) throw new Error('请先登录');
      const row = {
        kind: 'post',
        board: board,
        owner_name: user.name,
        category: String(data.category || '').slice(0, 24) || null,
        sport: data.sport ? String(data.sport).slice(0, 24) : null,
        text: String(data.text || '').slice(0, 1000),
        image_path: data.imagePath || null,
        emoji: data.imagePath ? null : (data.emoji || '🍽️'),
        stats: data.stats || null
      };
      const res = await c.database.from(TABLE).insert(row).select();
      if (res && res.error) throw res.error;
      return (res && res.data && res.data[0]) || null;
    },

    async addComment(board, postId, text) {
      const c = client();
      if (!c || !c.database) throw new Error('云组件未就绪');
      const user = this.user();
      if (!user) throw new Error('请先登录');
      const row = {
        kind: 'comment', board: board,
        parent_id: Number(postId), owner_name: user.name,
        text: String(text || '').slice(0, 300)
      };
      const res = await c.database.from(TABLE).insert(row).select();
      if (res && res.error) throw res.error;
      return (res && res.data && res.data[0]) || null;
    },

    /** 查询当前用户对某条动态某类互动的记录 id */
    async findReaction(postId, category) {
      const c = client();
      const user = this.user();
      if (!c || !c.database || !user) return null;
      try {
        const res = await c.database.from(TABLE).select('id')
          .eq('kind', 'reaction').eq('parent_id', Number(postId))
          .eq('category', category).eq('owner_id', user.id).limit(1);
        if (res && res.error) return null;
        return (res && res.data && res.data[0] && res.data[0].id) || null;
      } catch (e) { return null; }
    },

    /** 切换互动（点赞 like / 收藏 save / 转发 share），返回 {active, count} */
    async toggleReaction(board, postId, category) {
      const c = client();
      if (!c || !c.database) throw new Error('云组件未就绪');
      const user = this.user();
      if (!user) throw new Error('请先登录');
      const existing = await this.findReaction(postId, category);
      if (existing) {
        const res = await c.database.from(TABLE).delete().eq('id', existing).select();
        if (res && res.error) throw res.error;
      } else {
        const row = {
          kind: 'reaction', board: board,
          parent_id: Number(postId), owner_name: user.name,
          category: category, text: null
        };
        const res = await c.database.from(TABLE).insert(row).select();
        if (res && res.error) throw res.error;
      }
      const count = await this.countReactions(postId, category);
      return { active: !existing, count: count };
    },

    async countReactions(postId, category) {
      const c = client();
      if (!c || !c.database) return 0;
      try {
        const res = await c.database.from(TABLE).select('id', { count: 'exact', head: true })
          .eq('kind', 'reaction').eq('parent_id', Number(postId)).eq('category', category);
        if (res && res.error) return 0;
        return Number(res.count) || 0;
      } catch (e) { return 0; }
    },

    /** dataURL → Blob */
    _toBlob(dataUrl) {
      const parts = String(dataUrl).split(',');
      const mime = (parts[0].match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
      const bin = atob(parts[1] || '');
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: mime });
    },

    /** 上传照片到共享目录，返回对象 path */
    async uploadImage(dataUrl) {
      if (String(dataUrl || '').length > 14 * 1024 * 1024) throw new Error('图片过大');
      const c = client();
      if (!c || !c.storage) throw new Error('存储组件未就绪');
      const user = this.user();
      if (!user) throw new Error('请先登录');
      const ext = /data:image\/png/i.test(dataUrl) ? 'png' : 'jpg';
      const name = 'posts/' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.' + ext;
      const path = c.storage.sharedPath(user.id, name);
      const blob = this._toBlob(dataUrl);
      const res = await c.storage.upload(path, blob, {
        contentType: blob.type || ('image/' + ext),
        cacheControl: '3600',
        upsert: false,
        metadata: { purpose: 'community-post' }
      });
      if (res && res.error) throw res.error;
      return (res && res.data && res.data.path) || path;
    },

    /** 批量换取图片临时访问 URL：{ [path]: signedUrl } */
    async signImages(paths) {
      const map = {};
      const unique = Array.from(new Set((paths || []).filter(Boolean))).slice(0, 80);
      if (!unique.length) return map;
      const c = client();
      if (!c || !c.storage) return map;
      try {
        const res = await c.storage.createSignedUrls(unique, SIGN_TTL);
        if (res && res.error) throw res.error;
        const list = (res && res.data) || [];
        list.forEach((item, i) => {
          const p = (item && item.path) || unique[i];
          const url = (item && (item.signedUrl || item.signedURL)) || '';
          if (p && url) map[p] = url;
        });
      } catch (e) {
        console.warn('[community-cloud] 签名图片失败', e);
      }
      return map;
    },

    MAX_POSTS: MAX_POSTS
  };

  global.BalanceCommunityCloud = Cloud;
})(window);
