import { Router } from 'express';
import { z } from 'zod';
import db from '../db';
import { idParam, parse, route, uuid } from '../lib/http';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { limits } from '../middleware/rateLimit';
import { createShareLink, deliveries, ownEvent } from '../services/sos';
import { createInvitation } from './connections';
import { activate } from './sos';

const router = Router();
router.use(requireAuth);

// Older paths used by the Kotlin app. New clients should use /v1/sos.
router.post('/sos-notify', limits.sos(), activate);

router.use(limits.user());

router.post('/share-link', route(async (req: AuthRequest, res) => {
  const { sosEventId } = parse(z.object({ sosEventId: uuid }), req.body);
  await ownEvent(db, req.userId!, sosEventId);
  res.json({ shareUrl: await createShareLink(db, req.userId!, sosEventId) });
}));

router.get('/emergency/:id/delivery-status', route(async (req: AuthRequest, res) => {
  res.json(await deliveries(req.userId!, idParam(req)));
}));

router.post('/whatsapp/invite', limits.invitations(), route(async (req: AuthRequest, res) => {
  const invitation = await createInvitation(req.userId!);
  res.json({ ...invitation, whatsAppText: `Connect with me on IGOT-U for emergency safety alerts.\n\n${invitation.shareUrl}` });
}));

export default router;
