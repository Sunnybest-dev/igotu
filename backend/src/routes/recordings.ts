import { Router } from 'express';
import { z } from 'zod';
import db from '../db';
import { HttpError, idParam, parse, route, uuid } from '../lib/http';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { limits } from '../middleware/rateLimit';
import { deleteRecording } from '../services/recordings';
import { ownEvent } from '../services/sos';
import { getStorage } from '../services/storage';

/*
 * Upload: 1. POST /            create the record
 *         2. POST /:id/upload  once per piece; PUT the bytes to the returned uploadUrl
 *         3. POST /:id/complete  the server checks that every piece really arrived
 */
const router = Router();
router.use(requireAuth, limits.recordings());

const MAX_CHUNKS = 2000;
const MAX_CHUNK_BYTES = 50 * 1024 ** 2;
const MAX_USER_BYTES = 5 * 1024 ** 3;

const present = (r: any) => ({
  recordingId: r.id, sosEventId: r.sos_event_id, userId: r.user_id, mediaType: r.media_type,
  createdAt: r.created_at, startedAt: r.started_at, endedAt: r.ended_at, durationSeconds: r.duration_seconds,
  fileSizeBytes: r.file_size_bytes === null ? null : Number(r.file_size_bytes),
  uploadStatus: r.upload_status, encryptionStatus: r.encryption_status, retentionExpiry: r.retention_expiry,
});

async function ownRecording(req: AuthRequest) {
  const recording = await db('emergency_recordings').where({ id: idParam(req), user_id: req.userId }).first();
  if (!recording) throw new HttpError(404, 'Not found');
  return recording;
}

/** The owner's recordings, newest first. */
router.get('/', route(async (req: AuthRequest, res) => {
  const rows = await db('emergency_recordings as r').where({ 'r.user_id': req.userId }).orderBy('r.created_at', 'desc').limit(200)
    .select('r.*', db('recording_chunks as c').whereRaw('c.recording_id = r.id').where({ 'c.upload_status': 'COMPLETE' })
      .count().as('pieces'));
  res.json(rows.map(r => ({ ...present(r), pieces: Number(r.pieces) })));
}));

router.post('/', route(async (req: AuthRequest, res) => {
  const body = parse(z.object({
    sosEventId: uuid,
    mediaType: z.enum(['VIDEO_AUDIO', 'AUDIO_ONLY', 'VIDEO_ONLY', 'EVIDENCE_BURST']),
    retentionDays: z.number().int().min(1).max(365).default(30),
    // True when the phone encrypts the pieces before uploading them.
    clientEncrypted: z.boolean().default(false),
  }), req.body);
  await ownEvent(db, req.userId!, body.sosEventId);
  const [recording] = await db('emergency_recordings').insert({
    sos_event_id: body.sosEventId, user_id: req.userId, media_type: body.mediaType,
    started_at: new Date(), encryption_status: body.clientEncrypted,
    retention_expiry: new Date(Date.now() + body.retentionDays * 86400_000),
  }).returning('*');
  res.status(201).json(present(recording));
}));

router.post('/:id/upload', route(async (req: AuthRequest, res) => {
  const { chunkIndex, sizeBytes, sha256, recordedAt } = parse(z.object({
    chunkIndex: z.number().int().min(0).max(MAX_CHUNKS - 1),
    sizeBytes: z.number().int().min(1).max(MAX_CHUNK_BYTES),
    // Taken on the phone before upload: shows later whether the stored piece is still the one recorded.
    sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    recordedAt: z.iso.datetime({ offset: true }).transform(v => new Date(v)).optional(),
  }), req.body);
  const recording = await ownRecording(req);
  if (recording.upload_status === 'COMPLETE') throw new HttpError(409, 'This recording is already complete');

  const [{ used }] = await db('recording_chunks as c').join('emergency_recordings as r', 'r.id', 'c.recording_id')
    .where('r.user_id', req.userId).sum('c.size_bytes as used');
  if (Number(used ?? 0) + sizeBytes > MAX_USER_BYTES) throw new HttpError(413, 'Recording storage is full');

  const key = `recordings/${recording.user_id}/${recording.id}/${chunkIndex}`;
  const uploadUrl = await getStorage().uploadUrl(key);
  await db('recording_chunks').insert({
    recording_id: recording.id, chunk_index: chunkIndex, size_bytes: sizeBytes, storage_key: key, upload_status: 'PENDING',
    sha256: sha256 ?? null, recorded_at: recordedAt ?? null,
  }).onConflict(['recording_id', 'chunk_index'])
    .merge({ size_bytes: sizeBytes, storage_key: key, upload_status: 'PENDING', sha256: sha256 ?? null, recorded_at: recordedAt ?? null });
  await db('emergency_recordings').where({ id: recording.id }).update({ upload_status: 'UPLOADING' });
  res.json({ chunkIndex, status: 'PENDING', uploadUrl });
}));

