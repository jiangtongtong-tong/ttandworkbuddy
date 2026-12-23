'use strict';

const { NotFoundError, ForbiddenError } = require('../errors');
const { now, deepClone, shortId } = require('../util');

const NOTIFICATION_TYPES = ['like', 'comment', 'follow', 'mention', 'challenge', 'system'];

function createNotificationService(db) {
  const notifications = db.collections.notifications;
  const users = db.collections.users;

  function notify(input) {
    const data = input || {};
    const recipient = data.recipientId || data.to;
    if (!recipient) throw new Error('缺少通知接收者');
    const type = data.type || 'system';
    if (!NOTIFICATION_TYPES.includes(type)) throw new Error('未知通知类型: ' + type);
    if (data.actorId && data.actorId === recipient) return null;
    const record = notifications.insert({
      id: shortId('ntf'),
      recipientId: recipient,
      actorId: data.actorId || '',
      actorName: data.actorName || '',
      type,
      title: data.title || '',
      body: data.body || '',
      targetType: data.targetType || '',
      targetId: data.targetId || '',
      read: false,
      createdAt: now()
    });
    return deepClone(record);
  }

  function forUser(userId, options) {
    const opts = options || {};
    let list = notifications.find(n => n.recipientId === userId);
    if (opts.unreadOnly) list = list.filter(n => !n.read);
    if (opts.type) list = list.filter(n => n.type === opts.type);
    list.sort((a, b) => b.createdAt - a.createdAt);
    return list.map(deepClone);
  }

  function unreadCount(userId) {
    return notifications.count(n => n.recipientId === userId && !n.read);
  }

  function markRead(userId, notificationId) {
    const record = notifications.findById(notificationId);
    if (!record) throw new NotFoundError('通知不存在');
    if (record.recipientId !== userId) throw new ForbiddenError('不能操作他人通知');
    return deepClone(notifications.update(notificationId, { read: true, readAt: now() }));
  }

  function markAllRead(userId) {
    const list = notifications.find(n => n.recipientId === userId && !n.read);
    list.forEach(n => notifications.update(n.id, { read: true, readAt: now() }));
    return list.length;
  }

  function remove(userId, notificationId) {
    const record = notifications.findById(notificationId);
    if (!record) throw new NotFoundError('通知不存在');
    if (record.recipientId !== userId) throw new ForbiddenError('不能删除他人通知');
    notifications.delete(notificationId);
    return true;
  }

  function clear(userId) {
    return notifications.deleteWhere(n => n.recipientId === userId);
  }

  function notifyMany(actor, recipients, template) {
    const created = [];
    (recipients || []).forEach(recipientId => {
      const record = notify(Object.assign({}, template, {
        recipientId,
        actorId: actor.id,
        actorName: actor.username
      }));
      if (record) created.push(record);
    });
    return created;
  }

  return {
    notify, forUser, unreadCount, markRead, markAllRead, remove, clear, notifyMany,
    TYPES: NOTIFICATION_TYPES
  };
}

module.exports = { createNotificationService, NOTIFICATION_TYPES };
