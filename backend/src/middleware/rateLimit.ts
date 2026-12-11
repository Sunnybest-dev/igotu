import { Request } from 'express';
import rateLimit from 'express-rate-limit';
import { AuthRequest } from './auth';

const message = { error: 'Too many requests. Please wait and try again.' };
const base = { standardHeaders: true, legacyHeaders: false, message } as const;
const MINUTE = 60_000;

/** Limits that run after requireAuth count per user, so nobody can use up another person's SOS. */
const perUser = (windowMs: number, max: number) =>
  rateLimit({ ...base, windowMs, max, keyGenerator: req => (req as AuthRequest).userId! });

const emailKey = (req: Request) => String(req.body?.email ?? '').trim().toLowerCase().slice(0, 254);

export const limits = {
  user: () => perUser(MINUTE, 120),
  recordings: () => perUser(MINUTE, 120),
  // Separate and generous: location updates during an emergency must get through.
  sos: () => perUser(MINUTE, 240),
  secrets: () => perUser(15 * MINUTE, 10), // PIN and password guesses
  invitations: () => perUser(60 * MINUTE, 30),

  loginPerAccount: () => rateLimit({
    ...base, windowMs: 15 * MINUTE, max: 10, skipSuccessfulRequests: true,
    keyGenerator: req => `${req.ip}|${emailKey(req)}`,
  }),
  loginPerIp: () => rateLimit({ ...base, windowMs: 15 * MINUTE, max: 100, skipSuccessfulRequests: true }),
  registerPerIp: () => rateLimit({ ...base, windowMs: 60 * MINUTE, max: 30 }),
  trackPerIp: () => rateLimit({ ...base, windowMs: MINUTE, max: 120 }),
};
