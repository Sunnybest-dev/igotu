import { Router } from 'express';
import { z } from 'zod';
import db from '../db';
import { parse, route } from '../lib/http';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { limits } from '../middleware/rateLimit';

const router = Router();
router.use(requireAuth, limits.user());

const settingsSchema = z.object({
  enabled: z.boolean().optional(),
  hideSensitiveNotifications: z.boolean().optional(),
  protectIgotuContent: z.boolean().optional(),
  activateWithSos: z.boolean().optional(),
  protectedApps: z.array(z.object({
    packageName: z.string().trim().min(1).max(200),
    displayName: z.string().trim().min(1).max(100),
  })).max(200).optional(),
});

async function load(userId: string) {
  const s = await db('privacy_lockdown_settings').where({ user_id: userId }).first();
  const apps = await db('protected_app_entries').where({ user_id: userId }).orderBy('display_name');
  return {
    enabled: s?.enabled ?? false,
    hideSensitiveNotifications: s?.hide_sensitive_notifications ?? true,
    protectIgotuContent: s?.protect_igotu_content ?? true,
    activateWithSos: s?.activate_with_sos ?? true,
    protectedApps: apps.map(a => ({ packageName: a.package_name, displayName: a.display_name })),
  };
}

async function setEnabled(userId: string, enabled: boolean) {
  await db('privacy_lockdown_settings').insert({ user_id: userId, enabled })
    .onConflict('user_id').merge({ enabled, updated_at: db.fn.now() });
}

router.get('/settings', route(async (req: AuthRequest, res) => { res.json(await load(req.userId!)); }));

router.patch('/settings', route(async (req: AuthRequest, res) => {
  const body = parse(settingsSchema, req.body);
  const update = Object.fromEntries(Object.entries({
    enabled: body.enabled, hide_sensitive_notifications: body.hideSensitiveNotifications,
    protect_igotu_content: body.protectIgotuContent, activate_with_sos: body.activateWithSos,
  }).filter(([, v]) => v !== undefined));

  await db.transaction(async trx => {
    await trx('privacy_lockdown_settings').insert({ user_id: req.userId, ...update })
      .onConflict('user_id').merge({ ...update, updated_at: trx.fn.now() });
    if (body.protectedApps) {
      await trx('protected_app_entries').where({ user_id: req.userId }).delete();
      if (body.protectedApps.length > 0) {
        await trx('protected_app_entries').insert(body.protectedApps.map(a => ({
          user_id: req.userId, package_name: a.packageName, display_name: a.displayName,
        }))).onConflict(['user_id', 'package_name']).ignore();
      }
    }
  });
  res.json(await load(req.userId!));
}));

router.post('/activate', route(async (req: AuthRequest, res) => {
  await setEnabled(req.userId!, true);
  res.json({ active: true });
}));

router.post('/deactivate', route(async (req: AuthRequest, res) => {
  await setEnabled(req.userId!, false);
  res.json({ active: false });
}));

export default router;
