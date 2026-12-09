'use strict';

const crypto = require('node:crypto');
const { ValidationError } = require('../errors');
const { safeEqual } = require('../util');

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;

function hashPassword(password, options) {
  if (typeof password !== 'string') throw new ValidationError('密码必须是字符串');
  const opts = options || {};
  const min = opts.minLength || 8;
  const max = opts.maxLength || 128;
  if (password.length < min) throw new ValidationError('密码至少 ' + min + ' 位');
  if (password.length > max) throw new ValidationError('密码最多 ' + max + ' 位');
  const salt = crypto.randomBytes(SALT_LENGTH);
  const derived = crypto.scryptSync(password, salt, KEY_LENGTH, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return [
    'scrypt',
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString('base64url'),
    derived.toString('base64url')
  ].join('$');
}

function verifyPassword(password, encoded) {
  if (typeof password !== 'string' || typeof encoded !== 'string') return false;
  const parts = encoded.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = parseInt(parts[1], 10);
  const r = parseInt(parts[2], 10);
  const p = parseInt(parts[3], 10);
  if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) return false;
  let salt, expected;
  try {
    salt = Buffer.from(parts[4], 'base64url');
    expected = Buffer.from(parts[5], 'base64url');
  } catch (_) { return false; }
  let derived;
  try {
    derived = crypto.scryptSync(password, salt, expected.length, { N, r, p });
  } catch (_) { return false; }
  return safeEqual(derived.toString('base64url'), expected.toString('base64url'));
}

function passwordStrength(password) {
  if (typeof password !== 'string') return { score: 0, label: '弱' };
  let score = 0;
  if (password.length >= 8) score++;
  if (password.length >= 12) score++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++;
  if (/\d/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;
  score = Math.min(4, score);
  const labels = ['弱', '一般', '中等', '强', '很强'];
  return { score, label: labels[score] };
}

module.exports = { hashPassword, verifyPassword, passwordStrength, SCRYPT_N, SCRYPT_R, SCRYPT_P };
