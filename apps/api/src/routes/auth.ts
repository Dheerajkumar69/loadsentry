import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import crypto from 'node:crypto';
import argon2 from 'argon2';
import { eq } from 'drizzle-orm';
import { auditEvents, users } from '../db/schema.js';
import { createSessionToken, requireAuth, type SessionPayload } from '../middleware/auth.js';

interface SetupBody {
  email?: string;
  password?: string;
  setupToken?: string;
}

interface LoginBody {
  email: string;
  password: string;
}

interface ChangePasswordBody {
  currentPassword: string;
  newPassword: string;
}

function validatePasswordPolicy(password: string): string | null {
  if (password.length < 12) {
    return 'Password must be at least 12 characters long';
  }
  if (password.trim().length === 0 || new Set(password).size < 3) {
    return 'Password is too weak; use a mix of at least 3 distinct characters';
  }
  return null;
}

async function handleSetup(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const db = request.server.db;
  const config = request.server.config;

  const existingUsers = await db.select().from(users);
  const hasAdmin = existingUsers.some((u) => u.role === 'admin');

  if (hasAdmin) {
    reply.status(409).send({
      error: {
        code: 'ADMIN_EXISTS',
        message: 'Admin already exists',
        requestId: request.id,
      },
    });
    return;
  }

  if (existingUsers.length > 0) {
    reply.status(403).send({
      error: {
        code: 'SETUP_COMPLETE',
        message: 'Setup is already complete',
        requestId: request.id,
      },
    });
    return;
  }

  const body = (request.body as SetupBody | undefined) ?? {};

  if (config.SETUP_SECRET) {
    const provided = typeof body.setupToken === 'string' ? body.setupToken : '';
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(config.SETUP_SECRET, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      reply.status(403).send({
        error: {
          code: 'INVALID_SETUP_TOKEN',
          message: 'Valid setup token is required when SETUP_SECRET is configured',
          requestId: request.id,
        },
      });
      return;
    }
  }

  const email = (body.email || config.INITIAL_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = body.password || config.INITIAL_ADMIN_PASSWORD || '';

  if (!email || !password) {
    reply.status(400).send({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Email and password are required for initial admin setup',
        requestId: request.id,
      },
    });
    return;
  }

  const passwordPolicyError = validatePasswordPolicy(password);
  if (passwordPolicyError) {
    reply.status(400).send({
      error: {
        code: 'VALIDATION_ERROR',
        message: passwordPolicyError,
        requestId: request.id,
      },
    });
    return;
  }

  const passwordHash = await argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 4,
  });

  const [newUser] = await db.insert(users).values({
    email,
    passwordHash,
    role: 'admin',
  }).returning();

  request.log.info({ email }, 'Admin created via setup');

  // Issue a session cookie immediately so the user is logged in after setup
  if (newUser) {
    const now = Date.now();
    const exp = now + 8 * 60 * 60 * 1000;
    const sessionPayload: SessionPayload = {
      userId: newUser.id,
      email: newUser.email,
      role: newUser.role,
      iat: now,
      exp,
    };
    const token = createSessionToken(sessionPayload, config.SESSION_SECRET);
    reply.setCookie('session', token, {
      httpOnly: true,
      secure: config.COOKIE_SECURE,
      sameSite: 'strict',
      path: '/',
      maxAge: 8 * 60 * 60,
      expires: new Date(exp),
    });
  }

  reply.status(200).send({ message: 'Admin created' });
}

async function handleStatus(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const db = request.server.db;
  const existingUsers = await db.select({ id: users.id }).from(users).limit(1);
  const setupRequired = existingUsers.length === 0;

  reply.status(200).send({ setupRequired });
}

async function handleLogin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const db = request.server.db;
  const config = request.server.config;
  const body = request.body as LoginBody;

  const email = body.email.trim().toLowerCase();
  const password = body.password;

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  let isValid = false;
  if (user && !user.disabledAt) {
    isValid = await argon2.verify(user.passwordHash, password);
  }

  if (!isValid || !user) {
    request.log.warn({ email }, 'login_failure');
    reply.status(401).send({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Invalid email or password',
        requestId: request.id,
      },
    });
    return;
  }

  request.log.info({ userId: user.id, email: user.email }, 'login_success');

  const now = Date.now();
  const exp = now + 8 * 60 * 60 * 1000;
  const sessionPayload: SessionPayload = {
    userId: user.id,
    email: user.email,
    role: user.role,
    iat: now,
    exp,
  };

  const token = createSessionToken(sessionPayload, config.SESSION_SECRET);

  reply.setCookie('session', token, {
    httpOnly: true,
    secure: config.COOKIE_SECURE,
    sameSite: 'strict',
    path: '/',
    maxAge: 8 * 60 * 60,
    expires: new Date(exp),
  });

  reply.status(200).send({
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
    },
  });
}

async function handleLogout(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  reply.clearCookie('session', {
    path: '/',
    httpOnly: true,
    secure: request.server.config.COOKIE_SECURE,
    sameSite: 'strict',
  });
  reply.status(200).send({ message: 'Logged out' });
}

async function handleMe(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!request.user) {
    reply.status(401).send({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication required',
        requestId: request.id,
      },
    });
    return;
  }

  reply.status(200).send({
    user: {
      id: request.user.id,
      email: request.user.email,
      role: request.user.role,
    },
  });
}

