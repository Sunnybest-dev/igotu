import { Knex } from 'knex';

/** "I'll be home by 10pm": the server alerts the contacts if the user does not check in. */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('safety_timers', t => {
    t.uuid('id').primary(); // made by the phone, so sending it again is safe
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE').index();
    t.string('label').nullable();
    t.timestamp('due_at').notNullable();
    t.string('state').notNullable().defaultTo('ACTIVE'); // ACTIVE, DONE or ALERTED
    // Set when it was "finished" with the duress PIN: shown as DONE, but the contacts were alerted.
    t.boolean('duress').notNullable().defaultTo(false);
    t.double('latitude').nullable();
    t.double('longitude').nullable();
    t.timestamp('location_at').nullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.timestamp('ended_at').nullable();
    t.index(['state', 'due_at']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('safety_timers');
}
