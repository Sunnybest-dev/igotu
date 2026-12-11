const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer().once('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

/** Runs the tests against a real, throwaway PostgreSQL. Set TEST_DATABASE_URL to use your own empty database. */
module.exports = async () => {
  if (process.env.TEST_DATABASE_URL) return;
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const port = await freePort();
  const pg = new EmbeddedPostgres({
    databaseDir: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'igotu-test-')), 'db'),
    user: 'postgres', password: 'postgres', port, persistent: false, onLog() {}, onError() {},
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('igotu_test');
  globalThis.__IGOTU_PG__ = pg;
  process.env.TEST_DATABASE_URL = `postgresql://postgres:postgres@127.0.0.1:${port}/igotu_test`;
};
