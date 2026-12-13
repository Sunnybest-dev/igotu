import crypto from 'crypto';
import request from 'supertest';
import db from '../db';
import app from '../index';
import { hashToken, newToken } from '../lib/tokens';
import { addContact, call, deliver, FakePush, FakeSms, freshPush, freshSms, migrate, newUser, PASSWORD, settle, startSos, TestUser } from './helpers';

const [PIN, DURESS] = ['482913', '730164'];
const MUM_PHONE = '+447700900001';
let sms: FakeSms;
let push: FakePush;
jest.setTimeout(180_000);

beforeAll(async () => { await migrate(); });
beforeEach(async () => { sms = await freshSms(); push = freshPush(); });
afterAll(async () => { await db.destroy(); });

const phoneToken = () => `ExponentPushToken[${crypto.randomBytes(12).toString('hex')}]`;

/** Ada adds Mum as a contact; Mum, who has the app, accepts the invitation on her phone. */
async function circle() {
  const ada = await newUser('Ada Obi');
  await call(ada, 'put', '/auth/safety-pin', { password: PASSWORD, pin: PIN });
  await call(ada, 'put', '/auth/duress-pin', { password: PASSWORD, pin: DURESS });
  const contact = (await addContact(ada, MUM_PHONE)).body;
  const mum = await newUser('Grace Obi');
  const invite = await call(ada, 'post', `/emergency-contacts/${contact.id}/invite`);
  expect(invite.status).toBe(201);
  expect(invite.body.webLink).toMatch(/\/join\?code=[\w-]+$/);
  const preview = await call(mum, 'post', '/connections/invitation/preview', { token: invite.body.code });
  expect(preview.body).toMatchObject({ fromUserName: 'Ada Obi', emergencyContact: true });
  expect((await call(mum, 'post', '/connections/invitation/accept', { token: invite.body.code })).status).toBe(200);
  const token = phoneToken();
  expect((await call(mum, 'put', '/auth/push-token', { token })).status).toBe(204);
  return { ada, mum, contact, token };
}
const alertsTo = (token: string) => push.sent.filter(m => m.to === token);

it('links a contact only through an invitation they accept, and shows who accepted', async () => {
  const { ada, mum, contact } = await circle();
  expect((await call(ada, 'get', '/emergency-contacts')).body[0]).toMatchObject({ id: contact.id, appUserName: 'Grace Obi' });

  const invite = (await call(ada, 'post', `/emergency-contacts/${contact.id}/invite`)).body;
  expect((await call(ada, 'post', '/connections/invitation/preview', { token: invite.code })).status).toBe(404);
  expect((await call(ada, 'post', '/connections/invitation/accept', { token: invite.code })).status).toBe(400);
  expect((await call(mum, 'post', '/connections/invitation/accept', { token: invite.code })).status).toBe(200); // already connected: fine
  expect((await call(mum, 'post', '/connections/invitation/accept', { token: invite.code })).status).toBe(409); // used
  expect((await call(await newUser(), 'post', `/emergency-contacts/${contact.id}/invite`)).status).toBe(404);

  const page = await request(app).get(`/join?code=${invite.code}`);
  expect(page.text).toContain(`igotu://join?code=${invite.code}`);
  expect(page.text).not.toContain('Ada');
  expect((await request(app).get('/join?code=<script>')).status).toBe(404);
});

