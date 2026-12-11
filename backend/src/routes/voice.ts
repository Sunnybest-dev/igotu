import { Router } from 'express';
import { z } from 'zod';
import db from '../db';
import { parse, route } from '../lib/http';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { limits } from '../middleware/rateLimit';

const router = Router();
router.use(requireAuth, limits.user());

const settingsSchema = z.object({
  enabled: z.boolean(),
  triggerPhrase: z.string().trim().min(3).max(60),
  sensitivity: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  activationMode: z.enum(['IMMEDIATE', 'COUNTDOWN']),
  countdownSeconds: z.number().int().min(1).max(60),
  cooldownSeconds: z.number().int().min(0).max(3600),
}).partial();
const confidence = z.number().min(0).max(1);

const present = (s: any) => ({
  enabled: s.enabled, triggerPhrase: s.trigger_phrase, sensitivity: s.sensitivity,
  activationMode: s.activation_mode, countdownSeconds: s.countdown_seconds, cooldownSeconds: s.cooldown_seconds,
});

router.post('/enrollment', route(async (req: AuthRequest, res) => {
  const { sampleCount } = parse(z.object({ sampleCount: z.number().int().min(1).max(100) }), req.body);
  await db('voice_profiles')
    .insert({ user_id: req.userId, enrolled: true, sample_count: sampleCount })
    .onConflict('user_id')
    .merge({ enrolled: true, sample_count: sampleCount, updated_at: db.fn.now() });
  res.json({ enrolled: true });
}));

router.get('/settings', route(async (req: AuthRequest, res) => {
  const settings = await db('voice_trigger_settings').where({ user_id: req.userId }).first();
  res.json(settings ? present(settings) : {});
}));

router.patch('/settings', route(async (req: AuthRequest, res) => {
  const body = parse(settingsSchema, req.body);
  const update = Object.fromEntries(Object.entries({
    enabled: body.enabled, trigger_phrase: body.triggerPhrase, sensitivity: body.sensitivity,
    activation_mode: body.activationMode, countdown_seconds: body.countdownSeconds,
    cooldown_seconds: body.cooldownSeconds,
  }).filter(([, v]) => v !== undefined));
  const [settings] = await db('voice_trigger_settings')
    .insert({ user_id: req.userId, ...update })
    .onConflict('user_id').merge({ ...update, updated_at: db.fn.now() }).returning('*');
  res.json(present(settings));
}));

router.post('/trigger/test', route(async (req: AuthRequest, res) => {
  const body = parse(z.object({
    phraseConfidence: confidence.default(0), voiceMatchConfidence: confidence.nullish(),
  }), req.body);
  await db('voice_trigger_events').insert({
    user_id: req.userId,
    phrase_confidence: body.phraseConfidence,
    voice_match_confidence: body.voiceMatchConfidence ?? null,
    triggered_sos: false,
  });
  res.json({ tested: true });
}));

export default router;
