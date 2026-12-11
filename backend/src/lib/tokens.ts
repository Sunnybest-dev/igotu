import crypto from 'crypto';

/** A random, unguessable token. Store only its hash. */
export const newToken = () => crypto.randomBytes(32).toString('base64url');

export const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');
