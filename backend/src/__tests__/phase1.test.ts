import crypto from 'crypto';
import request from 'supertest';
import db from '../db';
import app from '../index';
import { deleteOldLocations, repeatUnanswered, reportSilence } from '../services/sos';
import { addContact, call, FakeSms, freshSms, migrate, newUser, PASSWORD, settle, startSos, TestUser } from './helpers';

const [MUM, DAD] = ['+447700900001', '+447700900002'];
const [PIN, DURESS] = ['482913', '730164'];
let sms: FakeSms;

beforeAll(async () => { await migrate(); });
beforeEach(async () => { sms = await freshSms(); await db('sos_events').delete(); });
afterAll(async () => { await db.destroy(); });

async function userWithPins() {
  const u = await newUser();
  expect((await call(u, 'put', '/auth/safety-pin', { password: PASSWORD, pin: PIN })).status).toBe(204);
  expect((await call(u, 'put', '/auth/duress-pin', { password: PASSWORD, pin: DURESS })).status).toBe(204);
  await addContact(u, MUM);
  return u;
}
const pathIn = (text: string) => new URL(text.match(/http\S+\/t\/\S+/)![0]).pathname;
const linkFor = (phone: string) => pathIn(sms.sent.filter(m => m.to === phone && m.text.includes('/t/')).at(-1)!.text);
const answer = (path: string, value: string) => request(app).post(path).type('form').send({ answer: value });
const start = async (u: TestUser, extra: object) => {
  const id = crypto.randomUUID();
  const res = await call(u, 'post', '/sos', { sosEventId: id, ...extra });
  await settle();
  return { id, status: res.status };
};
const makeRepeatDue = () => db('sos_events').whereNotNull('repeat_at').update({ repeat_at: new Date(Date.now() - 1000) });
const repeat = async () => { await makeRepeatDue(); await repeatUnanswered(); await runQueue(); };
async function runQueue() {
  const { processOutbox } = await import('../jobs/outbox');
  await processOutbox();
}

describe('duress PIN', () => {
  it('looks like a real ending on the phone, while the SOS goes on and contacts are warned', async () => {
    const [real, forced] = [await userWithPins(), await userWithPins()];
    const [a, b] = [await startSos(real), await startSos(forced)];
    const ended = (await call(real, 'post', `/sos/${a.id}/resolve`, { pin: PIN })).body;
    const fake = (await call(forced, 'post', `/sos/${b.id}/resolve`, { pin: DURESS })).body;
    await settle();

    expect(Object.keys(fake).sort()).toEqual(Object.keys(ended).sort());
    expect(fake).toMatchObject({ state: 'RESOLVED', cancelledAt: null, keepUpdating: true });
    expect(fake.resolvedAt).not.toBeNull();
    expect(ended).toMatchObject({ state: 'RESOLVED', keepUpdating: false });

    const view = async (u: TestUser, id: string) => {
      const { body } = await call(u, 'get', `/sos/${id}`);
      return { state: body.state, kinds: body.deliveries.map((d: any) => d.kind) };
    };
    expect(await view(forced, b.id)).toEqual(await view(real, a.id));
    const legacy = await call(forced, 'get', `/messaging/emergency/${b.id}/delivery-status`);
    expect(JSON.stringify([legacy.body, (await call(forced, 'get', `/sos/${b.id}`)).body])).not.toMatch(/duress/i);

    expect(sms.sent.at(-1)!.text).toMatch(/^URGENT: .*Do NOT call or text/);
    const page = (await request(app).get(linkFor(MUM))).text;
    expect(page).toContain('under threat');
    expect(page).not.toContain('Try to call them');
    expect((await call(forced, 'post', `/sos/${b.id}/location`, { latitude: 1.5, longitude: 2.5 })).status).toBe(204);
    expect((await request(app).get(linkFor(MUM))).text).toContain('q=1.5,2.5');
  });

  it('warns once, and the real PIN still ends everything', async () => {
    const u = await userWithPins();
    const sos = await startSos(u);
    for (let i = 0; i < 2; i++) await call(u, 'post', `/sos/${sos.id}/resolve`, { pin: DURESS });
    await settle();
    expect(sms.sent.filter(m => m.text.startsWith('URGENT'))).toHaveLength(1);

    expect((await call(u, 'post', '/sos/end-active', { pin: '000001' })).status).toBe(403);
    const pretend = await call(u, 'post', '/sos/end-active', { pin: DURESS });
    expect((await db('sos_events').where({ id: sos.id }).first()).state).toBe('ACTIVE');
    const real = await call(u, 'post', '/sos/end-active', { pin: PIN });
    expect([pretend.status, pretend.text]).toEqual([real.status, real.text]);
    expect((await db('sos_events').where({ id: sos.id }).first()).state).toBe('RESOLVED');
    await settle();
    expect(sms.sent.at(-1)!.text).toContain('was ended by them');
  });

  it('cannot be the same as the safety PIN, needs the password, and is never shown', async () => {
    const u = await userWithPins();
    const set = (path: string, pin: string | null, password = PASSWORD) => call(u, 'put', `/auth/${path}`, { password, pin });
    expect((await set('duress-pin', PIN)).status).toBe(400);
    expect((await set('safety-pin', DURESS)).status).toBe(400);
    expect((await set('duress-pin', '555123', 'wrong')).status).toBe(403);
    expect(JSON.stringify((await call(u, 'get', '/auth/me')).body)).not.toMatch(/duress/i);
    expect((await set('duress-pin', null)).status).toBe(204);
    const sos = await startSos(u);
    expect((await call(u, 'post', `/sos/${sos.id}/resolve`, { pin: DURESS })).status).toBe(403);
  });
});

