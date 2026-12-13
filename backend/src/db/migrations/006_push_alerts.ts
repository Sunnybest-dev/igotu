import { Knex } from 'knex';

/** Push alerts to contacts who use the app, alongside the texts. */
export async function up(knex: Knex): Promise<void> {
  // Per signed-in phone: signing out stops its alerts.
  await knex.schema.alterTable('sessions', t => { t.string('push_token').nullable().index(); });
  // Set only when the contact accepts an invitation. Never matched by phone number,
  // which nobody has verified: that would let a stranger receive someone's SOS.
  await knex.schema.alterTable('emergency_contacts', t => {
    t.uuid('linked_user_id').nullable().references('id').inTable('users').onDelete('SET NULL');
  });
  await knex.schema.alterTable('connection_requests', t => {
    t.uuid('contact_id').nullable().references('id').inTable('emergency_contacts').onDelete('CASCADE');
  });
  await knex.schema.alterTable('emergency_delivery_attempts', t => {
    t.string('title').nullable();
    t.text('link').nullable();
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('emergency_delivery_attempts', t => { t.dropColumns('title', 'link'); });
  await knex.schema.alterTable('connection_requests', t => { t.dropColumn('contact_id'); });
  await knex.schema.alterTable('emergency_contacts', t => { t.dropColumn('linked_user_id'); });
  await knex.schema.alterTable('sessions', t => { t.dropColumn('push_token'); });
}
