import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Vibration } from 'react-native';
import { HOLD_MS, SosButton } from '../components/SosButton';
import { setApiToken } from '../lib/api';
import { savePin } from '../lib/pin';
import { silentSos, sos } from '../lib/sos';
import { SosScreen } from '../screens/SosScreen';
import { at, move, phone } from '../testing/fakeLocation';
import { store } from '../testing/memoryVault';

jest.mock('expo-secure-store', () => jest.requireActual('../testing/memoryVault').secureStoreMock);
jest.mock('expo-crypto', () => {
  const crypto = jest.requireActual('crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'sha256' }, randomUUID: () => crypto.randomUUID(),
    getRandomBytesAsync: async (n: number) => new Uint8Array(crypto.randomBytes(n)),
    digestStringAsync: async (_: string, v: string) => crypto.createHash('sha256').update(v).digest('hex'),
  };
});
jest.mock('../lib/location', () => jest.requireActual('../testing/fakeLocation'));
jest.mock('../lib/evidence', () => jest.requireActual('../testing/fakeEvidence'));
jest.mock('expo-sms', () => ({ sendSMSAsync: jest.fn(async () => ({})) }));
jest.mock('../lib/database', () => ({ loadContacts: async () => [{ id: 'c1', name: 'Mum', phone: '+447700900001' }] }));

const [PIN, DURESS] = ['482913', '730164'];
/** Behaves like the real server for one SOS. */
const server = { online: true, loseAnswers: false, events: new Map<string, { state: string; body: any }>(), points: [] as any[], calls: [] as string[] };

beforeEach(async () => {
  jest.useFakeTimers();
  store.clear();
  Object.assign(server, { online: true, loseAnswers: false, events: new Map(), points: [], calls: [] });
  phone.allowed = true;
  for (const f of [phone.start, phone.startWhileOpen, phone.stop]) f.mockClear();
  jest.spyOn(Vibration, 'vibrate').mockImplementation(() => {}).mockClear();
  setApiToken('token-1');
  store.set('default/token', 'token-1');
  await savePin(PIN);
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const answer = (status: number, body?: object) => {
      if (server.loseAnswers) throw new TypeError('Connection lost');
      return { status, text: async () => (body ? JSON.stringify(body) : '') } as Response;
    };
    if (!server.online) throw new TypeError('Network request failed');
    const path = String(url).split('/v1')[1];
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    server.calls.push(`${init?.method} ${path.replace(/[0-9a-f-]{36}/, ':id')}`);
    if (path === '/sos') {
      if (!server.events.has(body.sosEventId)) server.events.set(body.sosEventId, { state: 'ACTIVE', body });
      return answer(201, {});
    }
    const [, , id, action] = path.split('/');
    const event = server.events.get(id);
    if (!event) return answer(404, { error: 'Not found' });
    if (action === 'locations') {
      if (event.state !== 'ACTIVE') return answer(409, { error: 'This SOS has already ended' });
      server.points.push(...body.points);
      return answer(204);
    }
    if (action === 'resolve') {
      if (body.pin === PIN) event.state = 'RESOLVED';
      else if (body.pin !== DURESS) return answer(403, { error: 'PIN or password is incorrect' });
      return answer(200, { keepUpdating: event.state === 'ACTIVE' });
    }
    return answer(200, {
      id, state: event.state, responses: [{ contactId: 'c2', name: 'Mum', answer: 'COMING' }],
      deliveries: ['c1', 'c2'].map(c => ({ id: c, kind: 'ALERT', channel: 'sms', contactId: c, contactName: 'Mum', status: 'DELIVERED', error: null })),
    });
  });
});
afterEach(async () => { sos.reset(); await pass(0); jest.useRealTimers(); jest.restoreAllMocks(); });

const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const startLoud = async (o = {}) => { sos.begin(o); await pass(5000); await pass(2000); };
const only = () => [...server.events.values()][0];

it('counts down, can be cancelled, then alerts once with the last known place', async () => {
  sos.begin();
  await pass(4000);
  sos.cancelCountdown();
  await pass(10_000);
  expect(server.calls).toEqual([]);

  await startLoud();
  expect(server.events.size).toBe(1);
  expect(only().body).toMatchObject({ silent: false, test: false, latitude: 1 });
  expect(sos.get()).toMatchObject({ phase: 'active', visible: true, sos: { accepted: true } });
  expect(phone.start).toHaveBeenCalledTimes(1);
});

it('keeps trying offline, then sends the alert and every saved position', async () => {
  server.online = false;
  await startLoud();
  expect(sos.get()).toMatchObject({ phase: 'active', offline: true, sos: { accepted: false } });
  const start = Date.now();
  for (let i = 0; i < 3; i++) await act(() => move(at(10 + i, start + i * 10_000)));
  await pass(60_000);
  server.online = true;
  await pass(20_000);
  expect(server.events.size).toBe(1);
  expect(server.points.map(p => p.latitude)).toEqual([10, 11, 12]);
  expect(sos.get()).toMatchObject({ offline: false, sos: { accepted: true } });
});

