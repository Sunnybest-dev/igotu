import crypto from 'crypto';
import db from '../db';
import { getPushProvider, PushReceipt, PushTicket } from '../services/push';
import { getSmsProvider, SmsError } from '../services/sms';

/*
 * Sends queued alerts. Messages are saved in the database in the same transaction
 * as the SOS, so a crash or a provider outage delays an alert but never loses it.
 *
 * Status: QUEUED    waiting for us, or for the provider, to send it
 *         SENT      the mobile network took it
 *         DELIVERED it reached the phone
 *         FAILED    given up; `error` says why
 */
const MAX_ATTEMPTS = 10;
const LEASE_SECONDS = 60; // a crashed worker's messages are picked up again after this
const BATCH = 20;
const POLL_SECONDS = 15;
const POLL_FOR_MS = 3600_000;

const after = (seconds: number) => new Date(Date.now() + seconds * 1000);
/** 2, 4, 8 ... seconds, at most 5 minutes. */
const backoff = (attempts: number) => after(Math.min(2 ** attempts, 300));

async function claim(accepted: boolean, channel = 'sms', batch = BATCH) {
  const rows = await db.raw(`
    UPDATE emergency_delivery_attempts SET
      next_attempt_at = now() + interval '${LEASE_SECONDS} seconds'
      ${accepted ? '' : ', attempts = attempts + 1'}
    WHERE id IN (
      SELECT id FROM emergency_delivery_attempts
      WHERE channel = ? AND next_attempt_at <= now() AND status IN ('QUEUED', 'SENT')
        AND accepted_at IS ${accepted ? 'NOT NULL' : 'NULL'}
      ORDER BY next_attempt_at LIMIT ? FOR UPDATE SKIP LOCKED
    ) RETURNING *`, [channel, batch]);
  return rows.rows as any[];
}

const save = (row: any, change: Record<string, unknown>) =>
  db('emergency_delivery_attempts').where({ id: row.id }).whereNot({ status: 'FAILED' }).update(change);

const giveUp = (row: any, error: string) =>
  save(row, { status: 'FAILED', error, next_attempt_at: null, body: null, link: null });

async function sendOne(row: any) {
  const provider = getSmsProvider();
  if (!provider) return giveUp(row, 'SMS is not set up on the server');
  try {
    await provider.send({ messageId: row.provider_message_id, to: row.recipient_address, text: row.body });
    await save(row, { accepted_at: new Date(), error: null, next_attempt_at: after(3) });
  } catch (err) {
    const message = err instanceof SmsError ? err.message : 'Unexpected error while sending';
    if ((err instanceof SmsError && err.permanent) || row.attempts >= MAX_ATTEMPTS) return giveUp(row, message);
    await save(row, { error: message, next_attempt_at: backoff(row.attempts) });
  }
}

async function checkOne(row: any) {
  const provider = getSmsProvider();
  const age = Date.now() - new Date(row.accepted_at).getTime();
  // Stop asking, and leave the last status we know to be true.
  if (!provider || age > POLL_FOR_MS) {
    return row.status === 'QUEUED'
      ? giveUp(row, 'The SMS provider did not confirm sending')
      : save(row, { next_attempt_at: null, body: null });
  }
  let status;
  try {
    status = await provider.status(row.provider_message_id);
  } catch {
    return save(row, { next_attempt_at: after(POLL_SECONDS) });
  }
  switch (status) {
    case 'DELIVERED':
      return save(row, {
        status, sent_at: row.sent_at ?? new Date(), delivered_at: new Date(), next_attempt_at: null, body: null,
      });
    case 'SENT':
      return save(row, { status, sent_at: row.sent_at ?? new Date(), next_attempt_at: after(POLL_SECONDS), body: null });
    case 'FAILED':
      // Accepted but then failed, e.g. the gateway phone had no signal. Send it again as a new message.
      if (!row.body || row.attempts >= MAX_ATTEMPTS) return giveUp(row, 'The SMS could not be delivered');
      // The body is gone if the SOS ended while we were asking; then it must not be sent again.
      return save(row, {
        status: 'QUEUED', accepted_at: null, provider_message_id: crypto.randomUUID(),
        error: 'The SMS provider reported a failure', next_attempt_at: backoff(row.attempts),
      }).whereNotNull('body');
    default:
      return save(row, { next_attempt_at: after(POLL_SECONDS) });
  }
}

