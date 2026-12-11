import { SmsError, SmsProvider, SmsStatus } from './types';

const TIMEOUT_MS = 10_000;
const states: Record<string, SmsStatus> = {
  Pending: 'QUEUED', Processed: 'QUEUED', Sent: 'SENT', Delivered: 'DELIVERED',
  Failed: 'FAILED', Cancelling: 'FAILED', Cancelled: 'FAILED',
};

/**
 * "SMS Gateway for Android" (https://docs.sms-gate.app): sends through the SIM
 * of an Android phone. Free, but it is ONE phone: if that phone is off or has no
 * signal or credit, nothing is sent. For development and testing only.
 */
export class SmsGateProvider implements SmsProvider {
  readonly name = 'smsgate';
  private readonly auth: string;

  constructor(private readonly options: { url: string; username: string; password: string }) {
    this.auth = `Basic ${Buffer.from(`${options.username}:${options.password}`).toString('base64')}`;
  }

  async send({ messageId, to, text }: { messageId: string; to: string; text: string }) {
    const res = await this.request('/messages', {
      method: 'POST',
      body: JSON.stringify({
        id: messageId, textMessage: { text }, phoneNumbers: [to],
        withDeliveryReport: true, priority: 100, ttl: 3600,
      }),
    });
    // 409: an earlier try did arrive, although we never saw the answer.
    if (res.ok || res.status === 409) return;
    // A bad number never works. Wrong credentials or an outage can be put right while we retry.
    throw new SmsError(`SMS gateway answered ${res.status}`, res.status === 400 || res.status === 422);
  }

  async status(messageId: string): Promise<SmsStatus> {
    const res = await this.request(`/messages/${encodeURIComponent(messageId)}`);
    if (!res.ok) throw new SmsError(`SMS gateway answered ${res.status}`);
    const body = await res.json() as { state?: string };
    return states[body.state ?? ''] ?? 'QUEUED';
  }

  private async request(path: string, init: RequestInit = {}) {
    try {
      return await fetch(this.options.url + path, {
        ...init,
        headers: { Authorization: this.auth, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new SmsError('SMS gateway could not be reached');
    }
  }
}
