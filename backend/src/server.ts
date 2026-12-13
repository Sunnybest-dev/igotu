import 'dotenv/config';
import { config } from './config';
import db from './db';
import app from './index';
import { kickOutbox } from './jobs/outbox';
import { deleteExpiredRecordings } from './services/recordings';
import { deleteOldLocations, repeatUnanswered, reportSilence } from './services/sos';
import { alertLateTimers } from './services/timers';

// Last line of defence: one unexpected failure must not stop SOS alerts for everyone.
process.on('unhandledRejection', (err: any) => {
  console.error('Unhandled rejection', { code: err?.code, name: err?.name, stack: err?.stack });
});

const server = app.listen(config.port, () => {
  console.log(`IGot-U backend running on port ${config.port}`);
  if (config.sms.provider === 'none') console.warn('SMS_PROVIDER is not set: SOS texts will NOT be sent.');
});

const logFailure = (what: string) => (err: any) => console.error(`${what} failed`, { code: err?.code, name: err?.name });
const cleanUp = () => Promise.all([
  deleteExpiredRecordings().catch(logFailure('Recording clean-up')),
  deleteOldLocations().catch(logFailure('Location clean-up')),
]);

/** Follow up on running SOS alerts. Skipped while the previous pass is still busy. */
let watching = false;
async function watch() {
  if (watching) return;
  watching = true;
  await alertLateTimers().catch(logFailure('Alerting for late timers'));
  await repeatUnanswered().catch(logFailure('Repeating alerts'));
  await reportSilence().catch(logFailure('Reporting quiet phones'));
  watching = false;
}
const timers = [setInterval(kickOutbox, 5_000), setInterval(watch, 10_000), setInterval(cleanUp, 3600_000)];
void kickOutbox();
void cleanUp();

// Let requests in progress finish when the host restarts the app. Unsent alerts stay queued.
process.on('SIGTERM', () => {
  timers.forEach(clearInterval);
  server.close(() => { void kickOutbox().then(() => db.destroy()).finally(() => process.exit(0)); });
  setTimeout(() => process.exit(0), 20_000).unref();
});
