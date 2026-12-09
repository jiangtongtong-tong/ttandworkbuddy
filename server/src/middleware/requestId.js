'use strict';

const { randomId } = require('../util');

const HEADER = 'x-request-id';

function createRequestId(options) {
  const opts = options || {};
  const trustIncoming = !!opts.trustIncoming;
  const prefix = opts.prefix || 'req';
  return function requestId(ctx, next) {
    const incoming = ctx.header(HEADER);
    const id = (trustIncoming && incoming && /^[\w-]{1,64}$/.test(incoming))
      ? incoming
      : prefix + '_' + randomId(8);
    ctx.requestId = id;
    ctx.res.setHeader('X-Request-Id', id);
    return next();
  };
}

module.exports = { createRequestId, HEADER };
