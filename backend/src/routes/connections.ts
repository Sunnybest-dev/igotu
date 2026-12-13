import { Router } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import { config } from '../config';
import db from '../db';
import { HttpError, idParam, parse, route, uuid } from '../lib/http';
import { hashToken, newToken } from '../lib/tokens';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { limits } from '../middleware/rateLimit';

const router = Router();
router.use(requireAuth, limits.user());
const inviteLimit = limits.invitations();

/*
 * A connection is two rows, one per person. The permissions on MY row say what
 * I share with the other person; only I can change them.
 */
const permissionColumns = {
  receiveSosAlerts: 'receive_sos_alerts',
  receiveLiveLocation: 'receive_live_location',
  receiveJourneyAlerts: 'receive_journey_alerts',
  receiveCheckInAlerts: 'receive_check_in_alerts',
  receiveEmergencyRecordings: 'receive_emergency_recordings',
} as const;
const permissionKeys = Object.keys(permissionColumns) as (keyof typeof permissionColumns)[];
const permissionsSchema = z.object({
  receiveSosAlerts: z.boolean(), receiveLiveLocation: z.boolean(), receiveJourneyAlerts: z.boolean(),
  receiveCheckInAlerts: z.boolean(), receiveEmergencyRecordings: z.boolean(),
}).partial();

async function list(userId: string, filter: { id?: string; status: string }) {
  const rows = await db('igotu_connections as c')
    .join('connection_permissions as p', 'p.connection_id', 'c.id')
    .join('users as u', 'u.id', 'c.connected_user_id')
    .where({ 'c.user_id': userId, 'c.status': filter.status })
    .modify(q => { if (filter.id) q.where('c.id', filter.id); })
    .orderBy('u.full_name')
    .select('p.*', 'c.id as connection_id', 'c.user_id', 'c.connected_user_id', 'c.status',
      'c.created_at', 'c.verification_method', 'u.full_name');
  return rows.map((r: any) => ({
    connectionId: r.connection_id, userId: r.user_id, connectedUserId: r.connected_user_id,
    connectedUserName: r.full_name, status: r.status, createdAt: r.created_at,
    verificationMethod: r.verification_method,
    permissions: Object.fromEntries(permissionKeys.map(k => [k, r[permissionColumns[k]]])),
  }));
}

const between = (trx: Knex, a: string, b: string) => trx('igotu_connections')
  .where(q => q.where({ user_id: a, connected_user_id: b }).orWhere({ user_id: b, connected_user_id: a }));

/** Blocked people get the same answer as if the account did not exist. */
async function assertCanConnect(trx: Knex, from: string, to: string) {
  if (from === to) throw new HttpError(400, 'You cannot connect with yourself');
  const existing = await between(trx, from, to);
  if (existing.some(c => c.status === 'BLOCKED')) throw new HttpError(404, 'Not found');
  if (existing.length > 0) throw new HttpError(409, 'Already connected');
}

/** Mark the request as used and connect both people, all or nothing. */
async function accept(requestWhere: Record<string, unknown>, userId: string, method: string) {
  const connectionId = await db.transaction(async trx => {
    const request = await trx('connection_requests').where(requestWhere).forUpdate().first();
    if (!request) throw new HttpError(404, 'Not found');
    if (request.accepted !== null) throw new HttpError(409, 'Already resolved');
    if (new Date(request.expires_at) < new Date()) throw new HttpError(410, 'Expired');
    if (request.contact_id) {
      // An invitation for one emergency contact. Already connected is fine; a block on either side is not.
      if (request.from_user_id === userId) throw new HttpError(400, 'You cannot accept your own invitation');
      const existing = await between(trx, request.from_user_id, userId);
      if (existing.some(c => c.status === 'BLOCKED')) throw new HttpError(404, 'Not found');
      await trx('connection_requests').where({ id: request.id }).update({ accepted: true, to_user_id: userId });
      await trx('emergency_contacts').where({ id: request.contact_id, user_id: request.from_user_id }).update({ linked_user_id: userId });
      if (existing.length === 2) return existing.find(c => c.user_id === userId).id as string;
      await trx('igotu_connections').where(q => q.whereIn('id', existing.map(c => c.id))).delete(); // half a connection: make it whole
    } else {
      await assertCanConnect(trx, request.from_user_id, userId);
      await trx('connection_requests').where({ id: request.id }).update({ accepted: true, to_user_id: userId });
    }
    const rows = await trx('igotu_connections').insert([
      { user_id: userId, connected_user_id: request.from_user_id, verification_method: method },
      { user_id: request.from_user_id, connected_user_id: userId, verification_method: method },
    ]).onConflict(['user_id', 'connected_user_id']).ignore().returning('*');
    if (rows.length !== 2) throw new HttpError(409, 'Already connected');
    // Database defaults: SOS alerts only. Location is never shared automatically.
    await trx('connection_permissions').insert(rows.map(r => ({ connection_id: r.id })));
    return rows.find(r => r.user_id === userId).id as string;
  });
  return (await list(userId, { id: connectionId, status: 'CONNECTED' }))[0];
}

