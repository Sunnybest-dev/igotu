import { z } from 'zod';

/** Accepts "+234 801 234 5678" and stores "+2348012345678". */
export const phone = z.string()
  .transform(v => v.replace(/[\s().-]/g, ''))
  .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/, 'Use the international format, for example +447700900123'));

export const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const personName = z.string().trim().min(1).max(60)
  .refine(v => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(v), 'Contains characters that are not allowed');

/**
 * Names are typed by users and end up in texts sent to other people. Remove the
 * characters that make a link, so an account cannot be used to send phishing texts.
 */
export const nameForSms = (name: string) => name.replace(/[.:/\\@]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Someone';

// bcrypt silently ignores everything after 72 bytes.
export const newPassword = z.string().min(8, 'Use at least 8 characters')
  .refine(v => Buffer.byteLength(v) <= 72, 'Use at most 72 bytes');

export const latitude = z.number().min(-90).max(90);
export const longitude = z.number().min(-180).max(180);
