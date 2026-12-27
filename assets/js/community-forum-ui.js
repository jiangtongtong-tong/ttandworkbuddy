/**
 * balance · 饮食 / 运动社区论坛化界面
 * 小红书式双列图文瀑布流（真实封面 / 多图轮播 / 话题与数据） + 论坛侧栏（话题榜 / 热帖榜 / 达人榜 / 我的主页）。
 * 通过覆盖 BalanceApp 的社区渲染与绑定入口接入，不改云端表结构，
 * 所有互动均沿用 app.js 的云端 / 本地双路径。
 */
(function (global) {
  'use strict';

  const F = global.BalanceCommunityForum;
  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nl2br = s => esc(s).replace(/\r?\n/g, '<br />');
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* 无焦点或非安全上下文时回退到 execCommand */ }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.focus();
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch (e) { return false; }
  }
  const S = () => global.BalanceStore;
  const A = () => global.BalanceApp;
  const C = () => global.BalanceCommunityCloud;

  const AVATAR_GRADIENTS = [
    'linear-gradient(135deg,#d9f4e6,#a7e3c6)',
    'linear-gradient(135deg,#dceeff,#a9d3f5)',
    'linear-gradient(135deg,#ffead6,#f7cba0)',
    'linear-gradient(135deg,#ffe0e9,#f7b6c9)',
    'linear-gradient(135deg,#e6e2ff,#c2b8f8)',
    'linear-gradient(135deg,#e6f3d8,#bedfa0)'
  ];

  /** 内置示例笔记的多图画廊：让离线/演示内容也具备小红书式图文层次 */
  const LOOKBOOK = {
    p1: ['assets/images/food-salad-bowl.jpg', 'assets/images/food-balanced-meal.jpg', 'assets/images/food-healthy-plate.jpg'],
    p2: ['assets/images/food-grilled.jpg', 'assets/images/food-yogurt-bowl.jpg'],
    p3: ['assets/images/food-breakfast.jpg', 'assets/images/food-yogurt-bowl.jpg'],
    p4: ['assets/images/food-veggie-bowl.jpg', 'assets/images/food-salad-bowl.jpg'],
    p5: ['assets/images/food-balanced-meal.jpg', 'assets/images/food-breakfast.jpg'],
    p6: ['assets/images/food-healthy-plate.jpg', 'assets/images/food-veggie-bowl.jpg'],
    p7: ['assets/images/food-yogurt-bowl.jpg', 'assets/images/food-grilled.jpg'],
    p8: ['assets/images/food-grilled.jpg', 'assets/images/food-salad-bowl.jpg'],
    s1: ['assets/images/sport/morning-run.jpg', 'assets/images/market/1.jpg'],
    s2: ['assets/images/sport/cycling.jpg', 'assets/images/market/6.jpg'],
    s3: ['assets/images/sport/morning-run.jpg', 'assets/images/sport/yoga-stretch.jpg'],
    s4: ['assets/images/sport/strength.jpg', 'assets/images/market/4.jpg'],
    s5: ['assets/images/sport/yoga-stretch.jpg', 'assets/images/market/5.jpg'],
    s6: ['assets/images/market/1.jpg', 'assets/images/sport/morning-run.jpg'],
    s7: ['assets/images/market/5.jpg', 'assets/images/sport/yoga-stretch.jpg'],
    s8: ['assets/images/market/10.jpg', 'assets/images/market/12.jpg']
  };

  function withLookbook(posts) {
    return posts.map(p => {
      const key = String(p.rawId || p.id || '').replace(/^offline-/, '');
      const gallery = LOOKBOOK[key];
      if (!gallery) return p;
      return Object.assign({}, p, { cover: p.cover || gallery[0], gallery: gallery });
    });
  }

  function galleryOf(p) {
    if (p && Array.isArray(p.gallery) && p.gallery.length) return p.gallery;
    return (p && p.cover) ? [p.cover] : [];
  }

  const state = {
    food: { category: 'all', tag: '', query: '', sort: 'latest', view: 'all', layout: 'grid', page: 1, cache: [], ready: false },
    sport: { category: 'all', tag: '', query: '', sort: 'latest', view: 'all', layout: 'grid', page: 1, cache: [], ready: false },
    detail: null,
    composer: null
  };

  function hashOf(str) {
    let h = 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h;
  }

  function avatarHTML(author, cls) {
    const name = String(author || 'balance 用户');
    const g = AVATAR_GRADIENTS[hashOf(name) % AVATAR_GRADIENTS.length];
    return '<span class="cf-avatar ' + (cls || '') + '" style="--av-bg:' + g + '">' + esc(name.charAt(0).toUpperCase()) + '</span>';
  }

  function catLabel(p) {
    if (p.board === 'food') return p.category || '饮食笔记';
    const c = (global.BalanceData && global.BalanceData.SPORT_CATEGORIES && global.BalanceData.SPORT_CATEGORIES[p.category]) || { label: p.category || '分享', icon: '🏃' };
    return c.icon + ' ' + c.label;
  }

  function metaLineHTML(p) {
    if (p.board === 'sport' && p.stats && (p.stats.minutes || p.stats.distance || p.stats.kcal)) {
      return '<div class="cf-meta-line">' +
        (p.stats.minutes ? '<span>⏱ ' + esc(p.stats.minutes) + ' 分钟</span>' : '') +
        (p.stats.distance ? '<span>📏 ' + esc(p.stats.distance) + ' km</span>' : '') +
        (p.stats.kcal ? '<span>🔥 ' + esc(p.stats.kcal) + ' kcal</span>' : '') +
        '</div>';
    }
    if (p.board === 'food' && p.kcal != null) {
      return '<div class="cf-meta-line"><span>🔥 约 ' + esc(p.kcal) + ' kcal</span></div>';
    }
    return '';
  }

  function tagsHTML(p, limit) {
    const tags = (p.tags || []).slice(0, limit || 3);
    return tags.length ? '<div class="cf-tags">' + tags.map(t => '<button type="button" class="cf-tag" data-topic="' + esc(t) + '">#' + esc(t) + '</button>').join('') + '</div>' : '';
  }

  function cardHTML(p) {
    const likeCls = p.liked ? ' liked' : '';
    const saveCls = p.saved ? ' saved' : '';
    const gallery = galleryOf(p);
    const badge = p.featured ? '<span class="cf-cover-badge">精华</span>' : (p.own ? '<span class="cf-cover-badge own">我的</span>' : '');
    const multi = gallery.length > 1 ? '<span class="cf-cover-multi">▤ ' + gallery.length + '</span>' : '';
    const cover = gallery.length
      ? '<img class="cf-cover-img" src="' + esc(gallery[0]) + '" alt="' + esc(p.title) + '" loading="lazy" />'
      : '<div class="cf-cover-emoji">' + esc(p.emoji || (p.board === 'food' ? '🥗' : '🏃')) + '</div>';
    return '<article class="cf-card post-card' + (state[p.board].layout === 'list' ? ' cf-card-list' : '') +
      '" data-id="' + esc(p.id) + '" data-offline="' + (p.offline ? '1' : '0') + '" data-raw-id="' + esc(p.rawId) + '" tabindex="0">' +
      '<div class="cf-cover">' + cover +
        '<div class="cf-cover-tags"><span class="cf-cover-cat">' + esc(catLabel(p)) + '</span>' + badge + '</div>' + multi +
        '<button type="button" class="cf-cover-save post-action' + saveCls + '" data-act="save" aria-label="收藏" aria-pressed="' + p.saved + '">' + (p.saved ? '★' : '☆') + '</button>' +
      '</div>' +
      '<div class="cf-card-body">' +
        '<h3 class="cf-card-title">' + esc(p.title) + '</h3>' +
        '<p class="cf-excerpt" title="' + esc(p.rawText) + '">' + esc(p.rawText) + '</p>' +
        tagsHTML(p, 3) +
        metaLineHTML(p) +
        '<div class="cf-card-foot">' +
          '<span class="cf-author">' + avatarHTML(p.author, 'mini') + '<b>' + esc(p.author) + '</b><small>' + esc(p.time) + '</small></span>' +
          '<button type="button" class="cf-like post-action like' + likeCls + '" data-act="like" aria-label="点赞" aria-pressed="' + p.liked + '">' +
            (p.liked ? '♥' : '♡') + ' ' + esc(p.likes) + '</button>' +
        '</div>' +
      '</div>' +
    '</article>';
  }

  function emptyHTML(board, st) {
    const filtered = st.tag || st.query || st.category !== 'all' || st.view !== 'all' || st.sort === 'following';
    const msg = filtered
      ? '没有符合条件的笔记，换个话题或关键词试试吧。'
      : (board === 'food' ? '还没有饮食笔记，来分享你的第一餐吧。' : '还没有运动笔记，来发第一条吧。');
    return '<div class="cf-empty"><div class="cf-empty-ico">' + (filtered ? '🔎' : (board === 'food' ? '🥗' : '🏃')) + '</div><p>' + esc(msg) + '</p>' +
      '<button type="button" class="btn-dark" data-compose="' + board + '">✎ 写第一篇笔记</button></div>';
  }

  function topicStripHTML(board, posts, st) {
    const list = F.topicStats(posts, board).slice(0, 7);
    if (st.tag && !list.some(t => t.key === st.tag)) list.push({ key: st.tag, icon: '✦', count: 0, heat: 0 });
    return '<button type="button" class="cf-topic-pill' + (!st.tag ? ' active' : '') + '" data-topic="">全部话题</button>' +
      list.map(t => '<button type="button" class="cf-topic-pill' + (st.tag === t.key ? ' active' : '') + '" data-topic="' + esc(t.key) + '">' +
        '<span>' + esc(t.icon) + '</span> #' + esc(t.key) + (t.count ? '<small>' + t.count + '</small>' : '') + '</button>').join('');
  }

  function authorRank(posts, limit) {
    const map = {};
    (posts || []).forEach(p => {
      const a = String(p.author || 'balance 用户');
      if (!map[a]) map[a] = { author: a, posts: 0, likes: 0 };
      map[a].posts += 1;
      map[a].likes += Number(p.likes) || 0;
    });
    return Object.keys(map).map(k => map[k])
      .sort((a, b) => (b.likes + b.posts * 20) - (a.likes + a.posts * 20))
      .slice(0, limit || 4);
  }

  function sidebarHTML(board, posts, st) {
    const stats = F.communityStats(posts);
    const creators = authorRank(posts, 4);
    const followed = (S() && S().getFollowing) ? S().getFollowing() : [];
    const topics = F.topicStats(posts, board).slice(0, 6);
    const tops = F.topPosts(posts, 5);
    const maxHeat = Math.max(1, ...topics.map(t => t.heat));
    const following = state[board].followingCount || 0;
    const saved = state[board].savedCount || 0;
    const isFood = board === 'food';
    return '' +
      '<div class="cf-side-card cf-side-author">' +
        '<div class="cf-side-me">' + avatarHTML((S() && S().currentUser()) || '我') +
          '<div><b>' + esc((S() && S().currentUser()) || '本地用户') + '</b><small>' + (isFood ? '记录每一餐，慢慢变好' : '每一次坚持都算数') + '</small></div></div>' +
        '<button type="button" class="btn-dark btn-block cf-side-compose" data-compose="' + board + '">✎ ' + (isFood ? '写一篇饮食笔记' : '写一篇运动笔记') + '</button>' +
        '<div class="cf-side-quick">' +
          '<button type="button" class="' + (st.view === 'mine' ? 'active' : '') + '" data-view="mine">我的发布</button>' +
          '<button type="button" class="' + (st.view === 'saved' ? 'active' : '') + '" data-view="saved">我的收藏 ' + (saved ? '<i>' + saved + '</i>' : '') + '</button>' +
          '<button type="button" class="' + (st.view === 'following' ? 'active' : '') + '" data-view="following">我的关注 ' + (following ? '<i>' + following + '</i>' : '') + '</button>' +
        '</div>' +
        '<a class="cf-side-entry" href="#challenges" data-nav="challenges">🏅 打卡挑战中心 →</a>' +
      '</div>' +
      '<div class="cf-side-card cf-side-stats">' +
        '<div class="cf-side-title">📊 社区数据</div>' +
        '<div class="cf-stat-grid"><div><b>' + stats.posts + '</b><span>笔记</span></div><div><b>' + stats.authors + '</b><span>创作者</span></div>' +
        '<div><b>' + stats.likes + '</b><span>获赞</span></div><div><b>' + stats.comments + '</b><span>评论</span></div></div>' +
      '</div>' +
      '<div class="cf-side-card">' +
        '<div class="cf-side-title">🔥 ' + (isFood ? '热门话题榜' : '热门运动话题') + '</div>' +
        '<div class="cf-topic-rank">' + topics.map((t, i) =>
          '<button type="button" class="cf-rank-topic' + (st.tag === t.key ? ' active' : '') + '" data-topic="' + esc(t.key) + '">' +
            '<i>' + (i + 1) + '</i><span>' + esc(t.icon) + ' #' + esc(t.key) + '</span><small>' + t.heat + '</small>' +
            '<b style="width:' + Math.round(t.heat / maxHeat * 100) + '%"></b></button>').join('') + '</div>' +
      '</div>' +
      '<div class="cf-side-card">' +
        '<div class="cf-side-title">🏆 热帖榜</div>' +
        '<div class="cf-hot-list">' + (tops.length ? tops.map((p, i) =>
          '<button type="button" class="cf-hot-item" data-open="' + esc(p.id) + '">' +
            '<i>' + (i + 1) + '</i><span class="cf-hot-text"><b>' + esc(p.title) + '</b><small>' + esc(p.author) + ' · ♥ ' + p.likes + '</small></span></button>').join('')
          : '<p class="cf-side-empty">暂无热帖</p>') + '</div>' +
      '</div>' +
      '<div class="cf-side-card">' +
        '<div class="cf-side-title">✨ 活跃达人榜</div>' +
        '<div class="cf-creator-list">' + (creators.length ? creators.map((c, i) => {
          const on = followed.indexOf(c.author) >= 0;
          return '<div class="cf-creator">' + avatarHTML(c.author, 'mini') +
            '<div class="cf-creator-info"><b>' + esc(c.author) + '</b><small>' + c.posts + ' 篇 · ♥ ' + c.likes + '</small></div>' +
            '<button type="button" class="cf-creator-follow' + (on ? ' active' : '') + '" data-act="follow" data-author="' + esc(c.author) + '">' + (on ? '已关注' : '+ 关注') + '</button></div>';
        }).join('') : '<p class="cf-side-empty">暂无创作者</p>') + '</div>' +
      '</div>' +
      '<p class="cf-side-note">🔒 ' + (isFood ? '只公开你主动发布的内容与照片。' : '轨迹坐标与个人定位永不公开，分享仅含汇总数据。') + '</p>';
  }

  function renderBoard(board) {
    const st = state[board];
    const raw = (A() && A().feedRows) ? A().feedRows(board) : [];
    const posts = withLookbook(raw.map(r => F.parsePost(r, board)));
    st.cache = posts;
    const store = S();
    const bookmarks = store && store.getBookmarks ? store.getBookmarks() : [];
    const following = store && store.getFollowing ? store.getFollowing() : [];
    st.followingCount = following.length;
    st.savedCount = bookmarks.length;
    const filtered = F.filterPosts(posts, {
      category: st.category, tag: st.tag, query: st.query, sort: st.sort, view: st.view,
      followed: following, savedIds: bookmarks
    });
    const pg = F.paginate(filtered, st.page, F.PAGE_SIZE);

    const boardKey = board === 'food' ? 'food' : 'sport';
    const ids = boardKey === 'food'
      ? { strip: '#foodTopicStrip', side: '#foodSidebar', grid: '#feed', count: '#foodFeedCount', more: '#foodLoadMore', tabs: '#foodFeedTabs', views: '#foodViews', sort: '#foodSort', search: '#foodSearch', layout: '#foodLayout' }
      : { strip: '#sportTopicStrip', side: '#sportSidebar', grid: '#sportFeed', count: '#sportFeedCount', more: '#sportLoadMore', tabs: '#sportFeedTabs', views: '#sportViews', sort: '#sportSort', search: '#sportSearch', layout: '#sportLayout' };

    if ($(ids.strip)) $(ids.strip).innerHTML = topicStripHTML(board, posts, st);
    if ($(ids.side)) $(ids.side).innerHTML = sidebarHTML(board, posts, st);
    const grid = $(ids.grid);
    if (grid) {
      grid.className = 'feed cf-grid' + (st.layout === 'list' ? ' cf-list' : '');
      grid.innerHTML = pg.items.length ? pg.items.map(cardHTML).join('') : emptyHTML(board, st);
    }
    if ($(ids.count)) $(ids.count).textContent = pg.items.length ? filtered.length + ' 篇笔记' : '';
    if ($(ids.more)) $(ids.more).hidden = !pg.hasMore;
    if ($(ids.sort)) $(ids.sort).value = st.sort;
    if ($(ids.search) && $(ids.search).value !== st.query) $(ids.search).value = st.query;
    Array.from(document.querySelectorAll(ids.strip + ' [data-topic], ' + ids.side + ' [data-topic]')).forEach(el => {
      el.classList.toggle('active', el.getAttribute('data-topic') === st.tag);
    });
    $$(ids.tabs + ' .feed-tab').forEach(b => b.classList.toggle('active', b.getAttribute('data-filter') === st.category));
    $$(ids.views + ' .cf-view').forEach(b => b.classList.toggle('active', b.getAttribute('data-view') === st.view));
    $$(ids.layout + ' .cf-layout-btn').forEach(b => b.classList.toggle('active', b.getAttribute('data-layout') === st.layout));
    st.ready = true;
    if (state.detail) refreshDetail();
    return pg.items;
  }

  function setCategory(board, cat) {
    state[board].category = cat;
    state[board].page = 1;
    renderBoard(board);
  }

  function setTag(board, tag) {
    const st = state[board];
    st.tag = st.tag === tag ? '' : tag;
    st.page = 1;
    renderBoard(board);
  }

  /** 幂等设置话题筛选，供打卡挑战中心跳转到对应社区话题 */
  function focusTag(board, tag) {
    if (!state[board]) return;
    state[board].tag = tag || '';
    state[board].page = 1;
    renderBoard(board);
  }

  function setView(board, view) {
    const st = state[board];
    st.view = view;
    st.page = 1;
    if (view === 'following') st.sort = 'latest';
    renderBoard(board);
  }

  /* ---------- 互动：点赞 / 收藏 / 转发 / 关注 ---------- */
  async function onReaction(board, btn, card) {
    const act = btn.getAttribute('data-act') || 'like';
    const app = A();
    if (!app || !app.ensureSocialLogin()) return;
    const id = card.getAttribute('data-id');
    const offline = card.getAttribute('data-offline') === '1';
    const rawId = card.getAttribute('data-raw-id') || String(id).replace(/^offline-/, '');
    const wasSaved = btn.classList.contains('saved');
    btn.disabled = true;
    try {
      if (offline) {
        S().toggleInteraction(board, rawId, act);
        app.refreshOfflineFeed();
      } else {
        await C().toggleReaction(board, id, act);
        if (act === 'save') S().toggleBookmark(id);
        await app.loadCloudFeed();
      }
      if (act === 'share') app.showToast('已转发，感谢分享', 'success');
      else if (act === 'save') app.showToast(wasSaved ? '已取消收藏' : '已加入我的收藏', 'success');
    } catch (err) {
      app.showToast(app.cloudErrorMessage ? app.cloudErrorMessage(err) : '操作失败，请稍后重试', 'warn');
    } finally {
      btn.disabled = false;
    }
  }

  async function toggleFollow(author) {
    const app = A();
    if (!app || !app.ensureSocialLogin()) return;
    const list = S().toggleFollow(author);
    app.showToast(list.indexOf(author) >= 0 ? '已关注 ' + author : '已取消关注 ' + author, 'success');
    renderBoard('food');
    renderBoard('sport');
  }

  /* ---------- 帖子详情弹窗 ---------- */
  function commentsHTML(p, board, replyTo) {
    const likes = S() && S().getCommentLikes ? S().getCommentLikes() : [];
    const list = p.comments || [];
    const parents = [], children = {};
    list.forEach((c, idx) => {
      const parsed = F.parseComment(c.text || '');
      if (parsed.replyTo) {
        (children[parsed.replyTo] = children[parsed.replyTo] || []).push({ c: c, idx: idx, body: parsed.body, replyTo: parsed.replyTo });
      } else {
        parents.push({ c: c, idx: idx, body: parsed.body, replyTo: '' });
      }
    });
    const one = (row, nested) => {
      const key = board + ':' + p.id + ':' + row.idx;
      const liked = likes.indexOf(key) >= 0;
      const likeCount = Math.max(0, (Number(row.c.likes) || 0) + (liked ? 1 : 0));
      return '<div class="cf-comment' + (nested ? ' nested' : '') + '">' + avatarHTML(row.c.author, 'mini') +
        '<div class="cf-comment-main"><div class="cf-comment-head"><b>' + esc(row.c.author) + '</b>' +
        (row.replyTo ? '<small>回复 <em>@' + esc(row.replyTo) + '</em></small>' : '') +
        '<small>' + esc(row.c.time || '') + '</small></div>' +
        '<p>' + nl2br(row.body) + '</p>' +
        '<div class="cf-comment-acts">' +
          '<button type="button" data-cact="like" data-key="' + esc(key) + '" data-cidx="' + row.idx + '" class="' + (liked ? 'liked' : '') + '">' + (liked ? '♥' : '♡') + ' ' + likeCount + '</button>' +
          '<button type="button" data-cact="reply" data-author="' + esc(row.c.author) + '">回复</button>' +
        '</div></div></div>';
    };
    if (!list.length) return '<p class="cf-no-comment">还没有评论，来说点什么吧～</p>';
    return parents.map(row => one(row, false) + (children[row.c.author] || []).map(ch => one(ch, true)).join('')).join('') +
      // 找不到父评论的回复仍展示，避免丢失
      Object.keys(children).filter(k => !parents.some(r => r.c.author === k))
        .map(k => children[k].map(ch => one(ch, false)).join('')).join('');
  }

  function mediaHTML(p, idx) {
    const g = galleryOf(p);
    const i = Math.max(0, Math.min(Number(idx) || 0, Math.max(0, g.length - 1)));
    if (!g.length) return '<div class="cf-detail-media cf-media-empty">' + esc(p.emoji || (p.board === 'food' ? '🥗' : '🏃')) + '</div>';
    return '<div class="cf-detail-media" data-idx="' + i + '">' +
      '<img class="cf-detail-photo" src="' + esc(g[i]) + '" alt="' + esc(p.title) + '" />' +
      (g.length > 1
        ? '<button type="button" class="cf-media-nav prev" data-photo-nav="-1" aria-label="上一张">‹</button>' +
          '<button type="button" class="cf-media-nav next" data-photo-nav="1" aria-label="下一张">›</button>' +
          '<span class="cf-media-count">' + (i + 1) + ' / ' + g.length + '</span>' +
          '<div class="cf-media-dots">' + g.map((_, n) =>
            '<button type="button" class="cf-media-dot' + (n === i ? ' active' : '') + '" data-photo-dot="' + n + '" aria-label="第 ' + (n + 1) + ' 张"></button>').join('') + '</div>'
        : '') +
    '</div>';
  }

  function setPhotoIndex(delta, idx) {
    const d = state.detail;
    if (!d) return;
    const p = (state[d.board] && state[d.board].cache || []).find(x => String(x.id) === String(d.id));
    if (!p) return;
    const g = galleryOf(p);
    if (g.length < 2) return;
    d.photoIndex = idx != null ? idx : (d.photoIndex + delta + g.length) % g.length;
    const pane = document.querySelector('#cfDetailOverlay .cf-detail-media-pane');
    if (pane) pane.innerHTML = mediaHTML(p, d.photoIndex);
  }

  function detailHTML(p, board, replyTo, photoIndex) {
    const following = S().getFollowing ? S().getFollowing() : [];
    const isFollowing = following.indexOf(p.author) >= 0;
    const related = F.topPosts(state[board].cache.filter(x => x.id !== p.id), 4);
    return '<div class="cf-detail" data-board="' + board + '" data-id="' + esc(p.id) + '" data-offline="' + (p.offline ? '1' : '0') + '" data-raw-id="' + esc(p.rawId) + '">' +
      '<button type="button" class="cf-close" data-close aria-label="关闭">✕</button>' +
      '<div class="cf-detail-media-pane">' + mediaHTML(p, photoIndex) + '</div>' +
      '<div class="cf-detail-main">' +
        '<div class="cf-detail-content">' +
          '<div class="cf-detail-top"><span class="cf-card-cat">' + esc(catLabel(p)) + '</span></div>' +
          '<h2>' + esc(p.title) + '</h2>' +
          '<div class="cf-detail-author">' + avatarHTML(p.author) +
            '<div><b>' + esc(p.author) + '</b><small>' + esc(p.time) + (p.sport ? ' · ' + esc(p.sport) : '') + '</small></div>' +
            '<button type="button" class="cf-follow' + (isFollowing ? ' active' : '') + '" data-act="follow" data-author="' + esc(p.author) + '">' + (isFollowing ? '已关注' : '+ 关注') + '</button>' +
          '</div>' +
          '<div class="cf-detail-text">' + nl2br(p.rawText) + '</div>' +
          tagsHTML(p, 6) + metaLineHTML(p) +
          '<div class="cf-detail-actions">' +
            '<button type="button" class="cf-act-btn post-action like' + (p.liked ? ' liked' : '') + '" data-act="like">' + (p.liked ? '♥' : '♡') + ' ' + p.likes + ' 赞</button>' +
            '<button type="button" class="cf-act-btn post-action save' + (p.saved ? ' saved' : '') + '" data-act="save">' + (p.saved ? '★' : '☆') + ' ' + p.saves + ' 收藏</button>' +
            '<button type="button" class="cf-act-btn" data-act="comment">💬 ' + (p.comments || []).length + ' 评论</button>' +
            '<button type="button" class="cf-act-btn post-action share' + (p.shared ? ' shared' : '') + '" data-act="share">↗ ' + p.shares + ' 转发</button>' +
            '<button type="button" class="cf-act-btn" data-act="copy">🔗 复制链接</button>' +
          '</div>' +
          '<div class="cf-comments" id="cfComments">' +
            '<div class="cf-comments-head"><h4>评论 <span>' + (p.comments || []).length + '</span></h4><small>友善交流，一起坚持</small></div>' +
            '<div class="cf-comment-list">' + commentsHTML(p, board, replyTo) + '</div>' +
            (replyTo ? '<div class="cf-reply-bar">正在回复 <b>@' + esc(replyTo) + '</b> <button type="button" data-cact="cancel-reply">取消</button></div>' : '') +
            '<form class="cf-comment-form" id="cfCommentForm"><input type="text" placeholder="' + (replyTo ? '回复 @' + esc(replyTo) + '…' : '写下你的评论…') + '" maxlength="200" required /><button type="submit">发送</button></form>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<aside class="cf-detail-aside">' +
        '<div class="cf-side-title">💡 相关推荐</div>' +
        (related.length ? related.map(r => {
          const rg = galleryOf(r);
          return '<button type="button" class="cf-related" data-open="' + esc(r.id) + '">' +
            (rg.length
              ? '<span class="cf-related-cover"><img src="' + esc(rg[0]) + '" alt="" loading="lazy" /></span>'
              : '<span class="cf-related-cover cf-related-empty">' + esc(r.emoji || '✨') + '</span>') +
            '<span><b>' + esc(r.title) + '</b><small>♥ ' + r.likes + ' · ' + esc(r.author) + '</small></span></button>';
        }).join('') : '<p class="cf-side-empty">暂无推荐</p>') +
      '</aside>' +
    '</div>';
  }

  let overlaySeq = 0;
  function setScrollLock(on) {
    const app = A();
    if (app && (on ? app.lockScroll : app.unlockScroll)) {
      if (on) app.lockScroll('community-forum');
      else app.unlockScroll('community-forum');
    } else document.body.style.overflow = on ? 'hidden' : '';
  }
  function showOverlay(el, html) {
    if (!el) return;
    overlaySeq++;
    el.innerHTML = html;
    el.hidden = false;
    setScrollLock(true);
    requestAnimationFrame(() => el.classList.add('show'));
  }

  function hideOverlay(el) {
    if (!el) return;
    const seq = overlaySeq;
    el.classList.remove('show');
    setTimeout(() => {
      if (el.hidden) return;
      el.hidden = true;
      el.innerHTML = '';
      if (seq === overlaySeq) setScrollLock(false);
    }, 160);
  }

  function closeDetail() {
    state.detail = null;
    hideOverlay($('#cfDetailOverlay'));
  }

  function openDetail(board, id, options) {
    renderBoard(board);
    const p = state[board].cache.find(x => String(x.id) === String(id));
    if (!p) { (A() && A().showToast) ? A().showToast('笔记不存在或已删除', 'warn') : null; return; }
    state.detail = { board: board, id: String(id), replyTo: (options && options.replyTo) || '', photoIndex: 0 };
    showOverlay($('#cfDetailOverlay'), detailHTML(p, board, state.detail.replyTo, state.detail.photoIndex));
    if (options && options.focusComment) {
      const input = $('#cfCommentForm input');
      if (input) setTimeout(() => input.focus(), 100);
    }
  }

  function refreshDetail() {
    if (!state.detail) return;
    const d = state.detail;
    const p = state[d.board].cache.find(x => String(x.id) === String(d.id));
    const el = $('#cfDetailOverlay');
    if (!p || !el || el.hidden) { closeDetail(); return; }
    const active = document.activeElement;
    const focused = active && active.closest && active.closest('#cfCommentForm') ? active : null;
    const caret = focused ? focused.value : '';
    el.innerHTML = detailHTML(p, d.board, d.replyTo, d.photoIndex || 0);
    if (focused) {
      const input = $('#cfCommentForm input');
      if (input) { input.value = caret; input.focus(); }
    }
  }

  async function submitComment(form) {
    const d = state.detail;
    if (!d) return;
    const app = A();
    if (!app || !app.ensureSocialLogin()) return;
    const input = form.querySelector('input');
    const text = String(input.value || '').trim();
    if (!text) return;
    const p = state[d.board].cache.find(x => String(x.id) === String(d.id));
    if (!p) return;
    const finalText = d.replyTo ? F.formatReplyText(text, d.replyTo) : text;
    const btn = form.querySelector('button');
    btn.disabled = true;
    try {
      if (p.offline) {
        const comment = { author: (S() && S().currentUser()) || '本地用户', text: finalText, time: '刚刚' };
        if (d.board === 'sport') S().addSportComment(p.rawId, comment);
        else S().addPostComment(p.rawId, comment);
        app.refreshOfflineFeed();
      } else {
        await C().addComment(d.board, p.id, finalText);
        await app.loadCloudFeed();
      }
      d.replyTo = '';
      input.value = '';
      app.showToast('评论已发布', 'success');
      refreshDetail();
    } catch (err) {
      app.showToast(app.cloudErrorMessage ? app.cloudErrorMessage(err) : '评论失败，请稍后重试', 'warn');
      btn.disabled = false;
    }
  }

  /* ---------- 笔记发布器 ---------- */
  function composerTagsHTML(selected) {
    const board = state.composer.board;
    const all = (F.TOPICS[board] || []).map(t => t.key);
    (selected || []).forEach(t => { if (all.indexOf(t) < 0) all.push(t); });
    return all.map(t => '<button type="button" class="cf-pick-tag' + ((selected || []).indexOf(t) >= 0 ? ' active' : '') + '" data-tag="' + esc(t) + '">#' + esc(t) + '</button>').join('');
  }

  function coverLibrary(board) {
    const list = board === 'food'
      ? ['food-salad-bowl.jpg', 'food-breakfast.jpg', 'food-veggie-bowl.jpg', 'food-balanced-meal.jpg', 'food-healthy-plate.jpg', 'food-grilled.jpg']
      : ['sport/morning-run.jpg', 'sport/cycling.jpg', 'sport/yoga-stretch.jpg', 'sport/strength.jpg', 'market/1.jpg', 'market/5.jpg'];
    return list.map(f => 'assets/images/' + f);
  }

  function composerHTML(board, preset) {
    const isFood = board === 'food';
    const draft = (preset && (preset.text || preset.title)) ? null : (S() && S().getForumDraft ? S().getForumDraft(board) : null);
    const title = (preset && preset.title) || (draft && draft.title) || '';
    const text = (preset && preset.text) || (draft && draft.text) || '';
    const tags = (preset && preset.tags) || (draft && draft.tags) || [];
    const sport = (preset && preset.sport) || '跑步';
    const category = (preset && preset.category) || (isFood ? '减脂' : 'share');
    const logs = (S() && S().getLog) ? S().getLog() : [];
    return '<div class="cf-composer" data-board="' + board + '">' +
      '<div class="cf-composer-head"><div><h3>✎ ' + (isFood ? '写一篇饮食笔记' : '写一篇运动笔记') + '</h3><p>' +
        (isFood ? '记录每一餐与话题，让坚持有迹可循' : '分享打卡、心得或疑问，轨迹坐标永不公开') + '</p></div>' +
        '<button type="button" class="cf-close" data-close aria-label="关闭">✕</button></div>' +
      '<form id="cfComposerForm">' +
        '<div class="cf-field"><input type="text" id="cfPostTitle" maxlength="40" placeholder="给笔记起个标题（选填，留空自动提取）" value="' + esc(title) + '" /></div>' +
        '<div class="cf-field"><textarea id="cfPostText" rows="6" maxlength="1000" placeholder="' +
          (isFood ? '今天吃了什么？分享食材、做法或心得…\n也可以用 #话题 标记内容' : '说说这次运动的感受、问题或经验…\n也可以用 #话题 标记内容') + '">' + esc(text) + '</textarea>' +
          '<span class="cf-count" id="cfCharCount">' + text.length + ' / 1000</span></div>' +
        '<div class="cf-pick-wrap"><div class="cf-pick-label">选择话题 <small>最多 3 个</small></div>' +
          '<div class="cf-pick-tags" id="cfPickTags">' + composerTagsHTML(tags) + '</div>' +
          '<div class="cf-custom-tag"><input type="text" id="cfCustomTag" maxlength="12" placeholder="自定义话题，回车添加" /><button type="button" id="cfAddTag">添加</button></div></div>' +
        (isFood
          ? '<div class="cf-composer-row"><label>目标分类<select id="cfPostGoal"><option value="减脂"' + (category === '减脂' ? ' selected' : '') + '>减脂</option><option value="增肌"' + (category === '增肌' ? ' selected' : '') + '>增肌</option><option value="塑形"' + (category === '塑形' ? ' selected' : '') + '>塑形</option></select></label>' +
            '<label>估算热量（kcal，选填）<input type="number" id="cfPostKcal" min="0" max="5000" placeholder="例如 420" /></label></div>'
          : '<div class="cf-composer-row"><label>笔记分类<select id="cfPostCategory"><option value="help"' + (category === 'help' ? ' selected' : '') + '>🙋 求助</option><option value="tip"' + (category === 'tip' ? ' selected' : '') + '>💡 心得</option><option value="share"' + (category === 'share' ? ' selected' : '') + '>🏃 打卡分享</option></select></label>' +
            '<label>运动项目<select id="cfPostSport">' + ['跑步', '慢走', '骑行', '力量训练', '瑜伽', '其他'].map(x => '<option value="' + x + '"' + (sport === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label></div>' +
            '<div class="cf-composer-row"><label>关联打卡（选填）<select id="cfPostLog"><option value="">不关联</option>' +
              logs.slice(0, 10).map(e => '<option value="' + esc(e.id) + '">' + esc(e.date) + ' ' + esc(e.typeLabel || '运动') + ' ' + esc(e.minutes || 0) + ' 分钟</option>').join('') + '</select></label></div>') +
        '<details class="cf-upload-fold"><summary>＋ 添加' + (isFood ? '餐食' : '运动') + '照片（可选）</summary>' +
        '<div class="cf-library-label">从精选图库选择</div>' +
        '<div class="cf-library">' + coverLibrary(board).map(src =>
          '<button type="button" class="cf-library-item" data-cover="' + esc(src) + '" aria-label="选用配图"><img src="' + esc(src) + '" alt="" loading="lazy" /></button>').join('') + '</div>' +
        '<label class="cf-upload" id="cfUploadZone"><input type="file" id="cfPostImage" accept="image/*" aria-label="选择配图" /><span>或上传本地照片（自动压缩）</span></label>' +
        '<img id="cfPostPreview" class="cf-preview" alt="配图预览" hidden /><button type="button" class="cf-remove-img" id="cfRemoveImg" hidden>移除照片</button></details>' +
        (draft ? '<p class="cf-draft-note">📝 已恢复上次未发布的草稿</p>' : '') +
        '<p class="cf-form-note">☁️ ' + (board === 'food' ? '照片上传到云存储' : '只分享汇总数据，轨迹坐标不公开') + '；内容仅公开你主动发布的部分。</p>' +
        '<div class="cf-composer-foot"><button type="button" class="btn-outline" data-close>取消</button>' +
          '<button type="submit" class="btn-dark" id="cfPublishBtn">发布笔记</button></div>' +
      '</form></div>';
  }

  function openComposer(board, preset) {
    const app = A();
    if (!app || !app.ensureSocialLogin()) return;
    state.composer = { board: board, tags: (preset && preset.tags) ? preset.tags.slice(0, 3) : [], image: null };
    showOverlay($('#cfComposerOverlay'), composerHTML(board, preset));
    bindComposerEvents();
  }

  function closeComposer() {
    saveDraft();
    state.composer = null;
    hideOverlay($('#cfComposerOverlay'));
  }

  function bindComposerEvents() {
    const el = $('#cfComposerOverlay');
    const c = state.composer;
    if (!el || !c) return;
    const board = c.board;
    el.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeComposer));
    const textInput = $('#cfPostText');
    if (textInput) textInput.addEventListener('input', () => {
      const cnt = $('#cfCharCount');
      if (cnt) cnt.textContent = textInput.value.length + ' / 1000';
      saveDraft();
    });
    const titleInput = $('#cfPostTitle');
    if (titleInput) titleInput.addEventListener('input', saveDraft);
    $('#cfPickTags').addEventListener('click', e => {
      const btn = e.target.closest('[data-tag]');
      if (!btn) return;
      const tag = btn.getAttribute('data-tag');
      const idx = c.tags.indexOf(tag);
      if (idx >= 0) c.tags.splice(idx, 1);
      else if (c.tags.length < 3) c.tags.push(tag);
      else { (A() && A().showToast) ? A().showToast('最多选择 3 个话题', 'warn') : null; return; }
      $('#cfPickTags').innerHTML = composerTagsHTML(c.tags);
      saveDraft();
    });
    const addCustomTag = () => {
      const inp = $('#cfCustomTag');
      const tag = String(inp.value || '').replace(/^#/, '').trim().slice(0, 12);
      if (!tag) return;
      if (c.tags.indexOf(tag) < 0 && c.tags.length < 3) c.tags.push(tag);
      inp.value = '';
      $('#cfPickTags').innerHTML = composerTagsHTML(c.tags);
      saveDraft();
    };
    $('#cfAddTag').addEventListener('click', addCustomTag);
    $('#cfCustomTag').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addCustomTag(); } });

    const lib = el.querySelector('.cf-library');
    if (lib) lib.addEventListener('click', e => {
      const btn = e.target.closest('[data-cover]');
      if (!btn) return;
      c.image = btn.getAttribute('data-cover');
      lib.querySelectorAll('.cf-library-item').forEach(x => x.classList.toggle('active', x === btn));
      const prev = $('#cfPostPreview');
      prev.src = c.image;
      prev.hidden = false;
      $('#cfRemoveImg').hidden = false;
      $('#cfUploadZone').querySelector('span').textContent = '已选用图库配图，可上传本地照片替换';
    });

    const fileInput = $('#cfPostImage');
    fileInput.addEventListener('change', e => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const app = A();
      const err = app && app.validateImageFile ? app.validateImageFile(file) : (file.size > 10 * 1024 * 1024 ? '图片不能超过 10 MB' : null);
      if (err) { app.showToast(err, 'warn'); fileInput.value = ''; return; }
      const done = dataUrl => {
        c.image = dataUrl;
        const prev = $('#cfPostPreview');
        prev.src = dataUrl;
        prev.hidden = false;
        $('#cfRemoveImg').hidden = false;
        $('#cfUploadZone').querySelector('span').textContent = '已选择照片（已压缩），点击可更换';
        fileInput.value = '';
      };
      if (app && app.readCompressedImage) app.readCompressedImage(file, done, () => { app.showToast('照片读取失败，请重试', 'warn'); fileInput.value = ''; });
      else {
        const r = new FileReader();
        r.onload = () => done(String(r.result));
        r.onerror = () => app.showToast('照片读取失败，请重试', 'warn');
        r.readAsDataURL(file);
      }
    });
    $('#cfRemoveImg').addEventListener('click', () => {
      c.image = null;
      $('#cfPostPreview').hidden = true;
      $('#cfRemoveImg').hidden = true;
      $('#cfUploadZone').querySelector('span').textContent = '＋ 添加照片（可选，自动压缩）';
    });
    $('#cfComposerForm').addEventListener('submit', submitComposer);
  }

  function saveDraft() {
    const c = state.composer;
    if (!c || !S() || !S().setForumDraft) return;
    const title = $('#cfPostTitle'), text = $('#cfPostText');
    if (!title || !text) return;
    S().setForumDraft(c.board, { title: title.value, text: text.value, tags: c.tags, image: !!c.image });
  }

  function syncLogs(logs) {
    const sel = $('#cfPostLog');
    if (!sel) return;
    sel.innerHTML = '<option value="">不关联</option>' + (logs || []).slice(0, 10).map(e =>
      '<option value="' + esc(e.id) + '">' + esc(e.date) + ' ' + esc(e.typeLabel || '运动') + ' ' + esc(e.minutes || 0) + ' 分钟</option>').join('');
  }

  async function submitComposer(e) {
    e.preventDefault();
    const c = state.composer;
    const app = A();
    if (!c || !app) return;
    const board = c.board;
    const isFood = board === 'food';
    const title = String($('#cfPostTitle').value || '').trim().slice(0, 40);
    const text = String($('#cfPostText').value || '').trim();
    if (!text && !c.image) { app.showToast('写点什么或上传一张照片吧', 'warn'); return; }
    const category = isFood ? $('#cfPostGoal').value : $('#cfPostCategory').value;
    const tags = c.tags.slice(0, 3);
    const tagSuffix = tags.map(t => ' #' + t).join('');
    const fullText = (text || (isFood ? '分享我的健康一餐 📷' : '分享我的运动瞬间 📷')) + tagSuffix;
    const kcalEl = $('#cfPostKcal');
    const kcal = kcalEl && kcalEl.value !== '' ? Math.max(0, Math.min(5000, Number(kcalEl.value) || 0)) : null;
    const logId = !isFood && $('#cfPostLog') ? $('#cfPostLog').value : '';
    const log = logId && S().getLog ? S().getLog().find(x => x.id === logId) : null;
    const stats = { title: title, tags: tags };
    if (isFood && kcal != null) stats.kcal = kcal;
    if (!isFood && log) {
      stats.minutes = log.minutes || 0;
      stats.distance = log.distance || 0;
      stats.kcal = log.kcal || 0;
    }
    const sport = !isFood ? $('#cfPostSport').value : '';
    const submit = $('#cfPublishBtn');
    submit.disabled = true;
    submit.textContent = '发布中…';
    const cloudMode = !!(C() && C().isLoggedIn()) && !app.offlineFeed;
    try {
      if (cloudMode) {
        let imagePath = null;
        if (c.image) {
          if (c.image.indexOf('assets/images/') === 0) imagePath = c.image;
          else { app.showToast('正在上传照片…'); imagePath = await C().uploadImage(c.image); }
        }
        await C().addPost(board, {
          category: category, sport: sport || undefined, text: fullText,
          imagePath: imagePath, emoji: imagePath ? null : (isFood ? '🍽️' : '🏃'), stats: stats
        });
      } else {
        const row = {
          id: 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
          author: (S() && S().currentUser()) || '本地用户',
          category: category, title: title, tags: tags, text: fullText,
          emoji: c.image ? '' : (isFood ? '🍽️' : '🏃'),
          image_path: c.image || '', stats: stats,
          likes: 0, time: '刚刚', comments: []
        };
        if (!isFood) row.sport = sport;
        if (isFood && kcal != null) row.kcal = kcal;
        if (isFood) S().addPost(row); else S().addSportPost(row);
      }
      S().setForumDraft(board, null);
      state.composer = null;
      hideOverlay($('#cfComposerOverlay'));
      state[board].page = 1;
      state[board].view = 'all';
      state[board].tag = '';
      await app.loadCloudFeed();
      app.showToast(cloudMode ? '发布成功，已同步到社区' : '发布成功，已保存到本机', 'success');
    } catch (err) {
      app.showToast(app.cloudErrorMessage ? app.cloudErrorMessage(err) : '发布失败，请稍后重试', 'warn');
      submit.disabled = false;
      submit.textContent = '发布笔记';
    }
  }

  /* ---------- 事件绑定 ---------- */
  function idsOf(board) {
    return board === 'food'
      ? { strip: '#foodTopicStrip', side: '#foodSidebar', grid: '#feed', tabs: '#foodFeedTabs', views: '#foodViews', sort: '#foodSort', search: '#foodSearch', layout: '#foodLayout', more: '#foodLoadMore' }
      : { strip: '#sportTopicStrip', side: '#sportSidebar', grid: '#sportFeed', tabs: '#sportFeedTabs', views: '#sportViews', sort: '#sportSort', search: '#sportSearch', layout: '#sportLayout', more: '#sportLoadMore' };
  }

  function initBoard(board) {
    const st = state[board];
    if (st.ready) { renderBoard(board); return; }
    const ids = idsOf(board);
    if (!$(ids.grid)) return;
    $$(ids.tabs + ' .feed-tab').forEach(btn => btn.addEventListener('click', () => setCategory(board, btn.getAttribute('data-filter'))));
    $$(ids.views + ' .cf-view').forEach(btn => btn.addEventListener('click', () => setView(board, btn.getAttribute('data-view'))));
    $$(ids.layout + ' .cf-layout-btn').forEach(btn => btn.addEventListener('click', () => { st.layout = btn.getAttribute('data-layout'); renderBoard(board); }));
    if ($(ids.sort)) $(ids.sort).addEventListener('change', e => { st.sort = e.target.value; st.page = 1; renderBoard(board); });
    if ($(ids.search)) {
      let timer = null;
      $(ids.search).addEventListener('input', e => {
        clearTimeout(timer);
        timer = setTimeout(() => { st.query = e.target.value.trim(); st.page = 1; renderBoard(board); }, 160);
      });
    }
    if ($(ids.more)) $(ids.more).addEventListener('click', () => { st.page += 1; renderBoard(board); });
    const onTopicClick = e => {
      const btn = e.target.closest('[data-topic]');
      if (btn) setTag(board, btn.getAttribute('data-topic'));
    };
    if ($(ids.strip)) $(ids.strip).addEventListener('click', onTopicClick);
    if ($(ids.side)) $(ids.side).addEventListener('click', e => {
      const nav = e.target.closest('[data-nav]');
      if (nav) { e.preventDefault(); if (A() && A().goPage) A().goPage(nav.getAttribute('data-nav'), true); return; }
      const compose = e.target.closest('[data-compose]');
      if (compose) { e.preventDefault(); openComposer(compose.getAttribute('data-compose') || board); return; }
      const open = e.target.closest('[data-open]');
      if (open) { openDetail(board, open.getAttribute('data-open')); return; }
      const view = e.target.closest('[data-view]');
      if (view) { setView(board, view.getAttribute('data-view')); return; }
      const follow = e.target.closest('[data-act="follow"]');
      if (follow) { toggleFollow(follow.getAttribute('data-author')); return; }
      onTopicClick(e);
    });
    const grid = $(ids.grid);
    grid.addEventListener('click', e => {
      const act = e.target.closest('.post-action[data-act]');
      const card = e.target.closest('.cf-card');
      if (act && card) { onReaction(board, act, card); return; }
      const tag = e.target.closest('[data-topic]');
      if (tag) { setTag(board, tag.getAttribute('data-topic')); return; }
      if (card) openDetail(board, card.getAttribute('data-id'));
    });
    grid.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('.cf-card');
      if (card && e.target === card) { e.preventDefault(); openDetail(board, card.getAttribute('data-id')); }
    });
    grid.addEventListener('click', e => {
      const compose = e.target.closest('[data-compose]');
      if (compose) openComposer(board);
    });
  }

  function bindGlobal() {
    $$('[data-compose]').forEach(btn => {
      if (btn.getAttribute('data-bound') === '1') return;
      btn.setAttribute('data-bound', '1');
      btn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        openComposer(btn.getAttribute('data-compose') || 'food');
      });
    });
    const detail = $('#cfDetailOverlay');
    if (detail && !detail.getAttribute('data-bound')) {
      detail.setAttribute('data-bound', '1');
      detail.addEventListener('click', e => {
        if (e.target === detail || e.target.closest('[data-close]')) { closeDetail(); return; }
        const d = state.detail;
        if (!d) return;
        const nav = e.target.closest('[data-photo-nav]');
        if (nav) { setPhotoIndex(Number(nav.getAttribute('data-photo-nav')), null); return; }
        const dot = e.target.closest('[data-photo-dot]');
        if (dot) { setPhotoIndex(0, Number(dot.getAttribute('data-photo-dot'))); return; }
        const box = detail.querySelector('.cf-detail');
        const follow = e.target.closest('[data-act="follow"]');
        if (follow) { toggleFollow(follow.getAttribute('data-author')); return; }
        const actBtn = e.target.closest('.cf-act-btn[data-act]');
        if (actBtn) {
          const act = actBtn.getAttribute('data-act');
          if (act === 'comment') {
            const form = $('#cfCommentForm');
            if (form) form.querySelector('input').focus();
          } else if (act === 'copy') {
            const url = location.href.split('#')[0] + '#' + (d.board === 'sport' ? 'sport-community' : 'community');
            copyText(url).then(ok => A().showToast(ok ? '笔记链接已复制' : '复制失败，请手动复制地址栏链接', ok ? 'success' : 'warn'));
          } else {
            onReaction(d.board, actBtn, box);
          }
          return;
        }
        const cact = e.target.closest('[data-cact]');
        if (cact) {
          const kind = cact.getAttribute('data-cact');
          if (kind === 'like') {
            const likes = S().toggleCommentLike(cact.getAttribute('data-key'));
            cact.classList.toggle('liked', likes.indexOf(cact.getAttribute('data-key')) >= 0);
            const n = Number(cact.textContent.replace(/[^\d]/g, '')) || 0;
            cact.innerHTML = (cact.classList.contains('liked') ? '♥ ' : '♡ ') + (cact.classList.contains('liked') ? n + 1 : Math.max(0, n - 1));
          } else if (kind === 'reply') {
            d.replyTo = cact.getAttribute('data-author');
            refreshDetail();
            const inp = $('#cfCommentForm input');
            if (inp) inp.focus();
          } else if (kind === 'cancel-reply') {
            d.replyTo = '';
            refreshDetail();
          }
          return;
        }
        const open = e.target.closest('[data-open]');
        if (open) { openDetail(d.board, open.getAttribute('data-open')); return; }
        const tag = e.target.closest('[data-topic]');
        if (tag) { closeDetail(); setTag(d.board, tag.getAttribute('data-topic')); }
      });
      detail.addEventListener('submit', e => {
        if (e.target.id === 'cfCommentForm') { e.preventDefault(); submitComment(e.target); }
      });
    }
    const composer = $('#cfComposerOverlay');
    if (composer && !composer.getAttribute('data-bound')) {
      composer.setAttribute('data-bound', '1');
      composer.addEventListener('click', e => { if (e.target === composer) closeComposer(); });
    }
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        if (state.composer) closeComposer();
        else if (state.detail) closeDetail();
      }
    });
  }

  /** 覆盖 BalanceApp 社区入口，避免加载旧版单列渲染 */
  function install() {
    const app = A();
    if (!app) return;
    app.bindCommunity = () => { initBoard('food'); renderBoard('food'); };
    app.bindSportCommunity = () => { initBoard('sport'); renderBoard('sport'); };
    app.renderFeed = () => renderBoard('food');
    app.renderSportFeed = () => renderBoard('sport');
    app.postCardHTML = (p, board) => cardHTML(F.parsePost(p, board));
    const oldInit = app.init;
    if (typeof oldInit === 'function') {
      app.init = async function () {
        const res = await oldInit.apply(this, arguments);
        bindGlobal();
        return res;
      };
    }
    bindGlobal();
  }

  global.BalanceCommunityForumUI = {
    openComposer, openDetail, closeComposer, closeDetail,
    renderBoard, setCategory, setTag, focusTag, setView, syncLogs,
    state, cardHTML, detailHTML, sidebarHTML, topicStripHTML,
    toggleFollow, submitComment, initBoard, bindGlobal
  };

  install();
})(window);
