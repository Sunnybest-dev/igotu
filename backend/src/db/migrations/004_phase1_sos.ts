import { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('users', t => { t.string('duress_pin_hash').nullable(); });

  await knex.schema.alterTable('sos_events', t => {
    t.boolean('silent').notNullable().defaultTo(false);
    t.boolean('is_test').notNullable().defaultTo(false);
    // Set when the SOS was "ended" with the duress PIN: the phone is told it is over, the contacts are not.
    t.timestamp('duress_at').nullable();
    t.string('duress_state').nullable();
    t.integer('repeats').notNullable().defaultTo(0);
    t.timestamp('repeat_at').nullable().index(); // when to alert again if nobody has answered
    t.timestamp('heard_at').nullable(); // last time the phone sent a position
    t.timestamp('silence_alerted_at').nullable();
  });

  // Each contact gets their own link, so an answer can be shown with their name.
  await knex.schema.alterTable('emergency_share_links', t => {
    t.uuid('contact_id').nullable();
    t.string('contact_name').nullable();
  });

  await knex.schema.createTable('sos_responses', t => {
    t.uuid('sos_event_id').notNullable().references('id').inTable('sos_events').onDelete('CASCADE');
    t.uuid('contact_id').notNullable();
    t.string('contact_name').notNullable();
    t.string('answer').notNullable(); // COMING, CANNOT, CALLED_SERVICES or, for a practice, RECEIVED
    t.timestamp('answered_at').notNullable().defaultTo(knex.fn.now());
    t.primary(['sos_event_id', 'contact_id']);
  });

  await knex.schema.createTable('location_points', t => {
    t.bigIncrements('id');
    t.uuid('sos_event_id').notNullable().references('id').inTable('sos_events').onDelete('CASCADE');
    t.double('latitude').notNullable();
    t.double('longitude').notNullable();
    t.float('accuracy_meters').nullable();
    t.integer('battery_percent').nullable();
    t.timestamp('recorded_at').notNullable();
    t.timestamp('received_at').notNullable().defaultTo(knex.fn.now()).index();
    t.unique(['sos_event_id', 'recorded_at']); // a phone may send the same points again
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('location_points');
  await knex.schema.dropTable('sos_responses');
  await knex.schema.alterTable('emergency_share_links', t => { t.dropColumns('contact_id', 'contact_name'); });
  await knex.schema.alterTable('sos_events', t => {
    t.dropColumns('silent', 'is_test', 'duress_at', 'duress_state', 'repeats', 'repeat_at', 'heard_at', 'silence_alerted_at');
  });
  await knex.schema.alterTable('users', t => { t.dropColumn('duress_pin_hash'); });
}