/** Stop the other person seeing any recording shared with them, and the reverse. */
async function revokeRecordings(trx: Knex, a: string, b: string) {
  for (const [owner, viewer] of [[a, b], [b, a]]) {
    await trx('recording_access_grants').where({ granted_to_user_id: viewer })
      .whereIn('recording_id', trx('emergency_recordings').select('id').where({ user_id: owner }))
      .update({ revoked: true });
  }
}

export async function createInvitation(userId: string) {
  const token = newToken();
  const expiresAt = new Date(Date.now() + 48 * 3600_000);
  await db('connection_requests').insert({ from_user_id: userId, token_hash: hashToken(token), expires_at: expiresAt });
  return { token, createdAt: new Date(), expiresAt, qrCodeData: token, shareUrl: `${config.publicBaseUrl}/connect?token=${token}` };
}

router.get('/', route(async (req: AuthRequest, res) => {
  res.json(await list(req.userId!, { status: 'CONNECTED' }));
}));

router.get('/blocked', route(async (req: AuthRequest, res) => {
  res.json(await list(req.userId!, { status: 'BLOCKED' }));
}));

/** Requests waiting for my answer. */
router.get('/requests', route(async (req: AuthRequest, res) => {
  const rows = await db('connection_requests as r').join('users as u', 'u.id', 'r.from_user_id')
    .where({ 'r.to_user_id': req.userId }).whereNull('r.accepted').where('r.expires_at', '>', new Date())
    .orderBy('r.created_at', 'desc')
    .select('r.id', 'r.from_user_id', 'u.full_name', 'r.created_at', 'r.expires_at');
  res.json(rows.map(r => ({
    requestId: r.id, fromUserId: r.from_user_id, fromUserName: r.full_name, createdAt: r.created_at, expiresAt: r.expires_at,
  })));
}));

router.post('/request', inviteLimit, route(async (req: AuthRequest, res) => {
  const { toUserId } = parse(z.object({ toUserId: uuid }), req.body);
  if (!(await db('users').where({ id: toUserId }).first())) throw new HttpError(404, 'Not found');
  await assertCanConnect(db, req.userId!, toUserId);
  const pending = await db('connection_requests').where({ from_user_id: req.userId, to_user_id: toUserId })
    .whereNull('accepted').where('expires_at', '>', new Date()).first();
  if (pending) throw new HttpError(409, 'Request already sent');

  const [r] = await db('connection_requests').insert({
    from_user_id: req.userId, to_user_id: toUserId, expires_at: new Date(Date.now() + 7 * 86400_000),
  }).returning('*');
  res.status(201).json({
    requestId: r.id, fromUserId: r.from_user_id, toUserId: r.to_user_id, createdAt: r.created_at,
    expiresAt: r.expires_at, accepted: r.accepted,
  });
}));

router.post('/request/:id/accept', route(async (req: AuthRequest, res) => {
  res.json(await accept({ id: idParam(req), to_user_id: req.userId }, req.userId!, 'IGOTU_ACCOUNT'));
}));