router.post('/:id/complete', route(async (req: AuthRequest, res) => {
  const { durationSeconds } = parse(z.object({ durationSeconds: z.number().int().min(0).max(7 * 86400).optional() }), req.body ?? {});
  const recording = await ownRecording(req);
  if (recording.upload_status === 'COMPLETE') return res.json(present(recording));
  const chunks = await db('recording_chunks').where({ recording_id: recording.id }).orderBy('chunk_index');
  if (chunks.length === 0) throw new HttpError(409, 'Nothing has been uploaded');

  const storage = getStorage();
  const missing = new Set<number>();
  for (let i = 0; i < chunks.length; i += 20) {
    await Promise.all(chunks.slice(i, i + 20).map(async c => {
      const arrived = c.upload_status === 'COMPLETE' || await storage.size(c.storage_key) === Number(c.size_bytes);
      if (!arrived) missing.add(c.chunk_index);
      else await db('recording_chunks').where({ id: c.id }).update({ upload_status: 'COMPLETE', uploaded_at: new Date() });
    }));
  }
  const have = new Set(chunks.map(c => c.chunk_index));
  for (let i = 0; i <= chunks[chunks.length - 1].chunk_index; i++) if (!have.has(i)) missing.add(i);
  if (missing.size > 0) {
    return res.status(409).json({ error: 'Some pieces are missing', missingChunks: [...missing].sort((a, b) => a - b) });
  }

  const [updated] = await db('emergency_recordings').where({ id: recording.id }).update({
    ended_at: new Date(), upload_status: 'COMPLETE', duration_seconds: durationSeconds ?? null,
    file_size_bytes: chunks.reduce((sum, c) => sum + Number(c.size_bytes), 0),
    storage_location: `recordings/${recording.user_id}/${recording.id}/`,
  }).returning('*');
  res.json(present(updated));
}));

/** For the owner, or someone the owner has given access that is still valid. */
router.get('/:id', route(async (req: AuthRequest, res) => {
  const id = idParam(req);
  const recording = await db('emergency_recordings').where({ id }).first();
  const allowed = recording && (recording.user_id === req.userId || await db('recording_access_grants')
    .where({ recording_id: id, granted_to_user_id: req.userId, revoked: false })
    .where('expires_at', '>', new Date()).first());
  if (!allowed) throw new HttpError(404, 'Not found');

  await db('recording_access_logs').insert({ recording_id: id, accessed_by_user_id: req.userId, access_method: 'api' });
  const chunks = await db('recording_chunks').where({ recording_id: id, upload_status: 'COMPLETE' }).orderBy('chunk_index');
  res.json({
    ...present(recording),
    chunks: chunks.length === 0 ? [] : await Promise.all(chunks.map(async c => ({
      chunkIndex: c.chunk_index, sizeBytes: Number(c.size_bytes), sha256: c.sha256, recordedAt: c.recorded_at,
      url: await getStorage().downloadUrl(c.storage_key),
    }))),
  });
}));

router.delete('/:id', route(async (req: AuthRequest, res) => {
  await deleteRecording((await ownRecording(req)).id);
  res.status(204).send();
}));

export default router;
