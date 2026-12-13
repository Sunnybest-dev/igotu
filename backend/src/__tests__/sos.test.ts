import crypto from 'crypto';
import request from 'supertest';
import db from '../db';
import app from '../index';
import { processOutbox } from '../jobs/outbox';
import { deleteExpiredRecordings } from '../services/recordings';
import { setSmsProvider, SmsError } from '../services/sms';
import { setStorage } from '../services/storage';
import {
  addContact, call, connect, deliver, FakeSms, freshSms, makeDue, Method, migrate, newUser, PASSWORD, settle, startSos, TestUser,
} from './helpers';

const MUM = '+447700900001';
let sms: FakeSms;

beforeAll(async () => { await migrate(); });
beforeEach(async () => { sms = await freshSms(); });
afterAll(async () => { await db.destroy(); });

describe('SOS alerts', () => {
  it('texts the contacts and reports each real status', async () => {
    const u = await newUser('Ada http://evil.com');
    await addContact(u, MUM, { email: 'mum@example.com', notifyEmail: true });
    const sos = await startSos(u);
    expect(sos.body.alertsInProgress).toBe(1);
    expect(sms.sent).toHaveLength(1);
    expect(sms.sent[0].to).toBe(MUM);
    expect(sms.sent[0].text).toMatch(/Live status: http\S+\/t\/\S+/);
    expect(sms.sent[0].text).toContain('6.5244,3.3792');
    expect(sms.sent[0].text).not.toContain('evil.com');

    const status = async (channel: string) =>
      (await call(u, 'get', `/messaging/emergency/${sos.id}/delivery-status`)).body.find((d: any) => d.channel === channel);
    expect((await status('sms')).status).toBe('QUEUED');
    expect((await status('email')).status).toBe('FAILED');
    sms.next = 'SENT'; await deliver();
    expect(await status('sms')).toMatchObject({ status: 'SENT', deliveredAt: null });
    sms.next = 'DELIVERED'; await deliver();
    expect((await status('sms')).status).toBe('DELIVERED');
    expect((await db('emergency_delivery_attempts').where({ channel: 'sms' }).first()).body).toBeNull();
  });

  it('never claims success when SMS is not set up', async () => {
    setSmsProvider(null);
    const u = await newUser();
    await addContact(u, MUM);
    const sos = await startSos(u);
    expect((await call(u, 'get', `/sos/${sos.id}`)).body.deliveries)
      .toMatchObject([{ status: 'FAILED', error: 'SMS is not set up on the server' }]);
  });

  it('keeps trying through an outage, but not for a bad number', async () => {
    const u = await newUser();
    await addContact(u, MUM);
    sms.failWith = new SmsError('down');
    const sos = await startSos(u);
    await deliver(3);
    sms.failWith = null;
    await deliver(2);
    expect(sms.sent).toHaveLength(1);
    expect((await call(u, 'get', `/sos/${sos.id}`)).body.deliveries).toMatchObject([{ status: 'DELIVERED', error: null }]);

    sms.failWith = new SmsError('bad number', true);
    const second = await startSos(u);
    expect((await call(u, 'get', `/sos/${second.id}`)).body.deliveries)
      .toMatchObject([{ status: 'FAILED', error: 'bad number' }]);
  });

  it('sends again when the provider accepted a text and then failed', async () => {
    const u = await newUser();
    await addContact(u, MUM);
    await startSos(u);
    sms.next = 'FAILED'; await deliver();
    sms.next = 'DELIVERED'; await deliver(2);
    expect(sms.sent).toHaveLength(2);
    expect(sms.sent[0].messageId).not.toBe(sms.sent[1].messageId);
  });

  it('two workers never send the same text twice', async () => {
    const u = await newUser();
    sms.failWith = new SmsError('down');
    for (let i = 0; i < 5; i++) await addContact(u, `+44770090000${i}`);
    await startSos(u);
    sms.failWith = null;
    await makeDue();
    await Promise.all([processOutbox(), processOutbox(), processOutbox()]);
    expect(sms.sent).toHaveLength(5);
  });

  it('a repeated SOS alerts nobody twice, even at the same moment', async () => {
    const [u, other] = [await newUser(), await newUser()];
    await addContact(u, MUM);
    const sosEventId = crypto.randomUUID();
    const all = await Promise.all([1, 2, 3].map(() => call(u, 'post', '/messaging/sos-notify', { sosEventId })));
    await settle();
    expect(all.map(r => r.status).sort()).toEqual([200, 200, 201]);
    expect(sms.sent).toHaveLength(1);
    expect((await call(other, 'post', '/sos', { sosEventId })).status).toBe(409);
  });

  it('stops an account from flooding phones with texts', async () => {
    const u = await newUser();
    await addContact(u, MUM);
    await db('emergency_delivery_attempts').insert(Array.from({ length: 100 }, () => ({
      user_id: u.id, sos_event_id: crypto.randomUUID(), channel: 'sms', recipient_address: MUM, status: 'DELIVERED',
    })));
    const sos = await startSos(u);
    expect(sms.sent).toHaveLength(0);
    expect(sos.body.deliveries).toMatchObject([{ status: 'FAILED', error: 'Daily SMS limit reached' }]);
  });

  it('is private to its owner', async () => {
    const [u, other] = [await newUser(), await newUser()];
    await addContact(u, MUM);
    const sos = await startSos(u);
    const attempts: [Method, string, object?][] = [
      ['get', `/sos/${sos.id}`], ['get', `/messaging/emergency/${sos.id}/delivery-status`],
      ['post', '/messaging/share-link', { sosEventId: sos.id }], ['delete', `/sos/${sos.id}/share-links`],
      ['post', `/sos/${sos.id}/location`, { latitude: 0, longitude: 0 }],
      ['post', `/sos/${sos.id}/cancel`, { password: PASSWORD }],
    ];
    for (const [method, path, body] of attempts) expect((await call(other, method, path, body)).status).toBe(404);
  });
});

