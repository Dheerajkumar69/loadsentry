import { describe, it, expect } from '@jest/globals';
import {
  encryptCredentials,
  decryptCredentials,
  credentialsToHeaders,
  redactSensitiveData,
} from './credentials.js';

const SECRET = 'a-very-secure-32-char-encryption-key!!';

describe('Target Credentials Encryption & Redaction', () => {
  it('encrypts and decrypts all credential types with AES-256-GCM', () => {
    const cases = [
      { type: 'bearer' as const, token: 'tok_12345' },
      { type: 'api_key' as const, headerName: 'X-Api-Key', apiKey: 'key_abc' },
      { type: 'basic' as const, username: 'alice', password: 'secret-password' },
      { type: 'cookie' as const, cookie: 'sid=xyz' },
      { type: 'custom_header' as const, headerName: 'X-Custom', headerValue: 'val' },
    ];

    for (const creds of cases) {
      const encrypted = encryptCredentials(creds, SECRET);
      expect(encrypted.startsWith('v1:')).toBe(true);
      expect(encrypted).not.toContain('tok_12345');
      expect(encrypted).not.toContain('secret-password');
      const decrypted = decryptCredentials(encrypted, SECRET);
      expect(decrypted).toEqual(creds);
    }
  });

  it('rejects tampered ciphertext', () => {
    const encrypted = encryptCredentials({ type: 'bearer', token: 'abc' }, SECRET);
    const tampered = encrypted.slice(0, -2) + 'XX';
    expect(() => decryptCredentials(tampered, SECRET)).toThrow();
  });

  it('converts credentials to HTTP headers', () => {
    expect(credentialsToHeaders({ type: 'bearer', token: 'abc' })).toEqual({
      Authorization: 'Bearer abc',
    });
    expect(credentialsToHeaders({ type: 'basic', username: 'u', password: 'p' })).toEqual({
      Authorization: 'Basic dTpw',
    });
  });

  it('recursively redacts sensitive keys', () => {
    const input = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer secret',
        'X-API-Key': 'key123',
      },
      encryptedCredentials: 'v1:...',
    };
    const redacted = redactSensitiveData(input);
    expect(redacted.headers['Content-Type']).toBe('application/json');
    expect(redacted.headers.Authorization).toBe('[REDACTED]');
    expect(redacted.headers['X-API-Key']).toBe('[REDACTED]');
    expect(redacted.encryptedCredentials).toBe('[REDACTED]');
  });
});
