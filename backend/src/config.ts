import { z } from 'zod';

/** Treat blank values in .env as "not set". */
const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optional = z.preprocess(blankToUndefined, z.string().optional());

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().default(3000),
  DATABASE_URL: z.string().min(1),

  // How many proxies sit in front of the app. Too low: users share rate limits.
  // Too high: clients can fake their IP address.
  TRUST_PROXY_HOPS: z.preprocess(blankToUndefined, z.coerce.number().int().min(0).optional()),

  // Base of the links sent to emergency contacts. Render sets RENDER_EXTERNAL_URL itself.
  PUBLIC_BASE_URL: optional,
  RENDER_EXTERNAL_URL: optional,

  SMS_PROVIDER: z.preprocess(blankToUndefined, z.enum(['none', 'log', 'smsgate']).default('none')),
  SMSGATE_URL: z.preprocess(blankToUndefined, z.url().default('https://api.sms-gate.app/3rdparty/v1')),
  SMSGATE_USERNAME: optional,
  SMSGATE_PASSWORD: optional,

  // Push alerts to contacts who have the app. Expo's service needs no key; EXPO_ACCESS_TOKEN is
  // only for projects that switched on Expo's enhanced push security. Default: expo in production.
  PUSH_PROVIDER: z.preprocess(blankToUndefined, z.enum(['none', 'log', 'expo']).optional()),
  EXPO_ACCESS_TOKEN: optional,

  AWS_REGION: z.preprocess(blankToUndefined, z.string().default('us-east-1')),
  RECORDINGS_BUCKET: optional,
  S3_BUCKET: optional, // older name, still accepted
  S3_ENDPOINT: optional, // for S3-compatible storage such as Cloudflare R2
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Names only: never print the values, they may be secrets.
  const names = parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ');
  throw new Error(`Invalid configuration. ${names}`);
}
const env = parsed.data;
const isProduction = env.NODE_ENV === 'production';

if (env.SMS_PROVIDER === 'smsgate' && (!env.SMSGATE_USERNAME || !env.SMSGATE_PASSWORD))
  throw new Error('SMS_PROVIDER=smsgate needs SMSGATE_USERNAME and SMSGATE_PASSWORD');
if (env.SMS_PROVIDER === 'log' && isProduction)
  throw new Error('SMS_PROVIDER=log only pretends to send and cannot be used in production');
if (env.PUSH_PROVIDER === 'log' && isProduction)
  throw new Error('PUSH_PROVIDER=log only pretends to send and cannot be used in production');

export const config = {
  isProduction,
  port: env.PORT,
  databaseUrl: env.DATABASE_URL,
  trustProxyHops: env.TRUST_PROXY_HOPS ?? (isProduction ? 1 : 0),
  publicBaseUrl: (env.PUBLIC_BASE_URL ?? env.RENDER_EXTERNAL_URL ?? `http://localhost:${env.PORT}`).replace(/\/+$/, ''),
  sms: {
    provider: env.SMS_PROVIDER,
    smsgate: { url: env.SMSGATE_URL.replace(/\/+$/, ''), username: env.SMSGATE_USERNAME ?? '', password: env.SMSGATE_PASSWORD ?? '' },
  },
  push: {
    provider: env.PUSH_PROVIDER ?? (isProduction ? 'expo' : 'log'),
    expoAccessToken: env.EXPO_ACCESS_TOKEN,
  },
  storage: {
    region: env.AWS_REGION,
    bucket: env.RECORDINGS_BUCKET ?? env.S3_BUCKET,
    endpoint: env.S3_ENDPOINT,
  },
};
