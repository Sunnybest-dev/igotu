import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config';
import db from '../db';
import { HttpError, idParam, parse, route } from '../lib/http';
import { hashToken, newToken } from '../lib/tokens';
import { email, personName, phone } from '../lib/fields';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { limits } from '../middleware/rateLimit';

const router = Router();
router.use(requireAuth, limits.user());

/** The Safety Circle starts small, so that every person in it has really agreed to help. */
const MAX_CONTACTS = 5;

// Apps may send "" for an empty box; treat it as not given.
const emptyToNull = (v: unknown) => (v === '' ? null : v);
const fields = {
  name: personName,
  phone: z.preprocess(emptyToNull, phone.nullish()),
  email: z.preprocess(emptyToNull, email.nullish()),
  relationship: z.preprocess(emptyToNull, z.string().trim().max(40).nullish()),
  notifySms: z.boolean().optional(),
  notifyEmail: z.boolean().optional(),
  notifyWhatsapp: z.boolean().optional(),
  priority: z.number().int().min(1).max(100).optional(),
};
const createSchema = z.object(fields);
const updateSchema = createSchema.partial();

const columns: Record<string, string> = {
  name: 'name', phone: 'phone', email: 'email', relationship: 'relationship', notifySms: 'notify_sms',
  notifyEmail: 'notify_email', notifyWhatsapp: 'notify_whatsapp', priority: 'priority',
};
const toRow = (body: Record<string, unknown>) => Object.fromEntries(
  Object.entries(body).filter(([, v]) => v !== undefined).map(([k, v]) => [columns[k], v]));

const present = (c: any) => ({
  id: c.id, name: c.name, phone: c.phone, email: c.email, relationship: c.relationship,
  notifySms: c.notify_sms, notifyEmail: c.notify_email, notifyWhatsapp: c.notify_whatsapp, priority: c.priority,
  // The account that accepted the invitation, by its own name, so a wrong person stands out.
  appUserName: c.app_user_name ?? null,
});

/** Contacts, with the account each is linked to while that link still stands. */
const contacts = (userId: string) => db('emergency_contacts as c')
  .leftJoin('igotu_connections as ic', q => q.on('ic.user_id', 'c.user_id').andOn('ic.connected_user_id', 'c.linked_user_id')
    .andOnVal('ic.status', 'CONNECTED'))
  .leftJoin('users as u', q => q.on('u.id', 'ic.connected_user_id'))
  .where({ 'c.user_id': userId }).select('c.*', 'u.full_name as app_user_name');

router.get('/', route(async (req: AuthRequest, res) => {
  const rows = await contacts(req.userId!).orderBy('c.priority', 'asc').orderBy('c.created_at', 'asc');
  res.json(rows.map(present));
}));

router.post('/', route(async (req: AuthRequest, res) => {
  const body = parse(createSchema, req.body);
  if (!body.phone && !body.email) throw new HttpError(400, 'phone or email required');

  const contact = await db.transaction(async trx => {
    // Lock the user row so two requests at once cannot pass the limit together.
    await trx('users').where({ id: req.userId }).forUpdate().first();
    const [{ count }] = await trx('emergency_contacts').where({ user_id: req.userId }).count();
    if (Number(count) >= MAX_CONTACTS) throw new HttpError(409, `You can have at most ${MAX_CONTACTS} emergency contacts`);
    const [row] = await trx('emergency_contacts').insert({ ...toRow(body), user_id: req.userId }).returning('*');
    return row;
  });
  res.status(201).json(present(contact));
}));

router.patch('/:id', route(async (req: AuthRequest, res) => {
  const body = parse(updateSchema, req.body);
  const updated = await db.transaction(async trx => {
    const [row] = await trx('emergency_contacts').where({ id: idParam(req), user_id: req.userId })
      .update({ ...toRow(body), updated_at: trx.fn.now() }).returning('*');
    if (!row) throw new HttpError(404, 'Not found');
    if (!row.phone && !row.email) throw new HttpError(400, 'phone or email required');
    return row;
  });
  res.json(present(await contacts(req.userId!).where('c.id', updated.id).first()));
}));

/**
 * An invitation for this contact to get alerts in the app as well as by text.
 * The user sends it themselves; whoever accepts it is shown by name in the contact list.
 */
router.post('/:id/invite', limits.invitations(), route(async (req: AuthRequest, res) => {
  const contact = await db('emergency_contacts').where({ id: idParam(req), user_id: req.userId }).first();
  if (!contact) throw new HttpError(404, 'Not found');
  const token = newToken();
  const expiresAt = new Date(Date.now() + 7 * 86400_000);
  await db('connection_requests').insert({
    from_user_id: req.userId, contact_id: contact.id, token_hash: hashToken(token), expires_at: expiresAt,
  });
  res.status(201).json({ code: token, expiresAt, appLink: `igotu://join?code=${token}`, webLink: `${config.publicBaseUrl}/join?code=${token}` });
}));

router.delete('/:id', route(async (req: AuthRequest, res) => {
  const removed = await db('emergency_contacts').where({ id: idParam(req), user_id: req.userId }).delete();
  if (!removed) throw new HttpError(404, 'Not found');
  res.status(204).send();
}));

export default router;
