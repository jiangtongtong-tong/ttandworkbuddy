'use strict';

const { NotFoundError, ForbiddenError, ValidationError } = require('../errors');
const { shortId, now, deepClone } = require('../util');

const BOARDS = ['food', 'sport'];
const CATEGORIES = ['', 'help', 'tip', 'share'];

function registerPostRoutes(router, app) {
  const posts = app.db.collections.posts;
  const comments = app.db.collections.comments;
  const reactions = app.db.collections.reactions;
  const users = app.db.collections.users;

  function authorOf(post) {
    const user = users.findById(post.ownerId);
    return user ? user.username : 'balance 用户';
  }

  function decorate(post) {
    const out = deepClone(post);
    out.author = out.author || authorOf(post);
    out.commentCount = comments.count(c => c.postId === post.id && !c.deleted);
    out.likeCount = reactions.count(r => r.postId === post.id && r.kind === 'like');
    out.saveCount = reactions.count(r => r.postId === post.id && r.kind === 'save');
    out.shareCount = reactions.count(r => r.postId === post.id && r.kind === 'share');
    return out;
  }

  router.get('/api/posts', async ctx => {
    const board = ctx.queryString('board', '');
    const category = ctx.queryString('category', '');
    const author = ctx.queryString('author', '');
    const query = ctx.queryString('q', '').toLowerCase();
    const sort = ctx.queryString('sort', 'latest');
    if (board && !BOARDS.includes(board)) throw new ValidationError('板块不存在');
    let list = posts.find(p => !p.deleted);
    if (board) list = list.filter(p => p.board === board);
    if (category) list = list.filter(p => p.category === category);
    if (author) list = list.filter(p => authorOf(p) === author);
    if (query) list = list.filter(p => String(p.text || '').toLowerCase().includes(query));
    if (sort === 'hot') {
      list.sort((a, b) => hotScore(b, reactions, comments) - hotScore(a, reactions, comments));
    } else {
      list.sort((a, b) => b.createdAt - a.createdAt);
    }
    const page = ctx.paging();
    return {
      items: list.slice(page.offset, page.offset + page.limit).map(decorate),
      total: list.length,
      page: page.page,
      limit: page.limit
    };
  });

  router.get('/api/posts/:id', async ctx => {
    const post = posts.findById(ctx.params.id);
    if (!post || post.deleted) throw new NotFoundError('动态不存在');
    const result = decorate(post);
    result.comments = comments.find(c => c.postId === post.id && !c.deleted)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(c => decorateComment(c, users));
    return result;
  });

  router.post('/api/posts', async ctx => {
    const me = ctx.requireAuth();
    const body = ctx.jsonBody();
    const board = body.board || 'food';
    if (!BOARDS.includes(board)) throw new ValidationError('板块不存在');
    const text = String(body.text || '').trim();
    if (!text) throw new ValidationError('内容不能为空');
    if (text.length > 2000) throw new ValidationError('内容过长');
    const category = body.category || '';
    if (category && !CATEGORIES.includes(category)) throw new ValidationError('分类不存在');
    const topics = extractTopics(text);
    const mentions = extractMentions(text);
    const post = posts.insert({
      id: shortId('post'),
      ownerId: me.id,
      author: me.username,
      board,
      category,
      text,
      topics,
      mentions,
      imagePath: body.imagePath || '',
      sport: body.sport || '',
      kcal: body.kcal || null,
      deleted: false,
      createdAt: now()
    });
    notifyMentions(app, me, mentions, post.id);
    return decorate(post);
  });

  router.patch('/api/posts/:id', async ctx => {
    const me = ctx.requireAuth();
    const post = posts.requireById(ctx.params.id);
    if (post.ownerId !== me.id && me.role !== 'admin') throw new ForbiddenError('只能编辑自己的动态');
    const body = ctx.jsonBody();
    const text = String(body.text || post.text).trim();
    const patch = { text, topics: extractTopics(text), mentions: extractMentions(text) };
    if (body.category && CATEGORIES.includes(body.category)) patch.category = body.category;
    return decorate(posts.update(post.id, patch));
  });

  router.delete('/api/posts/:id', async ctx => {
    const me = ctx.requireAuth();
    const post = posts.requireById(ctx.params.id);
    if (post.ownerId !== me.id && me.role !== 'admin') throw new ForbiddenError('只能删除自己的动态');
    posts.update(post.id, { deleted: true, deletedAt: now() });
    return { deleted: true };
  });

  router.post('/api/posts/:id/comments', async ctx => {
    const me = ctx.requireAuth();
    const post = posts.findById(ctx.params.id);
    if (!post || post.deleted) throw new NotFoundError('动态不存在');
    const text = String((ctx.jsonBody() || {}).text || '').trim();
    if (!text) throw new ValidationError('评论不能为空');
    if (text.length > 500) throw new ValidationError('评论过长');
    const mentionList = extractMentions(text);
    const comment = comments.insert({
      id: shortId('cmt'),
      postId: post.id,
      ownerId: me.id,
      author: me.username,
      text,
      mentions: mentionList,
      createdAt: now()
    });
    app.notifications.notify({
      recipientId: post.ownerId,
      actorId: me.id,
      actorName: me.username,
      type: 'comment',
      title: '新评论',
      body: me.username + ' 评论了你的动态',
      targetType: 'post',
      targetId: post.id
    });
    notifyMentions(app, me, mentionList, post.id);
    return decorateComment(comment, users);
  });

  router.delete('/api/posts/:id/comments/:commentId', async ctx => {
    const me = ctx.requireAuth();
    const comment = comments.requireById(ctx.params.commentId);
    if (comment.postId !== ctx.params.id) throw new NotFoundError('评论不存在');
    if (comment.ownerId !== me.id && me.role !== 'admin') throw new ForbiddenError();
    comments.update(comment.id, { deleted: true, deletedAt: now() });
    return { deleted: true };
  });

  router.post('/api/posts/:id/react', async ctx => {
    const me = ctx.requireAuth();
    const post = posts.findById(ctx.params.id);
    if (!post || post.deleted) throw new NotFoundError('动态不存在');
    const kind = String((ctx.jsonBody() || {}).kind || 'like');
    if (!['like', 'save', 'share'].includes(kind)) throw new ValidationError('互动类型不支持');
    const existing = reactions.findOne(r => r.postId === post.id && r.ownerId === me.id && r.kind === kind);
    if (existing) {
      reactions.delete(existing.id);
      return { kind, active: false };
    }
    reactions.insert({
      id: shortId('rct'),
      postId: post.id,
      ownerId: me.id,
      kind,
      createdAt: now()
    });
    if (kind === 'like' || kind === 'share') {
      app.notifications.notify({
        recipientId: post.ownerId,
        actorId: me.id,
        actorName: me.username,
        type: kind === 'like' ? 'like' : 'system',
        title: kind === 'like' ? '收到赞' : '动态被转发',
        body: me.username + (kind === 'like' ? ' 赞了你的动态' : ' 转发了你的动态'),
        targetType: 'post',
        targetId: post.id
      });
    }
    return { kind, active: true };
  });

  router.get('/api/posts/:id/reactions', async ctx => {
    const list = reactions.find(r => r.postId === ctx.params.id);
    return {
      likes: list.filter(r => r.kind === 'like').length,
      saves: list.filter(r => r.kind === 'save').length,
      shares: list.filter(r => r.kind === 'share').length
    };
  });
}

