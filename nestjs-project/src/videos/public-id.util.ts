import { randomBytes } from 'crypto';

export const PUBLIC_ID_LENGTH = 11;

// TD-09: short, non-enumerable public id. 8 random bytes → 11 base64url chars
// (64 bits of entropy); uniqueness is enforced by the DB, with bounded retry.
export function generatePublicId(): string {
  return randomBytes(8).toString('base64url').slice(0, PUBLIC_ID_LENGTH);
}
