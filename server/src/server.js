'use strict';

const http = require('node:http');
const { loadConfig } = require('./config');
const { createLogger } = require('./logger');
const { createDatabase } = require('./store/database');
const { loadOrCreateSecret } = require('./security/secret');
const { Context } = require('./http/context');
const { parseBody } = require('./http/body');
const { ok, fail } = require('./http/response');
const { Router } = require('./http/router');
const { normalizeError } = require('./errors');
const { createRequestId } = require('./middleware/requestId');
const { createCors } = require('./middleware/cors');
const { createAccessLog } = require('./middleware/accessLog');
const { createRateLimit } = require('./middleware/rateLimit');
const { createErrorHandler } = require('./middleware/errorHandler');
const { createAuth } = require('./middleware/auth');
const { createAuthService } = require('./services/authService');
const { createNotificationService } = require('./services/notificationService');
const { createMarketService } = require('./services/marketService');
const { registerRoutes } = require('./routes');
const { shortId, now } = require('./util');

class Server {
  constructor(options) {
    const opts = options || {};
    this.config = Object.assign({}, loadConfig(opts.env), opts.config || {});
    if (opts.dataDir) this.config.dataDir = opts.dataDir;
    this.logger = opts.logger || createLogger({ level: this.config.logLevel, sink: opts.logSink });
    this.secret = opts.secret || loadOrCreateSecret(this.config.dataDir, opts.env && opts.env.BALANCE_SECRET);
    this.db = opts.db || createDatabase(this.config.dataDir);
    this.authService = createAuthService(this.db, {
      secret: this.secret,
      tokenTtlSeconds: this.config.tokenTtlSeconds,
      passwordMinLength: this.config.passwordMinLength,
      passwordMaxLength: this.config.passwordMaxLength
    });
    this.notifications = createNotificationService(this.db);
    this.market = createMarketService(this.db, { seedProducts: opts.seedProducts !== false });
    this.services = { auth: this.authService, notifications: this.notifications, market: this.market };
    this.router = new Router();
    this.globalMiddlewares = [];
    this.errorHandler = createErrorHandler(this.logger);
    this.httpServer = null;

    this.buildMiddleware();
    registerRoutes(this.router, this);
  }

  buildMiddleware() {
    const self = this;
    this.use(createRequestId({ trustIncoming: false }));
    this.use(createCors({ origins: this.config.corsOrigins }));
    this.use(createAccessLog(this.logger));
    this.use(createRateLimit({
      windowMs: this.config.rateLimitWindowMs,
      max: this.config.rateLimitMax
    }));
    this.use(async function parseMiddleware(ctx, next) {
      ctx.body = await parseBody(ctx);
      return next();
    });
    this.use(createAuth({
      secret: this.secret,
      optional: true,
      findUser: payload => self.db.collections.users.findById(payload.sub)
    }));
  }

  use(middleware) {
    this.globalMiddlewares.push(middleware);
    return this;
  }

  makeContext(req, res) {
    return new Context(req, res, {
      config: this.config,
      logger: this.logger,
      startedAt: now()
    });
  }

  async handle(req, res) {
    const ctx = this.makeContext(req, res);
    try {
      let index = 0;
      const dispatch = async () => {
        if (index < this.globalMiddlewares.length) {
          const mw = this.globalMiddlewares[index++];
          return mw(ctx, dispatch);
        }
        const { route, params } = this.router.match(ctx.method, ctx.path);
        ctx.params = params;
        ctx.state.route = route;
        if (route.options.auth && !ctx.user) {
          const { UnauthorizedError } = require('./errors');
          throw new UnauthorizedError();
        }
        for (const before of route.before || []) {
          if (res.writableEnded) return;
          await before(ctx, () => {});
        }
        if (res.writableEnded) return;
        const result = await route.handler(ctx);
        if (res.writableEnded) return;
        if (result && result.__raw) { res.writeHead(result.status || 200, result.headers || {}); res.end(result.body); return; }
        ok(ctx, result === undefined ? null : result);
      };
      await dispatch();
    } catch (err) {
      try { this.errorHandler(err, ctx); }
      catch (fatal) { if (!res.writableEnded) { res.writeHead(500); res.end('Internal Server Error'); } }
    }
  }

  listen(port, host) {
    // 注意：端口 0 表示由操作系统分配随机端口（测试常用），不能用 `||` 兜底，
    // 否则 0 会被误判为 falsy 而回退到默认端口，导致并行测试端口冲突。
    const p = port != null ? port : this.config.port;
    const h = host || this.config.host;
    this.httpServer = http.createServer((req, res) => { this.handle(req, res); });
    return new Promise(resolve => {
      this.httpServer.listen(p, h, () => resolve(this.httpServer.address()));
    });
  }

  close() {
    return new Promise((resolve, reject) => {
      if (!this.httpServer) return resolve();
      this.httpServer.close(err => err ? reject(err) : resolve());
    });
  }

  routes() { return this.router.list(); }
}

function createServer(options) { return new Server(options); }

module.exports = { Server, createServer };
