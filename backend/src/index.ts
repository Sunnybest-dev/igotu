import express from 'express';
import helmet from 'helmet';
import { config } from './config';
import db from './db';
import { errorHandler, HttpError, route } from './lib/http';
import authRouter from './routes/auth';
import connectionsRouter from './routes/connections';
import emergencyContactsRouter from './routes/emergencyContacts';
import messagingRouter from './routes/messaging';
import privacyRouter from './routes/privacyLockdown';
import recordingsRouter from './routes/recordings';
import sosRouter from './routes/sos';
import timersRouter from './routes/timers';
import trackRouter, { escapeHtml, noStore, page } from './routes/track';
import voiceRouter from './routes/voice';

const app = express();

app.set('trust proxy', config.trustProxyHops);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      // With http, as on a developer's computer, this would break the answer buttons on the tracking page.
      upgradeInsecureRequests: config.publicBaseUrl.startsWith('https:') ? [] : null,
    },
  },
}));
app.use(express.json({ limit: '100kb' }));

app.get('/healthz', route(async (_req, res) => {
  await db.raw('select 1');
  res.json({ ok: true });
}));

app.use('/t', trackRouter);
/** Where an invitation link leads someone who may not have the app yet. Says nothing about who sent it. */
app.get('/join', (req, res) => {
  noStore(res);
  const code = typeof req.query.code === 'string' && /^[\w-]{20,100}$/.test(req.query.code) ? req.query.code : null;
  if (!code) return res.status(404).send(page('IGOT-U', '<h1>This invitation link is not complete</h1><p>Ask for a new one.</p>'));
  res.send(page('IGOT-U invitation', `<h1>You have been asked to join a Safety Circle</h1>
<p>Someone wants you to get an alert on your phone if they ever need help.</p>
<ol><li>Install IGOT-U and create an account.</li><li>Tap the button below, or open IGOT-U, choose <strong>I was invited</strong> and enter this code:</li></ol>
<p><code style="word-break:break-all">${escapeHtml(code)}</code></p>
<a class="button" href="igotu://join?code=${escapeHtml(code)}">Open in IGOT-U</a>
<p><small>The code works for 7 days and only once. You will see who sent it before you accept.</small></p>`));
});
app.use('/v1/sos', sosRouter);
app.use('/v1/auth', authRouter);
app.use('/v1/timers', timersRouter);
app.use('/v1/voice', voiceRouter);
app.use('/v1/recordings', recordingsRouter);
app.use('/v1/connections', connectionsRouter);
app.use('/v1/privacy-lockdown', privacyRouter);
app.use('/v1/messaging', messagingRouter);
app.use('/v1/emergency-contacts', emergencyContactsRouter);

app.use((_req, _res, next) => next(new HttpError(404, 'Not found')));
app.use(errorHandler);

export default app;
