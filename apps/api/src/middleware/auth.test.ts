import crypto from 'node:crypto';
import {
  createSessionToken,
  verifySessionToken,
  SessionPayload,
} from './auth.js';

describe('Session Authentication Middleware & Token Helpers', () => {
  const secret = 'super-secret-key-that-is-at-least-32-chars-long';

  it('generates a token in the format <base64payload>.<base64signature>', () => {
    const payload: SessionPayload = {
      userId: '123e4567-e89b-12d3-a456-426614174000',
      email: 'admin@loadsentry.local',
      role: 'admin',
      iat: Date.now(),
      exp: Date.now() + 10000,
    };

    const token = createSessionToken(payload, secret);
    expect(token).toBeDefined();

    const parts = token.split('.');
    expect(parts.length).toBe(2);

    const [b64Payload, b64Sig] = parts;
    expect(b64Payload).toBeTruthy();
    expect(b64Sig).toBeTruthy();

    // Verify b64Payload decodes to JSON
    const decoded = JSON.parse(Buffer.from(b64Payload!, 'base64').toString('utf8'));
    expect(decoded.userId).toBe(payload.userId);
    expect(decoded.email).toBe(payload.email);
    expect(decoded.role).toBe(payload.role);

    // Verify HMAC-SHA256 signature
    const expectedSig = crypto.createHmac('sha256', secret).update(b64Payload!).digest('base64');
    expect(b64Sig).toBe(expectedSig);
  });

  it('successfully verifies a valid, unexpired token', () => {
    const payload: SessionPayload = {
      userId: 'user-abc-123',
      email: 'user@example.com',
      role: 'admin',
      iat: Date.now(),
      exp: Date.now() + 60000,
    };

    const token = createSessionToken(payload, secret);
    const verified = verifySessionToken(token, secret);

    expect(verified).not.toBeNull();
    expect(verified?.userId).toBe(payload.userId);
    expect(verified?.email).toBe(payload.email);
    expect(verified?.role).toBe(payload.role);
  });

  it('rejects an expired token', () => {
    const payload: SessionPayload = {
      userId: 'user-expired',
      email: 'expired@example.com',
      role: 'admin',
      iat: Date.now() - 20000,
      exp: Date.now() - 5000, // expired 5 seconds ago
    };

    const token = createSessionToken(payload, secret);
    const verified = verifySessionToken(token, secret);

    expect(verified).toBeNull();
  });

  it('rejects a token with tampered payload', () => {
    const payload: SessionPayload = {
      userId: 'user-normal',
      email: 'normal@example.com',
      role: 'viewer',
      iat: Date.now(),
      exp: Date.now() + 60000,
    };

    const token = createSessionToken(payload, secret);
    const [b64Payload, b64Sig] = token.split('.');

    // Tamper with payload to elevate role to admin
    const decoded = JSON.parse(Buffer.from(b64Payload!, 'base64').toString('utf8'));
    decoded.role = 'admin';
    const tamperedB64 = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64');

    const tamperedToken = `${tamperedB64}.${b64Sig}`;
    const verified = verifySessionToken(tamperedToken, secret);

    expect(verified).toBeNull();
  });

  it('rejects a token signed with a different secret', () => {
    const payload: SessionPayload = {
      userId: 'user-xyz',
      email: 'user@example.com',
      role: 'admin',
      iat: Date.now(),
      exp: Date.now() + 60000,
    };

    const token = createSessionToken(payload, 'wrong-secret-key-that-is-at-least-32-chars!');
    const verified = verifySessionToken(token, secret);

    expect(verified).toBeNull();
  });

  it('rejects malformed tokens', () => {
    expect(verifySessionToken('', secret)).toBeNull();
    expect(verifySessionToken('not-a-token', secret)).toBeNull();
    expect(verifySessionToken('too.many.dots.here', secret)).toBeNull();
    expect(verifySessionToken('.only-sig', secret)).toBeNull();
    expect(verifySessionToken('only-payload.', secret)).toBeNull();
  });
});
