'use strict';

const { normalizeError, isOperational } = require('../errors');
const { fail } = require('../http/response');

function createErrorHandler(logger) {
  const log = logger || console;
  return function errorHandler(err, ctx) {
    const normalized = normalizeError(err);
    if (!isOperational(normalized)) {
      log.error('unhandled_error', {
        requestId: ctx.requestId,
        method: ctx.method,
        path: ctx.path,
        error: normalized.message,
        stack: err && err.stack
      });
    }
    fail(ctx, normalized);
  };
}

module.exports = { createErrorHandler };
