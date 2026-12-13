import * as Crypto from 'expo-crypto';
import { vault } from './vault';

/*
 * The 6-digit PIN that opens the app. It is the same PIN the server asks for to
 * end an SOS. Checked on the phone, so it works offline.
 *
 * A 6-digit PIN has only a million combinations, so hashing cannot protect it by
 * itself. Its protection is the phone's secure storage plus the growing delay
 * below. Wrong tries never sign the user out: that would let an attacker who
 * holds the phone switch off SOS.
 */
export const PIN_LENGTH = 6;
const FREE_TRIES = 5;
const DELAYS_SECONDS = [30, 60, 300, 900];

interface Stored { salt: string; hash: string; failures: number; failedAt: number }
export type PinResult = { ok: true } | { ok: false; waitSeconds: number };

const toHex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const hash = (salt: string, pin: string) =>
  Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${salt}:${pin}`);

async function load(): Promise<Stored | null> {
  const value = await vault.get('pin');
  return value ? JSON.parse(value) : null;
}
const save = (s: Stored) => vault.set('pin', JSON.stringify(s));

function waitSeconds(s: Stored): number {
  if (s.failures < FREE_TRIES) return 0;
  const delay = DELAYS_SECONDS[Math.min(s.failures - FREE_TRIES, DELAYS_SECONDS.length - 1)];
  const passed = (Date.now() - s.failedAt) / 1000;
  // A negative time means the clock was turned back; start the wait again.
  return passed < 0 ? delay : Math.max(0, Math.ceil(delay - passed));
}

export function pinProblem(pin: string): string | null {
  if (!/^\d{6}$/.test(pin)) return 'Use 6 digits.';
  const steps = [...pin].slice(1).map((d, i) => Number(d) - Number(pin[i]));
  if (steps.every(s => s === steps[0]) && Math.abs(steps[0]) <= 1) return 'That PIN is too easy to guess.';
  return null;
}

export async function savePin(pin: string) {
  const salt = toHex(await Crypto.getRandomBytesAsync(16));
  await save({ salt, hash: await hash(salt, pin), failures: 0, failedAt: 0 });
}

export const hasPin = async () => (await load()) !== null;

export async function pinWaitSeconds() {
  const s = await load();
  return s ? waitSeconds(s) : 0;
}

let queue: Promise<unknown> = Promise.resolve();
/** Checks run one at a time, so several at once cannot share a single try. */
export function checkPin(pin: string): Promise<PinResult> {
  const result = queue.then(() => check(pin));
  queue = result.catch(() => {});
  return result;
}

async function check(pin: string): Promise<PinResult> {
  const s = await load();
  if (!s) return { ok: false, waitSeconds: 0 };
  const wait = waitSeconds(s);
  if (wait > 0) return { ok: false, waitSeconds: wait };

  // Count the try before checking it: closing the app quickly must not give a free guess.
  const tried = { ...s, failures: s.failures + 1, failedAt: Date.now() };
  await save(tried);
  if ((await hash(s.salt, pin)) !== s.hash) return { ok: false, waitSeconds: waitSeconds(tried) };
  await save({ ...s, failures: 0, failedAt: 0 });
  return { ok: true };
}
