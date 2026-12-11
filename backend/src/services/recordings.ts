import db from '../db';
import { getStorage } from './storage';

/** Delete the files first: if that fails, the record stays and deletion can be tried again. */
export async function deleteRecording(id: string) {
  const chunks = await db('recording_chunks').where({ recording_id: id }).whereNotNull('storage_key');
  if (chunks.length > 0) await getStorage().remove(chunks.map(c => c.storage_key));
  await db('emergency_recordings').where({ id }).delete();
}

/** Delete recordings whose retention period is over, except while their SOS is still active. */
export async function deleteExpiredRecordings() {
  const expired = await db('emergency_recordings as r')
    .where('r.retention_expiry', '<', new Date())
    .whereNotExists(db('sos_events as e').select(db.raw('1')).whereRaw('e.id = r.sos_event_id').where('e.state', 'ACTIVE'))
    .limit(100).select('r.id');
  for (const { id } of expired) {
    try {
      await deleteRecording(id);
    } catch (err: any) {
      console.error('Could not delete an expired recording', { id, name: err?.name });
    }
  }
}
