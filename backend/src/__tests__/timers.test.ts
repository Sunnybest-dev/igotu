import crypto from 'crypto';
import db from '../db';
import { processOutbox } from '../jobs/outbox';
import { alertLateTimers, GRACE_MS } from '../services/timers';
import { addContact, call, FakeSms, freshSms, migrate, newUser, PASSWORD, settle, TestUser } from './helpers';

const MUM = '+447700900001';
const [PIN, DURESS] = ['482913', '730164'];
let sms: FakeSms;
jest.setTimeout(180_000); // each test starts users and sends texts; slow on a busy computer

beforeAll(async () => { await migrate(); });
beforeEach(async () => { sms = await freshSms(); });
afterAll(async () => { await db.destroy(); });

async function user() {
  const u = await newUser('Ada Obi');
  await call(u, 'put', '/auth/safety-pin', { password: PASSWORD, pin: PIN });
  await call(u, 'put', '/auth/duress-pin', { password: PASSWORD, pin: DURESS });
  await addContact(u, MUM);
  return u;
}
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
async function start(u: TestUser, extra = {}) {
  const id = crypto.randomUUID();
  const res = await call(u, 'post', '/timers', { id, dueAt: inMinutes(60), label: 'Walk home', position: { latitude: 6.5, longitude: 3.3 }, ...extra });
  return { id, res };
}
/** Pretend the time has run out, grace period included. */
const runOut = (id: string) => db('safety_timers').where({ id }).update({ due_at: new Date(Date.now() - GRACE_MS - 1000) });
async function check() { await alertLateTimers(); await settle(); await processOutbox(); }
const timers = async (u: TestUser) => (await call(u, 'get', '/timers')).body;

it('alerts the contacts with the last known place when nobody checks in', async () => {
  const u = await user();
  const { id, res } = await start(u);
  expect(res.status).toBe(201);
  await check();
  expect(sms.sent).toHaveLength(0);
  await db('safety_timers').where({ id }).update({ due_at: new Date(Date.now() - 60_000) }); // late, but still in the grace time
  await check();
  expect(sms.sent).toHaveLength(0);
  await runOut(id);
  await Promise.all([alertLateTimers(), alertLateTimers()]);
  await check();
  expect(sms.sent).toHaveLength(1);
  expect(sms.sent[0].text).toMatch(/did not check in on IGOT-U by \d\d:\d\d UTC.*Last known place: .*q=6\.5,3\.3/);
  expect(await timers(u)).toEqual([]);
});

it('checking in stops it; after an alert it also tells the contacts', async () => {
  const u = await user();
  const quiet = await start(u);
  expect((await call(u, 'post', `/timers/${quiet.id}/finish`, { pin: '000001' })).status).toBe(403);
  expect((await call(u, 'post', `/timers/${quiet.id}/finish`, { pin: PIN })).body.state).toBe('DONE');
  await runOut(quiet.id);
  await check();
  expect(sms.sent).toHaveLength(0);

  const late = await start(u);
  await runOut(late.id);
  await check();
  await call(u, 'post', `/timers/${late.id}/finish`, { pin: PIN });
  await settle();
  expect(sms.sent.map(m => m.text.slice(0, 14))).toEqual(['EMERGENCY: Ada', 'IGOT-U: the SO']);
});

it('ending a late timer does not end an SOS the user started some other way', async () => {
  const u = await user();
  const sosId = crypto.randomUUID();
  await call(u, 'post', '/sos', { sosEventId: sosId });
  const late = await start(u);
  await runOut(late.id);
  await check();
  await call(u, 'post', `/timers/${late.id}/finish`, { pin: PIN });
  expect((await db('sos_events').where({ id: sosId }).first()).state).toBe('ACTIVE');
});

it('extending needs the PIN and moves the alert', async () => {
  const u = await user();
  const { id } = await start(u);
  const extend = (body: object) => call(u, 'post', `/timers/${id}/extend`, { dueAt: inMinutes(120), ...body });
  expect((await extend({})).status).toBe(400);
  expect((await extend({ pin: '000001' })).status).toBe(403);
  expect((await extend({ pin: PIN })).status).toBe(200);
  await check();
  expect(sms.sent).toHaveLength(0);
});

it('the duress PIN looks like checking in or extending, but alerts quietly at once, once', async () => {
  const [a, b] = [await user(), await user()];
  const [real, forced] = [await start(a), await start(b)];
  const shown = async (u: TestUser, id: string, pin: string) => {
    const { body } = await call(u, 'post', `/timers/${id}/finish`, { pin });
    return Object.keys(body).sort().join() + body.state;
  };
  expect(await shown(b, forced.id, DURESS)).toBe(await shown(a, real.id, PIN));
  await settle();
  expect(sms.sent.map(m => m.text.slice(0, 6)).sort()).toEqual(['EMERGE', 'URGENT']); // sent in any order
  expect(sms.sent.find(m => m.text.startsWith('EMERGE'))!.text).toContain('Do not call');
  expect(await timers(b)).toEqual(await timers(a));

  const c = await user();
  const t = await start(c);
  const extended = (await call(c, 'post', `/timers/${t.id}/extend`, { dueAt: inMinutes(90), pin: DURESS })).body;
  expect(extended).toMatchObject({ state: 'ACTIVE' });
  expect((await timers(c))[0].dueAt).toBe(extended.dueAt);
  await call(c, 'post', `/timers/${t.id}/extend`, { dueAt: inMinutes(100), pin: DURESS });
  await call(c, 'post', `/timers/${t.id}/finish`, { pin: DURESS });
  await runOut(t.id);
  await check();
  expect(sms.sent.filter(m => m.to === MUM && m.text.startsWith('URGENT'))).toHaveLength(2); // b and c, once each
});

it('refuses times that make no sense, a second timer, and other people', async () => {
  const u = await user();
  expect((await start(u, { dueAt: inMinutes(1) })).res.status).toBe(400);
  expect((await start(u, { dueAt: inMinutes(25 * 60) })).res.status).toBe(400);
  const { id, res } = await start(u);
  expect(res.status).toBe(201);
  expect((await call(u, 'post', '/timers', { id, dueAt: inMinutes(60) })).status).toBe(201); // sent again
  expect((await start(u)).res.status).toBe(409);
  const other = await newUser();
  expect((await call(other, 'post', `/timers/${id}/finish`, { password: PASSWORD })).status).toBe(404);
  expect((await call(other, 'post', '/timers', { id, dueAt: inMinutes(60) })).status).toBe(409);
  expect(await timers(other)).toEqual([]);
});
