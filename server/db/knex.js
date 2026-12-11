import path from 'node:path';
import { fileURLToPath } from 'node:url';
import knexFactory from 'knex';

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);
const client = process.env.DATABASE_CLIENT || (hasDatabaseUrl ? 'pg' : 'better-sqlite3');

if (client !== 'pg' && client !== 'better-sqlite3') {
  throw new Error('DATABASE_CLIENT must be either "pg" or "better-sqlite3".');
}
if (client === 'pg' && !process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required when DATABASE_CLIENT=pg.');
}

const connection = client === 'pg'
  ? {
      connectionString: process.env.DATABASE_URL,
      ...(process.env.PGSSLMODE === 'require' || process.env.RENDER
        ? { ssl: { rejectUnauthorized: false } }
        : {})
    }
  : {
      filename: path.resolve(
        moduleDirectory,
        '..',
        process.env.SQLITE_FILENAME || './data/blueprintai.sqlite'
      )
    };

if (client === 'better-sqlite3') {
  const sqliteDirectory = path.dirname(connection.filename);
  await import('node:fs/promises').then(({ mkdir }) => mkdir(sqliteDirectory, { recursive: true }));
}

export const db = knexFactory({
  client,
  connection,
  useNullAsDefault: client === 'better-sqlite3',
  pool: client === 'better-sqlite3'
    ? {
        afterCreate(connectionHandle, callback) {
          connectionHandle.pragma('foreign_keys = ON');
          connectionHandle.pragma('busy_timeout = 5000');
          callback(null, connectionHandle);
        }
      }
    : { min: 0, max: 10 },
  migrations: {
    directory: path.join(moduleDirectory, 'migrations'),
    tableName: 'knex_migrations'
  }
});

export const databaseClient = client;
