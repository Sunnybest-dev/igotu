import { fireEvent, render, screen } from '@testing-library/react-native';
import TimerScreen from '../app/timer';
import { setApiToken } from '../lib/api';

jest.mock('expo-crypto', () => ({ randomUUID: () => '11111111-1111-4111-8111-111111111111' }));
jest.mock('expo-router', () => ({ useFocusEffect: (f: () => void) => { jest.requireActual('react').useEffect(f, []); } }));
jest.mock('../lib/location', () => jest.requireActual('../testing/fakeLocation'));
jest.mock('../state/contacts', () => ({ useContacts: () => ({ contacts: [{ id: 'c1', name: 'Mum' }] }) }));
jest.mock('expo-notifications', () => ({
  SchedulableTriggerInputTypes: { DATE: 'date' },
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  scheduleNotificationAsync: jest.fn(async (n: any) => { mockScheduled.push({ identifier: String(mockScheduled.length), ...n }); return 'id'; }),
  getAllScheduledNotificationsAsync: jest.fn(async () => mockScheduled),
  cancelScheduledNotificationAsync: jest.fn(async (id: string) => { mockScheduled = mockScheduled.filter(n => n.identifier !== id); }),
}));
let mockScheduled: any[] = [];
const notifications = jest.requireMock('expo-notifications');

const PIN = '482913';
let running: any = null;
const requests: { path: string; body: any }[] = [];

beforeEach(() => {
  running = null;
  mockScheduled = [];
  requests.length = 0;
  jest.clearAllMocks();
  setApiToken('token');
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const path = String(url).split('/v1')[1];
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ path, body });
    const answer = (status: number, b?: object) => ({ status, text: async () => (b ? JSON.stringify(b) : '') }) as Response;
    const timer = (dueAt: string, state = 'ACTIVE') =>
      ({ id: body?.id ?? running?.id, label: null, dueAt, alertAt: dueAt, state, createdAt: dueAt });
    if (path === '/timers' && init?.method === 'GET') return answer(200, running ? [running] : []);
    if (path === '/timers') return answer(201, (running = timer(body.dueAt)));
    if (body?.pin !== PIN) return answer(403, { error: 'PIN or password is incorrect' });
    if (path.endsWith('/extend')) return answer(200, (running = timer(body.dueAt)));
    running = null;
    return answer(200, timer(new Date().toISOString(), 'DONE'));
  });
});
afterEach(() => jest.restoreAllMocks());

const typePin = async (pin: string) => { for (const d of pin) await fireEvent.press(screen.getByRole('button', { name: d })); };

it('starts with the last known place, sets two reminders, and checks in only with the PIN', async () => {
  await render(<TimerScreen />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Check in within 1 hour' }));
  await screen.findByText(/Check in by/);
  const start = requests.find(r => r.path === '/timers' && r.body)!.body;
  expect(Date.parse(start.dueAt) - Date.now()).toBeGreaterThan(59 * 60_000);
  expect(start.position).toEqual({ latitude: 1, longitude: 3 });
  const dates = notifications.scheduleNotificationAsync.mock.calls.map((c: any) => c[0].trigger.date.getTime());
  expect(dates).toEqual([Date.parse(start.dueAt) - 10 * 60_000, Date.parse(start.dueAt)]);

  await fireEvent.press(screen.getByRole('button', { name: 'I am safe' }));
  await typePin('000001');
  await screen.findByText('PIN or password is incorrect');
  expect(screen.getByText('Check in')).toBeTruthy();
  await typePin(PIN);
  await screen.findByRole('button', { name: 'Check in within 30 minutes' });
  expect(mockScheduled).toEqual([]);
});

it('adds 30 minutes and moves the reminders', async () => {
  running = { id: 't1', label: 'Walk home', dueAt: new Date(Date.now() + 20 * 60_000).toISOString(), alertAt: '', state: 'ACTIVE' };
  const before = Date.parse(running.dueAt);
  await render(<TimerScreen />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Add 30 minutes' }));
  await typePin(PIN);
  await screen.findByRole('button', { name: 'I am safe' });
  expect(Date.parse(running.dueAt)).toBe(before + 30 * 60_000);
  expect(notifications.scheduleNotificationAsync.mock.calls.at(-1)[0].trigger.date.getTime()).toBe(before + 30 * 60_000);
});

it('says so when it cannot start, instead of pretending', async () => {
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Network request failed'));
  await render(<TimerScreen />);
  await screen.findByText(/Could not reach IGOT-U/);
  expect(screen.queryByText(/Check in by/)).toBeNull();
});
