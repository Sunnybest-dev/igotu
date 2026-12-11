import { config } from '../../config';
import { SmsGateProvider } from './smsgate';
import { SmsProvider } from './types';

/** Development only: prints the text instead of sending it. Refused in production by config.ts. */
const logProvider: SmsProvider = {
  name: 'log',
  async send({ to, text }) { console.log(`[SMS not sent, log only] to ${to}: ${text}`); },
  async status() { return 'SENT'; },
};

function create(): SmsProvider | null {
  switch (config.sms.provider) {
    case 'smsgate': return new SmsGateProvider(config.sms.smsgate);
    case 'log': return logProvider;
    case 'none': return null;
  }
}

let provider = create();

/** null = SMS is not set up. Callers must report that, never pretend it was sent. */
export const getSmsProvider = () => provider;

/** For tests. */
export const setSmsProvider = (p: SmsProvider | null) => { provider = p; };

export * from './types';
