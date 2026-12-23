'use strict';

const { TooManyRequestsError } = require('../errors');
const { now } = require('../util');

function createRateLimit(options) {
  const opts = options || {};
  const windowMs = opts.windowMs || 60000;
  const max = opts.max || 120;
  const store = new Map();
  const keyFn = opts.keyFn || (ctx => clientKey(ctx));

  function cleanup(current) {
    for (const [key, record] of store) {
      if (current - record.resetAt > windowMs * 2) store.delete(key);
    }
  }

  const middleware = async function rateLimit(ctx, next) {
    const key = keyFn(ctx);
    const current = now();
    let record = store.get(key);
    if (!record || current - record.windowStart >= windowMs) {
      record = { count: 0, windowStart: current, resetAt: current + windowMs };
      store.set(key, record);
    }
    record.count++;
    record.resetAt = record.windowStart + windowMs;
    ctx.state.rateLimit = {
      limit: max,
      remaining: Math.max(0, max - record.count),
      resetAt: record.resetAt
    };
    ctx.res.setHeader('X-RateLimit-Limit', String(max));
    ctx.res.setHeader('X-RateLimit-Remaining', String(ctx.state.rateLimit.remaining));
    ctx.res.setHeader('X-RateLimit-Reset', String(Math.ceil(record.resetAt / 1000)));
    if (record.count > max) {
      const retryAfter = Math.max(1, Math.ceil((record.resetAt - current) / 1000));
      throw new TooManyRequestsError('请求过于频繁，请稍后重试', retryAfter);
    }
    if (store.size > 5000) cleanup(current);
    return next();
  };

  middleware.reset = () => store.clear();
  middleware.store = store;
  return middleware;
}

function clientKey(ctx) {
  if (ctx.user && ctx.user.id) return 'u:' + ctx.user.id;
  const auth = ctx.header('authorization');
  if (auth) return 'a:' + auth.slice(0, 64);
  const ip = ctx.header('x-forwarded-for') || (ctx.req.socket && ctx.req.socket.remoteAddress) || 'unknown';
  return 'i:' + String(ip).split(',')[0].trim();
}

module.exports = { createRateLimit, clientKey };
