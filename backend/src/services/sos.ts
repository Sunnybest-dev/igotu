import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import type { Knex } from 'knex';
import { config } from '../config';
import db from '../db';
import { nameForSms } from '../lib/fields';
import { HttpError } from '../lib/http';
import { hashToken, newToken } from '../lib/tokens';

const LINK_HOURS = 24;
/** Stops one account from using the service to flood phones with texts. */
export const MAX_SMS_PER_DAY = 100;

export interface Position { latitude: number; longitude: number; accuracyMeters?: number | null; batteryPercent?: number | null }
export interface SosInput {
  sosEventId: string; triggerMethod: string; voiceConfidence?: number | null; triggeredAt?: Date; position?: Position;
}

export async function createShareLink(conn: Knex, userId: string, sosEventId: string): Promise<string> {
  const token = newToken();
  await conn('emergency_share_links').insert({
    token_hash: hashToken(token), sos_event_id: sosEventId, user_id: userId,
    expires_at: new Date(Date.now() + LINK_HOURS * 3600_000),
  });
  return `${config.publicBaseUrl}/t/${token}`;
}

export async function ownEvent(conn: Knex, userId: string, id: string) {
  const event = await conn('sos_events').where({ id, user_id: userId }).first();
  if (!event) throw new HttpError(404, 'Not found');
  return event;
}

const positionColumns = (p: Position) => ({
  latitude: p.latitude, longitude: p.longitude, accuracy_meters: p.accuracyMeters ?? null,
  battery_percent: p.batteryPercent ?? null, location_at: new Date(),
});

const attempt = (userId: string, eventId: string, contact: any, channel: string, address: string) => ({
  user_id: userId, sos_event_id: eventId, contact_id: contact.id, contact_name: contact.name,
  channel, recipient_address: address,
});
const queued = (body: string) => ({
  status: 'QUEUED', body, provider_message_id: crypto.randomUUID(), next_attempt_at: new Date(),
});

/**
 * Record the SOS and queue every alert in one transaction. Phones resend the same
 * sosEventId after losing signal; that returns a fresh link but alerts nobody twice.
 */
export async function activateSos(userId: string, input: SosInput) {
  return db.transaction(async trx => {
    const user = await trx('users').where({ id: userId }).forUpdate().first();
    const [created] = await trx('sos_events').insert({
      id: input.sosEventId, user_id: userId, trigger_method: input.triggerMethod,
      voice_confidence: input.voiceConfidence ?? null, state: 'ACTIVE',
      triggered_at: input.triggeredAt ?? new Date(),
      ...(input.position ? positionColumns(input.position) : {}),
    }).onConflict('id').ignore().returning('*');

    if (!created) {
      const existing = await trx('sos_events').where({ id: input.sosEventId }).first();
      if (existing.user_id !== userId) throw new HttpError(409, 'This sosEventId is already in use');
    }
    const shareUrl = await createShareLink(trx, userId, input.sosEventId);

    if (created) {
      const place = input.position
        ? ` Location: https://maps.google.com/?q=${input.position.latitude},${input.position.longitude}` : '';
      // Plain characters only: an emoji would split the text into more, costlier parts.
      const text = `EMERGENCY: ${nameForSms(user.full_name)} triggered an SOS on IGOT-U and may need help. Live status: ${shareUrl}${place}`;

      const [{ count }] = await trx('emergency_delivery_attempts')
        .where({ user_id: userId, channel: 'sms' }).whereNot({ status: 'FAILED' })
        .where('created_at', '>', new Date(Date.now() - 86400_000)).count();
      let left = MAX_SMS_PER_DAY - Number(count);

      const contacts = await trx('emergency_contacts').where({ user_id: userId }).orderBy('priority', 'asc');
      const rows: any[] = [];
      for (const c of contacts) {
        if (c.notify_sms && c.phone) {
          rows.push({
            ...attempt(userId, input.sosEventId, c, 'sms', c.phone),
            ...(left-- > 0 ? queued(text) : { status: 'FAILED', error: 'Daily SMS limit reached' }),
          });
        }
        // Not built yet. Say so, so the app can warn instead of showing a false success.
        if (c.notify_email && c.email)
          rows.push({ ...attempt(userId, input.sosEventId, c, 'email', c.email), status: 'FAILED', error: 'Email alerts are not available yet' });
        if (c.notify_whatsapp && c.phone)
          rows.push({ ...attempt(userId, input.sosEventId, c, 'whatsapp', c.phone), status: 'FAILED', error: 'WhatsApp alerts must be sent from the phone' });
      }
      for (const row of rows) await trx('emergency_delivery_attempts').insert(row);
    }
    return { created: Boolean(created), shareUrl };
  });
}

