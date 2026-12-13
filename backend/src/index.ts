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
import trackRouter from './routes/track';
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
