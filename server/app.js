import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { db } from './db/knex.js';
import projectsRouter from './routes/projects.js';
import templatesRouter from './routes/templates.js';
import exportRouter from './routes/export.js';
import aiRouter from './routes/ai.js';

const serverDirectory = path.dirname(fileURLToPath(import.meta.url));
const publicDirectory = path.resolve(serverDirectory, '..', 'public');
const configuredOrigins = process.env.CORS_ORIGIN
  ?.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({
    origin: configuredOrigins?.length ? configuredOrigins : '*',
    credentials: false
  }));
  app.use(express.json({ limit: '5mb', strict: true }));
  app.use(express.urlencoded({ extended: true }));
  app.use(express.static(publicDirectory));

  app.get('/api/health', async (request, response, next) => {
    try {
      await db.raw('select 1');
      response.json({ status: 'ok' });
    } catch (error) {
      next(error);
    }
  });
  app.use('/api/projects', projectsRouter);
  app.use('/api/templates', templatesRouter);
  app.use('/api/export', exportRouter);
  app.use('/api/ai', aiRouter);

  app.use((request, response) => {
    response.status(404).json({ error: 'Not found.' });
  });

  app.use((error, request, response, next) => {
    if (response.headersSent) return next(error);
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status >= 500) console.error('Request failed:', error.message);
    response.status(status).json({
      error: status >= 500 ? 'Internal server error.' : error.message
    });
  });
  return app;
}
