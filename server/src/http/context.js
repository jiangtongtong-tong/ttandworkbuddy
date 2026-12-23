'use strict';

const { BadRequestError } = require('../errors');
const { toInt } = require('../util');

class Context {
  constructor(req, res, options) {
    const opts = options || {};
    this.req = req;
    this.res = res;
    this.method = (req.method || 'GET').toUpperCase();
    this.url = new URL(req.url || '/', 'http://localhost');
    this.path = decodeURIComponentSafe(this.url.pathname);
    this.query = this.url.searchParams;
    this.headers = req.headers || {};
    this.params = Object.create(null);
    this.state = Object.create(null);
    this.body = null;
    this.user = null;
    this.token = null;
    this.requestId = opts.requestId || '';
    this.startedAt = opts.startedAt || Date.now();
    this.config = opts.config || {};
    this.logger = opts.logger || console;
  }

  header(name) {
    const key = String(name).toLowerCase();
    const v = this.headers[key];
    return Array.isArray(v) ? v[0] : v;
  }

  queryString(name, fallback) {
    const v = this.query.get(name);
    return v == null ? fallback : v;
  }

  queryInt(name, fallback) { return toInt(this.query.get(name), fallback); }

  queryBool(name, fallback) {
    const v = this.query.get(name);
    if (v == null) return fallback;
    return /^(1|true|yes|on)$/i.test(v);
  }

  paging() {
    const pageSize = this.config.pageSize || 20;
    const maxPageSize = this.config.maxPageSize || 100;
    const page = Math.max(1, this.queryInt('page', 1));
    const limit = Math.min(maxPageSize, Math.max(1, this.queryInt('limit', pageSize)));
    return { page, limit, offset: (page - 1) * limit };
  }

  requireAuth() {
    if (!this.user) {
      const err = new (require('../errors').UnauthorizedError)();
      throw err;
    }
    return this.user;
  }

  isOwner(ownerId) {
    return !!this.user && this.user.id === ownerId;
  }

  jsonBody() {
    if (!this.body || typeof this.body !== 'object') {
      throw new BadRequestError('需要 JSON 请求体');
    }
    return this.body;
  }
}

function decodeURIComponentSafe(value) {
  try { return decodeURIComponent(value); } catch (_) { return value; }
}

module.exports = { Context };