describe('answers and repeats', () => {
  it('shows every contact who is helping, under the right name', async () => {
    const u = await userWithPins();
    await addContact(u, DAD, { name: '<b>Dad</b>' });
    const sos = await startSos(u);
    expect(linkFor(MUM)).not.toBe(linkFor(DAD));
    expect((await answer(linkFor(DAD), 'COMING')).status).toBe(303);
    const page = (await request(app).get(linkFor(MUM))).text;
    expect(page).toContain('&#60;b&#62;Dad&#60;/b&#62;</strong> is on it');
    expect((await call(u, 'get', `/sos/${sos.id}`)).body.responses).toMatchObject([{ name: '<b>Dad</b>', answer: 'COMING' }]);
    expect((await answer(linkFor(DAD), 'NONSENSE')).status).toBe(400);
    expect((await answer(linkFor(DAD), 'RECEIVED')).status).toBe(400);
    // The link the phone shares itself belongs to nobody, so it cannot answer.
    expect((await answer(sos.path, 'COMING')).status).toBe(403);
    expect((await request(app).get(sos.path)).text).not.toContain('<form');
  });

  it('repeats twice while nobody helps, but not to someone who cannot', async () => {
    const u = await userWithPins();
    await addContact(u, DAD);
    await startSos(u);
    await repeatUnanswered();
    expect(sms.sent).toHaveLength(2); // not due yet
    await answer(linkFor(DAD), 'CANNOT');
    for (let i = 0; i < 4; i++) await repeat();
    const repeats = sms.sent.filter(m => m.text.startsWith('STILL'));
    expect(repeats.map(m => m.to)).toEqual([MUM, MUM]);
  });

  it('stops when someone helps, and starts again if they give up', async () => {
    const u = await userWithPins();
    await startSos(u);
    await answer(linkFor(MUM), 'COMING');
    await repeat();
    expect(sms.sent).toHaveLength(1);
    await addContact(u, DAD);
    await answer(linkFor(MUM), 'CANNOT');
    expect((await db('sos_events').where({ user_id: u.id }).first()).repeat_at).not.toBeNull();
  });

  it('two servers do not repeat twice, and nothing repeats after the end', async () => {
    const u = await userWithPins();
    const sos = await startSos(u);
    await makeRepeatDue();
    await Promise.all([repeatUnanswered(), repeatUnanswered(), repeatUnanswered()]);
    await settle(); await runQueue();
    expect(sms.sent.filter(m => m.text.startsWith('STILL'))).toHaveLength(1);
    await call(u, 'post', `/sos/${sos.id}/resolve`, { pin: PIN });
    await repeat();
    expect(sms.sent.filter(m => m.text.startsWith('STILL'))).toHaveLength(1);
    await settle();
    expect(sms.sent.filter(m => m.text.includes('was ended'))).toHaveLength(1); // once per person, not per text
  });

  it('a repeat does not bring back links that the owner switched off', async () => {
    const u = await userWithPins();
    const sos = await startSos(u);
    await call(u, 'delete', `/sos/${sos.id}/share-links`);
    await repeat();
    expect(sms.sent.at(-1)!.text).toMatch(/^STILL/);
    expect(sms.sent.at(-1)!.text).not.toContain('/t/');
  });
});

