/*
 * Runs the whole backend on this computer with one command: npm run dev:local
 * It has its own database in backend/.localdb, separate from the live one, and
 * prints texts to this window instead of sending them. Ctrl+C stops it.
 */
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const dataDir = path.join(root, '.localdb');
const DB_PORT = 54329;
const PORT = process.env.PORT || '3000';

/** This computer's address on the local network, so a phone on the same Wi-Fi can reach it. */
function lanAddress() {
  const all = Object.entries(os.networkInterfaces())
    .filter(([name]) => !/virtual|vethernet|vmware|wsl|docker|loopback/i.test(name))
    .flatMap(([, list]) => list).filter(a => a.family === 'IPv4' && !a.internal);
  const home = all.find(a => a.address.startsWith('192.168.')) ?? all[0];
  return home ? home.address : 'localhost';
}

async function main() {
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir, user: 'postgres', password: 'postgres', port: DB_PORT, persistent: true, onLog() {}, onError() {},
  });
  const isNew = !fs.existsSync(path.join(dataDir, 'PG_VERSION'));
  if (isNew) {
    console.log('Creating the local database. The first time can take a few minutes...');
    await pg.initialise();
  }
  await pg.start();
  if (isNew) await pg.createDatabase('igotu');

  const address = `http://${lanAddress()}:${PORT}`;
  const env = {
    ...process.env, PORT, NODE_ENV: 'development', SMS_PROVIDER: 'log', PUBLIC_BASE_URL: address,
    DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${DB_PORT}/igotu`,
  };
  const node = (args, run) => run(process.execPath, args, { cwd: root, env, stdio: 'inherit' });
  node(['node_modules/knex/bin/cli.js', 'migrate:latest'], execFileSync);

  console.log(`\nBackend address for the app: ${address}/v1\n`);
  const server = node(['node_modules/ts-node-dev/lib/bin.js', '--respawn', '--transpile-only', 'src/server.ts'], spawn);

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    server.kill();
    if (process.platform === 'win32') {
      const bin = path.join(root, 'node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe');
      execFileSync(bin, ['stop', '-D', dataDir, '-m', 'fast', '-w'], { stdio: 'ignore' });
      process.exit(0);
    }
    pg.stop().finally(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  server.on('exit', stop);
}

main().catch(err => { console.error('Could not start the local backend:', err?.message ?? err); process.exit(1); });
