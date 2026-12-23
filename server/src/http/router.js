'use strict';

const { NotFoundError, BadRequestError } = require('../errors');

class Router {
  constructor() {
    this.routes = [];
    this.middlewares = [];
  }

  use(middleware) {
    this.middlewares.push(middleware);
    return this;
  }

  add(method, path, handler, options) {
    const keys = [];
    const regex = compilePath(path, keys);
    let before = [];
    let finalHandler = handler;
    if (Array.isArray(handler)) {
      before = handler.slice(0, -1);
      finalHandler = handler[handler.length - 1];
    }
    this.routes.push({
      method: String(method).toUpperCase(),
      path,
      regex,
      keys,
      handler: finalHandler,
      before,
      options: options || {}
    });
    return this;
  }

  get(path, handler, options) { return this.add('GET', path, handler, options); }
  post(path, handler, options) { return this.add('POST', path, handler, options); }
  put(path, handler, options) { return this.add('PUT', path, handler, options); }
  patch(path, handler, options) { return this.add('PATCH', path, handler, options); }
  delete(path, handler, options) { return this.add('DELETE', path, handler, options); }

  group(prefix, setup) {
    const router = this;
    const scoped = {
      get: (p, h, o) => router.get(prefix + p, h, o),
      post: (p, h, o) => router.post(prefix + p, h, o),
      put: (p, h, o) => router.put(prefix + p, h, o),
      patch: (p, h, o) => router.patch(prefix + p, h, o),
      delete: (p, h, o) => router.delete(prefix + p, h, o),
      add: (m, p, h, o) => router.add(m, prefix + p, h, o)
    };
    if (typeof setup === 'function') setup(scoped);
    return this;
  }

  match(method, path) {
    let route = null;
    let params = null;
    for (const candidate of this.routes) {
      if (candidate.method !== method && candidate.method !== 'ALL') continue;
      const m = candidate.regex.exec(path);
      if (!m) continue;
      params = Object.create(null);
      for (let i = 1; i < m.length; i++) {
        if (candidate.keys[i - 1]) {
          params[candidate.keys[i - 1]] = safeDecode(m[i]);
        }
      }
      route = candidate;
      break;
    }
    if (!route) {
      const pathExists = this.routes.some(r => r.regex.test(path));
      if (pathExists) throw new BadRequestError('请求方法不被允许', { allowed: methodsForPath(this.routes, path) });
      throw new NotFoundError('接口不存在');
    }
    return { route, params };
  }

  list() {
    return this.routes.map(r => ({ method: r.method, path: r.path, auth: !!r.options.auth }));
  }
}

function compilePath(path, keys) {
  const normalized = path === '/' ? '/' : path.replace(/\/$/, '');
  let pattern = '^';
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === ':') {
      let name = '';
      i++;
      while (i < normalized.length && /[\w]/.test(normalized[i])) { name += normalized[i]; i++; }
      i--;
      if (!name) throw new Error('路由参数名不能为空: ' + path);
      keys.push(name);
      pattern += '([^/]+)';
    } else if (ch === '*') {
      keys.push('wildcard');
      pattern += '(.*)';
    } else {
      pattern += escapeRegex(ch);
    }
  }
  pattern += '$';
  return new RegExp(pattern);
}

function escapeRegex(ch) { return /[.*+?^${}()|[\]\\]/.test(ch) ? '\\' + ch : ch; }

function safeDecode(value) {
  try { return decodeURIComponent(value); } catch (_) { return value; }
}

function methodsForPath(routes, path) {
  const methods = new Set();
  routes.forEach(r => { if (r.regex.test(path)) methods.add(r.method); });
  return Array.from(methods);
}

module.exports = { Router, compilePath };
