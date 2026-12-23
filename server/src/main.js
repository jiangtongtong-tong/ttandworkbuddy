'use strict';

const { createServer } = require('./server');

async function main() {
  const app = createServer();
  const addr = await app.listen();
  app.logger.info('server_started', { host: addr.address, port: addr.port });
  console.log('balance backend listening on http://' + addr.address + ':' + addr.port);

  const shutdown = async signal => {
    app.logger.info('server_stopping', { signal });
    try { await app.close(); } catch (_) {}
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (require.main === module) {
  main().catch(err => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

module.exports = { main };
