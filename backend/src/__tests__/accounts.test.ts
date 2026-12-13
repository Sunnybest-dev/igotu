import crypto from 'crypto';
import request from 'supertest';
import db from '../db';
import app from '../index';
import { addContact, call, connect, freshSms, Method, migrate, newUser, PASSWORD } from './helpers';

beforeAll(async () => { await migrate(); });
beforeEach(async () => { await freshSms(); });
afterAll(async () => { await db.destroy(); });

describe('robustness', () => {
  it.each<[Method, string]>([
    ['get', '/recordings/nope'], ['delete', '/recordings/nope'], ['post', '/recordings/nope/complete'],
    ['delete', '/connections/nope'], ['post', '/connections/nope/block'], ['post', '/connections/request/nope/accept'],
    ['patch', '/emergency-contacts/nope'], ['get', '/sos/nope'], ['get', '/messaging/emergency/nope/delivery-status'],
  ])('%s %s with a malformed id is a 404', async (method, path) => {
    const u = await newUser();
    expect((await call(u, method, path, method === 'patch' ? {} : undefined)).status).toBe(404);
  });

  it.each<[string, object]>([
    ['/connections/request', { toUserId: 'x' }], ['/connections/request', { toUserId: { a: 1 } }],
    ['/recordings', { sosEventId: 1 }], ['/voice/enrollment', { sampleCount: 'many' }], ['/sos', {}],
    ['/sos', { sosEventId: 'x' }], ['/emergency-contacts', { name: ['x'] }],
  ])('POST %s with bad input is a 400', async (path, body) => {
    const u = await newUser();
    expect((await call(u, 'post', path, body)).status).toBe(400);
  });

  it('broken JSON is a 400; a database failure is a 500 without details', async () => {
    const bad = await request(app).post('/v1/auth/login').set('Content-Type', 'application/json').send('{');
    expect(bad.status).toBe(400);

    const u = await newUser();
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    await db.schema.renameTable('voice_profiles', 'voice_profiles_off');
    try {
      const res = await call(u, 'post', '/voice/enrollment', { sampleCount: 5 });
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: 'Internal server error' });
    } finally {
      await db.schema.renameTable('voice_profiles_off', 'voice_profiles');
      log.mockRestore();
    }
  });

  it('counts requests per user: one busy user does not block another, or their own SOS', async () => {
    const [busy, other] = [await newUser(), await newUser()];
    let last = 200;
    for (let i = 0; i < 125; i++) last = (await call(busy, 'get', '/emergency-contacts')).status;
    expect(last).toBe(429);
    expect((await call(other, 'get', '/emergency-contacts')).status).toBe(200);
    expect((await call(busy, 'post', '/sos', { sosEventId: crypto.randomUUID() })).status).toBe(201);
  });
});

