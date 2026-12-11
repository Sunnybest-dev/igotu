import { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // ── Sessions ───────────────────────────────────────────────────────────────
  await knex.schema.createTable('sessions', t => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE').index();
    t.string('token_hash', 64).notNullable().unique();
    t.string('device_name').nullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.timestamp('last_used_at').notNullable().defaultTo(knex.fn.now());
    t.timestamp('expires_at').notNullable();
  });
  await knex.schema.alterTable('users', t => { t.string('safety_pin_hash').nullable(); });

  // ── Missing unique keys: the upserts that rely on them always failed ────────
  await knex.raw(`DELETE FROM voice_profiles a USING voice_profiles b
                  WHERE a.user_id = b.user_id AND a.ctid < b.ctid`);
  await knex.schema.alterTable('voice_profiles', t => { t.unique(['user_id']); });
  await knex.raw(`DELETE FROM recording_chunks a USING recording_chunks b
                  WHERE a.recording_id = b.recording_id AND a.chunk_index = b.chunk_index AND a.ctid < b.ctid`);
  await knex.schema.alterTable('recording_chunks', t => {
    t.string('storage_key').nullable();
    t.unique(['recording_id', 'chunk_index']);
  });
  await knex.schema.alterTable('emergency_recordings', t => {
    t.index(['user_id']);
    t.index(['retention_expiry']);
  });

  // The server used to claim that recordings were uploaded and encrypted. No media was ever stored.
  await knex('emergency_recordings').whereNull('storage_location')
    .update({ encryption_status: false, upload_status: 'FAILED' });
  await knex('recording_chunks').update({ upload_status: 'FAILED' });

  // Access logs must outlive the recording; the old key blocked deleting anything that had been viewed.
  await knex.schema.alterTable('recording_access_logs', t => { t.dropForeign(['recording_id']); });

  // ── Connections: each side controls what it shares, so each row needs permissions ──
  await knex.raw(`INSERT INTO connection_permissions (connection_id)
                  SELECT c.id FROM igotu_connections c
                  LEFT JOIN connection_permissions p ON p.connection_id = c.id
                  WHERE p.id IS NULL`);

  // ── Keep only hashes of link tokens ─────────────────────────────────────────
  for (const [table, column] of [['emergency_share_links', 'token'], ['connection_requests', 'invitation_token']]) {
    await knex.raw(`UPDATE ?? SET ?? = encode(sha256(convert_to(??, 'UTF8')), 'hex')`, [table, column, column]);
    await knex.schema.alterTable(table, t => { t.renameColumn(column, 'token_hash'); });
  }
  await knex.raw('ALTER TABLE connection_requests ALTER COLUMN token_hash DROP NOT NULL');

  // ── SOS events: latest known position ──────────────────────────────────────
  await knex.schema.alterTable('sos_events', t => {
    t.float('accuracy_meters').nullable();
    t.integer('battery_percent').nullable();
    t.timestamp('location_at').nullable();
    t.index(['user_id', 'created_at']);
  });

  // ── Delivery attempts become a real send queue ─────────────────────────────
  // Earlier rows said SENT although nothing was ever sent.
  await knex('emergency_delivery_attempts').update({
    status: 'FAILED', sent_at: null, error: 'Never sent: recorded before sending was implemented',
  });
  await knex.schema.alterTable('emergency_delivery_attempts', t => {
    t.uuid('user_id').nullable().references('id').inTable('users').onDelete('CASCADE');
    t.uuid('contact_id').nullable();
    t.string('contact_name').nullable();
    t.string('kind').notNullable().defaultTo('ALERT'); // ALERT or ALL_CLEAR
    t.text('body').nullable(); // cleared once sent
    t.integer('attempts').notNullable().defaultTo(0);
    t.timestamp('accepted_at').nullable(); // the provider took the message
    t.timestamp('next_attempt_at').nullable().index(); // null = nothing left to do
    t.index(['sos_event_id']);
    t.index(['user_id', 'created_at']);
  });
}

export async function down(knex: Knex): Promise<void> {
  // Hashed tokens cannot be turned back, so links issued before this point stop working.
  await knex.schema.alterTable('emergency_delivery_attempts', t => {
    t.dropIndex(['user_id', 'created_at']);
    t.dropIndex(['sos_event_id']);
    t.dropColumns('user_id', 'contact_id', 'contact_name', 'kind', 'body', 'attempts', 'accepted_at', 'next_attempt_at');
  });
  await knex.schema.alterTable('sos_events', t => {
    t.dropIndex(['user_id', 'created_at']);
    t.dropColumns('accuracy_meters', 'battery_percent', 'location_at');
  });
  await knex('connection_requests').whereNull('token_hash').delete();
  await knex.raw('ALTER TABLE connection_requests ALTER COLUMN token_hash SET NOT NULL');
  await knex.schema.alterTable('connection_requests', t => { t.renameColumn('token_hash', 'invitation_token'); });
  await knex.schema.alterTable('emergency_share_links', t => { t.renameColumn('token_hash', 'token'); });
  await knex.raw(`DELETE FROM recording_access_logs l
                  WHERE NOT EXISTS (SELECT 1 FROM emergency_recordings r WHERE r.id = l.recording_id)`);
  await knex.schema.alterTable('recording_access_logs', t => {
    t.foreign('recording_id').references('id').inTable('emergency_recordings');
  });
  await knex.schema.alterTable('emergency_recordings', t => {
    t.dropIndex(['user_id']);
    t.dropIndex(['retention_expiry']);
  });
  await knex.schema.alterTable('recording_chunks', t => {
    t.dropUnique(['recording_id', 'chunk_index']);
    t.dropColumn('storage_key');
  });
  await knex.schema.alterTable('voice_profiles', t => { t.dropUnique(['user_id']); });
  await knex.schema.alterTable('users', t => { t.dropColumn('safety_pin_hash'); });
  await knex.schema.dropTable('sessions');
}
