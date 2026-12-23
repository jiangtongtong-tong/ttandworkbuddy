'use strict';

const crypto = require('node:crypto');

function now() { return Date.now(); }

function iso(ms) { return new Date(ms == null ? Date.now() : ms).toISOString(); }

function dateKey(ms) {
  const d = new Date(ms == null ? Date.now() : ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

function randomId(bytes) {
  return crypto.randomBytes(bytes || 16).toString('hex');
}

function shortId(prefix) {
  return (prefix || 'id') + '_' + crypto.randomBytes(9).toString('base64url');
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function toInt(value, fallback) {
  if (value == null || value === '') return fallback;
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

function toNumber(value, fallback) {
  if (value == null || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function pick(obj, keys) {
  const out = {};
  if (!obj) return out;
  keys.forEach(k => {
    if (Object.prototype.hasOwnProperty.call(obj, k)) out[k] = obj[k];
  });
  return out;
}

function omit(obj, keys) {
  const out = {};
  const set = new Set(keys);
  Object.keys(obj || {}).forEach(k => { if (!set.has(k)) out[k] = obj[k]; });
  return out;
}

function deepClone(value) {
  if (value == null) return value;
  return JSON.parse(JSON.stringify(value));
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function groupBy(list, keyFn) {
  const out = Object.create(null);
  (list || []).forEach(item => {
    const key = String(keyFn(item));
    if (!out[key]) out[key] = [];
    out[key].push(item);
  });
  return out;
}

function uniq(list) { return Array.from(new Set(list || [])); }

function sum(list, fn) {
  return (list || []).reduce((acc, item) => acc + (fn ? fn(item) : Number(item) || 0), 0);
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

module.exports = {
  now, iso, dateKey, randomId, shortId, clamp, toInt, toNumber,
  pick, omit, deepClone, isPlainObject, groupBy, uniq, sum, sleep, safeEqual
};
