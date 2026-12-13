import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import db from '../db';
import { HttpError, idParam, parse, route } from '../lib/http';
import { email, newPassword, personName, phone } from '../lib/fields';
import { hashToken, newToken } from '../lib/tokens';
import { AuthRequest, requireAuth, SESSION_IDLE_DAYS } from '../middleware/auth';
import { limits } from '../middleware/rateLimit';

const router = Router();
const SALT_ROUNDS = 12;
// Compared against when the email is unknown, so both cases take the same time.
const DUMMY_HASH = bcrypt.hashSync(newToken(), SALT_ROUNDS);

const deviceName = z.string().trim().max(80).optional();

const presentUser = (u: any) => ({
  id: u.id, email: u.email, fullName: u.full_name, phone: u.phone, hasSafetyPin: Boolean(u.safety_pin_hash),
});

async function startSession(userId: string, device?: string): Promise<string> {
  const token = newToken();
  await db('sessions').insert({
    user_id: userId,
    token_hash: hashToken(token),
    device_name: device ?? null,
    expires_at: new Date(Date.now() + SESSION_IDLE_DAYS * 86400_000),
  });
  return token;
}

async function requirePassword(userId: string, password: string) {
  const user = await db('users').where({ id: userId }).first();
  if (!user || !(await bcrypt.compare(password, user.password_hash)))
    throw new HttpError(403, 'Password is incorrect');
}

const newPin = z.string().regex(/^\d{4,8}$/, 'Use 4 to 8 digits');

/** The safety PIN and the duress PIN do opposite things, so they can never be the same. */
async function requireDifferent(userId: string, column: 'safety_pin_hash' | 'duress_pin_hash', pin: string) {
  const user = await db('users').where({ id: userId }).first();
  if (user[column] && await bcrypt.compare(pin, user[column])) throw new HttpError(400, 'Choose a different PIN');
}

router.post('/register', limits.registerPerIp(), route(async (req, res) => {
  const body = parse(z.object({
    email, password: newPassword, fullName: personName, phone: phone.nullish(), deviceName,
  }), req.body);

  const [user] = await db('users').insert({
    email: body.email,
    password_hash: await bcrypt.hash(body.password, SALT_ROUNDS),
    full_name: body.fullName,
    phone: body.phone ?? null,
  }).onConflict('email').ignore().returning('*');
  if (!user) throw new HttpError(409, 'Email already registered');

  res.status(201).json({ token: await startSession(user.id, body.deviceName), user: presentUser(user) });
}));

router.post('/login', limits.loginPerIp(), limits.loginPerAccount(), route(async (req, res) => {
  const body = parse(z.object({ email, password: z.string().min(1).max(200), deviceName }), req.body);
  const user = await db('users').where({ email: body.email }).first();
  const valid = await bcrypt.compare(body.password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !valid) throw new HttpError(401, 'Invalid credentials');

  res.json({ token: await startSession(user.id, body.deviceName), user: presentUser(user) });
}));

// ── Signed-in account routes ─────────────────────────────────────────────────
router.use(requireAuth, limits.user());
const secretLimit = limits.secrets();

router.get('/me', route(async (req: AuthRequest, res) => {
  res.json(presentUser(await db('users').where({ id: req.userId }).first()));
}));

/** This phone takes push alerts for people who added this user as a contact. null stops them. */
router.put('/push-token', route(async (req: AuthRequest, res) => {
  const { token } = parse(z.object({ token: z.string().regex(/^Expo(nent)?PushToken\[[\w-]{10,100}\]$/).nullable() }), req.body);
  await db.transaction(async trx => {
    // A phone has one token. If someone else signed in on it before, their alerts must stop arriving here.
    if (token) await trx('sessions').where({ push_token: token }).whereNot({ id: req.sessionId }).update({ push_token: null });
    await trx('sessions').where({ id: req.sessionId }).update({ push_token: token });
  });
  res.status(204).send();
}));

router.post('/logout', route(async (req: AuthRequest, res) => {
  await db('sessions').where({ id: req.sessionId }).delete();
  res.status(204).send();
}));

router.get('/sessions', route(async (req: AuthRequest, res) => {
  const sessions = await db('sessions').where({ user_id: req.userId })
    .where('expires_at', '>', new Date()).orderBy('last_used_at', 'desc');
  res.json(sessions.map(s => ({
    id: s.id, deviceName: s.device_name, createdAt: s.created_at, lastUsedAt: s.last_used_at,
    current: s.id === req.sessionId,
  })));
}));

/** Sign out every other device. */
router.delete('/sessions', route(async (req: AuthRequest, res) => {
  await db('sessions').where({ user_id: req.userId }).whereNot({ id: req.sessionId }).delete();
  res.status(204).send();
}));

router.delete('/sessions/:id', route(async (req: AuthRequest, res) => {
  const removed = await db('sessions').where({ id: idParam(req), user_id: req.userId }).delete();
  if (!removed) throw new HttpError(404, 'Not found');
  res.status(204).send();
}));

router.post('/password', secretLimit, route(async (req: AuthRequest, res) => {
  const body = parse(z.object({ currentPassword: z.string().min(1).max(200), newPassword }), req.body);
  await requirePassword(req.userId!, body.currentPassword);
  const password_hash = await bcrypt.hash(body.newPassword, SALT_ROUNDS);
  await db.transaction(async trx => {
    await trx('users').where({ id: req.userId }).update({ password_hash, updated_at: trx.fn.now() });
    await trx('sessions').where({ user_id: req.userId }).whereNot({ id: req.sessionId }).delete();
  });
  res.status(204).send();
}));

/** The safety PIN is asked for when ending an SOS, so holding the phone is not enough. */
router.put('/safety-pin', secretLimit, route(async (req: AuthRequest, res) => {
  const body = parse(z.object({
    password: z.string().min(1).max(200),
    pin: newPin,
  }), req.body);
  await requirePassword(req.userId!, body.password);
  await requireDifferent(req.userId!, 'duress_pin_hash', body.pin);
  await db('users').where({ id: req.userId })
    .update({ safety_pin_hash: await bcrypt.hash(body.pin, SALT_ROUNDS), updated_at: db.fn.now() });
  res.status(204).send();
}));

/**
 * The duress PIN seems to end an SOS while it goes on. Whether one is set is never
 * shown: someone who forces the user to open the app must not find out. null removes it.
 */
router.put('/duress-pin', secretLimit, route(async (req: AuthRequest, res) => {
  const body = parse(z.object({ password: z.string().min(1).max(200), pin: newPin.nullable() }), req.body);
  await requirePassword(req.userId!, body.password);
  if (body.pin !== null) await requireDifferent(req.userId!, 'safety_pin_hash', body.pin);
  await db('users').where({ id: req.userId }).update({
    duress_pin_hash: body.pin === null ? null : await bcrypt.hash(body.pin, SALT_ROUNDS), updated_at: db.fn.now(),
  });
  res.status(204).send();
}));

/** A new phone checks the existing PIN here before it starts using it for its own app lock. */
router.post('/safety-pin/verify', secretLimit, route(async (req: AuthRequest, res) => {
  const { pin } = parse(z.object({ pin: z.string().max(8) }), req.body);
  const user = await db('users').where({ id: req.userId }).first();
  if (!user.safety_pin_hash || !(await bcrypt.compare(pin, user.safety_pin_hash)))
    throw new HttpError(403, 'PIN is incorrect');
  res.status(204).send();
}));

export default router;