router.post('/request/:id/reject', route(async (req: AuthRequest, res) => {
  const updated = await db('connection_requests').where({ id: idParam(req), to_user_id: req.userId })
    .whereNull('accepted').update({ accepted: false });
  if (!updated) throw new HttpError(404, 'Not found');
  res.status(204).send();
}));

router.post('/invitation', inviteLimit, route(async (req: AuthRequest, res) => {
  res.json(await createInvitation(req.userId!));
}));

/** Who an invitation is from, so nobody accepts one blindly. */
router.post('/invitation/preview', inviteLimit, route(async (req: AuthRequest, res) => {
  const { token } = parse(z.object({ token: z.string().min(1).max(200) }), req.body);
  const r = await db('connection_requests as r').join('users as u', 'u.id', 'r.from_user_id')
    .where({ 'r.token_hash': hashToken(token) }).whereNull('r.accepted').where('r.expires_at', '>', new Date())
    .first('u.full_name', 'r.expires_at', 'r.contact_id', 'r.from_user_id');
  if (!r || r.from_user_id === req.userId) throw new HttpError(404, 'This invitation is not valid. Ask for a new one.');
  res.json({ fromUserName: r.full_name, expiresAt: r.expires_at, emergencyContact: Boolean(r.contact_id) });
}));

router.post('/invitation/accept', inviteLimit, route(async (req: AuthRequest, res) => {
  const { token } = parse(z.object({ token: z.string().min(1).max(200) }), req.body);
  res.json(await accept({ token_hash: hashToken(token) }, req.userId!, 'INVITATION_CODE'));
}));

router.patch('/:id/permissions', route(async (req: AuthRequest, res) => {
  const id = idParam(req);
  const body = parse(permissionsSchema, req.body);
  const update: Record<string, unknown> = { updated_at: db.fn.now() };
  for (const key of permissionKeys) if (body[key] !== undefined) update[permissionColumns[key]] = body[key];

  const updated = await db('connection_permissions')
    .whereIn('connection_id', db('igotu_connections').select('id').where({ id, user_id: req.userId, status: 'CONNECTED' }))
    .update(update);
  if (!updated) throw new HttpError(404, 'Not found');
  res.json((await list(req.userId!, { id, status: 'CONNECTED' }))[0]);
}));

/** Block: cuts the link in both directions and stops new requests. */
router.post('/:id/block', route(async (req: AuthRequest, res) => {
  await db.transaction(async trx => {
    const mine = await trx('igotu_connections').where({ id: idParam(req), user_id: req.userId }).forUpdate().first();
    if (!mine) throw new HttpError(404, 'Not found');
    await trx('igotu_connections').where({ id: mine.id }).update({ status: 'BLOCKED' });
    await trx('igotu_connections').where({ user_id: mine.connected_user_id, connected_user_id: req.userId })
      .whereNot({ status: 'BLOCKED' }).delete();
    await trx('connection_requests').whereNull('accepted')
      .where(q => q.where({ from_user_id: req.userId, to_user_id: mine.connected_user_id })
        .orWhere({ from_user_id: mine.connected_user_id, to_user_id: req.userId }))
      .update({ accepted: false });
    await revokeRecordings(trx, req.userId!, mine.connected_user_id);
  });
  res.status(204).send();
}));

/** Remove a connection for both people, or unblock someone I blocked. */
router.delete('/:id', route(async (req: AuthRequest, res) => {
  await db.transaction(async trx => {
    const mine = await trx('igotu_connections').where({ id: idParam(req), user_id: req.userId }).forUpdate().first();
    if (!mine) throw new HttpError(404, 'Not found');
    // Their block on me, if any, must stay in place.
    await trx('igotu_connections').where({ user_id: mine.connected_user_id, connected_user_id: req.userId })
      .whereNot({ status: 'BLOCKED' }).delete();
    await trx('igotu_connections').where({ id: mine.id }).delete();
    await revokeRecordings(trx, req.userId!, mine.connected_user_id);
  });
  res.status(204).send();
}));

export default router;
