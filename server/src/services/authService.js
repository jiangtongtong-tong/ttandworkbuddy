'use strict';

const { hashPassword, verifyPassword, passwordStrength } = require('../security/password');
const { issueToken } = require('../security/token');
const { ConflictError, UnauthorizedError, ValidationError, NotFoundError } = require('../errors');
const { now, pick, deepClone } = require('../util');

const USERNAME_RE = /^[a-zA-Z0-9_]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function createAuthService(db, options) {
  const opts = options || {};
  const secret = opts.secret;
  const ttl = opts.tokenTtlSeconds || 7 * 24 * 3600;
  const users = db.collections.users;
  const profiles = db.collections.profiles;

  function publicUser(user) {
    return pick(user, ['id', 'username', 'displayName', 'role', 'createdAt']);
  }

  function validateUsername(username) {
    if (!USERNAME_RE.test(username || '')) {
      throw new ValidationError('用户名需 3-32 位字母、数字或下划线');
    }
  }

  function validateEmail(email) {
    if (email && !EMAIL_RE.test(email)) throw new ValidationError('邮箱格式不正确');
  }

  function register(input) {
    const data = input || {};
    const username = String(data.username || '').trim();
    const password = String(data.password || '');
    validateUsername(username);
    validateEmail(data.email);
    if (users.findOne(u => u.username.toLowerCase() === username.toLowerCase())) {
      throw new ConflictError('用户名已被占用');
    }
    if (data.email && users.findOne(u => u.email && u.email.toLowerCase() === String(data.email).toLowerCase())) {
      throw new ConflictError('邮箱已被注册');
    }
    const strength = passwordStrength(password);
    if (strength.score < 1) throw new ValidationError('密码强度过低');
    const user = users.insert({
      id: users.all().length ? undefined : undefined,
      username,
      usernameLower: username.toLowerCase(),
      passwordHash: hashPassword(password, opts),
      email: data.email ? String(data.email).trim() : '',
      displayName: data.displayName || username,
      role: 'user',
      status: 'active',
      loginCount: 0
    });
    profiles.insert({ userId: user.id, goal: 'maintain', diet: 'normal', theme: 'light' });
    return { user: publicUser(user), token: issueFor(user) };
  }

  function login(input) {
    const data = input || {};
    const identity = String(data.username || data.email || '').trim().toLowerCase();
    const password = String(data.password || '');
    const user = users.findOne(u =>
      u.usernameLower === identity || (u.email && u.email.toLowerCase() === identity)
    );
    if (!user) throw new UnauthorizedError('用户名或密码错误');
    if (user.status !== 'active') throw new UnauthorizedError('账号已被禁用');
    if (!verifyPassword(password, user.passwordHash)) throw new UnauthorizedError('用户名或密码错误');
    users.update(user.id, { loginCount: (user.loginCount || 0) + 1, lastLoginAt: now() });
    return { user: publicUser(user), token: issueFor(user) };
  }

  function issueFor(user) {
    return issueToken(
      { sub: user.id, username: user.username, role: user.role },
      secret,
      { ttlSeconds: ttl }
    );
  }

  function getById(id) {
    const user = users.findById(id);
    if (!user) throw new NotFoundError('用户不存在');
    return publicUser(user);
  }

  function updateProfile(id, patch) {
    const user = users.requireById(id);
    const allowed = pick(patch || {}, ['displayName', 'email', 'avatar', 'bio']);
    if (allowed.email) validateEmail(allowed.email);
    const updated = users.update(id, allowed);
    return publicUser(updated);
  }

  function changePassword(id, oldPassword, newPassword) {
    const user = users.requireById(id);
    if (!verifyPassword(String(oldPassword || ''), user.passwordHash)) {
      throw new UnauthorizedError('原密码不正确');
    }
    const strength = passwordStrength(String(newPassword || ''));
    if (strength.score < 2) throw new ValidationError('新密码强度不足');
    users.update(id, {
      passwordHash: hashPassword(String(newPassword), opts),
      passwordChangedAt: now()
    });
    return true;
  }

  function deactivate(id) {
    users.requireById(id);
    users.update(id, { status: 'disabled', disabledAt: now() });
    return true;
  }

  return {
    register, login, getById, updateProfile, changePassword, deactivate,
    issueFor, publicUser, validateUsername, validateEmail
  };
}

module.exports = { createAuthService, USERNAME_RE, EMAIL_RE };