function decorateComment(comment, users) {
  const out = deepClone(comment);
  const user = users.findById(comment.ownerId);
  out.author = out.author || (user ? user.username : 'balance 用户');
  return out;
}

function hotScore(post, reactions, comments) {
  const likes = reactions.count(r => r.postId === post.id && r.kind === 'like');
  const saves = reactions.count(r => r.postId === post.id && r.kind === 'save');
  const shares = reactions.count(r => r.postId === post.id && r.kind === 'share');
  const cmts = comments.count(c => c.postId === post.id && !c.deleted);
  return likes * 3 + cmts * 2 + saves * 2 + shares;
}

function extractTopics(text) {
  const out = new Set();
  const re = /#([^#\s]{1,20})#/g;
  let m;
  while ((m = re.exec(text))) out.add(m[1]);
  return Array.from(out);
}

function extractMentions(text) {
  const out = new Set();
  const re = /@([a-zA-Z0-9_\u4e00-\u9fa5]{1,20})/g;
  let m;
  while ((m = re.exec(text))) out.add(m[1]);
  return Array.from(out);
}

function notifyMentions(app, actor, mentions, postId) {
  const users = app.db.collections.users;
  (mentions || []).forEach(name => {
    const target = users.findOne(u => u.username === name || u.displayName === name);
    if (!target || target.id === actor.id) return;
    app.notifications.notify({
      recipientId: target.id,
      actorId: actor.id,
      actorName: actor.username,
      type: 'mention',
      title: '有人提到了你',
      body: actor.username + ' 在动态中提到了你',
      targetType: 'post',
      targetId: postId
    });
  });
}

module.exports = { registerPostRoutes, extractTopics, extractMentions, hotScore };
