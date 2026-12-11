/**
 * One SMS service. To switch to a paid provider, add a class that implements
 * this interface and list it in ./index.ts. Nothing else has to change.
 */
export interface SmsProvider {
  readonly name: string;

  /**
   * Hand over one message. Resolves once the provider has accepted it, which does
   * not mean it was delivered. Throws SmsError when it was not accepted.
   * `messageId` is ours and stays the same when a send is retried.
   */
  send(message: { messageId: string; to: string; text: string }): Promise<void>;

  /** Ask what has happened to a message since it was accepted. */
  status(messageId: string): Promise<SmsStatus>;
}

export type SmsStatus = 'QUEUED' | 'SENT' | 'DELIVERED' | 'FAILED';

export class SmsError extends Error {
  /** permanent = trying again cannot help, for example an invalid number. */
  constructor(message: string, public permanent = false) { super(message); }
}
