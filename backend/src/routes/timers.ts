import { Router } from 'express';
import { z } from 'zod';
import { kickOutbox } from '../jobs/outbox';
import { latitude, longitude, personName } from '../lib/fields';
import { HttpError, idParam, parse, route, uuid } from '../lib/http';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { limits } from '../middleware/rateLimit';
import { Position } from '../services/sos';
import { activeTimers, extendTimer, finishTimer, presentTimer, startTimer } from '../services/timers';

const router = Router();
router.use(requireAuth, limits.user());
const secretLimit = limits.secrets();

const MIN_MS = 5 * 60_000;
const MAX_MS = 24 * 3600_000;
/** Far enough ahead to be a plan, close enough that the alert still means something. */
const dueAt = z.iso.datetime({ offset: true }).transform(v => new Date(v)).refine(d => {
  const ahead = d.getTime() - Date.now();
  return ahead >= MIN_MS - 60_000 && ahead <= MAX_MS; // a minute of leeway for a slow phone clock
}, 'Choose a time between 5 minutes and 24 hours from now');
const position = z.object({ latitude, longitude }).optional();
const secret = { pin: z.string().max(8).optional(), password: z.string().max(200).optional() };
const needsSecret = (v: { pin?: string; password?: string }) => v.pin !== undefined || v.password !== undefined;
const toPosition = (p?: { latitude: number; longitude: number }): Position | undefined => p && { ...p, recordedAt: new Date() };

router.get('/', route(async (req: AuthRequest, res) => {
  res.json((await activeTimers(req.userId!)).map(presentTimer));
}));

router.post('/', route(async (req: AuthRequest, res) => {
  const body = parse(z.object({ id: uuid, dueAt, label: personName.nullish(), position }), req.body);
  const timer = await startTimer(req.userId!, { ...body, position: toPosition(body.position) });
  res.status(201).json(presentTimer(timer));
}));

router.post('/:id/extend', secretLimit, route(async (req: AuthRequest, res) => {
  const body = parse(z.object({ dueAt, position, ...secret }).refine(needsSecret, 'pin or password required'), req.body);
  const timer = await extendTimer(req.userId!, idParam(req), body.dueAt, body, toPosition(body.position));
  void kickOutbox();
  res.json(presentTimer(timer));
}));

router.post('/:id/finish', secretLimit, route(async (req: AuthRequest, res) => {
  const body = parse(z.object(secret).refine(needsSecret, 'pin or password required'), req.body);
  const timer = await finishTimer(req.userId!, idParam(req), body);
  if (!timer) throw new HttpError(404, 'Not found');
  void kickOutbox();
  res.json(presentTimer({ ...timer, state: 'DONE' }));
}));

export default router;
