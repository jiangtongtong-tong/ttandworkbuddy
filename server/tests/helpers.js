'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../src/server');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix || 'balance-test-'));
}

function createTestApp(options) {
  const opts = options || {};
  const dataDir = opts.dataDir || tempDir('balance-srv-');
  const logger = { info() {}, warn() {}, error() {}, debug() {}, log() {} };
  const app = createServer({
    dataDir,
    logger,
    secret: 'test-secret-' + 'a'.repeat(40),
    config: Object.assign({ rateLimitMax: 100000 }, opts.config || {})
  });
  return { app, dataDir, cleanup: () => { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_) {} } };
}

function listen(app) {
  return app.listen(0, '127.0.0.1');
}

function request(port, method, path, options) {
  const opts = options || {};
  const headers = Object.assign({}, opts.headers || {});
  let body;
  if (opts.body !== undefined) {
    body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
  return new Promise((resolve, reject) => {
    const req = require('node:http').request({ host: '127.0.0.1', port, method, path, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

module.exports = { tempDir, createTestApp, listen, request };
