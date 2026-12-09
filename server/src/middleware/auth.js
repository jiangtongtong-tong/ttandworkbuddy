'use strict';

const { UnauthorizedError } = require('../errors');
const { verifyToken } = require('../security/token');

function extractBearer(ctx) {
  const header = ctx.header('authorization');
  if (!header) return null;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  return m ? m[1] : null;
}

function createAuth(options) {
  const opts = options || {};
  const secret = opts.secret;
  const findUser = opts.findUser || (payload => ({
    id: payload.sub,
    username: payload.username,
    role: payload.role || 'user'
  }));

  return async function auth(ctx, next) {
    const token = extractBearer(ctx);
    if (!token) {
      if (opts.optional) return next();
      throw new UnauthorizedError('缺少访问令牌');
    }
    try {
      const payload = verifyToken(token, secret, opts);
      ctx.token = token;
      ctx.state.tokenPayload = payload;
      const user = await findUser(payload);
      if (!user && !opts.allowMissingUser) throw new UnauthorizedError('用户不存在或已禁用');
      ctx.user = user;
    } catch (err) {
      if (opts.optional) { ctx.user = null; return next(); }
      throw err;
    }
    return next();
  };
}

function requireRole(...roles) {
  const allowed = new Set(roles);
  return async function roleGuard(ctx, next) {
    if (!ctx.user) throw new UnauthorizedError();
    if (!allowed.has(ctx.user.role)) throw new (require('../errors').ForbiddenError)('角色权限不足');
    return next();
  };
}

module.exports = { createAuth, extractBearer, requireRole };
