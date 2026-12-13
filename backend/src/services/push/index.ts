import { config } from '../../config';

/*
 * Push alerts to contacts who have the app. Always sent together with the texts,
 * never instead of them: a push can be late, muted or never arrive.
 */
export interface PushMessage { to: string; title: string; body: string; data?: Record<string, string> }
export type PushTicket =
  | { ok: true; id: string }
  | { ok: false; error: string; unregistered?: boolean; retry?: boolean };
export type PushReceipt = { ok: true } | { ok: false; error: string; unregistered?: boolean };

export interface PushProvider {
  readonly name: string;
  /** At most 100 at a time. One ticket per message, in the same order. Throws when the service cannot be reached. */
  send(messages: PushMessage[]): Promise<PushTicket[]>;
  /** What became of sent messages. Ids with no answer yet are left out. */
  receipts(ids: string[]): Promise<Record<string, PushReceipt>>;
}

/** The Android channel the app creates. A push for a channel the phone lacks is not shown. */
export const ALERT_CHANNEL = 'sos';
const EXPO = 'https://exp.host/--/api/v2/push';

const failure = (e: any): { error: string; unregistered?: boolean; retry?: boolean } => {
  const code = e?.details?.error;
  return {
    error: code === 'DeviceNotRegistered' ? 'The app on this phone no longer takes alerts' : `Push failed${code ? ` (${code})` : ''}`,
    unregistered: code === 'DeviceNotRegistered',
    retry: code === 'MessageRateExceeded',
  };
};

export const expoProvider = (accessToken?: string): PushProvider => {
  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${EXPO}/${path}`, {
      method: 'POST', signal: AbortSignal.timeout(15_000),
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Push service answered ${res.status}`);
    return (await res.json()) as { data?: any };
  };
  return {
    name: 'expo',
    async send(messages) {
      const { data } = await post('send', messages.map(m => ({
        ...m, sound: 'default', priority: 'high', channelId: ALERT_CHANNEL, ttl: 6 * 3600,
      })));
      if (!Array.isArray(data) || data.length !== messages.length) throw new Error('Unexpected answer from the push service');
      return data.map((t: any): PushTicket => (t.status === 'ok' ? { ok: true, id: String(t.id) } : { ok: false, ...failure(t) }));
    },
    async receipts(ids) {
      const { data } = await post('getReceipts', { ids });
      return Object.fromEntries(Object.entries(data ?? {}).map(([id, r]: [string, any]) =>
        [id, r.status === 'ok' ? { ok: true } : { ok: false, ...failure(r) }]));
    },
  };
};

/** Development only: prints instead of sending. Refused in production by config.ts. */
const logProvider: PushProvider = {
  name: 'log',
  async send(messages) {
    for (const m of messages) console.log(`[push not sent, log only] ${m.title}: ${m.body}`);
    return messages.map(() => ({ ok: true, id: crypto.randomUUID() }));
  },
  async receipts(ids) { return Object.fromEntries(ids.map(id => [id, { ok: true }])); },
};

function create(): PushProvider | null {
  switch (config.push.provider) {
    case 'expo': return expoProvider(config.push.expoAccessToken);
    case 'log': return logProvider;
    case 'none': return null;
  }
}

let provider = create();
/** null = push is switched off. The texts still go out. */
export const getPushProvider = () => provider;
/** For tests. */
export const setPushProvider = (p: PushProvider | null) => { provider = p; };
