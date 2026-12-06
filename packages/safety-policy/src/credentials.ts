import crypto from 'node:crypto';

export type TargetCredentials =
  | { type: 'bearer'; token: string }
  | { type: 'api_key'; headerName: string; apiKey: string }
  | { type: 'basic'; username: string; password: string }
  | { type: 'cookie'; cookie: string }
  | { type: 'custom_header'; headerName: string; headerValue: string };

export const TargetCredentialsSchema = {
  safeParse(
    input: unknown
  ): { success: true; data: TargetCredentials } | { success: false; error: { issues: Array<{ message: string }> } } {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return { success: false, error: { issues: [{ message: 'Credentials must be an object' }] } };
    }
    const obj = input as Record<string, unknown>;
    const fail = (message: string) => ({ success: false as const, error: { issues: [{ message }] } });

    switch (obj['type']) {
      case 'bearer':
        if (typeof obj['token'] !== 'string' || obj['token'].length < 1 || obj['token'].length > 4096) {
          return fail('Bearer token must be 1..4096 characters');
        }
        return { success: true, data: { type: 'bearer', token: obj['token'] } };
      case 'api_key': {
        const headerName =
          typeof obj['headerName'] === 'string' && obj['headerName'].length > 0
            ? obj['headerName']
            : 'X-API-Key';
        if (headerName.length > 128 || /[\r\n]/.test(headerName)) {
          return fail('Invalid API key headerName');
        }
        if (typeof obj['apiKey'] !== 'string' || obj['apiKey'].length < 1 || obj['apiKey'].length > 4096) {
          return fail('apiKey must be 1..4096 characters');
        }
        return { success: true, data: { type: 'api_key', headerName, apiKey: obj['apiKey'] } };
      }
      case 'basic':
        if (typeof obj['username'] !== 'string' || obj['username'].length < 1 || obj['username'].length > 256) {
          return fail('username must be 1..256 characters');
        }
        if (typeof obj['password'] !== 'string' || obj['password'].length < 1 || obj['password'].length > 1024) {
          return fail('password must be 1..1024 characters');
        }
        return { success: true, data: { type: 'basic', username: obj['username'], password: obj['password'] } };
      case 'cookie':
        if (typeof obj['cookie'] !== 'string' || obj['cookie'].length < 1 || obj['cookie'].length > 4096) {
          return fail('cookie must be 1..4096 characters');
        }
        return { success: true, data: { type: 'cookie', cookie: obj['cookie'] } };
      case 'custom_header':
        if (
          typeof obj['headerName'] !== 'string' ||
          obj['headerName'].length < 1 ||
          obj['headerName'].length > 128 ||
          /[\r\n]/.test(obj['headerName'])
        ) {
          return fail('Invalid custom headerName');
        }
        if (
          typeof obj['headerValue'] !== 'string' ||
          obj['headerValue'].length < 1 ||
          obj['headerValue'].length > 4096 ||
          /[\r\n]/.test(obj['headerValue'])
        ) {
          return fail('Invalid custom headerValue');
        }
        return {
          success: true,
          data: {
            type: 'custom_header',
            headerName: obj['headerName'],
            headerValue: obj['headerValue'],
          },
        };
      default:
        return fail('Invalid credentials type');
    }
  },
};

function deriveAesKey(secret: string): Buffer {
  if (!secret || secret.length < 32) {
    throw new Error('CREDENTIALS_ENCRYPTION_KEY must be at least 32 characters');
  }
  return crypto.createHash('sha256').update(secret, 'utf8').digest();
}

export function encryptCredentials(credentials: TargetCredentials, secret: string): string {
  const key = deriveAesKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(credentials);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptCredentials(ciphertext: string, secret: string): TargetCredentials {
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted credentials format');
  }
  const key = deriveAesKey(secret);
  const iv = Buffer.from(parts[1]!, 'base64');
  const authTag = Buffer.from(parts[2]!, 'base64');
  const encrypted = Buffer.from(parts[3]!, 'base64');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  const parsed = TargetCredentialsSchema.safeParse(JSON.parse(decrypted));
  if (!parsed.success) {
    throw new Error('Decrypted credentials failed schema validation');
  }
  return parsed.data;
}

export function credentialsToHeaders(credentials: TargetCredentials): Record<string, string> {
  switch (credentials.type) {
    case 'bearer':
      return { Authorization: `Bearer ${credentials.token}` };
    case 'api_key':
      return { [credentials.headerName]: credentials.apiKey };
    case 'basic': {
      const encoded = Buffer.from(`${credentials.username}:${credentials.password}`, 'utf8').toString('base64');
      return { Authorization: `Basic ${encoded}` };
    }
    case 'cookie':
      return { Cookie: credentials.cookie };
    case 'custom_header':
      return { [credentials.headerName]: credentials.headerValue };
  }
}

const SENSITIVE_KEY_PATTERN = /^(authorization|cookie|set-cookie|x-api-key|api[_-]?key|token|password|secret|encryptedCredentials)$/i;

export function redactSensitiveData<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item)) as unknown as T;
  }
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      result[k] = '[REDACTED]';
    } else if (typeof v === 'object' && v !== null) {
      result[k] = redactSensitiveData(v);
    } else {
      result[k] = v;
    }
  }
  return result as T;
}
