import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import { deleteDatabase } from '../lib/database';
import { PinSetup } from '../screens/PinSetup';
import { AppLock, LOCK_AFTER_MS } from '../state/appLock';
import { SessionProvider, useSession } from '../state/session';
import { store } from '../testing/memoryVault';
import SignUp from '../app/sign-up';

jest.mock('expo-secure-store', () => jest.requireActual('../testing/memoryVault').secureStoreMock);
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'sha256' },
  getRandomBytesAsync: async (n: number) => new Uint8Array(n).fill(7),
  digestStringAsync: async (_: string, v: string) => jest.requireActual('crypto').createHash('sha256').update(v).digest('hex'),
}));
jest.mock('../lib/location', () => jest.requireActual('../testing/fakeLocation'));
jest.mock('../lib/evidence', () => jest.requireActual('../testing/fakeEvidence'));
jest.mock('../lib/firstRun', () => ({ clearLeftoversFromOldInstall: async () => {} }));
jest.mock('../lib/database', () => ({ deleteDatabase: jest.fn(async () => {}), loadContacts: async () => [] }));

const user = { id: 'u1', email: 'ada@example.com', fullName: 'Ada Obi', phone: null, hasSafetyPin: false };
let online = true;
let sessionValid = true;
const requests: { path: string; body: any }[] = [];

function Inside() {
  const { user: u, signOut } = useSession();
  return <><Text>Private home of {u?.fullName}</Text><Text onPress={() => { signOut().catch(() => {}); }}>Leave</Text></>;
}
function App() {
  const { status } = useSession();
  if (status === 'loading') return null;
  return (
    <AppLock>
      {status === 'signedOut' && <SignUp />}
      {status === 'needsPin' && <PinSetup />}
      {status === 'ready' && <Inside />}
    </AppLock>
  );
}
const start = () => render(<SessionProvider><App /></SessionProvider>);

const typePin = async (pin: string) => {
  for (const digit of pin) await fireEvent.press(screen.getByRole('button', { name: digit }));
};
let changeAppState: (state: string) => void;
let now = 1_800_000_000_000;

beforeEach(() => {
  store.clear();
  requests.length = 0;
  online = sessionValid = true;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, handler: any) => {
    changeAppState = handler;
    return { remove() {} } as any;
  });
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (!online) throw new TypeError('Network request failed');
    const path = String(url).split('/v1')[1];
    requests.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const answer = (status: number, body?: object) => ({ status, text: async () => (body ? JSON.stringify(body) : '') }) as Response;
    if (path === '/auth/register') return answer(201, { token: 'token-1', user });
    if (!sessionValid) return answer(401, { error: 'Session expired' });
    if (path === '/auth/me') return answer(200, { ...user, hasSafetyPin: true });
    return answer(204);
  });
});
afterEach(() => jest.restoreAllMocks());

async function signUp() {
  const app = await start();
  await fireEvent.changeText(await screen.findByLabelText('Full name'), 'Ada Obi');
  await fireEvent.changeText(screen.getByLabelText('Email'), 'ada@example.com');
  await fireEvent.changeText(screen.getByLabelText('Password'), 'correct horse');
  await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
  await screen.findByText('Choose a safety PIN');
  await typePin('482913');
  await screen.findByText('Repeat your PIN');
  await typePin('482913');
  await screen.findByText(/Private home of Ada Obi/);
  return app;
}

it('signs up, sets the PIN without asking the password again, and keeps the password out of storage', async () => {
  await signUp();
  expect(requests.find(r => r.path === '/auth/safety-pin')?.body).toEqual({ password: 'correct horse', pin: '482913' });
  expect([...store.values()].join()).not.toContain('correct horse');
});

it('locks at start, also offline, and opens only with the PIN', async () => {
  const app = await signUp();
  await app.unmount();
  online = false;
  await start();
  await screen.findByText('IGOT-U is locked');
  expect(screen.queryByText(/Private home/)).toBeNull();
  await typePin('000001');
  await screen.findByText('That PIN is not correct.');
  expect(screen.queryByText(/Private home/)).toBeNull();
  await typePin('482913');
  await screen.findByText(/Private home of Ada Obi/);
});

it('locks after a while in the background, not after a short look at another app', async () => {
  await signUp();
  const away = async (ms: number) => {
    await act(async () => changeAppState('background'));
    now += ms;
    await act(async () => changeAppState('active'));
  };
  await away(LOCK_AFTER_MS - 1000);
  expect(screen.queryByText('IGOT-U is locked')).toBeNull();
  await away(LOCK_AFTER_MS);
  await screen.findByText('IGOT-U is locked');
});

it('removes everything from the phone when signed out from another device', async () => {
  const app = await signUp();
  await app.unmount();
  sessionValid = false;
  await start();
  await screen.findByLabelText('Full name');
  await waitFor(() => expect(store.size).toBe(0));
  expect(deleteDatabase).toHaveBeenCalled();
});

it('stays signed in when signing out fails because there is no internet', async () => {
  await signUp();
  online = false;
  await fireEvent.press(screen.getByText('Leave'));
  expect(screen.getByText(/Private home/)).toBeTruthy();
  expect(store.get('default/token')).toBe('token-1');
});

it('an SOS can be started from the lock screen, and ending it does not open the app', async () => {
  const app = await signUp();
  await app.unmount();
  await start();
  await screen.findByText('IGOT-U is locked');
  await fireEvent(screen.getByRole('button', { name: 'SOS' }), 'longPress');
  await screen.findByText('Alerting your contacts in');
  expect(screen.queryByText(/Private home/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  await screen.findByText('IGOT-U is locked');
});
