'use strict';

const { AppError, normalizeError } = require('../errors');
const { iso } = require('../util');

function send(res, status, payload, headers) {
  if (res.writableEnded) return;
  const body = payload == null ? '' : (typeof payload === 'string' ? payload : JSON.stringify(payload));
  const base = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  };
  Object.assign(base, headers || {});
  res.writeHead(status, base);
  res.end(body);
}

function ok(ctx, data, meta) {
  const payload = { ok: true, data };
  if (meta && Object.keys(meta).length) payload.meta = meta;
  send(ctx.res, 200, payload, { 'X-Request-Id': ctx.requestId });
}

function created(ctx, data, location) {
  const headers = { 'X-Request-Id': ctx.requestId };
  if (location) headers.Location = location;
  send(ctx.res, 201, { ok: true, data }, headers);
}

function noContent(ctx) {
  if (ctx.res.writableEnded) return;
  ctx.res.writeHead(204, { 'X-Request-Id': ctx.requestId });
  ctx.res.end();
}

function paged(ctx, items, total, pageInfo) {
  const { page, limit } = pageInfo || ctx.paging();
  const totalPages = Math.max(1, Math.ceil((total || 0) / limit));
  ok(ctx, items, {
    pagination: {
      page,
      limit,
      total: total || 0,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1
    }
  });
}

function fail(ctx, err) {
  const normalized = err instanceof AppError ? err : normalizeError(err);
  const headers = { 'X-Request-Id': ctx.requestId };
  if (normalized.retryAfter) headers['Retry-After'] = String(normalized.retryAfter);
  const body = normalized.toJSON ? normalized.toJSON() : { error: { code: 'INTERNAL_ERROR', message: '服务器内部错误' } };
  body.ok = false;
  body.meta = { timestamp: iso(), requestId: ctx.requestId };
  send(ctx.res, normalized.status, body, headers);
}

module.exports = { send, ok, created, noContent, paged, fail };
