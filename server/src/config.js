'use strict';

const path = require('node:path');

const DEFAULTS = {
  host: '127.0.0.1',
  port: 8787,
  dataDir: path.resolve(__dirname, '..', 'data'),
  pageSize: 20,
  maxPageSize: 100,
  bodyLimitBytes: 1024 * 1024,
  requestTimeoutMs: 15000,
  rateLimitWindowMs: 60000,
  rateLimitMax: 120,
  tokenTtlSeconds: 7 * 24 * 3600,
  passwordMinLength: 8,
  passwordMaxLength: 128,
  logLevel: 'info',
  corsOrigins: ['http://localhost:8787', 'http://127.0.0.1:8787'],
  trustProxy: false
};

const LOG_LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };

function intFrom(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function boolFrom(value, fallback) {
  if (value == null || value === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(value));
}

function listFrom(value, fallback) {
  if (!value) return fallback.slice();
  return String(value).split(',').map(s => s.trim()).filter(Boolean);
}

function loadConfig(env) {
  const e = env || {};
  const port = intFrom(e.BALANCE_PORT, DEFAULTS.port);
  const corsOrigins = listFrom(
    e.BALANCE_CORS_ORIGINS,
    DEFAULTS.corsOrigins.concat([
      'http://localhost:' + port,
      'http://127.0.0.1:' + port
    ])
  );
  return {
    host: e.BALANCE_HOST || DEFAULTS.host,
    port,
    dataDir: e.BALANCE_DATA_DIR || DEFAULTS.dataDir,
    pageSize: intFrom(e.BALANCE_PAGE_SIZE, DEFAULTS.pageSize),
    maxPageSize: intFrom(e.BALANCE_MAX_PAGE_SIZE, DEFAULTS.maxPageSize),
    bodyLimitBytes: intFrom(e.BALANCE_BODY_LIMIT, DEFAULTS.bodyLimitBytes),
    requestTimeoutMs: intFrom(e.BALANCE_REQUEST_TIMEOUT, DEFAULTS.requestTimeoutMs),
    rateLimitWindowMs: intFrom(e.BALANCE_RATE_WINDOW, DEFAULTS.rateLimitWindowMs),
    rateLimitMax: intFrom(e.BALANCE_RATE_MAX, DEFAULTS.rateLimitMax),
    tokenTtlSeconds: intFrom(e.BALANCE_TOKEN_TTL, DEFAULTS.tokenTtlSeconds),
    passwordMinLength: intFrom(e.BALANCE_PWD_MIN, DEFAULTS.passwordMinLength),
    passwordMaxLength: intFrom(e.BALANCE_PWD_MAX, DEFAULTS.passwordMaxLength),
    logLevel: LOG_LEVELS[e.BALANCE_LOG_LEVEL] ? e.BALANCE_LOG_LEVEL : DEFAULTS.logLevel,
    corsOrigins,
    trustProxy: boolFrom(e.BALANCE_TRUST_PROXY, DEFAULTS.trustProxy),
    isTest: boolFrom(e.NODE_ENV === 'test', false)
  };
}

module.exports = { DEFAULTS, LOG_LEVELS, loadConfig };