describe('tracking link and ending an SOS', () => {
  it('shows the latest position, then hides it when the SOS ends', async () => {
    const u = await newUser('<script>alert(1)</script>');
    await addContact(u, MUM);
    const sos = await startSos(u);
    const moved = await call(u, 'post', `/sos/${sos.id}/location`, { latitude: 1.5, longitude: 2.5, batteryPercent: 40 });
    expect(moved.status).toBe(204);

    const page = await request(app).get(sos.path);
    expect(page.status).toBe(200);
    expect(page.text).toContain('q=1.5,2.5');
    expect(page.text).toContain('40%');
    expect(page.text).not.toContain('<script>');
    expect(page.headers['cache-control']).toBe('no-store');
    const json = async () => (await request(app).get(`${sos.path}.json`)).body;
    expect((await json()).location).toMatchObject({ latitude: 1.5, batteryPercent: 40 });

    expect((await call(u, 'post', `/sos/${sos.id}/cancel`, { password: 'wrong' })).status).toBe(403);
    expect((await json()).state).toBe('ACTIVE');
    expect((await call(u, 'post', `/sos/${sos.id}/cancel`, { password: PASSWORD })).body.state).toBe('CANCELLED');
    expect(await json()).toMatchObject({ state: 'CANCELLED', location: null });
    expect((await request(app).get(sos.path)).text).not.toContain('1.5,2.5');
    expect((await call(u, 'post', `/sos/${sos.id}/location`, { latitude: 1, longitude: 1 })).status).toBe(409);

    await settle();
    expect(sms.sent).toHaveLength(2);
    expect(sms.sent[1].text).toContain('was ended');
  });

  it('never sends an alert after the SOS has ended', async () => {
    const u = await newUser();
    await addContact(u, MUM);
    const end = (id: string) => call(u, 'post', `/sos/${id}/cancel`, { password: PASSWORD });

    sms.failWith = new SmsError('down'); // still being retried when the SOS ends
    const one = await startSos(u);
    sms.failWith = null;
    await end(one.id);
    await settle();

    const two = await startSos(u); // accepted, then reported as failed after the SOS ends
    sms.next = 'FAILED';
    await end(two.id);
    await settle();
    await deliver(3);
    const alerts = sms.sent.filter(m => m.text.startsWith('EMERGENCY'));
    expect(alerts).toHaveLength(1);
    expect(sms.sent.every(m => typeof m.text === 'string')).toBe(true);
  });

  it('ends with the safety PIN', async () => {
    const u = await newUser();
    expect((await call(u, 'put', '/auth/safety-pin', { password: 'wrong', pin: '4821' })).status).toBe(403);
    expect((await call(u, 'put', '/auth/safety-pin', { password: PASSWORD, pin: '4821' })).status).toBe(204);
    const sos = await startSos(u);
    const resolve = (body?: object) => call(u, 'post', `/sos/${sos.id}/resolve`, body);
    expect((await resolve()).status).toBe(400);
    expect((await resolve({ pin: '0000' })).status).toBe(403);
    expect((await resolve({ pin: '4821' })).body.state).toBe('RESOLVED');
    expect((await resolve({ pin: '4821' })).status).toBe(200);
    await settle();
    expect(sms.sent).toHaveLength(0); // no contacts, so nobody to tell
  });

  it('stops working when revoked, expired or guessed', async () => {
    const u = await newUser();
    const [one, two] = [await startSos(u), await startSos(u)];
    await call(u, 'delete', `/sos/${one.id}/share-links`);
    expect((await request(app).get(one.path)).status).toBe(404);
    await db('emergency_share_links').where({ sos_event_id: two.id }).update({ expires_at: new Date(Date.now() - 1000) });
    expect((await request(app).get(two.path)).status).toBe(404);
    expect((await request(app).get('/t/guess')).status).toBe(404);
  });
});

