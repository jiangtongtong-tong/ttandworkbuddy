'use strict';

const { validate, rules } = require('../middleware/validator');

function registerAuthRoutes(router, app) {
  const auth = app.authService;

  router.post('/api/auth/register', [
    validate({
      username: [rules.required, rules.str(3, 32), { pattern: /^[a-zA-Z0-9_]+$/ }],
      password: [rules.required, { type: 'string', minLength: 8, maxLength: 128 }],
      email: [{ type: 'string', pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ }],
      displayName: [{ type: 'string', minLength: 1, maxLength: 40 }]
    }),
    async ctx => {
      const result = auth.register(ctx.state.validated);
      return { user: result.user, token: result.token };
    }
  ]);

  router.post('/api/auth/login', [
    validate({
      username: [{ type: 'string' }],
      email: [{ type: 'string' }],
      password: [rules.required, { type: 'string' }]
    }),
    async ctx => {
      const result = auth.login(ctx.state.validated);
      return { user: result.user, token: result.token };
    }
  ]);

  router.get('/api/auth/me', async ctx => {
    const user = ctx.requireAuth();
    return { user: auth.getById(user.id) };
  });

  router.post('/api/auth/refresh', async ctx => {
    const user = ctx.requireAuth();
    return { token: auth.issueFor(user), user: auth.publicUser(user) };
  });

  router.patch('/api/auth/profile', async ctx => {
    const user = ctx.requireAuth();
    const updated = auth.updateProfile(user.id, ctx.jsonBody());
    return { user: updated };
  });

  router.post('/api/auth/password', async ctx => {
    const user = ctx.requireAuth();
    const body = ctx.jsonBody();
    auth.changePassword(user.id, body.oldPassword, body.newPassword);
    return { changed: true };
  });
}

module.exports = { registerAuthRoutes };
