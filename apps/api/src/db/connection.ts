import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

export type Database = ReturnType<typeof drizzle<typeof schema>>;

export const pool = new pg.Pool({
  connectionString:
    process.env.DATABASE_URL ||
    'postgresql://loadsentry:loadsentry_dev@localhost:5432/loadsentry',
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

export const db: Database = drizzle(pool, { schema });

export async function connectDatabase(databaseUrl: string): Promise<Database> {
  const clientPool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });

  // Test connectivity
  const client = await clientPool.connect();
  try {
    await client.query('SELECT 1');
  } finally {
    client.release();
  }

  return drizzle(clientPool, { schema });
}
