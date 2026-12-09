'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

function generateSecret(bytes) {
  return crypto.randomBytes(bytes || 32).toString('hex');
}

function loadOrCreateSecret(dataDir, envValue) {
  if (envValue) return envValue;
  const file = path.join(dataDir, '.secret');
  try {
    if (fs.existsSync(file)) {
      const content = fs.readFileSync(file, 'utf8').trim();
      if (content) return content;
    }
  } catch (_) {
    // fall through to create
  }
  const secret = generateSecret(32);
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, secret, { mode: 0o600 });
  } catch (_) {
    // in-memory fallback for read-only environments
  }
  return secret;
}

module.exports = { generateSecret, loadOrCreateSecret };
