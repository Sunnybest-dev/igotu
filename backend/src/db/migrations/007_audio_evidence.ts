import { Knex } from 'knex';

/** Audio evidence: a fingerprint of each piece, taken on the phone, so later changes can be detected. */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('recording_chunks', t => {
    t.string('sha256', 64).nullable();
    t.timestamp('recorded_at').nullable();
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('recording_chunks', t => { t.dropColumns('sha256', 'recorded_at'); });
}
