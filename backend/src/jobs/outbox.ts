import crypto from 'crypto';
import db from '../db';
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

async function claim(accepted: boolean) {
  const rows = await db.raw(`
    UPDATE emergency_delivery_attempts SET
      next_attempt_at = now() + interval '${LEASE_SECONDS} seconds'
      ${accepted ? '' : ', attempts = attempts + 1'}
    WHERE id IN (
      SELECT id FROM emergency_delivery_attempts
      WHERE channel = 'sms' AND next_attempt_at <= now() AND status IN ('QUEUED', 'SENT')
        AND accepted_at IS ${accepted ? 'NOT NULL' : 'NULL'}
      ORDER BY next_attempt_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED
    ) RETURNING *`);
  return rows.rows as any[];
}

const save = (row: any, change: Record<string, unknown>) =>
  db('emergency_delivery_attempts').where({ id: row.id }).whereNot({ status: 'FAILED' }).update(change);

const giveUp = (row: any, error: string) =>
  save(row, { status: 'FAILED', error, next_attempt_at: null, body: null });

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

/** One pass over everything that is due. Safe to run on several servers at once. */
export async function processOutbox() {
  await Promise.all((await claim(false)).map(sendOne));
  await Promise.all((await claim(true)).map(checkOne));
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
