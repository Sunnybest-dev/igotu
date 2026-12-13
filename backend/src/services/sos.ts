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
const MAX_TESTS_PER_DAY = 5;
const FIRST_REPEAT_MS = 2 * 60_000;
const SECOND_REPEAT_MS = 3 * 60_000;
const MAX_REPEATS = 2;
const SILENT_AFTER_MS = 5 * 60_000;
const KEEP_LOCATIONS_MS = 30 * 86400_000;

export interface Position {
  latitude: number; longitude: number; accuracyMeters?: number | null; batteryPercent?: number | null; recordedAt?: Date;
}
export interface SosInput {
  sosEventId: string; triggerMethod: string; voiceConfidence?: number | null; triggeredAt?: Date; position?: Position;
  silent?: boolean; test?: boolean;
  /** Set when a safety timer ran out: the time the user meant to check in by. */
  missedCheckIn?: Date;
}
export type Secret = { pin?: string; password?: string };
export type Answer = 'COMING' | 'CANNOT' | 'CALLED_SERVICES' | 'RECEIVED';
type Contact = { id: string; name: string; phone?: string };

export async function createShareLink(conn: Knex, userId: string, sosEventId: string, contact?: Contact): Promise<string> {
  const token = newToken();
  await conn('emergency_share_links').insert({
    token_hash: hashToken(token), sos_event_id: sosEventId, user_id: userId,
    contact_id: contact?.id ?? null, contact_name: contact?.name ?? null,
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
  battery_percent: p.batteryPercent ?? null, location_at: p.recordedAt ?? new Date(),
});

const attempt = (userId: string, eventId: string, contact: { id: string | null; name: string | null }, channel: string, address: string) => ({
  user_id: userId, sos_event_id: eventId, contact_id: contact.id, contact_name: contact.name,
  channel, recipient_address: address,
});
const queued = (body: string) => ({
  status: 'QUEUED', body, provider_message_id: crypto.randomUUID(), next_attempt_at: new Date(),
});

async function smsLeftToday(conn: Knex, userId: string) {
  const [{ count }] = await conn('emergency_delivery_attempts')
    .where({ user_id: userId, channel: 'sms' }).whereNot({ status: 'FAILED' })
    .where('created_at', '>', new Date(Date.now() - 86400_000)).count();
  return MAX_SMS_PER_DAY - Number(count);
}

// ── Push alerts to contacts who use the app ───────────────────────────────────

/**
 * Phones that get push alerts for this user: contacts who accepted an invitation, are still
 * connected, still receive SOS alerts, and are signed in on a phone that registered for alerts.
 * `only` limits it to some contacts.
 */
const pushTargets = (conn: Knex, userId: string, only?: Knex.QueryBuilder) => conn('emergency_contacts as c')
  .join('igotu_connections as ic', q => q.on('ic.user_id', 'c.user_id').andOn('ic.connected_user_id', 'c.linked_user_id'))
  .join('connection_permissions as p', 'p.connection_id', 'ic.id')
  .join('sessions as s', 's.user_id', 'c.linked_user_id')
  .where({ 'c.user_id': userId, 'ic.status': 'CONNECTED', 'p.receive_sos_alerts': true })
  .whereNotNull('s.push_token').where('s.expires_at', '>', new Date())
  .modify(q => { if (only) q.whereIn('c.id', only); })
  .distinctOn('s.push_token').orderBy('s.push_token')
  .select('c.id', 'c.name', 'c.linked_user_id', 's.push_token');

/** Contacts whose first push alert went out, or may have. */
const pushed = (conn: Knex, id: string, accepted = true) => conn('emergency_delivery_attempts')
  .where({ sos_event_id: id, channel: 'push', kind: 'ALERT' }).whereNotNull('contact_id')
  .modify(q => { if (accepted) q.whereNotNull('accepted_at'); })
  .select('contact_id');

async function queuePushes(conn: Knex, userId: string, eventId: string, kind: string, targets: any[],
  message: { title: string; body: string }, link?: (c: Contact) => Promise<string>) {
  const links = new Map<string, string>(); // one link for each person, however many phones they have
  for (const t of targets) {
    const contact = { id: t.id, name: t.name };
    if (link && !links.has(t.id)) links.set(t.id, await link(contact));
    await conn('emergency_delivery_attempts').insert({
      ...attempt(userId, eventId, contact, 'push', t.push_token), recipient_user_id: t.linked_user_id,
      kind, title: message.title, link: links.get(t.id) ?? null, ...queued(message.body),
    });
  }
}

const mapLink = (e: { latitude: unknown; longitude: unknown }) => `https://maps.google.com/?q=${e.latitude},${e.longitude}`;
/** A ringing phone can give away someone who is hiding. */
const quietly = (e: any) => Boolean(e.silent || e.duress_at);

/**
 * Record the SOS and queue every alert in one transaction. Phones resend the same
 * sosEventId after losing signal; that returns a fresh link but alerts nobody twice.
 */
export async function activateSos(userId: string, input: SosInput) {
  return db.transaction(async trx => {
    const user = await trx('users').where({ id: userId }).forUpdate().first();
    const test = input.test ?? false;
    const [created] = await trx('sos_events').insert({
      id: input.sosEventId, user_id: userId, trigger_method: input.triggerMethod,
      voice_confidence: input.voiceConfidence ?? null, state: 'ACTIVE',
      triggered_at: input.triggeredAt ?? new Date(), silent: input.silent ?? false, is_test: test,
      repeat_at: test ? null : new Date(Date.now() + FIRST_REPEAT_MS),
      ...(input.position ? positionColumns(input.position) : {}),
    }).onConflict('id').ignore().returning('*');

    if (!created) {
      const existing = await trx('sos_events').where({ id: input.sosEventId }).first();
      if (existing.user_id !== userId) throw new HttpError(409, 'This sosEventId is already in use');
    }
    if (created && test) {
      const [{ count }] = await trx('sos_events').where({ user_id: userId, is_test: true })
        .where('created_at', '>', new Date(Date.now() - 86400_000)).count();
      if (Number(count) > MAX_TESTS_PER_DAY) throw new HttpError(429, 'You have practised enough for today. A real SOS still works.');
    }
    const shareUrl = await createShareLink(trx, userId, input.sosEventId);

    if (created) {
      const name = nameForSms(user.full_name);
      // Plain characters only: an emoji would split the text into more, costlier parts.
      const text = (url: string) => {
        if (test) return `IGOT-U TEST from ${name}. There is NO emergency. Please open this link to confirm you got it: ${url}`;
        const quiet = input.silent ? ' Do not call: a ringing phone may put them at risk.' : '';
        const place = input.position ? ` ${input.missedCheckIn ? 'Last known place' : 'Location'}: ${mapLink(input.position)}` : '';
        const what = input.missedCheckIn
          ? `did not check in on IGOT-U by ${input.missedCheckIn.toISOString().slice(11, 16)} UTC as planned`
          : 'triggered an SOS on IGOT-U';
        return `EMERGENCY: ${name} ${what} and may need help.${quiet} Live status: ${url}${place}`;
      };
      let left = await smsLeftToday(trx, userId);

      const contacts = await trx('emergency_contacts').where({ user_id: userId }).orderBy('priority', 'asc');
      const rows: any[] = [];
      for (const c of contacts) {
        if (c.notify_sms && c.phone) {
          rows.push({
            ...attempt(userId, input.sosEventId, c, 'sms', c.phone),
            ...(left-- > 0 ? queued(text(await createShareLink(trx, userId, input.sosEventId, c)))
              : { status: 'FAILED', error: 'Daily SMS limit reached' }),
          });
        }
        if (test) continue;
        // Not built yet. Say so, so the app can warn instead of showing a false success.
        if (c.notify_email && c.email)
          rows.push({ ...attempt(userId, input.sosEventId, c, 'email', c.email), status: 'FAILED', error: 'Email alerts are not available yet' });
        if (c.notify_whatsapp && c.phone)
          rows.push({ ...attempt(userId, input.sosEventId, c, 'whatsapp', c.phone), status: 'FAILED', error: 'WhatsApp alerts must be sent from the phone' });
      }
      for (const row of rows) await trx('emergency_delivery_attempts').insert(row);

      const quiet = input.silent ? ' Do not call them.' : '';
      await queuePushes(trx, userId, input.sosEventId, 'ALERT', await pushTargets(trx, userId), test
        ? { title: `IGOT-U practice from ${name}`, body: 'There is NO emergency. Tap to confirm you got it.' }
        : {
          title: input.missedCheckIn ? `${name} did not check in` : `EMERGENCY: ${name} needs help`,
          body: `Tap to see where they are and say if you can help.${quiet}`,
        }, c => createShareLink(trx, userId, input.sosEventId, c));
    }
    return { created: Boolean(created), shareUrl };
  });
}

/** Saves positions, which may arrive late and more than once after the phone was offline. */
export async function updatePositions(userId: string, id: string, positions: Position[]) {
  await db.transaction(async trx => {
    const event = await trx('sos_events').where({ id, user_id: userId }).forUpdate().first();
    if (!event) throw new HttpError(404, 'Not found');
    if (event.state !== 'ACTIVE') throw new HttpError(409, 'This SOS has already ended');
    const now = new Date();
    const points = positions.map(p => ({ ...p, recordedAt: p.recordedAt ?? now }));
    await trx('location_points').insert(points.map(p => ({
      sos_event_id: id, latitude: p.latitude, longitude: p.longitude, accuracy_meters: p.accuracyMeters ?? null,
      battery_percent: p.batteryPercent ?? null, recorded_at: p.recordedAt,
    }))).onConflict(['sos_event_id', 'recorded_at']).ignore();
    // An older point that arrives late must not replace a newer one.
    const latest = points.reduce((a, b) => (b.recordedAt > a.recordedAt ? b : a));
    const newer = !event.location_at || latest.recordedAt >= new Date(event.location_at);
    await trx('sos_events').where({ id }).update({ heard_at: now, ...(newer ? positionColumns(latest) : {}) });
  });
}

/** Tells the safety PIN and the duress PIN apart. Anything else is refused. */
export async function checkSecret(userId: string, secret: Secret): Promise<'OK' | 'DURESS'> {
  const user = await db('users').where({ id: userId }).first();
  const matches = async (value: string | undefined, hash: string | null) =>
    Boolean(value !== undefined && hash && await bcrypt.compare(value, hash));
  if (secret.password !== undefined) {
    if (await matches(secret.password, user.password_hash)) return 'OK';
  } else {
    const [ok, duress] = [await matches(secret.pin, user.safety_pin_hash), await matches(secret.pin, user.duress_pin_hash)];
    if (ok) return 'OK';
    if (duress) return 'DURESS';
  }
  throw new HttpError(403, 'PIN or password is incorrect');
}

type EndState = 'CANCELLED' | 'RESOLVED';

/**
 * Holding an unlocked phone must not be enough to call off an SOS. With the duress PIN
 * the phone is told that the SOS is over, while it goes on and the contacts are warned.
 */
export async function endSos(userId: string, id: string, state: EndState, secret: Secret) {
  await ownEvent(db, userId, id);
  const duress = (await checkSecret(userId, secret)) === 'DURESS';
  return duress ? endUnderDuress(userId, id, state) : end(userId, id, state);
}

/** Also ends an SOS that this phone believes is over, because the duress PIN was used. */
export async function endAllActive(userId: string, secret: Secret) {
  const duress = (await checkSecret(userId, secret)) === 'DURESS';
  for (const { id } of await db('sos_events').where({ user_id: userId, state: 'ACTIVE' }).select('id'))
    await (duress ? endUnderDuress : end)(userId, id, 'RESOLVED');
}

/** Everyone whose alert went out, or may have: one row for each phone number. */
const alerted = (conn: Knex, id: string) => conn('emergency_delivery_attempts').distinctOn('recipient_address')
  .where({ sos_event_id: id, channel: 'sms' }).whereNot({ kind: 'ALL_CLEAR' }).where('attempts', '>', 0)
  .where((q: any) => q.whereNotNull('accepted_at').orWhereNot({ status: 'FAILED' }))
  .orderBy('recipient_address');

async function end(userId: string, id: string, state: EndState) {
  return db.transaction(async trx => {
    const event = await trx('sos_events').where({ id, user_id: userId }).forUpdate().first();
    if (event.state !== 'ACTIVE') return event;
    const user = await trx('users').where({ id: userId }).first();

    const [ended] = await trx('sos_events').where({ id })
      .update({ state, repeat_at: null, [state === 'CANCELLED' ? 'cancelled_at' : 'resolved_at']: new Date() }).returning('*');
    const recipients = event.is_test ? [] : await alerted(trx, id);

    // No alert may go out from here on: it could arrive after the all-clear.
    // Accepted texts keep their status checks, but without a body they are never sent again.
    const alerts = () => trx('emergency_delivery_attempts').where({ sos_event_id: id });
    await alerts().where({ status: 'QUEUED' }).whereNull('accepted_at')
      .update({ status: 'FAILED', error: 'The SOS ended before this was sent', next_attempt_at: null });
    await alerts().update({ body: null, link: null });

    const text = `IGOT-U: the SOS from ${nameForSms(user.full_name)} was ended by them. If you are still worried, call them.`;
    for (const a of recipients) {
      await trx('emergency_delivery_attempts').insert({
        ...attempt(userId, id, { id: a.contact_id, name: a.contact_name }, 'sms', a.recipient_address),
        kind: 'ALL_CLEAR', ...queued(text),
      });
    }
    if (!event.is_test) {
      await queuePushes(trx, userId, id, 'ALL_CLEAR', await pushTargets(trx, userId, pushed(trx, id)), {
        title: 'SOS ended', body: `${nameForSms(user.full_name)} ended the SOS. If you are still worried, call them.`,
      });
    }
    return ended;
  });
}

export async function endUnderDuress(userId: string, id: string, state: EndState) {
  const test = (await ownEvent(db, userId, id)).is_test;
  if (test) return end(userId, id, state); // practising with the duress PIN must not scare anyone
  return db.transaction(async trx => {
    const event = await trx('sos_events').where({ id, user_id: userId }).forUpdate().first();
    if (event.state !== 'ACTIVE' || event.duress_at) return event;
    const user = await trx('users').where({ id: userId }).first();
    const [updated] = await trx('sos_events').where({ id })
      .update({ duress_at: new Date(), duress_state: state }).returning('*');
    const contacts = await trx('emergency_delivery_attempts').distinctOn('recipient_address')
      .where({ sos_event_id: id, channel: 'sms', kind: 'ALERT' }).orderBy('recipient_address');
    for (const a of contacts) {
      const contact = { id: a.contact_id, name: a.contact_name, phone: a.recipient_address };
      const url = await createShareLink(trx, userId, id, contact);
      await trx('emergency_delivery_attempts').insert({
        ...attempt(userId, id, contact, 'sms', contact.phone), kind: 'DURESS',
        ...queued(`URGENT: ${nameForSms(user.full_name)} was forced to switch off their SOS and may be under threat. Do NOT call or text them. Contact emergency services. Live status: ${url}`),
      });
    }
    await queuePushes(trx, userId, id, 'DURESS', await pushTargets(trx, userId, pushed(trx, id, false)), {
      title: `URGENT: ${nameForSms(user.full_name)} may be under threat`,
      body: 'They were forced to switch off their SOS. Do NOT call or text them. Contact emergency services.',
    }, c => createShareLink(trx, userId, id, c));
    return updated;
  });
}

/** What the phone may show. After the duress PIN it must look exactly like a real ending. */
export function presentEvent(e: any) {
  const disguised = e.state === 'ACTIVE' && e.duress_at;
  const state = disguised ? e.duress_state : e.state;
  return {
    id: e.id, state, triggerMethod: e.trigger_method, triggeredAt: e.triggered_at, silent: e.silent, test: e.is_test,
    resolvedAt: disguised && state === 'RESOLVED' ? e.duress_at : e.resolved_at,
    cancelledAt: disguised && state === 'CANCELLED' ? e.duress_at : e.cancelled_at,
  };
}

export async function deliveries(userId: string, sosEventId: string) {
  const event = await ownEvent(db, userId, sosEventId);
  const rows = await db('emergency_delivery_attempts').where({ sos_event_id: sosEventId, user_id: userId })
    .orderBy('created_at', 'asc');
  const disguised = event.state === 'ACTIVE' && event.duress_at;
  return rows
    .filter(r => !disguised || r.kind === 'DURESS' || new Date(r.created_at) < new Date(event.duress_at))
    .map(r => ({
      id: r.id, kind: disguised && r.kind === 'DURESS' ? 'ALL_CLEAR' : r.kind,
      channel: r.channel, contactId: r.contact_id, contactName: r.contact_name,
      status: r.status, error: r.error, sentAt: r.sent_at, deliveredAt: r.delivered_at,
    }));
}

// ── Answers from contacts ────────────────────────────────────────────────────

export async function responses(event: any, forOwner = false) {
  const rows = await db('sos_responses').where({ sos_event_id: event.id }).orderBy('answered_at', 'asc');
  return rows
    .filter(r => !(forOwner && event.state === 'ACTIVE' && event.duress_at && new Date(r.answered_at) > new Date(event.duress_at)))
    .map(r => ({ contactId: r.contact_id, name: r.contact_name, answer: r.answer as Answer, answeredAt: r.answered_at }));
}

export async function answerSos(eventId: string, contact: { id: string; name: string }, answer: Answer) {
  await db.transaction(async trx => {
    const event = await trx('sos_events').where({ id: eventId }).forUpdate().first();
    if (event.state !== 'ACTIVE') return;
    if (event.is_test !== (answer === 'RECEIVED')) throw new HttpError(400, 'This answer is not possible');
    await trx('sos_responses').insert({
      sos_event_id: eventId, contact_id: contact.id, contact_name: contact.name, answer, answered_at: new Date(),
    }).onConflict(['sos_event_id', 'contact_id']).merge();
    if (event.is_test) return;
    const helping = await trx('sos_responses').where({ sos_event_id: eventId }).whereNot({ answer: 'CANNOT' }).first();
    // Stop repeating once someone helps; start again if the only helper has to give up.
    const repeat_at = helping || event.repeats >= MAX_REPEATS ? null : event.repeat_at ?? new Date(Date.now() + FIRST_REPEAT_MS);
    await trx('sos_events').where({ id: eventId }).update({ repeat_at });
  });
}

// ── Run every few seconds by the server ──────────────────────────────────────

const liveEvents = (conn: Knex) => conn('sos_events').where({ state: 'ACTIVE', is_test: false });

/** Alerts contacts again when nobody has said they are helping. */
export async function repeatUnanswered() {
  for (const { id } of await liveEvents(db).where('repeat_at', '<=', new Date()).select('id').limit(50)) {
    await db.transaction(async trx => {
      const e = await liveEvents(trx).where({ id }).where('repeat_at', '<=', new Date()).forUpdate().skipLocked().first();
      if (!e) return; // another server has it, or someone answered just now
      const later = (ms: number) => new Date(Date.now() + ms);
      if (Date.now() - new Date(e.created_at).getTime() > 3600_000) return trx('sos_events').where({ id }).update({ repeat_at: null });

      // The first text must have gone out; otherwise the send queue is still working on it.
      const sent = await trx('emergency_delivery_attempts').distinctOn('recipient_address')
        .where({ sos_event_id: id, channel: 'sms', kind: 'ALERT' }).whereNotNull('accepted_at')
        .whereNotIn('contact_id', trx('sos_responses').where({ sos_event_id: id, answer: 'CANNOT' }).select('contact_id'))
        .orderBy('recipient_address');
      const cannot = trx('sos_responses').where({ sos_event_id: id, answer: 'CANNOT' }).select('contact_id');
      const phones = await pushTargets(trx, e.user_id, pushed(trx, id).whereNotIn('contact_id', cannot));
      if (sent.length === 0 && phones.length === 0) return trx('sos_events').where({ id }).update({ repeat_at: later(60_000) });

      const user = await trx('users').where({ id: e.user_id }).first();
      // The owner may have switched the links off; a repeat must not switch them on again.
      const linked = await trx('emergency_share_links').where({ sos_event_id: id }).first();
      let left = await smsLeftToday(trx, e.user_id);
      for (const a of sent) {
        if (left-- <= 0) break;
        const contact = { id: a.contact_id, name: a.contact_name, phone: a.recipient_address };
        const url = linked ? ` Open this and answer: ${await createShareLink(trx, e.user_id, id, contact)}` : '';
        await trx('emergency_delivery_attempts').insert({
          ...attempt(e.user_id, id, contact, 'sms', contact.phone), kind: 'REPEAT',
          ...queued(`STILL AN EMERGENCY: nobody has said they are helping ${nameForSms(user.full_name)}.${quietly(e) ? ' Do not call them.' : ''}${url}`),
        });
      }
      await queuePushes(trx, e.user_id, id, 'REPEAT', phones, {
        title: 'STILL AN EMERGENCY', body: `Nobody has said they are helping ${nameForSms(user.full_name)}.${quietly(e) ? ' Do not call them.' : ''} Tap to answer.`,
      }, linked ? c => createShareLink(trx, e.user_id, id, c) : undefined);
      const repeats = e.repeats + 1;
      await trx('sos_events').where({ id }).update({ repeats, repeat_at: repeats < MAX_REPEATS ? later(SECOND_REPEAT_MS) : null });
    });
  }
}

/** Tells contacts when a phone that was sending its position goes quiet. States the fact, not a conclusion. */
export async function reportSilence() {
  const due = (conn: Knex) => liveEvents(conn).whereNull('silence_alerted_at')
    .where('heard_at', '<', new Date(Date.now() - SILENT_AFTER_MS)).where('created_at', '>', new Date(Date.now() - 86400_000));
  for (const { id } of await due(db).select('id').limit(50)) {
    await db.transaction(async trx => {
      const e = await due(trx).where({ id }).forUpdate().skipLocked().first();
      if (!e) return;
      const user = await trx('users').where({ id: e.user_id }).first();
      const time = new Date(e.heard_at).toISOString().slice(11, 16);
      const text = `IGOT-U: ${nameForSms(user.full_name)}'s phone stopped updating at ${time} UTC. This can mean no signal, an empty battery or trouble.${quietly(e) ? ' Do not call them.' : ''} Last known place: ${mapLink(e)}`;
      let left = await smsLeftToday(trx, e.user_id);
      for (const a of await alerted(trx, id)) {
        if (left-- <= 0) break;
        await trx('emergency_delivery_attempts').insert({
          ...attempt(e.user_id, id, { id: a.contact_id, name: a.contact_name }, 'sms', a.recipient_address),
          kind: 'SILENCE', ...queued(text),
        });
      }
      await queuePushes(trx, e.user_id, id, 'SILENCE', await pushTargets(trx, e.user_id, pushed(trx, id)), {
        title: `${nameForSms(user.full_name)}'s phone stopped updating`,
        body: `Last heard from at ${time} UTC. This can mean no signal, an empty battery or trouble.${quietly(e) ? ' Do not call them.' : ''}`,
      });
      await trx('sos_events').where({ id }).update({ silence_alerted_at: new Date() });
    });
  }
}

/** Positions are kept for 30 days. */
export async function deleteOldLocations() {
  const limit = new Date(Date.now() - KEEP_LOCATIONS_MS);
  await db('location_points').where('received_at', '<', limit).delete();
  await db('sos_events').where('location_at', '<', limit).where('created_at', '<', limit)
    .update({ latitude: null, longitude: null, accuracy_meters: null, battery_percent: null, location_at: null });
}
