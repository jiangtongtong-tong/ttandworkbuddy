'use strict';

const { randomId } = require('../util');

function normalizeOrigin(origin) {
  if (!origin) return null;
  return String(origin).replace(/\/$/, '');
}

function createCors(options) {
  const opts = options || {};
  const allow = (opts.origins || []).map(normalizeOrigin);
  const allowAll = allow.includes('*');
  const methods = (opts.methods || ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']).join(', ');
  const headers = (opts.headers || ['Content-Type', 'Authorization', 'X-Request-Id']).join(', ');
  const maxAge = opts.maxAge == null ? 600 : opts.maxAge;

  return function cors(ctx, next) {
    const origin = normalizeOrigin(ctx.header('origin'));
    const allowed = allowAll && origin ? origin : (origin && allow.includes(origin) ? origin : null);
    if (allowed) {
      ctx.res.setHeader('Access-Control-Allow-Origin', allowed);
      ctx.res.setHeader('Vary', 'Origin');
      ctx.res.setHeader('Access-Control-Allow-Credentials', 'true');
      ctx.res.setHeader('Access-Control-Allow-Methods', methods);
      ctx.res.setHeader('Access-Control-Allow-Headers', headers);
      ctx.res.setHeader('Access-Control-Max-Age', String(maxAge));
    }
    if (ctx.method === 'OPTIONS') {
      ctx.res.writeHead(204);
      ctx.res.end();
      return Promise.resolve();
    }
    return next();
  };
}

module.exports = { createCors, normalizeOrigin };
