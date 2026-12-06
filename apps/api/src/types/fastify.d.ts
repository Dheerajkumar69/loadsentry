import 'fastify';
import type { Database } from '../db/connection.js';
import type { Config } from '../config.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: Database;
    config: Config;
  }

  interface FastifyRequest {
    user?: { id: string; email: string; role: string; scopes?: string[] };
  }
}
