import { Request, Response, Router, urlencoded } from 'express';
import { z } from 'zod';
import db from '../db';
import { HttpError, parse, route } from '../lib/http';
import { hashToken } from '../lib/tokens';
import { limits } from '../middleware/rateLimit';
import { Answer, answerSos, responses } from '../services/sos';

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
    .select('e.*', 'u.full_name', 'l.contact_id', 'l.contact_name').first();
  if (!row) throw new HttpError(404, 'This link is not valid or has expired');
  const active = row.state === 'ACTIVE';
  return {
    eventId: row.id as string,
    contact: row.contact_id ? { id: row.contact_id as string, name: row.contact_name as string } : null,
    test: row.is_test as boolean, underThreat: Boolean(active && row.duress_at),
    doNotCall: Boolean(active && (row.silent || row.duress_at)),
    responses: await responses(row),
    name: row.full_name as string, state: row.state as string, triggeredAt: row.triggered_at as Date,
    location: active && row.latitude !== null ? {
      latitude: Number(row.latitude), longitude: Number(row.longitude), accuracyMeters: row.accuracy_meters as number | null,
      batteryPercent: row.battery_percent as number | null, updatedAt: row.location_at as Date,
    } : null,
  };
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const when = (d: Date) => new Date(d).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

export function page(title: string, body: string, refresh = false) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
${refresh ? '<meta http-equiv="refresh" content="20">' : ''}<title>${escapeHtml(title)}</title>
<style>body{font:18px/1.5 system-ui,sans-serif;max-width:32rem;margin:0 auto;padding:1.5rem;color:#1a1a1a;background:#fff}
h1{font-size:1.6rem;line-height:1.25}.active{color:#b00020}
a.button{display:block;text-align:center;background:#b00020;color:#fff;padding:.9rem;border-radius:.5rem;text-decoration:none;font-weight:600}
button{display:block;width:100%;font:inherit;font-weight:600;padding:.9rem;margin:.5rem 0;border-radius:.5rem;border:2px solid #0d1b2a;background:#fff;color:#0d1b2a}
button.main{background:#0d1b2a;color:#fff}.warning{border:3px solid #b00020;padding:.75rem;border-radius:.5rem;font-weight:600}
small{color:#555}</style></head><body>${body}</body></html>`;
}

export function noStore(res: Response) {
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
}

router.get('/:token.json', route(async (req: Request, res) => {
  noStore(res);
  const { name, state, triggeredAt, location, test, underThreat, doNotCall, responses: answers } = await find(req.params.token);
  res.json({
    name, state, triggeredAt, location, test, underThreat, doNotCall,
    responses: answers.map(({ name: who, answer, answeredAt }) => ({ name: who, answer, answeredAt })),
  });
}));

const ANSWERS: Record<Answer, string> = {
  COMING: 'is on it', CANNOT: 'cannot help', CALLED_SERVICES: 'called emergency services', RECEIVED: 'got the test',
};

/** Only someone with their own link can answer, so the others know who it is. */
function answerForm(sos: Awaited<ReturnType<typeof find>>, token: string) {
  const list = sos.responses.map(r => `<li><strong>${escapeHtml(r.name)}</strong> ${ANSWERS[r.answer]} (${when(r.answeredAt)})</li>`).join('');
  const answers = list ? `<h2>Answers</h2><ul>${list}</ul>` : sos.test ? '' : '<p><strong>Nobody has answered yet.</strong></p>';
  if (!sos.contact) return answers;
  const button = (answer: Answer, text: string, main = false) =>
    `<button name="answer" value="${answer}"${main ? ' class="main"' : ''}>${text}</button>`;
  const buttons = sos.test ? button('RECEIVED', 'I got this test', true)
    : button('COMING', 'I am on it', true) + button('CALLED_SERVICES', 'I called emergency services') + button('CANNOT', 'I cannot help');
  return `${answers}<form method="post" action="/t/${encodeURIComponent(token)}">${buttons}</form>`;
}

const answerSchema = z.object({ answer: z.enum(['COMING', 'CANNOT', 'CALLED_SERVICES', 'RECEIVED']) });
router.post('/:token', urlencoded({ extended: false, limit: '1kb' }), route(async (req: Request, res) => {
  noStore(res);
  const sos = await find(req.params.token);
  if (!sos.contact) throw new HttpError(403, 'This link cannot be used to answer');
  await answerSos(sos.eventId, sos.contact, parse(answerSchema, req.body).answer);
  res.redirect(303, `/t/${encodeURIComponent(req.params.token)}`);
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
  if (sos.test) {
    return res.send(page('IGOT-U test', `<h1>This is only a test</h1>
      <p>${name} is trying out IGOT-U. <strong>There is no emergency.</strong> In a real one, this page shows where they are.</p>
      ${sos.state === 'ACTIVE' ? answerForm(sos, req.params.token) : '<p>The test has ended.</p>'}`, false));
  }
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
    <p>SOS started at ${when(sos.triggeredAt)}.</p>
    ${sos.doNotCall ? `<p class="warning">Do NOT call or text them. ${sos.underThreat
      ? 'They were forced to switch off the SOS and may be under threat.' : 'A ringing phone may put them at risk.'}</p>` : ''}
    ${place}${answerForm(sos, req.params.token)}
    <p>${sos.doNotCall ? 'If' : 'Try to call them. If'} you think they are in danger, call your local emergency number. Do not put yourself in danger.</p>
    <small>This page refreshes every 20 seconds.</small>`, true));
}));

export default router;
