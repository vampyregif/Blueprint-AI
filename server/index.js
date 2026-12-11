import 'dotenv/config';
import { db } from './db/knex.js';
import { createApp } from './app.js';

async function start() {
  await db.migrate.latest();
  const PORT = process.env.PORT || 3000;
  const port = Number.parseInt(PORT, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be a valid TCP port.');
  }

  const server = createApp().listen(port, '0.0.0.0', () => {
    console.log('BlueprintAI API listening on port ' + PORT);
  });

  const shutdown = () => {
    server.close(async () => {
      await db.destroy();
      process.exit(0);
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

start().catch(async (error) => {
  console.error('Could not start BlueprintAI API:', error.message);
  await db.destroy();
  process.exitCode = 1;
});
