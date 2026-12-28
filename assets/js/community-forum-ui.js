/**
 * balance · 统一社区界面
 * 饮食与运动合并为同一个社区：以 category（饮食 / 运动）筛选，以话题标签组织内容。
 * 提供笔记卡片、详情与楼中楼评论、发布器（图片完全可选）、侧栏榜单和举报入口。
 * 通过覆盖 BalanceApp 的社区渲染入口接入，所有互动写回 BalanceStore 并同步共享后端。
 */
(function (global) {
  'use strict';

  const F = global.BalanceCommunityForum;
  const BOARD = 'community';
  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nl2br = s => esc(s).replace(/\r?\n/g, '<br />');
  const S = () => global.BalanceStore;
  const A = () => global.BalanceApp;

  const IDS = {
    strip: '#communityTopicStrip',
    side: '#communitySidebar',
    grid: '#feed',
    count: '#communityFeedCount',
    more: '#communityLoadMore',
    tabs: '#communityFeedTabs',
    views: '#communityViews',
    sort: '#communitySort',
    search: '#communitySearch',
    layout: '#communityLayout'
  };

  const AVATAR_GRADIENTS = [
    'linear-gradient(135deg,#d9f4e6,#a7e3c6)',
    'linear-gradient(135deg,#dceeff,#a9d3f5)',
    'linear-gradient(135deg,#ffead6,#f7cba0)',
    'linear-gradient(135deg,#ffe0e9,#f7b6c9)',
    'linear-gradient(135deg,#e6e2ff,#c2b8f8)',
    'linear-gradient(135deg,#e6f3d8,#bedfa0)'
  ];

  const state = {
    community: { category: 'all', tag: '', query: '', sort: 'latest', view: 'all', layout: 'grid', page: 1, cache: [], ready: false, followingCount: 0 },
    detail: null,
    composer: null
  };

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* 非安全上下文回退 */ }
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

  /** 社区不展示任何 AI 真人肖像，仅显示用户主动上传的照片 */
  function isAIPortrait(src) {
    const s = String(src || '');
    return /sport\/(morning-run|cycling|yoga-stretch|strength)/i.test(s) ||
      /ai[-_]?(portrait|person|human|girl|woman)/i.test(s);
  }

  function galleryOf(p) {
    const list = p && Array.isArray(p.gallery) && p.gallery.length
      ? p.gallery.slice()
      : ((p && p.cover) ? [p.cover] : []);
    return list.filter(src => !!src && !isAIPortrait(src));
  }

  function catLabel(p) {
    return F.CATEGORY_LABELS[p.category] || (p.category === '运动' ? '🏃 运动' : '🥗 饮食');
  }

  function metaLineHTML(p) {
    const st = p.stats || {};
    if (st.minutes || st.distance || st.kcal) {
      return '<div class="cf-meta-line">' +
        (st.minutes ? '<span>⏱ ' + esc(st.minutes) + ' 分钟</span>' : '') +
        (st.distance ? '<span>📏 ' + esc(st.distance) + ' km</span>' : '') +
        (st.kcal ? '<span>🔥 ' + esc(st.kcal) + ' kcal</span>' : '') +
        '</div>';
    }
    return '';
  }

  function tagsHTML(p, limit) {
    const tags = (p.tags || []).slice(0, limit || 3);
    return tags.length ? '<div class="cf-tags">' + tags.map(t => '<button type="button" class="cf-tag" data-topic="' + esc(t) + '">#' + esc(t) + '</button>').join('') + '</div>' : '';
  }

  function cardHTML(p) {
    const likeCls = p.liked ? ' liked' : '';
    const gallery = galleryOf(p);
    const badge = p.featured ? '<span class="cf-cover-badge">精华</span>' : (p.own ? '<span class="cf-cover-badge own">我的</span>' : '');
    const multi = gallery.length > 1 ? '<span class="cf-cover-multi">▤ ' + gallery.length + '</span>' : '';
    const reportBtn = '<button type="button" class="cf-report-btn" data-report="1" title="举报这篇笔记" aria-label="举报">⚑</button>';
    const head = gallery.length
      ? '<div class="cf-cover">' +
          '<img class="cf-cover-img" src="' + esc(gallery[0]) + '" alt="' + esc(p.title) + '" loading="lazy" />' +
          '<div class="cf-cover-tags"><span class="cf-cover-cat">' + esc(catLabel(p)) + '</span>' + badge + '</div>' + multi +
          reportBtn +
        '</div>'
      : '<div class="cf-text-head"><span class="cf-cover-cat">' + esc(catLabel(p)) + '</span>' + badge + reportBtn + '</div>';
    return '<article class="cf-card post-card' + (state.community.layout === 'list' ? ' cf-card-list' : '') +
      '" data-id="' + esc(p.id) + '" data-offline="' + (p.offline ? '1' : '0') + '" data-raw-id="' + esc(p.rawId) + '" tabindex="0">' +
      head +
      '<div class="cf-card-body">' +
        '<h3 class="cf-card-title">' + esc(p.title) + '</h3>' +
        '<p class="cf-excerpt">' + esc(p.rawText) + '</p>' +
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

  function emptyHTML(st) {
    const filtered = st.tag || st.query || st.category !== 'all' || st.view !== 'all' || st.sort === 'following';
    const msg = filtered ? '没有符合条件的笔记，换个话题或关键词试试吧。' : '社区还没有笔记，来分享第一条吧。';
    return '<div class="cf-empty"><div class="cf-empty-ico">' + (filtered ? '🔎' : '✦') + '</div><p>' + esc(msg) + '</p>' +
      '<button type="button" class="btn-dark" data-compose="community">✎ 写第一篇笔记</button></div>';
  }

  function topicStripHTML(posts, st) {
    const list = F.topicStats(posts).slice(0, 8);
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

  function sidebarHTML(posts, st) {
    const stats = F.communityStats(posts);
    const creators = authorRank(posts, 4);
    const followed = (S() && S().getFollowing) ? S().getFollowing() : [];
    const topics = F.topicStats(posts).slice(0, 6);
    const tops = F.topPosts(posts, 5);
    const maxHeat = Math.max(1, ...topics.map(t => t.heat));
    return '' +
      '<div class="cf-side-card cf-side-author">' +
        '<div class="cf-side-me">' + avatarHTML((S() && S().currentUser()) || '我') +
          '<div><b>' + esc((S() && S().currentUser()) || 'balance 用户') + '</b><small>记录饮食与运动，慢慢变好</small></div></div>' +
        '<button type="button" class="btn-dark btn-block cf-side-compose" data-compose="community">✎ 发布笔记</button>' +
        '<div class="cf-side-quick">' +
          '<button type="button" class="' + (st.view === 'mine' ? 'active' : '') + '" data-view="mine">我的发布</button>' +
          '<button type="button" class="' + (st.view === 'following' ? 'active' : '') + '" data-view="following">我的关注 ' + (st.followingCount ? '<i>' + st.followingCount + '</i>' : '') + '</button>' +
        '</div>' +
        '<a class="cf-side-entry" href="#challenges" data-nav="challenges">🏅 打卡挑战中心 →</a>' +
      '</div>' +
      '<div class="cf-side-card cf-side-stats">' +
        '<div class="cf-side-title">📊 社区数据</div>' +
        '<div class="cf-stat-grid"><div><b>' + stats.posts + '</b><span>笔记</span></div><div><b>' + stats.authors + '</b><span>创作者</span></div>' +
        '<div><b>' + stats.likes + '</b><span>获赞</span></div><div><b>' + stats.comments + '</b><span>评论</span></div></div>' +
      '</div>' +
      '<div class="cf-side-card">' +
        '<div class="cf-side-title">🔥 热门话题榜</div>' +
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
        '<div class="cf-creator-list">' + (creators.length ? creators.map(c => {
          const on = followed.indexOf(c.author) >= 0;
          return '<div class="cf-creator">' + avatarHTML(c.author, 'mini') +
            '<div class="cf-creator-info"><b>' + esc(c.author) + '</b><small>' + c.posts + ' 篇 · ♥ ' + c.likes + '</small></div>' +
            '<button type="button" class="cf-creator-follow' + (on ? ' active' : '') + '" data-act="follow" data-author="' + esc(c.author) + '">' + (on ? '已关注' : '+ 关注') + '</button></div>';
        }).join('') : '<p class="cf-side-empty">暂无创作者</p>') + '</div>' +
      '</div>' +
      '<p class="cf-side-note">🔒 只公开你主动发布的内容；轨迹坐标与个人定位永不公开。</p>';
  }

  function renderBoard() {
    const st = state.community;
    const raw = (A() && A().feedRows) ? A().feedRows(BOARD) : [];
    const removed = (global.BalanceBackend && global.BalanceBackend.removedIds
      ? global.BalanceBackend.removedIds()
      : ((global.BalanceReportClient && global.BalanceReportClient.getHiddenIds()) || [])).map(String);
    const posts = raw.filter(r => {
      const ids = [String(r.id == null ? '' : r.id), String(r.rawId == null ? '' : r.rawId),
        String(r.id == null ? '' : r.id).replace(/^offline-/, '')];
      return !ids.some(x => x && removed.indexOf(x) >= 0);
    }).map(r => F.parsePost(r, BOARD));
    st.cache = posts;
    const store = S();
    const following = store && store.getFollowing ? store.getFollowing() : [];
    st.followingCount = following.length;
    const filtered = F.filterPosts(posts, {
      category: st.category, tag: st.tag, query: st.query, sort: st.sort, view: st.view,
      followed: following
    });
    const pg = F.paginate(filtered, st.page, F.PAGE_SIZE);

    if ($(IDS.strip)) $(IDS.strip).innerHTML = topicStripHTML(posts, st);
    if ($(IDS.side)) $(IDS.side).innerHTML = sidebarHTML(posts, st);
    const grid = $(IDS.grid);
    if (grid) {
      grid.className = 'feed cf-grid' + (st.layout === 'list' ? ' cf-list' : '');
      grid.innerHTML = pg.items.length ? pg.items.map(cardHTML).join('') : emptyHTML(st);
    }
    if ($(IDS.count)) $(IDS.count).textContent = filtered.length ? filtered.length + ' 篇笔记' : '';
    if ($(IDS.more)) $(IDS.more).hidden = !pg.hasMore;
    if ($(IDS.sort)) $(IDS.sort).value = st.sort;
    if ($(IDS.search) && $(IDS.search).value !== st.query) $(IDS.search).value = st.query;
    $$(IDS.strip + ' [data-topic], ' + IDS.side + ' [data-topic]').forEach(el => {
      el.classList.toggle('active', el.getAttribute('data-topic') === st.tag);
    });
    $$(IDS.tabs + ' .feed-tab').forEach(b => b.classList.toggle('active', b.getAttribute('data-filter') === st.category));
    $$(IDS.views + ' .cf-view').forEach(b => b.classList.toggle('active', b.getAttribute('data-view') === st.view));
    $$(IDS.layout + ' .cf-layout-btn').forEach(b => b.classList.toggle('active', b.getAttribute('data-layout') === st.layout));
    st.ready = true;
    if (state.detail) refreshDetail();
    return pg.items;
  }

  function setCategory(cat) {
    state.community.category = cat;
    state.community.page = 1;
    renderBoard();
  }

  function setTag(tag) {
    const st = state.community;
    st.tag = st.tag === tag ? '' : tag;
    st.page = 1;
    renderBoard();
  }

  /** 幂等设置话题筛选，供打卡挑战中心跳转到社区话题 */
  function focusTag(boardOrTag, maybeTag) {
    const st = state.community;
    st.tag = maybeTag != null ? String(maybeTag) : String(boardOrTag || '');
    st.page = 1;
    renderBoard();
  }

  function setView(view) {
    const st = state.community;
    st.view = view;
    st.page = 1;
    if (view === 'following') st.sort = 'latest';
    renderBoard();
  }

  /* ---------- 互动：点赞 / 转发 / 关注 ---------- */
  async function onReaction(btn, card) {
    const act = btn.getAttribute('data-act') || 'like';
    const app = A();
    if (!app || !app.ensureSocialLogin()) return;
    const rawId = card.getAttribute('data-raw-id') || String(card.getAttribute('data-id') || '').replace(/^offline-/, '');
    btn.disabled = true;
    try {
      S().toggleInteraction(BOARD, rawId, act);
      app.refreshOfflineFeed();
      if (act === 'share') app.showToast('已转发，感谢分享', 'success');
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
    renderBoard();
  }

  /* ---------- 帖子详情弹窗 ---------- */
  function commentsHTML(p, replyTo) {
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
      const key = BOARD + ':' + p.id + ':' + row.idx;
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
      Object.keys(children).filter(k => !parents.some(r => r.c.author === k))
        .map(k => children[k].map(ch => one(ch, false)).join('')).join('');
  }

  function mediaHTML(p, idx) {
    const g = galleryOf(p);
    const i = Math.max(0, Math.min(Number(idx) || 0, Math.max(0, g.length - 1)));
    if (!g.length) return '';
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
    const p = state.community.cache.find(x => String(x.id) === String(d.id));
    if (!p) return;
    const g = galleryOf(p);
    if (g.length < 2) return;
    d.photoIndex = idx != null ? idx : (d.photoIndex + delta + g.length) % g.length;
    const pane = document.querySelector('#cfDetailOverlay .cf-detail-media-pane');
    if (pane) pane.innerHTML = mediaHTML(p, d.photoIndex);
  }

  function detailHTML(p, replyTo, photoIndex) {
    const following = S().getFollowing ? S().getFollowing() : [];
    const isFollowing = following.indexOf(p.author) >= 0;
    const related = F.topPosts(state.community.cache.filter(x => x.id !== p.id), 4);
    const hasMedia = galleryOf(p).length > 0;
    return '<div class="cf-detail' + (hasMedia ? '' : ' no-media') + '" data-board="' + BOARD + '" data-id="' + esc(p.id) + '" data-offline="' + (p.offline ? '1' : '0') + '" data-raw-id="' + esc(p.rawId) + '">' +
      '<button type="button" class="cf-close" data-close aria-label="关闭">✕</button>' +
      (hasMedia ? '<div class="cf-detail-media-pane">' + mediaHTML(p, photoIndex) + '</div>' : '') +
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
            '<button type="button" class="cf-act-btn" data-act="comment">💬 ' + (p.comments || []).length + ' 评论</button>' +
            '<button type="button" class="cf-act-btn post-action share' + (p.shared ? ' shared' : '') + '" data-act="share">↗ ' + p.shares + ' 转发</button>' +
            '<button type="button" class="cf-act-btn" data-act="copy">🔗 复制链接</button>' +
            '<button type="button" class="cf-act-btn" data-report="1">⚑ 举报</button>' +
          '</div>' +
          '<div class="cf-comments" id="cfComments">' +
            '<div class="cf-comments-head"><h4>评论 <span>' + (p.comments || []).length + '</span></h4><small>友善交流，一起坚持</small></div>' +
            '<div class="cf-comment-list">' + commentsHTML(p, replyTo) + '</div>' +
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

  function openDetail(_board, id, options) {
    renderBoard();
    const p = state.community.cache.find(x => String(x.id) === String(id));
    if (!p) { (A() && A().showToast) ? A().showToast('笔记不存在或已删除', 'warn') : null; return; }
    state.detail = { id: String(id), replyTo: (options && options.replyTo) || '', photoIndex: 0 };
    showOverlay($('#cfDetailOverlay'), detailHTML(p, state.detail.replyTo, 0));
    if (options && options.focusComment) {
      const input = $('#cfCommentForm input');
      if (input) setTimeout(() => input.focus(), 100);
    }
  }

  function refreshDetail() {
    if (!state.detail) return;
    const d = state.detail;
    const p = state.community.cache.find(x => String(x.id) === String(d.id));
    const el = $('#cfDetailOverlay');
    if (!p || !el || el.hidden) { closeDetail(); return; }
    const active = document.activeElement;
    const focused = active && active.closest && active.closest('#cfCommentForm') ? active : null;
    const caret = focused ? focused.value : '';
    el.innerHTML = detailHTML(p, d.replyTo, d.photoIndex || 0);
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
    const p = state.community.cache.find(x => String(x.id) === String(d.id));
    if (!p) return;
    const finalText = d.replyTo ? F.formatReplyText(text, d.replyTo) : text;
    const btn = form.querySelector('button');
    btn.disabled = true;
    try {
      const comment = { author: (S() && S().currentUser()) || 'balance 用户', text: finalText, time: '刚刚' };
      S().addPostComment(p.rawId, comment);
      app.refreshOfflineFeed();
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
    const all = F.TOPICS.community.map(t => t.key);
    (selected || []).forEach(t => { if (all.indexOf(t) < 0) all.push(t); });
    return all.map(t => '<button type="button" class="cf-pick-tag' + ((selected || []).indexOf(t) >= 0 ? ' active' : '') + '" data-tag="' + esc(t) + '">#' + esc(t) + '</button>').join('');
  }

  function composerHTML(preset) {
    const draft = (preset && (preset.text || preset.title)) ? null : (S() && S().getForumDraft ? S().getForumDraft(BOARD) : null);
    const title = (preset && preset.title) || (draft && draft.title) || '';
    const text = (preset && preset.text) || (draft && draft.text) || '';
    const tags = (preset && (preset.tags || (preset.tag ? [preset.tag] : null))) || (draft && draft.tags) || [];
    const category = (preset && preset.category) || '饮食';
    const sport = (preset && preset.sport) || '跑步';
    const goal = (preset && preset.goal) || '减脂';
    const logs = (S() && S().getLog) ? S().getLog() : [];
    const isSport = category === '运动';
    return '<div class="cf-composer" data-board="' + BOARD + '">' +
      '<div class="cf-composer-head"><div><h3>✎ 发布社区笔记</h3><p>饮食记录、运动打卡与互助交流，图片可加可不加</p></div>' +
        '<button type="button" class="cf-close" data-close aria-label="关闭">✕</button></div>' +
      '<form id="cfComposerForm">' +
        '<div class="cf-field"><input type="text" id="cfPostTitle" maxlength="40" placeholder="给笔记起个标题（选填，留空自动提取）" value="' + esc(title) + '" /></div>' +
        '<div class="cf-field"><textarea id="cfPostText" rows="6" maxlength="1000" placeholder="分享今天的一餐、一次运动，或提出你的问题…&#10;也可以用 #话题 标记内容">' + esc(text) + '</textarea>' +
          '<span class="cf-count" id="cfCharCount">' + text.length + ' / 1000</span></div>' +
        '<div class="cf-composer-row cf-category-row">' +
          '<label>笔记分类<select id="cfPostKind">' +
            '<option value="饮食"' + (!isSport ? ' selected' : '') + '>🥗 饮食</option>' +
            '<option value="运动"' + (isSport ? ' selected' : '') + '>🏃 运动</option>' +
          '</select></label>' +
          '<div id="cfKindExtras">' +
            (isSport
              ? '<label>运动项目<select id="cfPostSport">' + ['跑步', '慢走', '骑行', '力量训练', '瑜伽', '其他'].map(x => '<option value="' + x + '"' + (sport === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label>' +
                '<label>关联打卡（选填）<select id="cfPostLog"><option value="">不关联</option>' +
                  logs.slice(0, 10).map(e => '<option value="' + esc(e.id) + '">' + esc(e.date) + ' ' + esc(e.typeLabel || '运动') + ' ' + esc(e.minutes || 0) + ' 分钟</option>').join('') + '</select></label>'
              : '<label>目标分类<select id="cfPostGoal"><option value="减脂"' + (goal === '减脂' ? ' selected' : '') + '>减脂</option><option value="增肌"' + (goal === '增肌' ? ' selected' : '') + '>增肌</option><option value="塑形"' + (goal === '塑形' ? ' selected' : '') + '>塑形</option></select></label>' +
                '<label>估算热量（kcal，选填）<input type="number" id="cfPostKcal" min="0" max="5000" placeholder="例如 420" /></label>') +
          '</div>' +
        '</div>' +
        '<div class="cf-pick-wrap"><div class="cf-pick-label">选择话题 <small>最多 3 个</small></div>' +
          '<div class="cf-pick-tags" id="cfPickTags">' + composerTagsHTML(tags) + '</div>' +
          '<div class="cf-custom-tag"><input type="text" id="cfCustomTag" maxlength="12" placeholder="自定义话题，回车添加" /><button type="button" id="cfAddTag">添加</button></div></div>' +
        '<details class="cf-upload-fold"><summary>＋ 添加照片（可选，不加图片也能直接发布）</summary>' +
          '<label class="cf-upload" id="cfUploadZone"><input type="file" id="cfPostImage" accept="image/*" aria-label="选择配图" /><span>选择自己的照片（自动压缩，≤ 10 MB）</span></label>' +
          '<img id="cfPostPreview" class="cf-preview" alt="配图预览" hidden /><button type="button" class="cf-remove-img" id="cfRemoveImg" hidden>移除照片</button></details>' +
        (draft ? '<p class="cf-draft-note">📝 已恢复上次未发布的草稿</p>' : '') +
        '<p class="cf-form-note">只有你主动发布的内容才会公开；轨迹坐标永不公开。</p>' +
        '<div class="cf-composer-foot"><button type="button" class="btn-outline" data-close>取消</button>' +
          '<button type="submit" class="btn-dark" id="cfPublishBtn">发布笔记</button></div>' +
      '</form></div>';
  }

  function kindExtrasHTML(kind, category, sport, goal, logs) {
    if (kind === '运动') {
      return '<label>运动项目<select id="cfPostSport">' + ['跑步', '慢走', '骑行', '力量训练', '瑜伽', '其他'].map(x => '<option value="' + x + '"' + (sport === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label>' +
        '<label>关联打卡（选填）<select id="cfPostLog"><option value="">不关联</option>' +
          (logs || []).slice(0, 10).map(e => '<option value="' + esc(e.id) + '">' + esc(e.date) + ' ' + esc(e.typeLabel || '运动') + ' ' + esc(e.minutes || 0) + ' 分钟</option>').join('') + '</select></label>';
    }
    return '<label>目标分类<select id="cfPostGoal"><option value="减脂"' + (goal === '减脂' ? ' selected' : '') + '>减脂</option><option value="增肌"' + (goal === '增肌' ? ' selected' : '') + '>增肌</option><option value="塑形"' + (goal === '塑形' ? ' selected' : '') + '>塑形</option></select></label>' +
      '<label>估算热量（kcal，选填）<input type="number" id="cfPostKcal" min="0" max="5000" placeholder="例如 420" /></label>';
  }

  function openComposer(_board, preset) {
    const app = A();
    if (!app || !app.ensureSocialLogin()) return;
    state.composer = { tags: (preset && (preset.tags || (preset.tag ? [preset.tag] : null)) ? (preset.tags || [preset.tag]).slice(0, 3) : []), image: null };
    showOverlay($('#cfComposerOverlay'), composerHTML(preset));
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
    el.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeComposer));
    const textInput = $('#cfPostText');
    if (textInput) textInput.addEventListener('input', () => {
      const cnt = $('#cfCharCount');
      if (cnt) cnt.textContent = textInput.value.length + ' / 1000';
      saveDraft();
    });
    const titleInput = $('#cfPostTitle');
    if (titleInput) titleInput.addEventListener('input', saveDraft);

    const kindSel = $('#cfPostKind');
    if (kindSel) kindSel.addEventListener('change', () => {
      const logs = (S() && S().getLog) ? S().getLog() : [];
      const box = $('#cfKindExtras');
      if (box) box.innerHTML = kindExtrasHTML(kindSel.value, kindSel.value, '跑步', '减脂', logs);
      saveDraft();
    });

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
      $('#cfUploadZone').querySelector('span').textContent = '选择自己的照片（自动压缩，≤ 10 MB）';
    });
    $('#cfComposerForm').addEventListener('submit', submitComposer);
  }

  function saveDraft() {
    const c = state.composer;
    if (!c || !S() || !S().setForumDraft) return;
    const title = $('#cfPostTitle'), text = $('#cfPostText');
    if (!title || !text) return;
    S().setForumDraft(BOARD, { title: title.value, text: text.value, tags: c.tags, image: !!c.image });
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
    const title = String($('#cfPostTitle').value || '').trim().slice(0, 40);
    const text = String($('#cfPostText').value || '').trim();
    if (!text && !c.image) { app.showToast('写点内容，或添加一张照片再发布吧（图片可不加）', 'warn'); return; }
    const category = $('#cfPostKind').value === '运动' ? '运动' : '饮食';
    const tags = c.tags.slice(0, 3);
    const tagSuffix = tags.map(t => ' #' + t).join('');
    const fullText = text || (category === '运动' ? '分享我的运动瞬间' : '分享我的健康一餐');
    const stats = { title: title, tags: tags };
    const row = {
      id: 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      author: (S() && S().currentUser()) || 'balance 用户',
      category: category, board: BOARD, title: title, tags: tags, text: fullText + tagSuffix,
      emoji: '', image_path: c.image || '', stats: stats,
      likes: 0, time: '刚刚', created_at: new Date().toISOString(), comments: []
    };
    if (category === '运动') {
      row.sport = $('#cfPostSport') ? $('#cfPostSport').value : '跑步';
      const logId = $('#cfPostLog') ? $('#cfPostLog').value : '';
      const log = logId && S().getLog ? S().getLog().find(x => x.id === logId) : null;
      if (log) {
        stats.minutes = log.minutes || 0;
        stats.distance = log.distance || 0;
        stats.kcal = log.kcal || 0;
      }
    } else {
      const kcalEl = $('#cfPostKcal');
      const kcal = kcalEl && kcalEl.value !== '' ? Math.max(0, Math.min(5000, Number(kcalEl.value) || 0)) : null;
      if (kcal != null) { stats.kcal = kcal; row.kcal = kcal; }
      if ($('#cfPostGoal')) stats.goal = $('#cfPostGoal').value;
    }
    const submit = $('#cfPublishBtn');
    submit.disabled = true;
    submit.textContent = '发布中…';
    try {
      S().addPost(row);
      S().setForumDraft(BOARD, null);
      state.composer = null;
      hideOverlay($('#cfComposerOverlay'));
      state.community.page = 1;
      state.community.view = 'all';
      state.community.tag = '';
      app.loadCloudFeed();
      app.showToast('发布成功，已同步到社区', 'success');
    } catch (err) {
      app.showToast(app.cloudErrorMessage ? app.cloudErrorMessage(err) : '发布失败，请稍后重试', 'warn');
      submit.disabled = false;
      submit.textContent = '发布笔记';
    }
  }

  /* ---------- 事件绑定 ---------- */
  function initBoard() {
    const st = state.community;
    if (st.ready) { renderBoard(); return; }
    if (!$(IDS.grid)) return;
    $$(IDS.tabs + ' .feed-tab').forEach(btn => btn.addEventListener('click', () => setCategory(btn.getAttribute('data-filter'))));
    $$(IDS.views + ' .cf-view').forEach(btn => btn.addEventListener('click', () => setView(btn.getAttribute('data-view'))));
    $$(IDS.layout + ' .cf-layout-btn').forEach(btn => btn.addEventListener('click', () => { st.layout = btn.getAttribute('data-layout'); renderBoard(); }));
    if ($(IDS.sort)) $(IDS.sort).addEventListener('change', e => { st.sort = e.target.value; st.page = 1; renderBoard(); });
    if ($(IDS.search)) {
      let timer = null;
      $(IDS.search).addEventListener('input', e => {
        clearTimeout(timer);
        timer = setTimeout(() => { st.query = e.target.value.trim(); st.page = 1; renderBoard(); }, 160);
      });
    }
    if ($(IDS.more)) $(IDS.more).addEventListener('click', () => { st.page += 1; renderBoard(); });
    const onTopicClick = e => {
      const btn = e.target.closest('[data-topic]');
      if (btn) setTag(btn.getAttribute('data-topic'));
    };
    if ($(IDS.strip)) $(IDS.strip).addEventListener('click', onTopicClick);
    if ($(IDS.side)) $(IDS.side).addEventListener('click', e => {
      const nav = e.target.closest('[data-nav]');
      if (nav) { e.preventDefault(); if (A() && A().goPage) A().goPage(nav.getAttribute('data-nav'), true); return; }
      const compose = e.target.closest('[data-compose]');
      if (compose) { e.preventDefault(); openComposer(BOARD); return; }
      const open = e.target.closest('[data-open]');
      if (open) { openDetail(BOARD, open.getAttribute('data-open')); return; }
      const view = e.target.closest('[data-view]');
      if (view) { setView(view.getAttribute('data-view')); return; }
      const follow = e.target.closest('[data-act="follow"]');
      if (follow) { toggleFollow(follow.getAttribute('data-author')); return; }
      onTopicClick(e);
    });
    const grid = $(IDS.grid);
    grid.addEventListener('click', e => {
      const rep = e.target.closest('[data-report="1"]');
      if (rep) {
        const card = e.target.closest('.cf-card');
        if (card && global.BalanceReportClient) {
          e.stopPropagation();
          global.BalanceReportClient.openReportDialog({
            board: BOARD, postId: card.getAttribute('data-id'), rawId: card.getAttribute('data-raw-id'),
            offline: card.getAttribute('data-offline') === '1',
            title: (card.querySelector('.cf-card-title') || {}).textContent || '',
            content: (card.querySelector('.cf-excerpt') || {}).textContent || '',
            author: (card.querySelector('.cf-author b') || {}).textContent || ''
          });
        }
        return;
      }
      const act = e.target.closest('.post-action[data-act]');
      const card = e.target.closest('.cf-card');
      if (act && card) { onReaction(act, card); return; }
      const compose = e.target.closest('[data-compose]');
      if (compose) { openComposer(BOARD); return; }
      const tag = e.target.closest('[data-topic]');
      if (tag) { setTag(tag.getAttribute('data-topic')); return; }
      if (card) openDetail(BOARD, card.getAttribute('data-id'));
    });
    grid.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('.cf-card');
      if (card && e.target === card) { e.preventDefault(); openDetail(BOARD, card.getAttribute('data-id')); }
    });
  }

  function bindGlobal() {
    $$('[data-compose]').forEach(btn => {
      if (btn.getAttribute('data-bound') === '1') return;
      btn.setAttribute('data-bound', '1');
      btn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        openComposer(BOARD);
      });
    });
    const detail = $('#cfDetailOverlay');
    if (detail && !detail.getAttribute('data-bound')) {
      detail.setAttribute('data-bound', '1');
      detail.addEventListener('click', e => {
        if (e.target === detail || e.target.closest('[data-close]')) { closeDetail(); return; }
        if (!state.detail) return;
        const nav = e.target.closest('[data-photo-nav]');
        if (nav) { setPhotoIndex(Number(nav.getAttribute('data-photo-nav')), null); return; }
        const dot = e.target.closest('[data-photo-dot]');
        if (dot) { setPhotoIndex(0, Number(dot.getAttribute('data-photo-dot'))); return; }
        const box = detail.querySelector('.cf-detail');
        const follow = e.target.closest('[data-act="follow"]');
        if (follow) { toggleFollow(follow.getAttribute('data-author')); return; }
        const rep = e.target.closest('[data-report="1"]');
        if (rep) {
          if (global.BalanceReportClient) {
            global.BalanceReportClient.openReportDialog({
              board: BOARD, postId: box.getAttribute('data-id'), rawId: box.getAttribute('data-raw-id'),
              offline: box.getAttribute('data-offline') === '1',
              title: (detail.querySelector('.cf-detail-content h2') || {}).textContent || '',
              content: (detail.querySelector('.cf-detail-content') || {}).textContent || '',
              author: (detail.querySelector('.cf-detail-author b') || {}).textContent || ''
            });
          }
          return;
        }
        const actBtn = e.target.closest('.cf-act-btn[data-act]');
        if (actBtn) {
          const act = actBtn.getAttribute('data-act');
          if (act === 'comment') {
            const form = $('#cfCommentForm');
            if (form) form.querySelector('input').focus();
          } else if (act === 'copy') {
            const url = location.href.split('#')[0] + '#community';
            copyText(url).then(ok => A().showToast(ok ? '笔记链接已复制' : '复制失败，请手动复制地址栏链接', ok ? 'success' : 'warn'));
          } else {
            onReaction(actBtn, box);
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
            state.detail.replyTo = cact.getAttribute('data-author');
            refreshDetail();
            const inp = $('#cfCommentForm input');
            if (inp) inp.focus();
          } else if (kind === 'cancel-reply') {
            state.detail.replyTo = '';
            refreshDetail();
          }
          return;
        }
        const open = e.target.closest('[data-open]');
        if (open) { openDetail(BOARD, open.getAttribute('data-open')); return; }
        const tag = e.target.closest('[data-topic]');
        if (tag) { closeDetail(); setTag(tag.getAttribute('data-topic')); }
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

  /** 覆盖 BalanceApp 社区入口，统一渲染单个社区页面 */
  function install() {
    const app = A();
    if (!app) return;
    app.bindCommunity = () => { initBoard(); renderBoard(); };
    app.renderFeed = () => renderBoard();
    app.postCardHTML = p => cardHTML(F.parsePost(p, BOARD));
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
    renderBoard, refresh: renderBoard,
    setCategory, setTag, focusTag, setView, syncLogs,
    state, cardHTML, detailHTML, sidebarHTML, topicStripHTML,
    toggleFollow, submitComment, initBoard, bindGlobal
  };

  install();
})(window);
