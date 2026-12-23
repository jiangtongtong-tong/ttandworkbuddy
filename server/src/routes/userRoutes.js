'use strict';

const { NotFoundError, ForbiddenError, ValidationError } = require('../errors');
const { pick, deepClone, now } = require('../util');

function registerUserRoutes(router, app) {
  const users = app.db.collections.users;
  const profiles = app.db.collections.profiles;
  const follows = app.db.collections.follows;

  router.get('/api/users/:id', async ctx => {
    const user = users.findById(ctx.params.id);
    if (!user) throw new NotFoundError('用户不存在');
    const profile = profiles.findOne(p => p.userId === user.id) || {};
    return {
      user: app.authService.publicUser(user),
      profile: pick(profile, ['bio', 'avatar', 'goal', 'city']),
      stats: {
        followers: follows.count(f => f.followingId === user.id),
        following: follows.count(f => f.followerId === user.id)
      }
    };
  });

  router.get('/api/users/:id/posts', async ctx => {
    const posts = app.db.collections.posts;
    const list = posts.find(p => p.ownerId === ctx.params.id && !p.deleted);
    list.sort((a, b) => b.createdAt - a.createdAt);
    const page = ctx.paging();
    return pagedResult(ctx, list, page);
  });

  router.post('/api/users/:id/follow', async ctx => {
    const me = ctx.requireAuth();
    const target = users.findById(ctx.params.id);
    if (!target) throw new NotFoundError('用户不存在');
    if (target.id === me.id) throw new ValidationError('不能关注自己');
    const existing = follows.findOne(f => f.followerId === me.id && f.followingId === target.id);
    if (existing) return { following: true, followId: existing.id };
    const follow = follows.insert({ followerId: me.id, followingId: target.id, createdAt: now() });
    app.notifications.notify({
      recipientId: target.id,
      actorId: me.id,
      actorName: me.username,
      type: 'follow',
      title: '新关注',
      body: me.username + ' 关注了你',
      targetType: 'user',
      targetId: me.id
    });
    return { following: true, followId: follow.id };
  });

  router.delete('/api/users/:id/follow', async ctx => {
    const me = ctx.requireAuth();
    const removed = follows.deleteWhere(f => f.followerId === me.id && f.followingId === ctx.params.id);
    return { following: false, removed };
  });

  router.get('/api/users/:id/followers', async ctx => {
    const list = follows.find(f => f.followingId === ctx.params.id);
    return { items: list.map(f => users.findById(f.followerId)).filter(Boolean).map(u => app.authService.publicUser(u)) };
  });

  router.get('/api/users/:id/following', async ctx => {
    const list = follows.find(f => f.followerId === ctx.params.id);
    return { items: list.map(f => users.findById(f.followingId)).filter(Boolean).map(u => app.authService.publicUser(u)) };
  });

  router.patch('/api/users/:id/profile', async ctx => {
    const me = ctx.requireAuth();
    if (me.id !== ctx.params.id && me.role !== 'admin') throw new ForbiddenError();
    const patch = pick(ctx.jsonBody(), ['goal', 'diet', 'height', 'targetWeight', 'city', 'bio', 'avatar', 'theme']);
    const profile = profiles.upsert({ userId: ctx.params.id }, patch);
    return { profile: pick(profile, ['goal', 'diet', 'height', 'targetWeight', 'city', 'bio', 'avatar', 'theme']) };
  });
}

function pagedResult(ctx, list, page) {
  const { ok } = require('../http/response');
  return { __raw: true, status: 200, body: JSON.stringify({
    ok: true,
    data: list.slice(page.offset, page.offset + page.limit).map(deepClone),
    meta: { pagination: { page: page.page, limit: page.limit, total: list.length } }
  }), headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Request-Id': ctx.requestId } };
}

module.exports = { registerUserRoutes };
