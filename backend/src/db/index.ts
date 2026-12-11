import Knex from 'knex';
import { config } from '../config';

const db = Knex({
  client: 'pg',
  connection: config.databaseUrl,
  pool: { min: 0, max: 10 },
});

export default db;