it('a lost answer does not start a second SOS', async () => {
  server.loseAnswers = true;
  await startLoud();
  server.loseAnswers = false;
  await pass(20_000);
  expect(server.calls.filter(c => c === 'POST /sos').length).toBeGreaterThan(1);
  expect(server.events.size).toBe(1);
});

it('ends only with the right PIN, and not without a connection', async () => {
  await startLoud();
  await expect(sos.end('000001')).rejects.toThrow('incorrect');
  server.online = false;
  await expect(sos.end(PIN)).rejects.toThrow('Could not reach');
  expect(sos.get().phase).toBe('active');
  server.online = true;
  await sos.end(PIN);
  await pass(0);
  expect(sos.get().phase).toBe('idle');
  expect(only().state).toBe('RESOLVED');
  expect(store.has('default/sos')).toBe(false);
  expect(phone.stop).toHaveBeenCalled();
  expect(phone.startWhileOpen).not.toHaveBeenCalled();
});

it('the duress PIN shows the same as a real ending, while positions still go out', async () => {
  await startLoud();
  await sos.end(DURESS);
  await pass(0);
  expect(sos.get()).toMatchObject({ phase: 'idle', visible: false, sos: null, notice: null });
  expect(only().state).toBe('ACTIVE');
  expect(store.has('default/sos')).toBe(false);
  expect(phone.startWhileOpen).toHaveBeenCalledTimes(1);
  await act(() => move(at(42)));
  expect(server.points.at(-1).latitude).toBe(42);
  expect(sos.get().phase).toBe('idle');
});

it('offline, an unsent SOS stops with the safety PIN; the duress PIN only says there is no connection', async () => {
  server.online = false;
  await startLoud();
  await expect(sos.end(DURESS)).rejects.toThrow('Could not reach');
  expect(sos.get().phase).toBe('active');
  await sos.end(PIN);
  expect(sos.get().phase).toBe('idle');
  server.online = true;
  await pass(60_000);
  expect(server.events.size).toBe(0);
});

it('an SOS that did arrive, although no answer came back, is ended on the server too', async () => {
  server.loseAnswers = true;
  await startLoud();
  expect(only().state).toBe('ACTIVE');
  only().state = 'ACTIVE';
  await sos.end(PIN).catch(() => {});
  server.loseAnswers = false;
  await pass(60_000);
  expect(sos.get().phase).toBe('idle');
  expect(only().state).toBe('RESOLVED');
});

it('goes on after the app was closed', async () => {
  server.online = false;
  await startLoud();
  const saved = store.get('default/sos')!;
  sos.reset();
  await pass(20_000);
  store.set('default/sos', saved);
  server.online = true;
  await sos.restore();
  await pass(3000);
  expect(server.events.has(JSON.parse(saved).id)).toBe(true);
  expect(sos.get()).toMatchObject({ phase: 'active', sos: { accepted: true } });
});

it('a silent SOS shows and vibrates nothing until the button is held again', async () => {
  await silentSos.set(true);
  await render(<SosButton />);
  const hold = async () => { await fireEvent(screen.getByRole('button', { name: 'SOS' }), 'longPress'); await pass(1000); };
  expect(HOLD_MS).toBe(2000);
  await hold();
  expect(only().body.silent).toBe(true);
  expect(sos.get()).toMatchObject({ phase: 'active', visible: false });
  expect(Vibration.vibrate).not.toHaveBeenCalled();
  await hold();
  expect(sos.get().visible).toBe(true);
  expect(server.events.size).toBe(1);
});

it('shows each contact, also two with the same name, and ends with the PIN', async () => {
  await startLoud();
  await act(() => move(at(6)));
  await render(<SosScreen />);
  await pass(8000);
  expect(screen.getByLabelText('Mum: Text delivered')).toBeTruthy();
  expect(screen.getByLabelText('Mum: Is on it')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Call emergency services (112)' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'End SOS' }));
  for (const d of '000001') await fireEvent.press(screen.getByRole('button', { name: d }));
  await pass(100);
  expect(screen.getByText(/The SOS is still on/)).toBeTruthy();
});

it('offers a text from the phone itself when there is no connection', async () => {
  server.online = false;
  await startLoud();
  await render(<SosScreen />);
  await pass(100);
  await fireEvent.press(screen.getByRole('button', { name: 'Text my contacts from this phone' }));
  expect(jest.requireMock('expo-sms').sendSMSAsync).toHaveBeenCalledWith(['+447700900001'], expect.stringContaining('EMERGENCY'));
});

it('a practice is marked as a test and never uses the location', async () => {
  await startLoud({ test: true });
  expect(only().body.test).toBe(true);
  expect(only().body.latitude).toBeUndefined();
  expect(phone.start).not.toHaveBeenCalled();
});
