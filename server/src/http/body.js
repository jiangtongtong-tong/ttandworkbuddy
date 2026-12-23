'use strict';

const { BadRequestError, PayloadTooLargeError, UnsupportedMediaError } = require('../errors');

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', chunk => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        done = true;
        reject(new PayloadTooLargeError());
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', err => { if (!done) { done = true; reject(err); } });
    req.on('aborted', () => { if (!done) { done = true; reject(new BadRequestError('请求被中断')); } });
  });
}

async function parseBody(ctx) {
  const method = ctx.method;
  if (method === 'GET' || method === 'HEAD' || method === 'DELETE') return null;
  const contentType = String(ctx.header('content-type') || '');
  const raw = await readRaw(ctx.req, ctx.config.bodyLimitBytes || 1024 * 1024);
  if (!raw.length) return null;
  if (contentType.includes('application/json')) {
    try {
      const text = raw.toString('utf8');
      return JSON.parse(text);
    } catch (_) {
      throw new BadRequestError('JSON 解析失败');
    }
  }
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const params = new URLSearchParams(raw.toString('utf8'));
    const out = {};
    params.forEach((v, k) => { out[k] = v; });
    return out;
  }
  if (contentType.includes('text/plain')) return raw.toString('utf8');
  throw new UnsupportedMediaError();
}

module.exports = { readRaw, parseBody };