describe('accounts', () => {
  it('registers, signs in, and signs out for good', async () => {
    const reg = await request(app).post('/v1/auth/register')
      .send({ email: ' New@Example.com ', password: PASSWORD, fullName: 'New User', phone: '+44 7700 900123' });
    expect(reg.status).toBe(201);
    expect(reg.body.user).toMatchObject({ email: 'new@example.com', fullName: 'New User', phone: '+447700900123' });
    expect(JSON.stringify(reg.body)).not.toContain('hash');

    const again = await request(app).post('/v1/auth/register')
      .send({ email: 'new@example.com', password: PASSWORD, fullName: 'X' });
    expect(again.status).toBe(409);

    const login = await request(app).post('/v1/auth/login').send({ email: 'NEW@example.com', password: PASSWORD });
    expect(login.status).toBe(200);
    const u = { id: login.body.user.id, token: login.body.token, email: '' };
    expect((await call(u, 'get', '/auth/me')).status).toBe(200);
    expect((await call(u, 'post', '/auth/logout')).status).toBe(204);
    expect((await call(u, 'get', '/auth/me')).status).toBe(401);
    expect((await call({ ...u, token: reg.body.token }, 'get', '/auth/me')).status).toBe(200);
  });

  it('stores only hashes of session tokens, and refuses expired ones', async () => {
    const u = await newUser();
    const row = await db('sessions').where({ user_id: u.id }).first();
    expect(row.token_hash).not.toBe(u.token);
    await db('sessions').where({ id: row.id }).update({ expires_at: new Date(Date.now() - 1000) });
    expect((await call(u, 'get', '/auth/me')).status).toBe(401);
  });

  it('limits password guessing', async () => {
    const u = await newUser();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++)
      statuses.push((await request(app).post('/v1/auth/login').send({ email: u.email, password: 'wrong' })).status);
    expect(statuses[0]).toBe(401);
    expect(statuses[10]).toBe(429);
  });

  it('changing the password needs the old one and signs out other devices', async () => {
    const u = await newUser();
    const login = await request(app).post('/v1/auth/login').send({ email: u.email, password: PASSWORD });
    const change = (currentPassword: string) =>
      call(u, 'post', '/auth/password', { currentPassword, newPassword: 'another password' });
    expect((await change('wrong')).status).toBe(403);
    expect((await change(PASSWORD)).status).toBe(204);
    expect((await call(u, 'get', '/auth/me')).status).toBe(200);
    expect((await call({ ...u, token: login.body.token }, 'get', '/auth/me')).status).toBe(401);
  });

  it('checks the safety PIN for a new phone', async () => {
    const u = await newUser();
    const verify = (pin: string) => call(u, 'post', '/auth/safety-pin/verify', { pin });
    expect((await verify('482913')).status).toBe(403); // none set yet
    expect((await call(u, 'get', '/auth/me')).body.hasSafetyPin).toBe(false);
    await call(u, 'put', '/auth/safety-pin', { password: PASSWORD, pin: '482913' });
    expect((await call(u, 'get', '/auth/me')).body.hasSafetyPin).toBe(true);
    expect((await verify('111111')).status).toBe(403);
    expect((await verify('482913')).status).toBe(204);
  });

  it('cannot end a session that belongs to someone else', async () => {
    const [a, b] = [await newUser(), await newUser()];
    const row = await db('sessions').where({ user_id: b.id }).first();
    expect((await call(a, 'delete', `/auth/sessions/${row.id}`)).status).toBe(404);
    expect((await call(b, 'get', '/auth/me')).status).toBe(200);
  });
});

describe('emergency contacts', () => {
  it('keeps the alert choices and hides contacts from others', async () => {
    const [a, b] = [await newUser(), await newUser()];
    expect((await addContact(a, '+44 7700 900123', { notifyWhatsapp: true })).status).toBe(201);
    const [c] = (await call(a, 'get', '/emergency-contacts')).body;
    expect(c).toMatchObject({ phone: '+447700900123', notifySms: true, notifyWhatsapp: true });
    expect((await call(b, 'patch', `/emergency-contacts/${c.id}`, { name: 'X' })).status).toBe(404);
    expect((await call(b, 'delete', `/emergency-contacts/${c.id}`)).status).toBe(404);
    expect((await call(a, 'patch', `/emergency-contacts/${c.id}`, { phone: null })).status).toBe(400);
    expect((await call(a, 'get', '/emergency-contacts')).body[0].phone).toBe('+447700900123');
  });

  it('refuses a number that could not be texted, and more than 5 contacts', async () => {
    const u = await newUser();
    expect((await addContact(u, '0801 234 5678')).status).toBe(400);
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => addContact(u, `+4477009001${10 + i}`)));
    expect(all.filter(r => r.status === 201)).toHaveLength(5);
  });
});

