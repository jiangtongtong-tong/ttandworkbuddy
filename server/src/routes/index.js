'use strict';

const { registerAuthRoutes } = require('./authRoutes');
const { registerUserRoutes } = require('./userRoutes');
const { registerPostRoutes } = require('./postRoutes');
const { registerNotificationRoutes } = require('./notificationRoutes');
const { registerHealthRoutes } = require('./healthRoutes');
const { registerPlanRoutes } = require('./planRoutes');
const { registerMarketRoutes } = require('./marketRoutes');

function registerRoutes(router, app) {
  registerAuthRoutes(router, app);
  registerUserRoutes(router, app);
  registerPostRoutes(router, app);
  registerNotificationRoutes(router, app);
  registerHealthRoutes(router, app);
  registerPlanRoutes(router, app);
  registerMarketRoutes(router, app);

  router.get('/health', async ctx => ({
    status: 'ok',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    version: '1.0.0'
  }));

  router.get('/api/routes', async () => router.list());
}

module.exports = { registerRoutes };
