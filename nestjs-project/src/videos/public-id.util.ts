import { randomBytes } from 'crypto';

// 8 random bytes (64 bits) encode to exactly 11 base64url characters.
export function generatePublicId(): string {
  return randomBytes(8).toString('base64url');
}
