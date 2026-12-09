'use strict';

function registerNotificationRoutes(router, app) {
  const svc = app.notifications;

  router.get('/api/notifications', async ctx => {
    const me = ctx.requireAuth();
    const unreadOnly = ctx.queryBool('unread', false);
    const type = ctx.queryString('type', null);
    const list = svc.forUser(me.id, { unreadOnly, type });
    return {
      items: list,
      total: list.length,
      unread: svc.unreadCount(me.id)
    };
  });

  router.get('/api/notifications/unread-count', async ctx => {
    const me = ctx.requireAuth();
    return { count: svc.unreadCount(me.id) };
  });

  router.post('/api/notifications/:id/read', async ctx => {
    const me = ctx.requireAuth();
    return { notification: svc.markRead(me.id, ctx.params.id) };
  });

  router.post('/api/notifications/read-all', async ctx => {
    const me = ctx.requireAuth();
    const count = svc.markAllRead(me.id);
    return { marked: count };
  });

  router.delete('/api/notifications/:id', async ctx => {
    const me = ctx.requireAuth();
    svc.remove(me.id, ctx.params.id);
    return { deleted: true };
  });

  router.delete('/api/notifications', async ctx => {
    const me = ctx.requireAuth();
    const count = svc.clear(me.id);
    return { deleted: count };
  });
}

module.exports = { registerNotificationRoutes };
