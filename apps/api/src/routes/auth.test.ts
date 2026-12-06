import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyRateLimit from '@fastify/rate-limit';
import argon2 from 'argon2';
import { authRoutes, setupRoutes } from './auth.js';
import { createSessionToken } from '../middleware/auth.js';
import { ConfigSchema, type Config } from '../config.js';

describe('Auth Routes Integration Tests', () => {
  let app: FastifyInstance;
  const mockUsers: Array<{
    id: string;
    email: string;
    passwordHash: string;
    role: string;
    createdAt: Date;
    updatedAt: Date;
    disabledAt: Date | null;
  }> = [];

  const mockConfig: Config = {
    NODE_ENV: 'test',
    PORT: 3000,
    HOST: '0.0.0.0',
    LOG_LEVEL: 'fatal',
    TRUST_PROXY: false,
    DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
    SESSION_SECRET: 'test-session-secret-must-be-at-least-32-chars-long!',
    WORKER_SECRET: 'test-worker-secret-must-be-at-least-32-chars-long!',
    JOB_MANIFEST_SECRET: 'test-job-manifest-secret-at-least-32-chars!',
    ALLOW_PRIVATE_TARGETS: false,
    MAX_VIRTUAL_USERS: 5,
    MAX_REQUESTS_PER_SECOND: 5,
    MAX_DURATION_SECONDS: 60,
    MAX_TOTAL_REQUESTS: 300,
    MAX_CONCURRENT_TESTS: 1,
    DASHBOARD_ORIGIN: 'http://localhost:5173',
    COOKIE_SECURE: false,
    METRICS_RETENTION_DAYS: 30,
    AUDIT_RETENTION_DAYS: 90,
    RETENTION_INTERVAL_HOURS: 24,
  };

  const mockDb = {
    select: jest.fn().mockImplementation((_selection?: unknown) => ({
      from: jest.fn().mockImplementation(() => {
        return {
          limit: jest.fn().mockImplementation((limitNum: any) => {
            return Promise.resolve(mockUsers.slice(0, limitNum));
          }),
          where: jest.fn().mockImplementation(() => ({
            limit: jest.fn().mockImplementation((limitNum: any) => {
              return Promise.resolve(mockUsers.slice(0, limitNum));
            }),
          })),
          then: (resolve: (val: unknown) => void) => resolve([...mockUsers]),
        };
      }),
    })),
    insert: jest.fn().mockImplementation(() => ({
      values: jest.fn().mockImplementation((userValues: any) => {
        const newUser = {
          id: 'test-user-id-' + (mockUsers.length + 1),
          email: userValues.email,
          passwordHash: userValues.passwordHash,
          role: userValues.role || 'admin',
          createdAt: new Date(),
          updatedAt: new Date(),
          disabledAt: null,
        };
        mockUsers.push(newUser);
        return {
          returning: jest.fn(() => Promise.resolve([newUser])),
          then: (resolve: (val: unknown) => void) => resolve([newUser]),
        };
      }),
    })),
    update: jest.fn().mockImplementation(() => ({
      set: jest.fn().mockImplementation((patch: any) => ({
        where: jest.fn().mockImplementation(() => {
          if (mockUsers[0] && patch.passwordHash) {
            mockUsers[0].passwordHash = patch.passwordHash;
            mockUsers[0].updatedAt = patch.updatedAt ?? new Date();
          }
          return Promise.resolve([]);
        }),
      })),
    })),
  };

  beforeEach(async () => {
    mockUsers.length = 0;
    app = Fastify({ logger: false });

    await app.register(fastifyCookie, {
      secret: mockConfig.SESSION_SECRET,
    });

    await app.register(fastifyRateLimit, {
      global: false,
    });

    app.decorate('config', mockConfig);
    app.decorate('db', mockDb as any);

    await app.register(authRoutes, { prefix: '/api/v1/auth' });
    await app.register(setupRoutes, { prefix: '/api/v1/setup' });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('GET /api/v1/auth/status', () => {
    it('returns setupRequired: true when no users exist', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/status',
      });

      expect(res.statusCode).toBe(200);
      const data = JSON.parse(res.payload);
      expect(data).toEqual({ setupRequired: true });
    });

    it('returns setupRequired: false when a user exists', async () => {
      mockUsers.push({
        id: 'user-1',
        email: 'admin@loadsentry.local',
        passwordHash: 'hash',
        role: 'admin',
        createdAt: new Date(),
        updatedAt: new Date(),
        disabledAt: null,
      });

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/status',
      });

      expect(res.statusCode).toBe(200);
      const data = JSON.parse(res.payload);
      expect(data).toEqual({ setupRequired: false });
    });
  });

  describe('POST /api/v1/auth/setup', () => {
    it('creates the first admin successfully', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/setup',
        payload: {
          email: 'admin@loadsentry.local',
          password: 'supersecretpassword123',
        },
      });

      expect(res.statusCode).toBe(200);
      const data = JSON.parse(res.payload);
      expect(data).toEqual({ message: 'Admin created' });
      expect(mockUsers.length).toBe(1);
      expect(mockUsers[0]?.email).toBe('admin@loadsentry.local');
      expect(mockUsers[0]?.role).toBe('admin');
      // Verify argon2 password hashing
      const isValid = await argon2.verify(mockUsers[0]!.passwordHash, 'supersecretpassword123');
      expect(isValid).toBe(true);
    });

    it('returns 409 if admin already exists', async () => {
      mockUsers.push({
        id: 'admin-1',
        email: 'existing@loadsentry.local',
        passwordHash: 'hash',
        role: 'admin',
        createdAt: new Date(),
        updatedAt: new Date(),
        disabledAt: null,
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/setup',
        payload: {
          email: 'admin2@loadsentry.local',
          password: 'supersecretpassword123',
        },
      });

      expect(res.statusCode).toBe(409);
      const data = JSON.parse(res.payload);
      expect(data.error.code).toBe('ADMIN_EXISTS');
    });

    it('returns 403 if users exist but no admin', async () => {
      mockUsers.push({
        id: 'viewer-1',
        email: 'viewer@loadsentry.local',
        passwordHash: 'hash',
        role: 'viewer',
        createdAt: new Date(),
        updatedAt: new Date(),
        disabledAt: null,
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/setup',
        payload: {
          email: 'admin@loadsentry.local',
          password: 'supersecretpassword123',
        },
      });

      expect(res.statusCode).toBe(403);
      const data = JSON.parse(res.payload);
      expect(data.error.code).toBe('SETUP_COMPLETE');
    });

    it('returns 400 if email or password missing and no config fallback', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/setup',
        payload: {},
      });

      expect(res.statusCode).toBe(400);
      const data = JSON.parse(res.payload);
      expect(data.error.code).toBe('VALIDATION_ERROR');
    });

    it('returns 400 if password is shorter than 12 characters', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/setup',
        payload: {
          email: 'admin@example.com',
          password: 'shortpass11',
        },
      });
      expect(res.statusCode).toBe(400);
      const data = JSON.parse(res.payload);
      expect(data.error.message).toContain('12 characters');
    });

    it('enforces SETUP_SECRET when configured', async () => {
      (app.config as any).SETUP_SECRET = 'bootstrap-secret-16-chars-min';
      try {
        const resMissing = await app.inject({
          method: 'POST',
          url: '/api/v1/setup',
          payload: {
            email: 'admin@example.com',
            password: 'supersecretpassword123',
          },
        });
        expect(resMissing.statusCode).toBe(403);

        const resWrong = await app.inject({
          method: 'POST',
          url: '/api/v1/setup',
          payload: {
            email: 'admin@example.com',
            password: 'supersecretpassword123',
            setupToken: 'wrong-token',
          },
        });
        expect(resWrong.statusCode).toBe(403);

        const resOk = await app.inject({
          method: 'POST',
          url: '/api/v1/setup',
          payload: {
            email: 'admin@example.com',
            password: 'supersecretpassword123',
            setupToken: 'bootstrap-secret-16-chars-min',
          },
        });
        expect(resOk.statusCode).toBe(200);
      } finally {
        delete (app.config as any).SETUP_SECRET;
      }
    });
  });

  describe('POST /api/v1/auth/login', () => {
    let passwordHash: string;

    beforeEach(async () => {
      passwordHash = await argon2.hash('correctpassword123', {
        type: argon2.argon2id,
      });
      mockUsers.push({
        id: 'user-login-1',
        email: 'test@loadsentry.local',
        passwordHash,
        role: 'admin',
        createdAt: new Date(),
        updatedAt: new Date(),
        disabledAt: null,
      });
    });

    it('successfully logs in with valid credentials and sets session cookie', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: {
          email: 'test@loadsentry.local',
          password: 'correctpassword123',
        },
      });

      expect(res.statusCode).toBe(200);
      const data = JSON.parse(res.payload);
      expect(data).toEqual({
        user: {
          id: 'user-login-1',
          email: 'test@loadsentry.local',
          role: 'admin',
        },
      });

      // Check cookie
      const cookieHeader = res.headers['set-cookie'] as string;
      expect(cookieHeader).toBeDefined();
      expect(cookieHeader).toContain('session=');
      expect(cookieHeader).toContain('HttpOnly');
      expect(cookieHeader).toContain('SameSite=Strict');
    });

    it('returns 401 with identical error message on invalid password', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: {
          email: 'test@loadsentry.local',
          password: 'wrongpassword',
        },
      });

      expect(res.statusCode).toBe(401);
      const data = JSON.parse(res.payload);
      expect(data.error.code).toBe('UNAUTHORIZED');
      expect(data.error.message).toBe('Invalid email or password');
    });

    it('returns 401 with identical error message on missing user', async () => {
      // Clear users so user is missing
      mockUsers.length = 0;

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: {
          email: 'nonexistent@loadsentry.local',
          password: 'somepassword',
        },
      });

      expect(res.statusCode).toBe(401);
      const data = JSON.parse(res.payload);
      expect(data.error.code).toBe('UNAUTHORIZED');
      expect(data.error.message).toBe('Invalid email or password');
    });
  });

  describe('GET /api/v1/auth/me', () => {
    it('returns 401 when unauthenticated', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
      });

      expect(res.statusCode).toBe(401);
      const data = JSON.parse(res.payload);
      expect(data.error.code).toBe('UNAUTHORIZED');
    });

    it('returns user profile when authenticated with valid session cookie', async () => {
      const token = createSessionToken(
        {
          userId: 'user-123',
          email: 'admin@loadsentry.local',
          role: 'admin',
          iat: Date.now(),
          exp: Date.now() + 60000,
        },
        mockConfig.SESSION_SECRET
      );

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        cookies: {
          session: token,
        },
      });

      expect(res.statusCode).toBe(200);
      const data = JSON.parse(res.payload);
      expect(data).toEqual({
        user: {
          id: 'user-123',
          email: 'admin@loadsentry.local',
          role: 'admin',
        },
      });
    });
  });

  describe('POST /api/v1/auth/logout', () => {
    it('returns 401 when unauthenticated', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
      });

      expect(res.statusCode).toBe(401);
    });

    it('clears session cookie and returns message when authenticated', async () => {
      const token = createSessionToken(
        {
          userId: 'user-123',
          email: 'admin@loadsentry.local',
          role: 'admin',
          iat: Date.now(),
          exp: Date.now() + 60000,
        },
        mockConfig.SESSION_SECRET
      );

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
        cookies: {
          session: token,
        },
      });

      expect(res.statusCode).toBe(200);
      const data = JSON.parse(res.payload);
      expect(data).toEqual({ message: 'Logged out' });

      // Verify cookie is cleared (e.g. Max-Age=0 or Expires in past)
      const cookieHeader = res.headers['set-cookie'] as string;
      expect(cookieHeader).toBeDefined();
      expect(cookieHeader).toContain('session=;');
    });
  });

  describe('COOKIE_SECURE & ConfigSchema', () => {
    const baseEnv = {
      DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
      SESSION_SECRET: 'test-session-secret-must-be-at-least-32-chars-long!',
      WORKER_SECRET: 'test-worker-secret-must-be-at-least-32-chars-long!',
      JOB_MANIFEST_SECRET: 'test-job-manifest-secret-at-least-32-chars!',
    };

    it('defaults COOKIE_SECURE to true when DASHBOARD_ORIGIN uses https://', () => {
      const parsed = ConfigSchema.parse({
        ...baseEnv,
        NODE_ENV: 'production',
        DASHBOARD_ORIGIN: 'https://loadsentry.example.com',
      });
      expect(parsed.COOKIE_SECURE).toBe(true);
    });

    it('defaults COOKIE_SECURE to false when DASHBOARD_ORIGIN uses http:// even in production', () => {
      const parsed = ConfigSchema.parse({
        ...baseEnv,
        NODE_ENV: 'production',
        DASHBOARD_ORIGIN: 'http://localhost',
      });
      expect(parsed.COOKIE_SECURE).toBe(false);
    });

    it('respects explicit COOKIE_SECURE=false and COOKIE_SECURE=true overrides', () => {
      const forcedFalse = ConfigSchema.parse({
        ...baseEnv,
        DASHBOARD_ORIGIN: 'https://loadsentry.example.com',
        COOKIE_SECURE: 'false',
      });
      expect(forcedFalse.COOKIE_SECURE).toBe(false);

      const forcedTrue = ConfigSchema.parse({
        ...baseEnv,
        DASHBOARD_ORIGIN: 'http://localhost',
        COOKIE_SECURE: 'true',
      });
      expect(forcedTrue.COOKIE_SECURE).toBe(true);
    });

    it('sets Secure attribute on session cookie only when COOKIE_SECURE is true', async () => {
      const passwordHash = await argon2.hash('SuperSecurePass123!', {
        type: argon2.argon2id,
      });
      mockUsers.push({
        id: 'user-secure-test',
        email: 'admin@loadsentry.local',
        passwordHash,
        role: 'admin',
        createdAt: new Date(),
        updatedAt: new Date(),
        disabledAt: null,
      });

      // COOKIE_SECURE = false (even with NODE_ENV = production)
      (app as any).config = { ...mockConfig, NODE_ENV: 'production', COOKIE_SECURE: false };
      const httpRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'admin@loadsentry.local', password: 'SuperSecurePass123!' },
      });
      expect(httpRes.statusCode).toBe(200);
      expect(httpRes.headers['set-cookie'] as string).not.toContain('Secure');

      // COOKIE_SECURE = true
      (app as any).config = { ...mockConfig, NODE_ENV: 'production', COOKIE_SECURE: true };
      const httpsRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'admin@loadsentry.local', password: 'SuperSecurePass123!' },
      });
      expect(httpsRes.statusCode).toBe(200);
      expect(httpsRes.headers['set-cookie'] as string).toContain('Secure');
    });
  });

  describe('POST /api/v1/auth/change-password', () => {
    it('rejects unauthenticated requests with 401', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/change-password',
        payload: {
          currentPassword: 'OldPassword123!',
          newPassword: 'NewPassword1234!',
        },
      });
      expect(res.statusCode).toBe(401);
    });

    it('rejects incorrect current password and short new password', async () => {
      const oldHash = await argon2.hash('OldPassword123!', { type: argon2.argon2id });
      const user = {
        id: 'user-pw-1',
        email: 'admin@loadsentry.local',
        passwordHash: oldHash,
        role: 'admin',
        createdAt: new Date(),
        updatedAt: new Date(),
        disabledAt: null,
      };
      mockUsers.push(user);

      const token = createSessionToken(
        {
          userId: user.id,
          email: user.email,
          role: user.role,
          iat: Date.now(),
          exp: Date.now() + 60_000,
        },
        mockConfig.SESSION_SECRET
      );

      // Short new password
      const shortRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/change-password',
        cookies: { session: token },
        payload: {
          currentPassword: 'OldPassword123!',
          newPassword: 'short',
        },
      });
      expect(shortRes.statusCode).toBe(400);

      // Wrong current password
      const wrongRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/change-password',
        cookies: { session: token },
        payload: {
          currentPassword: 'WrongPassword123!',
          newPassword: 'BrandNewPassword123!',
        },
      });
      expect(wrongRes.statusCode).toBe(401);
    });

    it('updates password hash when current password is valid', async () => {
      const oldHash = await argon2.hash('OldPassword123!', { type: argon2.argon2id });
      const user = {
        id: 'user-pw-2',
        email: 'admin@loadsentry.local',
        passwordHash: oldHash,
        role: 'admin',
        createdAt: new Date(),
        updatedAt: new Date(),
        disabledAt: null,
      };
      mockUsers.push(user);

      const token = createSessionToken(
        {
          userId: user.id,
          email: user.email,
          role: user.role,
          iat: Date.now(),
          exp: Date.now() + 60_000,
        },
        mockConfig.SESSION_SECRET
      );

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/change-password',
        cookies: { session: token },
        payload: {
          currentPassword: 'OldPassword123!',
          newPassword: 'BrandNewPassword123!',
        },
      });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.payload).message).toContain('Password updated');
      const verified = await argon2.verify(mockUsers[0]!.passwordHash, 'BrandNewPassword123!');
      expect(verified).toBe(true);
    });
  });
});
