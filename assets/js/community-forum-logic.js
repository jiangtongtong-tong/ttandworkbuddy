/**
 * balance · 统一社区纯逻辑层
 * 无 DOM / 无存储副作用：饮食与运动共用同一社区，帖子以 category（饮食 / 运动）区分；
 * 负责元数据解析、话题统计、热度排序、搜索筛选、楼中楼评论解析与分页。
 * 旧帖子的分类、无标题、无话题标签、无 stats 等历史格式自动归一化兼容。
 */
(function (global) {
  'use strict';

  const CATEGORIES = ['饮食', '运动'];
  const FOOD_CATEGORIES = ['饮食', '减脂', '增肌', '塑形'];
  const SPORT_CATEGORIES = ['运动', 'help', 'tip', 'share'];

  const TOPICS = {
    community: [
      { key: '今日轻食', icon: '🥗', desc: '低卡又好吃的一餐' },
      { key: '打卡分享', icon: '🏃', desc: '配速与里程晒单' },
      { key: '经验心得', icon: '💡', desc: '少走弯路的技巧' },
      { key: '运动答疑', icon: '🙋', desc: '姿势、伤病与装备求助' },
      { key: '坚持日记', icon: '📅', desc: '记录每一天的进步' },
      { key: '增肌餐盘', icon: '💪', desc: '高蛋白搭配灵感' },
      { key: '减脂食谱', icon: '🔥', desc: '可复制的减脂做法' },
      { key: '力量训练', icon: '🏋️', desc: '增肌与塑形计划' },
      { key: '拉伸恢复', icon: '🧘', desc: '放松与恢复' },
      { key: '外食攻略', icon: '🍱', desc: '外卖与聚餐怎么吃' }
    ]
  };

  const CATEGORY_LABELS = {
    '饮食': '🥗 饮食',
    '运动': '🏃 运动'
  };

  const CATEGORY_TO_TOPIC = {
    help: '运动答疑',
    tip: '经验心得',
    share: '打卡分享'
  };

  function normalizeCategory(cat, p) {
    const c = String(cat || '').trim();
    if (SPORT_CATEGORIES.indexOf(c) >= 0 || String((p || {}).board || '') === 'sport' || (p || {}).sport) return '运动';
    if (FOOD_CATEGORIES.indexOf(c) >= 0) return '饮食';
    return '饮食';
  }

  const PAGE_SIZE = 12;
  const FEATURED_LIKES = 80;

  function num(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  function clip(s, max) {
    const str = String(s == null ? '' : s).trim();
    return str.length > max ? str.slice(0, max) + '…' : str;
  }

  /** 提取 #话题 标签（去重，最多 6 个） */
  function extractTags(text, stats) {
    const out = [];
    const push = t => {
      const k = String(t || '').replace(/^#/, '').trim().slice(0, 12);
      if (k && out.indexOf(k) < 0 && out.length < 6) out.push(k);
    };
    const fromStats = stats && (Array.isArray(stats.tags) ? stats.tags : (typeof stats.tags === 'string' ? stats.tags.split(/[,，\s]+/) : []));
    (fromStats || []).forEach(push);
    const re = /#([^\s#，。！？、,.;:：]{1,12})/g;
    let m;
    const body = String(text || '');
    while ((m = re.exec(body)) !== null) push(m[1]);
    return out;
  }

  /** 去掉首行标题与行内话题标签，保留用于详情展示的正文 */
  function stripMeta(text, title) {
    let body = String(text == null ? '' : text);
    if (title) {
      const first = body.split('\n')[0].trim();
      if (first === title || first.replace(/^#\S+\s*/, '').trim() === title) {
        body = body.slice(body.indexOf('\n') + 1);
      }
    }
    body = body.replace(/#([^\s#，。！？、,.;:：]{1,12})/g, '').replace(/[ \t]{2,}/g, ' ');
    return body.replace(/^\s*\n+/, '').trim();
  }

  /** 从正文生成卡片标题：显式 stats.title 优先，否则取首句摘要 */
  function deriveTitle(text, stats) {
    if (stats && typeof stats.title === 'string' && stats.title.trim()) {
      return clip(stats.title.trim(), 40);
    }
    const raw = String(text || '').replace(/#[^\s#，。！？、,.;:：]{1,12}/g, '').trim();
    const firstLine = raw.split(/\n/)[0].trim();
    if (firstLine.length <= 36 && !/[。！？.!?]$/.test(firstLine)) return firstLine;
    const sentence = raw.split(/[。！？!?\n]/)[0].trim() || firstLine;
    return clip(sentence.replace(/^[\s📷🥗🍽️🏃💪🔥💡🙋]+/, ''), 26) || '分享一条动态';
  }

  /** 从相对时间文案还原排序时间，保证「最新发布」顺序自然 */
  function timeToMs(text) {
    const s = String(text || '').trim();
    const now = Date.now();
    if (!s || s === '刚刚') return s === '刚刚' ? now : 0;
    let m = s.match(/(\d+)\s*分钟前/);
    if (m) return now - num(m[1]) * 60000;
    m = s.match(/(\d+)\s*小时前/);
    if (m) return now - num(m[1]) * 3600000;
    if (s === '昨天') return now - 86400000;
    m = s.match(/(\d+)\s*天前/);
    if (m) return now - num(m[1]) * 86400000;
    return 0;
  }

  /** 把 app.feedRows / 统一社区行转换成帖子对象 */
  function parsePost(raw, board) {
    const p = raw || {};
    const stats = p.stats && typeof p.stats === 'object' ? p.stats : {};
    const text = String(p.text || '');
    const category = normalizeCategory(p.category, p);
    const tags = extractTags(text, stats);
    if (!tags.length) {
      const fallback = CATEGORY_TO_TOPIC[category] || category;
      if (fallback) tags.push(fallback);
    }
    const title = deriveTitle(text, stats);
    const body = stripMeta(text, stats.title ? title : null);
    const comments = Array.isArray(p.comments) ? p.comments : [];
    const likes = num(p.likes);
    const saves = num(p.saves);
    const shares = num(p.shares);
    const createdMs = Date.parse(p.created_at || '') || timeToMs(p.time);
    const boost = num(stats.hot_boost);
    const hot = Math.max(0, Math.round(likes * 2 + comments.length * 5 + saves * 3 + shares * 6 + boost));
    return {
      id: String(p.id || ''),
      rawId: String(p.rawId != null ? p.rawId : String(p.id || '').replace(/^offline-/, '')),
      offline: !!p.offline,
      board: 'community',
      author: String(p.author || p.owner_name || 'balance 用户'),
      own: !!p.own,
      title: title,
      body: body,
      rawText: text,
      category: category,
      sport: String(p.sport || ''),
      tags: tags,
      cover: String(p.imageUrl || ''),
      emoji: String(p.emoji || ''),
      stats: stats,
      kcal: stats.kcal != null ? num(stats.kcal) : (p.kcal != null ? num(p.kcal) : null),
      time: String(p.time || ''),
      createdAt: Number.isFinite(createdMs) ? createdMs : 0,
      comments: comments,
      likes: likes,
      saves: saves,
      shares: shares,
      liked: !!p.liked,
      saved: !!p.saved,
      shared: !!p.shared,
      hot: hot,
      featured: !!stats.featured || likes >= FEATURED_LIKES
    };
  }

  /** 帖子热度：互动加权 + 24 小时内新鲜度加成 */
  function hotScore(post, now) {
    const p = post || {};
    const base = num(p.hot) || (num(p.likes) * 2 + (p.comments || []).length * 5 + num(p.saves) * 3 + num(p.shares) * 6);
    const ts = num(p.createdAt);
    if (!ts) return base;
    const ageHours = Math.max(0, ((num(now) || Date.now()) - ts) / 3600000);
    return Math.round(base + Math.max(0, 30 - ageHours) * 2);
  }

  /** 楼中楼评论解析：以「@昵称：」开头的评论视为对某人的回复 */
  function parseComment(text) {
    const raw = String(text == null ? '' : text);
    const m = raw.match(/^@([^：:]{1,30})[：:]\s*/);
    if (m) return { replyTo: m[1].trim(), body: raw.slice(m[0].length).trim() };
    return { replyTo: '', body: raw };
  }

  function formatReplyText(body, replyTo) {
    const who = String(replyTo || '').trim().slice(0, 30);
    return who ? '@' + who + '：' + String(body || '').trim() : String(body || '').trim();
  }

  /** 计算话题榜：含内置话题与用户自定义话题，按帖子数 + 热度排序 */
  function topicStats(posts) {
    const map = {};
    TOPICS.community.forEach(t => { map[t.key] = { key: t.key, icon: t.icon, desc: t.desc, count: 0, heat: 0, builtin: true }; });
    (posts || []).forEach(p => {
      const tags = Array.isArray(p.tags) && p.tags.length ? p.tags : (p.category ? [p.category] : []);
      tags.forEach(tag => {
        if (!map[tag]) map[tag] = { key: tag, icon: '#', desc: '社区话题', count: 0, heat: 0, builtin: false };
        map[tag].count += 1;
        map[tag].heat += hotScore(p);
      });
    });
    return Object.keys(map).map(k => map[k]).sort((a, b) => (b.heat - a.heat) || (b.count - a.count) || a.key.localeCompare(b.key, 'zh-CN'));
  }

  function topPosts(posts, limit) {
    const n = Math.max(0, num(limit) || 5);
    return (posts || []).slice().sort((a, b) => hotScore(b) - hotScore(a)).slice(0, n);
  }

  function communityStats(posts) {
    const list = posts || [];
    const authors = {};
    let likes = 0, comments = 0;
    list.forEach(p => {
      if (p.author) authors[p.author] = 1;
      likes += num(p.likes);
      comments += (p.comments || []).length;
    });
    return { posts: list.length, authors: Object.keys(authors).length, likes: likes, comments: comments };
  }

  function matchQuery(post, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    const hay = [
      post.title, post.body, post.rawText, post.author, post.category, post.sport,
      (post.tags || []).join(' '),
      (post.comments || []).map(c => (c.text || '') + ' ' + (c.author || '')).join(' ')
    ].join(' ').toLowerCase();
    return hay.indexOf(q) >= 0;
  }

  /**
   * 统一筛选与排序。
   * opts: { category, tag, query, sort('latest'|'hot'|'featured'|'following'),
   *         view('all'|'mine'|'saved'|'following'), followed:[], savedIds:[], now }
   */
  function filterPosts(posts, opts) {
    const o = opts || {};
    const followed = o.followed || [];
    const savedIds = o.savedIds || [];
    let list = (posts || []).filter(p => {
      if (o.category && o.category !== 'all' && p.category !== o.category) return false;
      if (o.tag && (p.tags || []).indexOf(o.tag) < 0 && p.category !== o.tag) return false;
      if (o.view === 'mine' && !p.own) return false;
      if (o.view === 'saved' && savedIds.indexOf(String(p.id)) < 0 && !p.saved) return false;
      if ((o.view === 'following' || o.sort === 'following') && followed.indexOf(p.author) < 0) return false;
      return matchQuery(p, o.query);
    });
    const sort = o.sort || 'latest';
    list = list.slice().sort((a, b) => {
      if (sort === 'hot') return hotScore(b, o.now) - hotScore(a, o.now) || b.createdAt - a.createdAt;
      if (sort === 'featured') return (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || hotScore(b, o.now) - hotScore(a, o.now);
      return b.createdAt - a.createdAt || hotScore(b, o.now) - hotScore(a, o.now);
    });
    return list;
  }

  function paginate(list, page, size) {
    const sz = Math.max(1, num(size) || PAGE_SIZE);
    const total = (list || []).length;
    const pages = Math.max(1, Math.ceil(total / sz));
    const cur = Math.min(Math.max(1, num(page) || 1), pages);
    return {
      items: (list || []).slice((cur - 1) * sz, cur * sz),
      page: cur,
      pages: pages,
      hasMore: cur < pages
    };
  }

  const Forum = {
    CATEGORIES, TOPICS, CATEGORY_LABELS, CATEGORY_TO_TOPIC, normalizeCategory,
    PAGE_SIZE, FEATURED_LIKES,
    num, clip, extractTags, stripMeta, deriveTitle, timeToMs, parsePost,
    hotScore, parseComment, formatReplyText, topicStats, topPosts,
    communityStats, matchQuery, filterPosts, paginate
  };

  global.BalanceCommunityForum = Forum;
})(window);
