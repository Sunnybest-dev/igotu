import { Response, Router } from 'express';
import { z } from 'zod';
import db from '../db';
import { latitude, longitude } from '../lib/fields';
import { idParam, parse, route, uuid } from '../lib/http';
import { kickOutbox } from '../jobs/outbox';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { limits } from '../middleware/rateLimit';
import {
  activateSos, createShareLink, deliveries, endAllActive, endSos, ownEvent, Position, presentEvent, responses, updatePositions,
} from '../services/sos';

const router = Router();
router.use(requireAuth, limits.sos());

const positionFields = {
  accuracyMeters: z.number().min(0).max(1_000_000).nullish(),
  batteryPercent: z.number().int().min(0).max(100).nullish(),
};
const activateSchema = z.object({
  sosEventId: uuid,
  triggerMethod: z.string().trim().min(1).max(30).default('UNKNOWN'),
  voiceConfidence: z.number().min(0).max(1).nullish(),
  triggeredAt: z.iso.datetime({ offset: true }).optional(),
  latitude: latitude.nullish(),
  longitude: longitude.nullish(),
  silent: z.boolean().optional(),
  test: z.boolean().optional(),
  ...positionFields,
});
const positionSchema = z.object({
  latitude, longitude, ...positionFields, recordedAt: z.iso.datetime({ offset: true }).optional(),
});
const positionsSchema = z.object({ points: z.array(positionSchema).min(1).max(100) });
const secretSchema = z.object({ pin: z.string().max(8).optional(), password: z.string().max(200).optional() })
  .refine(v => v.pin !== undefined || v.password !== undefined, 'pin or password required');

/** A phone can report an SOS late after being offline, but not from the future or far past. */
function pastTime(value?: string): Date | undefined {
  if (!value) return undefined;
  const time = new Date(value).getTime();
  return new Date(Math.max(Math.min(time, Date.now()), Date.now() - 7 * 86400_000));
}

const toPosition = (p: z.infer<typeof positionSchema>): Position => ({ ...p, recordedAt: pastTime(p.recordedAt) });

/** Start an SOS. Safe to repeat with the same sosEventId until it succeeds. */
export const activate = route(async (req: AuthRequest, res: Response) => {
  const body = parse(activateSchema, req.body);
  const hasPosition = body.latitude != null && body.longitude != null;
  const { created, shareUrl } = await activateSos(req.userId!, {
    sosEventId: body.sosEventId, triggerMethod: body.triggerMethod, voiceConfidence: body.voiceConfidence,
    triggeredAt: pastTime(body.triggeredAt), silent: body.silent, test: body.test,
    position: hasPosition ? {
      latitude: body.latitude!, longitude: body.longitude!,
      accuracyMeters: body.accuracyMeters, batteryPercent: body.batteryPercent,
    } : undefined,
  });
  void kickOutbox();
  const all = await deliveries(req.userId!, body.sosEventId);
  res.status(created ? 201 : 200).json({
    sosEventId: body.sosEventId, shareUrl, deliveries: all,
    alertsInProgress: all.filter(d => d.kind === 'ALERT' && d.status !== 'FAILED').length,
  });
});

router.post('/', activate);

const secretLimit = limits.secrets();

/**
 * End every SOS that is still running. Needed after the duress PIN, when the phone shows
 * none. The answer never says whether there was one, as someone may be watching.
 */
router.post('/end-active', secretLimit, route(async (req: AuthRequest, res) => {
  await endAllActive(req.userId!, parse(secretSchema, req.body));
  void kickOutbox();
  res.status(204).send();
}));

router.get('/:id', route(async (req: AuthRequest, res) => {
  const event = await ownEvent(db, req.userId!, idParam(req));
  res.json({
    ...presentEvent(event), deliveries: await deliveries(req.userId!, event.id), responses: await responses(event, true),
  });
}));

router.post('/:id/location', route(async (req: AuthRequest, res) => {
  await updatePositions(req.userId!, idParam(req), [toPosition(parse(positionSchema, req.body))]);
  res.status(204).send();
}));

/** Positions saved while the phone was offline. Safe to repeat. */
router.post('/:id/locations', route(async (req: AuthRequest, res) => {
  await updatePositions(req.userId!, idParam(req), parse(positionsSchema, req.body).points.map(toPosition));
  res.status(204).send();
}));

router.post('/:id/share-link', route(async (req: AuthRequest, res) => {
  const event = await ownEvent(db, req.userId!, idParam(req));
  res.status(201).json({ shareUrl: await createShareLink(db, req.userId!, event.id) });
}));

/** Turn off every tracking link for this SOS. */
router.delete('/:id/share-links', route(async (req: AuthRequest, res) => {
  const event = await ownEvent(db, req.userId!, idParam(req));
  await db('emergency_share_links').where({ sos_event_id: event.id, user_id: req.userId }).delete();
  res.status(204).send();
}));

const end = (state: 'CANCELLED' | 'RESOLVED') => route(async (req: AuthRequest, res: Response) => {
  const event = await endSos(req.userId!, idParam(req), state, parse(secretSchema, req.body));
  void kickOutbox();
  res.json({
    ...presentEvent(event),
    // The app goes on sending the position, without showing it, when the SOS is not really over.
    keepUpdating: event.state === 'ACTIVE',
  });
});
router.post('/:id/cancel', secretLimit, end('CANCELLED'));
router.post('/:id/resolve', secretLimit, end('RESOLVED'));

export default router;
