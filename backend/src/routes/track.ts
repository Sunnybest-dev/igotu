import { Request, Response, Router } from 'express';
import db from '../db';
import { HttpError, route } from '../lib/http';
import { hashToken } from '../lib/tokens';
import { limits } from '../middleware/rateLimit';

/*
 * The page emergency contacts open from their alert. No login: the unguessable
 * link is the key, so it expires, can be revoked, and hides the location once
 * the SOS has ended.
 */
const router = Router();
router.use(limits.trackPerIp());

async function find(token: string) {
  const row = await db('emergency_share_links as l')
    .join('sos_events as e', 'e.id', 'l.sos_event_id')
    .join('users as u', 'u.id', 'e.user_id')
    .where('l.token_hash', hashToken(token)).where('l.expires_at', '>', new Date())
    .select('e.*', 'u.full_name').first();
  if (!row) throw new HttpError(404, 'This link is not valid or has expired');
  const active = row.state === 'ACTIVE';
  return {
    name: row.full_name as string, state: row.state as string, triggeredAt: row.triggered_at as Date,
    location: active && row.latitude !== null ? {
      latitude: Number(row.latitude), longitude: Number(row.longitude), accuracyMeters: row.accuracy_meters as number | null,
      batteryPercent: row.battery_percent as number | null, updatedAt: row.location_at as Date,
    } : null,
  };
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const when = (d: Date) => new Date(d).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

function page(title: string, body: string, refresh: boolean) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
${refresh ? '<meta http-equiv="refresh" content="20">' : ''}<title>${escapeHtml(title)}</title>
<style>body{font:18px/1.5 system-ui,sans-serif;max-width:32rem;margin:0 auto;padding:1.5rem;color:#1a1a1a;background:#fff}
h1{font-size:1.6rem;line-height:1.25}.active{color:#b00020}
a.button{display:block;text-align:center;background:#b00020;color:#fff;padding:.9rem;border-radius:.5rem;text-decoration:none;font-weight:600}
small{color:#555}</style></head><body>${body}</body></html>`;
}

function noStore(res: Response) {
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
}

router.get('/:token.json', route(async (req: Request, res) => {
  noStore(res);
  res.json(await find(req.params.token));
}));

router.get('/:token', route(async (req: Request, res) => {
  noStore(res);
  let sos;
  try {
    sos = await find(req.params.token);
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    return res.status(err.status).send(page('IGOT-U', `<h1>${escapeHtml(err.message)}</h1>
      <p>If you are worried about someone, call them or your local emergency number.</p>`, false));
  }
  const name = escapeHtml(sos.name);
  if (sos.state !== 'ACTIVE') {
    return res.send(page('SOS ended', `<h1>This SOS has ended</h1>
      <p>${name} ended the SOS they started at ${when(sos.triggeredAt)}. If you are still worried, call them.</p>`, false));
  }
  const l = sos.location;
  const place = l
    ? `<p><a class="button" rel="noreferrer" href="https://maps.google.com/?q=${l.latitude},${l.longitude}">Open location on map</a></p>
       <p>Last update: <strong>${when(l.updatedAt)}</strong>${l.accuracyMeters != null ? `<br>Accurate to about ${Math.round(l.accuracyMeters)} m` : ''}${l.batteryPercent != null ? `<br>Phone battery: ${l.batteryPercent}%` : ''}</p>`
    : '<p><strong>No location has been received yet.</strong></p>';
  res.send(page(`SOS: ${sos.name}`, `<h1 class="active">${name} needs help</h1>
    <p>SOS started at ${when(sos.triggeredAt)}.</p>${place}
    <p>Try to call them. If you think they are in danger, call your local emergency number.</p>
    <small>This page refreshes every 20 seconds.</small>`, true));
}));

export default router;
