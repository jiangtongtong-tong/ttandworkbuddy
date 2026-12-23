'use strict';

const { LOG_LEVELS } = require('./config');

function createLogger(options) {
  const opts = options || {};
  const level = LOG_LEVELS[opts.level] != null ? LOG_LEVELS[opts.level] : LOG_LEVELS.info;
  const sink = opts.sink || console;
  const base = opts.base || {};

  function emit(levelName, levelValue, message, meta) {
    if (levelValue < level) return;
    const record = Object.assign({
      ts: new Date().toISOString(),
      level: levelName,
      msg: message
    }, base, meta || {});
    const line = JSON.stringify(record);
    if (levelName === 'error') sink.error(line);
    else if (levelName === 'warn') sink.warn(line);
    else if (levelName === 'debug') {
      if (typeof sink.debug === 'function') sink.debug(line);
      else sink.log(line);
    } else sink.log(line);
  }

  return {
    debug: (msg, meta) => emit('debug', LOG_LEVELS.debug, msg, meta),
    info: (msg, meta) => emit('info', LOG_LEVELS.info, msg, meta),
    warn: (msg, meta) => emit('warn', LOG_LEVELS.warn, msg, meta),
    error: (msg, meta) => emit('error', LOG_LEVELS.error, msg, meta),
    child: fields => createLogger({ level: opts.level, sink, base: Object.assign({}, base, fields) })
  };
}

module.exports = { createLogger };
