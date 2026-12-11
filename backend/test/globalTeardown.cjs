const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

module.exports = async () => {
  const pg = globalThis.__IGOTU_PG__;
  if (!pg) return;
  const dir = pg.options.databaseDir;
  if (process.platform === 'win32') {
    // pg.stop() force-kills on Windows, which leaves a child process behind and hangs the test run.
    const bin = path.join(__dirname, '../node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe');
    const exited = new Promise(resolve => pg.process.once('exit', resolve));
    execFileSync(bin, ['stop', '-D', dir, '-m', 'fast', '-w'], { stdio: 'ignore' });
    await exited;
    pg.process = undefined;
  } else {
    await pg.stop();
  }
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
};
