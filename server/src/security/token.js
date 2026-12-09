'use strict';

const crypto = require('node:crypto');
const { UnauthorizedError } = require('../errors');
const { safeEqual, now } = require('../util');

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

function sign(data, secret) {
  return crypto.createHmac('sha256', secret).update(data).digest('base64url');
}

function issueToken(payload, secret, options) {
  const opts = options || {};
  const ttl = opts.ttlSeconds || 7 * 24 * 3600;
  const issued = opts.now || Math.floor(now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const body = Object.assign({}, payload, {
    iat: issued,
    exp: issued + ttl,
    jti: opts.jti || crypto.randomBytes(8).toString('hex')
  });
  const head = b64url(JSON.stringify(header));
  const claim = b64url(JSON.stringify(body));
  const signature = sign(head + '.' + claim, secret);
  return head + '.' + claim + '.' + signature;
}

function verifyToken(token, secret, options) {
  const opts = options || {};
  if (typeof token !== 'string') throw new UnauthorizedError('令牌格式错误');
  const parts = token.split('.');
  if (parts.length !== 3) throw new UnauthorizedError('令牌格式错误');
  const [head, claim, signature] = parts;
  const expected = sign(head + '.' + claim, secret);
  if (!safeEqual(signature, expected)) throw new UnauthorizedError('令牌签名无效');
  let payload;
  try {
    payload = JSON.parse(Buffer.from(claim, 'base64url').toString('utf8'));
  } catch (_) {
    throw new UnauthorizedError('令牌内容无效');
  }
  const current = opts.now || Math.floor(now() / 1000);
  if (payload.exp && current >= payload.exp) throw new UnauthorizedError('令牌已过期');
  if (payload.nbf && current < payload.nbf) throw new UnauthorizedError('令牌尚未生效');
  return payload;
}

function decodeTokenUnsafe(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try { return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); }
  catch (_) { return null; }
}

function revokeTokenFamily(token) {
  const payload = decodeTokenUnsafe(token);
  return payload ? payload.jti || payload.sub : null;
}

module.exports = { issueToken, verifyToken, decodeTokenUnsafe, revokeTokenFamily, b64url, sign };