describe('connections', () => {
  it('connects both people and shares no location by default', async () => {
    const [a, b] = [await newUser('Ann'), await newUser('Ben')];
    const ids = await connect(a, b);
    const [mine] = (await call(a, 'get', '/connections')).body;
    const [theirs] = (await call(b, 'get', '/connections')).body;
    expect(mine).toMatchObject({
      connectedUserName: 'Ben', permissions: { receiveSosAlerts: true, receiveLiveLocation: false },
    });
    expect(theirs).toMatchObject({ connectedUserName: 'Ann', permissions: { receiveLiveLocation: false } });

    const share = { receiveLiveLocation: true };
    expect((await call(a, 'patch', `/connections/${ids.a}/permissions`, share)).body.permissions).toMatchObject(share);
    expect((await call(b, 'patch', `/connections/${ids.a}/permissions`, share)).status).toBe(404);
    expect((await call(b, 'get', '/connections')).body[0].permissions.receiveLiveLocation).toBe(false);
  });

  it('an invitation works once, and not for the person who made it', async () => {
    const [a, b, c] = [await newUser(), await newUser(), await newUser()];
    const { token } = (await call(a, 'post', '/connections/invitation')).body;
    expect(await db('connection_requests').where({ token_hash: token }).first()).toBeUndefined();
    expect((await call(a, 'post', '/connections/invitation/accept', { token })).status).toBe(400);
    const both = await Promise.all([b, c].map(u => call(u, 'post', '/connections/invitation/accept', { token })));
    expect(both.map(r => r.status).sort()).toEqual([200, 409]);
  });

  it('an expired request cannot be accepted, nor can a stranger accept', async () => {
    const [a, b, c] = [await newUser(), await newUser(), await newUser()];
    const { requestId } = (await call(a, 'post', '/connections/request', { toUserId: b.id })).body;
    expect((await call(c, 'post', `/connections/request/${requestId}/accept`)).status).toBe(404);
    await db('connection_requests').where({ id: requestId }).update({ expires_at: new Date(Date.now() - 1000) });
    expect((await call(b, 'post', `/connections/request/${requestId}/accept`)).status).toBe(410);
  });

  it('blocking cuts both directions and the blocked person cannot undo it', async () => {
    const [a, b] = [await newUser(), await newUser()];
    const ids = await connect(a, b);
    const { token } = (await call(a, 'post', '/connections/invitation')).body;
    expect((await call(a, 'post', `/connections/${ids.a}/block`)).status).toBe(204);
    expect((await call(a, 'get', '/connections')).body).toEqual([]);
    expect((await call(b, 'get', '/connections')).body).toEqual([]);
    expect((await call(b, 'post', '/connections/request', { toUserId: a.id })).status).toBe(404);
    expect((await call(b, 'post', '/connections/invitation/accept', { token })).status).toBe(404);
    expect((await call(b, 'delete', `/connections/${ids.b}`)).status).toBe(404);

    const [blocked] = (await call(a, 'get', '/connections/blocked')).body;
    expect((await call(a, 'delete', `/connections/${blocked.connectionId}`)).status).toBe(204);
    expect((await call(b, 'post', '/connections/request', { toUserId: a.id })).status).toBe(201);
  });
});

describe('settings', () => {
  it('saves voice enrollment and settings more than once', async () => {
    const u = await newUser();
    for (const sampleCount of [5, 6])
      expect((await call(u, 'post', '/voice/enrollment', { sampleCount })).status).toBe(200);
    await call(u, 'patch', '/voice/settings', { enabled: true, sensitivity: 'HIGH' });
    await call(u, 'patch', '/voice/settings', { countdownSeconds: 10 });
    expect((await call(u, 'get', '/voice/settings')).body)
      .toMatchObject({ enabled: true, sensitivity: 'HIGH', countdownSeconds: 10 });
  });

  it('saves privacy lockdown settings', async () => {
    const u = await newUser();
    expect((await call(u, 'post', '/privacy-lockdown/activate')).body.active).toBe(true);
    const entry = { packageName: 'com.whatsapp', displayName: 'WhatsApp' };
    const res = await call(u, 'patch', '/privacy-lockdown/settings', { protectedApps: [entry, entry] });
    expect(res.body).toMatchObject({ enabled: true, protectedApps: [entry] });
  });
});
