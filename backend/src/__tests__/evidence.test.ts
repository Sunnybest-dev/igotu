import crypto from 'crypto';
import db from '../db';
import { setStorage } from '../services/storage';
import { call, freshSms, migrate, newUser, startSos } from './helpers';

const files = new Map<string, number>();
beforeAll(async () => { await migrate(); });
beforeEach(async () => {
  await freshSms();
  files.clear();
  setStorage({
    uploadUrl: async k => `https://files.test/put/${k}`,
    downloadUrl: async k => `https://files.test/get/${k}`,
    size: async k => files.get(k) ?? null,
    remove: async keys => { keys.forEach(k => files.delete(k)); },
  });
});
afterAll(async () => { setStorage(null); await db.destroy(); });

it('keeps the fingerprint and time of each audio piece, and lists the owner\'s recordings', async () => {
  const u = await newUser();
  const sos = await startSos(u);
  const { recordingId: id } = (await call(u, 'post', '/recordings', { sosEventId: sos.id, mediaType: 'AUDIO_ONLY' })).body;
  const sha256 = crypto.createHash('sha256').update('piece').digest('hex');
  const recordedAt = new Date().toISOString();
  for (const chunkIndex of [0, 1]) {
    const res = await call(u, 'post', `/recordings/${id}/upload`, { chunkIndex, sizeBytes: 400, sha256, recordedAt });
    files.set(new URL(res.body.uploadUrl).pathname.replace('/put/', ''), 400);
  }
  expect((await call(u, 'post', `/recordings/${id}/upload`, { chunkIndex: 2, sizeBytes: 1, sha256: 'not-a-hash' })).status).toBe(400);
  expect((await call(u, 'post', `/recordings/${id}/complete`, { durationSeconds: 20 })).body)
    .toMatchObject({ uploadStatus: 'COMPLETE', durationSeconds: 20, fileSizeBytes: 800 });

  const one = (await call(u, 'get', `/recordings/${id}`)).body;
  expect(one.chunks.map((c: any) => [c.chunkIndex, c.sha256, new Date(c.recordedAt).toISOString()]))
    .toEqual([[0, sha256, recordedAt], [1, sha256, recordedAt]]);
  const list = (await call(u, 'get', '/recordings')).body;
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ recordingId: id, mediaType: 'AUDIO_ONLY', pieces: 2 });
  expect((await call(await newUser(), 'get', '/recordings')).body).toEqual([]);
});
