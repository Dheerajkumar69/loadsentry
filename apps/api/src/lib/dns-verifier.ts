import dns from 'node:dns/promises';
import crypto from 'node:crypto';

/**
 * Checks if the DNS TXT record for a hostname matches the expected challenge token hash.
 * Only the SHA-256 hash is persisted, so the plaintext token never sits in the database.
 */
export async function checkDnsTxtChallenge(
  _hostname: string,
  recordName: string,
  expectedTokenHash: string
): Promise<{ verified: boolean; error?: string }> {
  try {
    const records = await dns.resolveTxt(recordName);

    // dns.resolveTxt returns an array of string arrays (string[][])
    // A single TXT record can be segmented into chunks, or multiple records may exist
    const matched = records.some((chunks) => {
      const fullRecord = chunks.join('');
      return crypto.createHash('sha256').update(fullRecord).digest('hex') === expectedTokenHash;
    });

    if (matched) {
      return { verified: true };
    }

    return {
      verified: false,
      error: `TXT record found for ${recordName}, but none matched expected verification token`,
    };
  } catch (err: unknown) {
    const dnsErr = err as { code?: string; message?: string };
    const code = dnsErr?.code ?? '';

    if (code === 'ENOTFOUND' || code === 'ENODATA' || code === 'NXDOMAIN') {
      return {
        verified: false,
        error: `TXT record '${recordName}' not found in DNS zone`,
      };
    }

    if (code === 'ETIMEOUT') {
      return {
        verified: false,
        error: `DNS resolution timed out while querying '${recordName}'`,
      };
    }

    return {
      verified: false,
      error: `DNS lookup failed: ${dnsErr?.message || 'Unknown DNS resolution error'}`,
    };
  }
}

/**
 * Generates a cryptographically secure random token for ownership verification (32 bytes hex).
 */
export function generateVerificationToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Computes the canonical DNS TXT challenge record name for a target host.
 */
export function getRecordName(hostname: string): string {
  // Strip any brackets or surrounding spaces if IPv6 or malformed
  const cleanHost = hostname.replace(/^\[|\]$/g, '').trim();
  return `_loadsentry-verify.${cleanHost}`;
}
