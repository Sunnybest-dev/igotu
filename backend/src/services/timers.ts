import db from '../db';
import { HttpError } from '../lib/http';
import { activateSos, checkSecret, endSos, endUnderDuress, Position, Secret } from './sos';

/** Time to answer the phone's own reminder before the contacts are alerted. */
export const GRACE_MS = 5 * 60_000;

export interface TimerInput { id: string; dueAt: Date; label?: string | null; position?: Position }

const positionColumns = (p?: Position) => (p ? { latitude: p.latitude, longitude: p.longitude, location_at: p.recordedAt ?? new Date() } : {});

/**
 * Never shows `duress`. After the duress PIN a timer looks exactly as the user was made to
 * leave it: extended and still running, or finished. The server alerts for it no more.
 */
export const presentTimer = (t: any) => ({
  id: t.id, label: t.label, dueAt: t.due_at, alertAt: new Date(new Date(t.due_at).getTime() + GRACE_MS),
  state: t.state, createdAt: t.created_at,
});

async function own(userId: string, id: string, conn = db) {
  const timer = await conn('safety_timers').where({ id, user_id: userId }).first();
  if (!timer) throw new HttpError(404, 'Not found');
  return timer;
}

export async function startTimer(userId: string, input: TimerInput) {
  return db.transaction(async trx => {
    await trx('users').where({ id: userId }).forUpdate().first(); // one at a time, so two cannot start together
    const existing = await trx('safety_timers').where({ id: input.id }).first();
    if (existing) {
      if (existing.user_id !== userId) throw new HttpError(409, 'This id is already in use');
      return existing; // the phone sent it again
    }
    const running = await trx('safety_timers').where({ user_id: userId, state: 'ACTIVE', duress: false }).first();
    if (running) throw new HttpError(409, 'A safety timer is already running. Finish it first.');
    const [timer] = await trx('safety_timers').insert({
      id: input.id, user_id: userId, label: input.label ?? null, due_at: input.dueAt, ...positionColumns(input.position),
    }).returning('*');
    return timer;
  });
}

/** Needs the PIN: otherwise whoever holds the phone could put off the alert. */
export async function extendTimer(userId: string, id: string, dueAt: Date, secret: Secret, position?: Position) {
  await own(userId, id);
  const duress = (await checkSecret(userId, secret)) === 'DURESS';
  return db.transaction(async trx => {
    const timer = await trx('safety_timers').where({ id }).forUpdate().first();
    if (timer.state !== 'ACTIVE') throw new HttpError(409, 'This timer has ended');
    if (duress && !timer.duress) await raiseUnderDuress(userId, { ...timer, ...positionColumns(position) });
    const [updated] = await trx('safety_timers').where({ id })
      .update({ due_at: dueAt, duress: duress || timer.duress, ...positionColumns(position) }).returning('*');
    return updated;
  });
}

/** "I'm safe". If the contacts were already alerted, this also ends that SOS and tells them. */
export async function finishTimer(userId: string, id: string, secret: Secret) {
  await own(userId, id);
  const duress = (await checkSecret(userId, secret)) === 'DURESS';
  const timer = await db.transaction(async trx => {
    const t = await trx('safety_timers').where({ id }).forUpdate().first();
    if (t.state === 'DONE') return t;
    // Already alerted, or already forced once: the contacts know. Do not alert them again.
    if (duress && !t.duress) {
      if (t.state === 'ACTIVE') await raiseUnderDuress(userId, t);
      else await endUnderDuress(userId, t.id, 'RESOLVED');
    }
    const [done] = await trx('safety_timers').where({ id })
      .update({ state: 'DONE', ended_at: new Date(), duress: duress || t.duress }).returning('*');
    return { ...done, endAlert: !duress && !t.duress && t.state === 'ALERTED' };
  });
  // Ends only this timer's alert, not an SOS the user started some other way.
  if (timer.endAlert) {
    await endSos(userId, id, 'RESOLVED', secret).catch(err => {
      if (!(err instanceof HttpError && err.status === 404)) throw err;
    });
  }
  return timer;
}

/** The SOS a forced "I'm safe" starts: silent, with the contacts told not to call. */
async function raiseUnderDuress(userId: string, t: any) {
  await activateSos(userId, {
    sosEventId: t.id, triggerMethod: 'TIMER', silent: true,
    position: t.latitude === null ? undefined : { latitude: t.latitude, longitude: t.longitude },
  });
  await endUnderDuress(userId, t.id, 'RESOLVED');
}

export const activeTimers = async (userId: string) =>
  db('safety_timers').where({ user_id: userId, state: 'ACTIVE' }).orderBy('created_at', 'desc');

/** Run by the server: alert the contacts of everyone who did not check in. */
export async function alertLateTimers() {
  const late = () => db('safety_timers').where({ state: 'ACTIVE', duress: false })
    .where('due_at', '<=', new Date(Date.now() - GRACE_MS));
  for (const { id } of await late().select('id').limit(50)) {
    await db.transaction(async trx => {
      const t = await trx('safety_timers').where({ id, state: 'ACTIVE', duress: false })
        .where('due_at', '<=', new Date(Date.now() - GRACE_MS)).forUpdate().skipLocked().first();
      if (!t) return; // another server has it, or the user just checked in
      // The timer's id is the SOS id, so a repeat after a crash alerts nobody twice.
      await activateSos(t.user_id, {
        sosEventId: t.id, triggerMethod: 'TIMER', triggeredAt: new Date(), missedCheckIn: new Date(t.due_at),
        position: t.latitude === null ? undefined : { latitude: t.latitude, longitude: t.longitude, recordedAt: new Date(t.location_at) },
      });
      await trx('safety_timers').where({ id }).update({ state: 'ALERTED', ended_at: new Date() });
    });
  }
}