export async function updatePosition(userId: string, id: string, position: Position) {
  const updated = await db('sos_events').where({ id, user_id: userId, state: 'ACTIVE' }).update(positionColumns(position));
  if (updated) return;
  await ownEvent(db, userId, id);
  throw new HttpError(409, 'This SOS has already ended');
}

/** Holding an unlocked phone must not be enough to call off an SOS. */
export async function endSos(
  userId: string, id: string, state: 'CANCELLED' | 'RESOLVED', secret: { pin?: string; password?: string },
) {
  await ownEvent(db, userId, id);
  const user = await db('users').where({ id: userId }).first();
  const allowed = secret.password !== undefined
    ? await bcrypt.compare(secret.password, user.password_hash)
    : Boolean(user.safety_pin_hash && secret.pin !== undefined && await bcrypt.compare(secret.pin, user.safety_pin_hash));
  if (!allowed) throw new HttpError(403, 'PIN or password is incorrect');

  return db.transaction(async trx => {
    const event = await trx('sos_events').where({ id, user_id: userId }).forUpdate().first();
    if (event.state !== 'ACTIVE') return event;

    const [ended] = await trx('sos_events').where({ id })
      .update({ state, [state === 'CANCELLED' ? 'cancelled_at' : 'resolved_at']: new Date() }).returning('*');

    // Everyone whose alert went out, or may have, is told that it is over.
    const alerted = await trx('emergency_delivery_attempts')
      .where({ sos_event_id: id, kind: 'ALERT', channel: 'sms' }).where('attempts', '>', 0)
      .where(q => q.whereNotNull('accepted_at').orWhereNot({ status: 'FAILED' }));

    // No alert may go out from here on: it could arrive after the all-clear.
    // Accepted texts keep their status checks, but without a body they are never sent again.
    const alerts = () => trx('emergency_delivery_attempts').where({ sos_event_id: id, kind: 'ALERT' });
    await alerts().where({ status: 'QUEUED' }).whereNull('accepted_at')
      .update({ status: 'FAILED', error: 'The SOS ended before this was sent', next_attempt_at: null });
    await alerts().update({ body: null });

    const text = `IGOT-U: the SOS from ${nameForSms(user.full_name)} was ended by them. If you are still worried, call them.`;
    for (const a of alerted) {
      await trx('emergency_delivery_attempts').insert({
        ...attempt(userId, id, { id: a.contact_id, name: a.contact_name }, 'sms', a.recipient_address),
        kind: 'ALL_CLEAR', ...queued(text),
      });
    }
    return ended;
  });
}

export async function deliveries(userId: string, sosEventId: string) {
  await ownEvent(db, userId, sosEventId);
  const rows = await db('emergency_delivery_attempts').where({ sos_event_id: sosEventId, user_id: userId })
    .orderBy('created_at', 'asc');
  return rows.map(r => ({
    id: r.id, kind: r.kind, channel: r.channel, contactId: r.contact_id, contactName: r.contact_name,
    status: r.status, error: r.error, sentAt: r.sent_at, deliveredAt: r.delivered_at,
  }));
}
