import { checkPin, pinProblem, pinWaitSeconds, savePin } from '../lib/pin';
import { biometrics } from '../lib/vault';
import { biometric, store } from '../testing/memoryVault';

jest.mock('expo-secure-store', () => jest.requireActual('../testing/memoryVault').secureStoreMock);
jest.mock('expo-crypto', () => {
  const crypto = jest.requireActual('crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'sha256' },
    getRandomBytesAsync: async (n: number) => new Uint8Array(crypto.randomBytes(n)),
    digestStringAsync: async (_: string, v: string) => crypto.createHash('sha256').update(v).digest('hex'),
  };
});

let now = 1_800_000_000_000;
beforeEach(() => { store.clear(); jest.spyOn(Date, 'now').mockImplementation(() => now); });
afterEach(() => jest.restoreAllMocks());

const wrong = async (times: number) => { for (let i = 0; i < times; i++) await checkPin('000001'); };

it('accepts only the right PIN and does not store it readably', async () => {
  await savePin('482913');
  expect(await checkPin('482914')).toEqual({ ok: false, waitSeconds: 0 });
  expect(await checkPin('482913')).toEqual({ ok: true });
  expect([...store.values()].join()).not.toContain('482913');
});

it('refuses easy PINs', () => {
  for (const pin of ['111111', '123456', '654321', '12345', 'abcdef']) expect(pinProblem(pin)).not.toBeNull();
  expect(pinProblem('482913')).toBeNull();
  expect(pinProblem('135790')).toBeNull();
});

it('makes the wait longer after each wrong try, and refuses even the right PIN meanwhile', async () => {
  await savePin('482913');
  await wrong(5);
  expect(await pinWaitSeconds()).toBe(30);
  expect((await checkPin('482913')).ok).toBe(false);
  now += 31_000;
  await wrong(1);
  expect(await pinWaitSeconds()).toBe(60);
  now += 61_000;
  expect((await checkPin('482913')).ok).toBe(true);
  expect(await pinWaitSeconds()).toBe(0);
});

it('turning the clock back does not shorten the wait', async () => {
  await savePin('482913');
  await wrong(5);
  now -= 86_400_000;
  expect(await pinWaitSeconds()).toBe(30);
});

it('many tries at the same moment are all counted', async () => {
  await savePin('482913');
  await Promise.all(Array.from({ length: 20 }, () => checkPin('000001')));
  expect((await checkPin('482913')).ok).toBe(false);
});

it('turns fingerprint unlock off when the fingerprints on the phone change', async () => {
  await biometrics.enable();
  biometric.result = 'cancelled';
  expect(await biometrics.unlock()).toBe('cancelled');
  expect(await biometrics.enabled()).toBe(true);
  biometric.result = 'changed';
  expect(await biometrics.unlock()).toBe('reset');
  expect(await biometrics.enabled()).toBe(false);
  biometric.result = 'ok';
});
