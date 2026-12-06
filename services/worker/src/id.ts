import { randomBytes } from 'crypto';

const ENCODING = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * Generates a 26-character Crockford Base32 ULID.
 * 48 bits timestamp (10 chars) + 80 bits randomness (16 chars).
 */
export function generateUlid(timestamp: number = Date.now()): string {
  let timeStr = '';
  let time = timestamp;
  for (let i = 9; i >= 0; i--) {
    timeStr = ENCODING[time % 32] + timeStr;
    time = Math.floor(time / 32);
  }

  const bytes = randomBytes(10);
  let randStr = '';
  for (let i = 0; i < 16; i++) {
    const bitPos = i * 5;
    const bytePos = Math.floor(bitPos / 8);
    const bitOffset = bitPos % 8;
    const val1 = bytes[bytePos] ?? 0;
    const val2 = bytes[bytePos + 1] ?? 0;
    const combined = (val1 << 8) | val2;
    const chunk = (combined >> (11 - bitOffset)) & 0x1f;
    randStr += ENCODING[chunk];
  }

  return timeStr + randStr;
}