async function handleChangePassword(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!request.user) {
    reply.status(401).send({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication required',
        requestId: request.id,
      },
    });
    return;
  }

  const body = (request.body as ChangePasswordBody | undefined) ?? ({} as ChangePasswordBody);
  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

  if (!currentPassword || !newPassword) {
    reply.status(400).send({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Current password and new password are required',
        requestId: request.id,
      },
    });
    return;
  }

  const passwordPolicyError = validatePasswordPolicy(newPassword);
  if (passwordPolicyError) {
    reply.status(400).send({
      error: {
        code: 'VALIDATION_ERROR',
        message: passwordPolicyError,
        requestId: request.id,
      },
    });
    return;
  }

  if (currentPassword === newPassword) {
    reply.status(400).send({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'New password must be different from current password',
        requestId: request.id,
      },
    });
    return;
  }

  const db = request.server.db;
  const [user] = await db.select().from(users).where(eq(users.id, request.user.id)).limit(1);

  if (!user || user.disabledAt) {
    reply.status(401).send({
      error: {
        code: 'UNAUTHORIZED',
        message: 'User account is unavailable',
        requestId: request.id,
      },
    });
    return;
  }

  const isCurrentValid = await argon2.verify(user.passwordHash, currentPassword);
  if (!isCurrentValid) {
    request.log.warn({ userId: user.id }, 'change_password_invalid_current');
    reply.status(401).send({
      error: {
        code: 'INVALID_PASSWORD',
        message: 'Current password is incorrect',
        requestId: request.id,
      },
    });
    return;
  }

  const newPasswordHash = await argon2.hash(newPassword, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 4,
  });

  await db
    .update(users)
    .set({
      passwordHash: newPasswordHash,
      updatedAt: new Date(),
    })
    .where(eq(users.id, user.id));

  await db.insert(auditEvents).values({
    actorId: user.id,
    action: 'auth.password_changed',
    targetType: 'user',
    targetRefId: user.id,
    metadata: { email: user.email },
  });

  request.log.info({ userId: user.id }, 'password_changed');
  reply.status(200).send({ message: 'Password updated successfully' });
}

export async function authRoutes(fastify: FastifyInstance): Promise<void> {
  // POST /api/v1/auth/setup
  fastify.post(
    '/setup',
    {
      schema: {
        body: {
          type: 'object',
          properties: {
            email: { type: 'string' },
            password: { type: 'string' },
            setupToken: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
            },
            required: ['message'],
          },
        },
      },
    },
    handleSetup
  );

  // GET /api/v1/auth/status
  fastify.get(
    '/status',
    {
      schema: {
        response: {
          200: {
            type: 'object',
            properties: {
              setupRequired: { type: 'boolean' },
            },
            required: ['setupRequired'],
          },
        },
      },
    },
    handleStatus
  );

  // POST /api/v1/auth/login
  fastify.post(
    '/login',
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes',
        },
      },
      schema: {
        body: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string' },
            password: { type: 'string' },
            setupToken: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              user: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  email: { type: 'string' },
                  role: { type: 'string' },
                },
                required: ['id', 'email', 'role'],
              },
            },
            required: ['user'],
          },
        },
      },
    },
    handleLogin
  );

  // POST /api/v1/auth/logout
  fastify.post(
    '/logout',
    {
      preHandler: [requireAuth],
      schema: {
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
            },
            required: ['message'],
          },
        },
      },
    },
    handleLogout
  );

  // GET /api/v1/auth/me
  fastify.get(
    '/me',
    {
      preHandler: [requireAuth],
      schema: {
        response: {
          200: {
            type: 'object',
            properties: {
              user: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  email: { type: 'string' },
                  role: { type: 'string' },
                },
                required: ['id', 'email', 'role'],
              },
            },
            required: ['user'],
          },
        },
      },
    },
    handleMe
  );

  // POST /api/v1/auth/change-password
  fastify.post(
    '/change-password',
    {
      preHandler: [requireAuth],
      schema: {
        body: {
          type: 'object',
          required: ['currentPassword', 'newPassword'],
          properties: {
            currentPassword: { type: 'string' },
            newPassword: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
            },
            required: ['message'],
          },
        },
      },
    },
    handleChangePassword
  );
}

export async function setupRoutes(fastify: FastifyInstance): Promise<void> {
  // POST /api/v1/setup
  fastify.post(
    '/',
    {
      schema: {
        body: {
          type: 'object',
          properties: {
            email: { type: 'string' },
            password: { type: 'string' },
            setupToken: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
            },
            required: ['message'],
          },
        },
      },
    },
    handleSetup
  );

  // POST /api/v1/setup/initial-admin (alias)
  fastify.post(
    '/initial-admin',
    {
      schema: {
        body: {
          type: 'object',
          properties: {
            email: { type: 'string' },
            password: { type: 'string' },
            setupToken: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
            },
            required: ['message'],
          },
        },
      },
    },
    handleSetup
  );

  // GET /api/v1/setup/status
  fastify.get(
    '/status',
    {
      schema: {
        response: {
          200: {
            type: 'object',
            properties: {
              setupRequired: { type: 'boolean' },
            },
            required: ['setupRequired'],
          },
        },
      },
    },
    handleStatus
  );
}