describe('recordings', () => {
  const files = new Map<string, number>();
  let storageDown = false;
  beforeEach(() => {
    files.clear();
    storageDown = false;
    setStorage({
      uploadUrl: async k => `https://files.test/put/${k}`,
      downloadUrl: async k => `https://files.test/get/${k}`,
      size: async k => files.get(k) ?? null,
      remove: async keys => { if (storageDown) throw new Error('down'); keys.forEach(k => files.delete(k)); },
    });
  });

  async function upload(u: TestUser) {
    const sos = await startSos(u);
    const created = await call(u, 'post', '/recordings', { sosEventId: sos.id, mediaType: 'VIDEO_AUDIO' });
    const id: string = created.body.recordingId;
    const { uploadUrl } = (await call(u, 'post', `/recordings/${id}/upload`, { chunkIndex: 0, sizeBytes: 500 })).body;
    return { id, sosId: sos.id, key: (uploadUrl as string).replace('https://files.test/put/', '') };
  }

  it('is complete only when every piece has really arrived', async () => {
    const u = await newUser();
    const r = await upload(u);
    const early = await call(u, 'post', `/recordings/${r.id}/complete`);
    expect(early.status).toBe(409);
    expect(early.body.missingChunks).toEqual([0]);
    files.set(r.key, 500);
    expect((await call(u, 'post', `/recordings/${r.id}/complete`)).body)
      .toMatchObject({ uploadStatus: 'COMPLETE', encryptionStatus: false, fileSizeBytes: 500 });
    expect((await call(u, 'get', `/recordings/${r.id}`)).body.chunks[0].url).toContain(r.key);
  });

  it('is private unless access was given, and blocking takes access away', async () => {
    const [a, b] = [await newUser(), await newUser()];
    const ids = await connect(a, b);
    const r = await upload(a);
    for (const [method, suffix] of [['get', ''], ['delete', ''], ['post', '/complete']] as [Method, string][])
      expect((await call(b, method, `/recordings/${r.id}${suffix}`)).status).toBe(404);
    await db('recording_access_grants')
      .insert({ recording_id: r.id, granted_to_user_id: b.id, expires_at: new Date(Date.now() + 1e6) });
    expect((await call(b, 'get', `/recordings/${r.id}`)).status).toBe(200);
    await call(a, 'post', `/connections/${ids.a}/block`);
    expect((await call(b, 'get', `/recordings/${r.id}`)).status).toBe(404);
  });

  it('deleting removes the file; if storage is down the record is kept', async () => {
    const u = await newUser();
    const r = await upload(u);
    files.set(r.key, 500);
    await call(u, 'get', `/recordings/${r.id}`); // leaves an access log entry
    storageDown = true;
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect((await call(u, 'delete', `/recordings/${r.id}`)).status).toBe(500);
    log.mockRestore();
    expect(await db('emergency_recordings').where({ id: r.id }).first()).toBeDefined();
    storageDown = false;
    expect((await call(u, 'delete', `/recordings/${r.id}`)).status).toBe(204);
    expect(files.size).toBe(0);
  });

  it('expired recordings are deleted once the SOS is over', async () => {
    const u = await newUser();
    const r = await upload(u);
    files.set(r.key, 500);
    await db('emergency_recordings').where({ id: r.id }).update({ retention_expiry: new Date(Date.now() - 1000) });
    await deleteExpiredRecordings();
    expect(files.size).toBe(1);
    await db('sos_events').where({ id: r.sosId }).update({ state: 'RESOLVED' });
    await deleteExpiredRecordings();
    expect(files.size).toBe(0);
  });

  it('says so when storage is not set up', async () => {
    const u = await newUser();
    const sos = await startSos(u);
    const { recordingId } = (await call(u, 'post', '/recordings', { sosEventId: sos.id, mediaType: 'AUDIO_ONLY' })).body;
    setStorage(null);
    expect((await call(u, 'post', `/recordings/${recordingId}/upload`, { chunkIndex: 0, sizeBytes: 5 })).body.error)
      .toBe('Recording storage is not set up on the server');
  });
});
