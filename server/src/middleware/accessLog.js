'use strict';

function createAccessLog(logger) {
  const log = logger || console;
  return async function accessLog(ctx, next) {
    const started = Date.now();
    let status = 200;
    try {
      await next();
      status = ctx.res.statusCode || status;
    } finally {
      const elapsed = Date.now() - started;
      const info = {
        requestId: ctx.requestId,
        method: ctx.method,
        path: ctx.path,
        status,
        ms: elapsed,
        ip: clientIp(ctx)
      };
      if (status >= 500) log.error('request', info);
      else if (status >= 400) log.warn('request', info);
      else log.info('request', info);
    }
  };
}

function clientIp(ctx) {
  const xff = ctx.header('x-forwarded-for');
  if (xff && ctx.config.trustProxy) return String(xff).split(',')[0].trim();
  const remote = ctx.req.socket && ctx.req.socket.remoteAddress;
  return remote || '-';
}

module.exports = { createAccessLog, clientIp };