describe('silent and practice SOS', () => {
  it('asks contacts not to call during a silent SOS', async () => {
    const u = await userWithPins();
    expect((await start(u, { silent: true })).status).toBe(201);
    expect(sms.sent[0].text).toContain('Do not call');
    const page = (await request(app).get(linkFor(MUM))).text;
    expect(page).toContain('Do NOT call');
    expect(page).not.toContain('Try to call them');
  });

  it('marks a practice clearly and never escalates it', async () => {
    const u = await userWithPins();
    const t = await start(u, { test: true, latitude: 6.5, longitude: 3.3 });
    expect(sms.sent[0].text).toContain('NO emergency');
    expect(sms.sent[0].text).not.toContain('6.5');
    const page = (await request(app).get(linkFor(MUM))).text;
    expect(page).toContain('only a test');
    expect((await answer(linkFor(MUM), 'COMING')).status).toBe(400);
    expect((await answer(linkFor(MUM), 'RECEIVED')).status).toBe(303);
    await repeat();
    // Practising with the duress PIN warns nobody.
    expect((await call(u, 'post', `/sos/${t.id}/resolve`, { pin: DURESS })).body).toMatchObject({ state: 'RESOLVED', keepUpdating: false });
    await settle();
    expect(sms.sent).toHaveLength(1);
  });

  it('limits practice, never a real SOS', async () => {
    const u = await userWithPins();
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await start(u, { test: true })).status);
    expect(codes).toEqual([201, 201, 201, 201, 201, 429]);
    expect((await start(u, {})).status).toBe(201);
  });
});

describe('positions', () => {
  it('keeps the trail, ignores repeats, and never replaces a newer position with an older one', async () => {
    const u = await userWithPins();
    const sos = await startSos(u);
    const at = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();
    const points = [
      { latitude: 3, longitude: 3, recordedAt: at(-60) }, // a clock in the future counts as now
      { latitude: 1, longitude: 1, recordedAt: at(600) }, { latitude: 2, longitude: 2, recordedAt: at(300) },
    ];
    const send = (p: object[]) => call(u, 'post', `/sos/${sos.id}/locations`, { points: p });
    expect((await send(points)).status).toBe(204);
    expect((await send(points.slice(1))).status).toBe(204);
    expect(await db('location_points').where({ sos_event_id: sos.id })).toHaveLength(3);
    const { location } = (await request(app).get(`${sos.path}.json`)).body;
    expect(location.latitude).toBe(3);
    expect(new Date(location.updatedAt).getTime()).toBeLessThanOrEqual(Date.now());
    expect((await send([])).status).toBe(400);
    expect((await call(await newUser(), 'post', `/sos/${sos.id}/locations`, { points })).status).toBe(404);
  });

  it('tells contacts once when the phone goes quiet, only if it was sending before', async () => {
    const u = await userWithPins();
    const sos = await startSos(u);
    const age = () => db('sos_events').where({ id: sos.id }).whereNotNull('heard_at').update({ heard_at: new Date(Date.now() - 6 * 60_000) });
    await age(); await reportSilence(); await runQueue();
    expect(sms.sent).toHaveLength(1);
    await call(u, 'post', `/sos/${sos.id}/location`, { latitude: 1.5, longitude: 2.5 });
    await age();
    await Promise.all([reportSilence(), reportSilence()]);
    await reportSilence(); await settle(); await runQueue();
    expect(sms.sent).toHaveLength(2);
    expect(sms.sent[1].text).toMatch(/stopped updating at \d\d:\d\d UTC.*q=1\.5/);
  });

  it('deletes positions after 30 days', async () => {
    const u = await userWithPins();
    const sos = await startSos(u);
    await call(u, 'post', `/sos/${sos.id}/location`, { latitude: 1, longitude: 1 });
    await deleteOldLocations();
    expect(await db('location_points').where({ sos_event_id: sos.id })).toHaveLength(1);
    const old = new Date(Date.now() - 31 * 86400_000);
    await db('location_points').update({ received_at: old });
    await db('sos_events').update({ location_at: old, created_at: old });
    await deleteOldLocations();
    expect(await db('location_points').where({ sos_event_id: sos.id })).toHaveLength(0);
    expect((await db('sos_events').where({ id: sos.id }).first()).latitude).toBeNull();
  });
});