it('sends the alert as a push as well as a text, with a link of its own, only to linked contacts', async () => {
  const { ada, token } = await circle();
  await addContact(ada, '+447700900002', { name: 'Ben' }); // texts only
  const sos = await startSos(ada);
  await settle();
  expect(sms.sent).toHaveLength(2);
  expect(push.sent).toHaveLength(1);
  expect(push.sent[0]).toMatchObject({ to: token, title: 'EMERGENCY: Ada Obi needs help', data: { kind: 'ALERT' } });
  const link = new URL(push.sent[0].data!.url);
  expect(link.pathname).toMatch(/^\/t\//);
  expect((await request(app).get(`${link.pathname}.json`)).body.name).toBe('Ada Obi');

  await deliver(); // delivery reports and push receipts
  const shown = (await call(ada, 'get', `/sos/${sos.id}`)).body.deliveries;
  expect(shown.map((d: any) => `${d.channel}:${d.contactName}:${d.status}`).sort())
    .toEqual(['push:Mum:SENT', 'sms:Ben:DELIVERED', 'sms:Mum:DELIVERED']);
  expect((await db('emergency_delivery_attempts').where({ channel: 'push' }).first()).body).toBeNull();

  await call(ada, 'post', `/sos/${sos.id}/resolve`, { pin: PIN });
  await settle();
  expect(alertsTo(token).map(m => m.title)).toEqual(['EMERGENCY: Ada Obi needs help', 'SOS ended']);
});

it('the duress PIN warns by push too; practice sends a practice push', async () => {
  const { ada, token } = await circle();
  const sos = await startSos(ada);
  await call(ada, 'post', `/sos/${sos.id}/resolve`, { pin: DURESS });
  await settle();
  expect(alertsTo(token).map(m => m.title)).toEqual(['EMERGENCY: Ada Obi needs help', 'URGENT: Ada Obi may be under threat']);
  expect(alertsTo(token)[1].body).toContain('Do NOT call');

  await call(ada, 'post', '/sos', { sosEventId: crypto.randomUUID(), test: true });
  await settle();
  expect(alertsTo(token).at(-1)!.title).toBe('IGOT-U practice from Ada Obi');
});

it('repeats by push while nobody helps', async () => {
  const { ada, token } = await circle();
  const sos = await startSos(ada);
  await db('sos_events').where({ id: sos.id }).update({ repeat_at: new Date(Date.now() - 1000) });
  const { repeatUnanswered } = await import('../services/sos');
  await repeatUnanswered();
  await deliver();
  expect(alertsTo(token).map(m => m.title)).toEqual(['EMERGENCY: Ada Obi needs help', 'STILL AN EMERGENCY']);
  expect(alertsTo(token)[1].data!.url).toMatch(/\/t\//);
});

it('stops when the contact leaves, signs out, or the phone is gone; texts still go out', async () => {
  // Leaves the circle.
  const left = await circle();
  const connection = (await call(left.mum, 'get', '/connections')).body[0];
  await call(left.mum, 'delete', `/connections/${connection.connectionId}`);
  expect((await call(left.ada, 'get', '/emergency-contacts')).body[0].appUserName).toBeNull();
  await startSos(left.ada);

  // Signs out.
  const out = await circle();
  await call(out.mum, 'post', '/auth/logout');
  await startSos(out.ada);

  // Someone else signs in on the same phone: it now belongs to them.
  const moved = await circle();
  const other = await newUser('Someone Else');
  await call(other, 'put', '/auth/push-token', { token: moved.token });
  await startSos(moved.ada);
  await settle();
  expect(push.sent).toHaveLength(0);
  expect(sms.sent).toHaveLength(3);

  // The app was removed: the service says the phone is gone, and the token is forgotten.
  const gone = await circle();
  push.ticket = () => ({ ok: false, error: 'gone', unregistered: true });
  await startSos(gone.ada);
  await settle();
  const row = await db('emergency_delivery_attempts').where({ channel: 'push', recipient_address: gone.token }).first();
  expect(row).toMatchObject({ status: 'FAILED', body: null });
  expect(await db('sessions').where({ push_token: gone.token }).first()).toBeUndefined();
});

it('accepts only real push tokens, and only for the signed-in phone', async () => {
  const u = await newUser();
  expect((await call(u, 'put', '/auth/push-token', { token: 'https://evil.example' })).status).toBe(400);
  expect((await call(u, 'put', '/auth/push-token', { token: null })).status).toBe(204);
  const second = newToken();
  await db('sessions').insert({ user_id: u.id, token_hash: hashToken(second), expires_at: new Date(Date.now() + 86400_000) });
  await call(u, 'put', '/auth/push-token', { token: phoneToken() });
  expect(await db('sessions').where({ user_id: u.id }).whereNotNull('push_token').count()).toEqual([{ count: '1' }]);
});
