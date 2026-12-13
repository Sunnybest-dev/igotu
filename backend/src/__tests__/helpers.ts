import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import request from 'supertest';
import db from '../db';
import app from '../index';
import { processOutbox } from '../jobs/outbox';
import { hashToken, newToken } from '../lib/tokens';
import { PushMessage, PushProvider, PushReceipt, PushTicket, setPushProvider } from '../services/push';
import { setSmsProvider, SmsProvider, SmsStatus } from '../services/sms';

export const PASSWORD = 'correct horse battery';

export interface TestUser { id: string; token: string; email: string }
export type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

/** Made directly: the real endpoint limits sign-ups per IP address. */
export async function newUser(fullName = 'Ada Obi'): Promise<TestUser> {
  const email = `${crypto.randomUUID()}@example.com`;
  const [u] = await db('users')
    .insert({ email, full_name: fullName, password_hash: await bcrypt.hash(PASSWORD, 4) }).returning('*');
  const token = newToken();
  await db('sessions').insert({
    user_id: u.id, token_hash: hashToken(token), expires_at: new Date(Date.now() + 86400_000),
  });
  return { id: u.id, token, email };
}

export const call = (u: TestUser, method: Method, path: string, body?: object) => {
  const r = request(app)[method](`/v1${path}`).set('Authorization', `Bearer ${u.token}`);
  return body ? r.send(body) : r;
};

export class FakeSms implements SmsProvider {
  name = 'fake';
  sent: { messageId: string; to: string; text: string }[] = [];
  next: SmsStatus = 'DELIVERED';
  failWith: Error | null = null;
  async send(m: { messageId: string; to: string; text: string }) {
    if (this.failWith) throw this.failWith;
    this.sent.push(m);
  }
  async status() { return this.next; }
}

export class FakePush implements PushProvider {
  name = 'fake';
  sent: PushMessage[] = [];
  /** What the service says about each message; by default it takes it. */
  ticket: (m: PushMessage) => PushTicket = () => ({ ok: true, id: crypto.randomUUID() });
  receipt: PushReceipt = { ok: true };
  async send(messages: PushMessage[]) { this.sent.push(...messages); return messages.map(m => this.ticket(m)); }
  async receipts(ids: string[]) { return Object.fromEntries(ids.map(id => [id, this.receipt])); }
}

export function freshPush() {
  const push = new FakePush();
  setPushProvider(push);
  return push;
}

export async function freshSms() {
  await db('emergency_delivery_attempts').delete();
  const sms = new FakeSms();
  setSmsProvider(sms);
  return sms;
}

export const migrate = () => db.migrate.latest({ directory: `${__dirname}/../db/migrations` });

export const makeDue = () => db('emergency_delivery_attempts').whereNotNull('next_attempt_at')
  .update({ next_attempt_at: new Date(Date.now() - 1000) });

/** Skip the waiting time and run the send queue. */
export async function deliver(passes = 1) {
  for (let i = 0; i < passes; i++) { await makeDue(); await processOutbox(); }
}

/** Starting an SOS triggers sending in the background; wait for that to finish. */
export async function settle() {
  for (let i = 0; i < 100; i++) {
    const [{ count }] = await db('emergency_delivery_attempts').whereIn('channel', ['sms', 'push']).where({ status: 'QUEUED' })
      .whereNull('accepted_at').whereNull('error').count(); // not tried yet, or being tried
    if (Number(count) === 0) break;
    await new Promise(r => setTimeout(r, 20));
  }
  await new Promise(r => setTimeout(r, 50));
}

export async function startSos(u: TestUser) {
  const sosEventId = crypto.randomUUID();
  const res = await call(u, 'post', '/sos', { sosEventId, triggerMethod: 'BUTTON', latitude: 6.5244, longitude: 3.3792 });
  expect(res.status).toBe(201);
  await settle();
  return { id: sosEventId, body: res.body, path: new URL(res.body.shareUrl).pathname };
}

export const addContact = (u: TestUser, phone: string, extra: object = {}) =>
  call(u, 'post', '/emergency-contacts', { name: 'Mum', phone, ...extra });

export async function connect(a: TestUser, b: TestUser) {
  const r = await call(a, 'post', '/connections/request', { toUserId: b.id });
  expect(r.status).toBe(201);
  const accepted = await call(b, 'post', `/connections/request/${r.body.requestId}/accept`);
  expect(accepted.status).toBe(200);
  const mine = (await call(a, 'get', '/connections')).body.find((c: any) => c.connectedUserId === b.id);
  return { a: mine.connectionId as string, b: accepted.body.connectionId as string };
}
