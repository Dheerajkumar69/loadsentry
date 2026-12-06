import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import { apiKeys } from '../db/schema.js';

export interface SessionPayload {
  userId: string;
  email: string;
  role: string;
  iat: number;
  exp: number;
}

export function createSessionToken(payload: SessionPayload, secret: string): string {
  const base64Payload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  const signature = crypto.createHmac('sha256', secret).update(base64Payload).digest('base64');
  return `${base64Payload}.${signature}`;
}

export function verifySessionToken(token: string, secret: string): SessionPayload | null {
  if (!token || typeof token !== 'string') {
    return null;
  }

  const cleanToken = token.includes('%') ? decodeURIComponent(token) : token;
  const dotIndex = cleanToken.lastIndexOf('.');
  if (dotIndex === -1) {
    return null;
  }

  const base64Payload = cleanToken.slice(0, dotIndex);
  const signature = cleanToken.slice(dotIndex + 1);

  if (!base64Payload || !signature) {
    return null;
  }

  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(base64Payload)
    .digest('base64');

  const sigBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expectedSignature);

  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const jsonStr = Buffer.from(base64Payload, 'base64').toString('utf8');
    const payload = JSON.parse(jsonStr) as SessionPayload;

    if (!payload.userId || !payload.email || !payload.role || typeof payload.exp !== 'number') {
      return null;
    }

    if (Date.now() > payload.exp) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}

export async function requireAuth(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  const sessionCookie = request.cookies?.session;

  if (!sessionCookie) {
    // Check Bearer API key for CI/CD integration
    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ls_')) {
      const token = authHeader.slice('Bearer '.length).trim();
      const keyHash = crypto.createHash('sha256').update(token).digest('hex');
      const [keyRow] = await request.server.db
        .select()
        .from(apiKeys)
        .where(and(eq(apiKeys.keyHash, keyHash), isNull(apiKeys.revokedAt)))
        .limit(1);

      if (keyRow && (!keyRow.expiresAt || keyRow.expiresAt > new Date())) {
        request.user = {
          id: keyRow.createdBy,
          email: `api-key:${keyRow.name}`,
          role: keyRow.role,
        };
        void request.server.db
          .update(apiKeys)
          .set({ lastUsedAt: new Date() })
          .where(eq(apiKeys.id, keyRow.id))
          .catch(() => {});
        return;
      }
    }

    reply.status(401).send({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication required',
        requestId: request.id,
      },
    });
    return;
  }

  const secret = request.server.config?.SESSION_SECRET || process.env.SESSION_SECRET || '';
  const payload = verifySessionToken(sessionCookie, secret);

  if (!payload) {
    reply.status(401).send({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Invalid or expired session',
        requestId: request.id,
      },
    });
    return;
  }

  request.user = {
    id: payload.userId,
    email: payload.email,
    role: payload.role,
  };
}

export function requireRole(...allowedRoles: string[]) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!request.user) {
      reply.status(401).send({
        error: { code: 'UNAUTHORIZED', message: 'Authentication required', requestId: request.id },
      });
      return;
    }
    if (!allowedRoles.includes(request.user.role)) {
      reply.status(403).send({
        error: {
          code: 'FORBIDDEN',
          message: `Requires one of roles: ${allowedRoles.join(', ')}`,
          requestId: request.id,
        },
      });
      return;
    }
  };
}