// ── Push alerts ──────────────────────────────────────────────────────────────

const PUSH_BATCH = 100; // the most the push service takes in one request
const RECEIPTS_FOR_MS = 2 * 3600_000;
/** The phone no longer takes alerts: stop sending to it until the app registers again. */
const forget = (token: string) => db('sessions').where({ push_token: token }).update({ push_token: null });

async function sendPushes(rows: any[]) {
  if (rows.length === 0) return;
  const provider = getPushProvider();
  if (!provider) return Promise.all(rows.map(r => giveUp(r, 'Push alerts are not set up on the server')));
  // The SOS ended after this was queued: its body is gone, and it must not be sent.
  const ready = rows.filter(r => r.body);
  await Promise.all(rows.filter(r => !r.body).map(r => giveUp(r, 'The SOS ended before this was sent')));
  let tickets: PushTicket[];
  try {
    tickets = await provider.send(ready.map(r => ({
      to: r.recipient_address, title: r.title ?? 'IGOT-U', body: r.body,
      data: { kind: r.kind, ...(r.link ? { url: r.link } : {}) },
    })));
  } catch {
    return Promise.all(ready.map(r => (r.attempts >= MAX_ATTEMPTS
      ? giveUp(r, 'The push service could not be reached')
      : save(r, { error: 'The push service could not be reached', next_attempt_at: backoff(r.attempts) }))));
  }
  await Promise.all(ready.map(async (r, i) => {
    const t = tickets[i];
    if (t.ok) {
      return save(r, {
        status: 'SENT', sent_at: new Date(), accepted_at: new Date(), provider_message_id: t.id, error: null, next_attempt_at: after(60),
      });
    }
    if (t.unregistered) await forget(r.recipient_address);
    if (t.retry && r.attempts < MAX_ATTEMPTS) return save(r, { error: t.error, next_attempt_at: backoff(r.attempts) });
    return giveUp(r, t.error);
  }));
}

/** Whether Apple or Google took each push. That is as far as anyone can know: not that it was seen. */
async function checkPushes(rows: any[]) {
  if (rows.length === 0) return;
  const provider = getPushProvider();
  const done = (r: any) => save(r, { next_attempt_at: null, body: null, link: null });
  let receipts: Record<string, PushReceipt> = {};
  try {
    if (provider) receipts = await provider.receipts(rows.map(r => r.provider_message_id));
  } catch {
    return Promise.all(rows.map(r => save(r, { next_attempt_at: after(60) })));
  }
  await Promise.all(rows.map(async r => {
    const receipt = receipts[r.provider_message_id];
    if (!receipt) {
      const old = !provider || Date.now() - new Date(r.accepted_at).getTime() > RECEIPTS_FOR_MS;
      return old ? done(r) : save(r, { next_attempt_at: after(300) });
    }
    if (receipt.ok) return done(r);
    if (receipt.unregistered) await forget(r.recipient_address);
    return giveUp(r, receipt.error);
  }));
}

/** One pass over everything that is due. Safe to run on several servers at once. */
export async function processOutbox() {
  await Promise.all([
    ...(await claim(false)).map(sendOne),
    sendPushes(await claim(false, 'push', PUSH_BATCH)),
  ]);
  await Promise.all([
    ...(await claim(true)).map(checkOne),
    checkPushes(await claim(true, 'push', PUSH_BATCH)),
  ]);
}

let running: Promise<void> | null = null;
let again = false;

/** Start a pass now without waiting for it. Failures are logged and retried on the next tick. */
export function kickOutbox(): Promise<void> {
  if (running) { again = true; return running; }
  running = processOutbox()
    .catch(err => console.error('Outbox pass failed', { code: err?.code, name: err?.name }))
    .finally(() => {
      running = null;
      if (again) { again = false; void kickOutbox(); }
    });
  return running;
}
