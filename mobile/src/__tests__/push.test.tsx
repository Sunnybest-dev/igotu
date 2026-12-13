import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking, Platform, Share } from 'react-native';
import Contacts from '../app/contacts';
import Join from '../app/join';
import { setApiToken } from '../lib/api';
import { openAlert, push } from '../lib/push';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() }, useLocalSearchParams: () => mockParams }));
jest.mock('expo-constants', () => ({ expoConfig: { extra: { eas: { projectId: 'project' } } } }));
jest.mock('expo-notifications', () => ({
  AndroidImportance: { MAX: 5 }, AndroidNotificationVisibility: { PUBLIC: 1 },
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  getExpoPushTokenAsync: jest.fn(async () => ({ data: 'ExponentPushToken[abcdefghijkl]' })),
}));
jest.mock('../state/contacts', () => ({ useContacts: () => ({ contacts: mockContacts }) }));
const notifications = jest.requireMock('expo-notifications');
let mockParams: { code?: string } = {};
let mockContacts: any[] = [];
const CODE = 'a'.repeat(43);
const requests: { method: string; path: string; body: any }[] = [];

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  requests.length = 0;
  setApiToken('token');
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const path = String(url).split('/v1')[1];
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ method: init?.method ?? 'GET', path, body });
    const answer = (status: number, b?: object) => ({ status, text: async () => (b ? JSON.stringify(b) : '') }) as Response;
    if (path.endsWith('/preview')) return body.token === CODE ? answer(200, { fromUserName: 'Ada Obi', emergencyContact: true }) : answer(404, { error: 'This invitation is not valid. Ask for a new one.' });
    if (path.endsWith('/invitation/accept')) return answer(200, { connectionId: 'c1', connectedUserName: 'Ada Obi' });
    if (path === '/auth/push-token') return answer(204);
    if (path.endsWith('/invite')) return answer(201, { code: CODE, webLink: `https://igotu.example/join?code=${CODE}` });
    return answer(404, { error: 'Not found' });
  });
});
afterEach(() => jest.restoreAllMocks());

it('shows who the invitation is from before accepting, then registers this phone for alerts', async () => {
  jest.replaceProperty(Platform, 'OS', 'android'); // the alert channel is Android's
  mockParams = { code: CODE };
  await render(<Join />);
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByText('Ada Obi wants you as an emergency contact');
  expect(requests.some(r => r.path.endsWith('/accept'))).toBe(false);

  await fireEvent.press(screen.getByRole('button', { name: 'Accept Ada Obi' }));
  await screen.findByText(/You are in Ada Obi/);
  expect(notifications.setNotificationChannelAsync.mock.invocationCallOrder[0])
    .toBeLessThan(notifications.getExpoPushTokenAsync.mock.invocationCallOrder[0]); // the channel must exist first
  expect(requests.find(r => r.path === '/auth/push-token')!.body).toEqual({ token: 'ExponentPushToken[abcdefghijkl]' });
  expect(screen.getByText(/you get an alert on this phone and a text/)).toBeTruthy();
});

it('says plainly when only texts will arrive', async () => {
  notifications.requestPermissionsAsync.mockResolvedValueOnce({ granted: false });
  mockParams = { code: CODE };
  await render(<Join />);
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Accept Ada Obi' }));
  await screen.findByText(/you will only get text messages/);
  expect(requests.some(r => r.path === '/auth/push-token')).toBe(false);
});

it('refuses a wrong code', async () => {
  await render(<Join />);
  await fireEvent.changeText(screen.getByLabelText('Invitation code'), 'b'.repeat(43));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByText('This invitation is not valid. Ask for a new one.');
});

it('never asks for permission just because the app opened', async () => {
  expect(await push.register(false)).toBe('denied');
  expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
});

it('opens only IGOT-U live pages from an alert', () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const tap = (url: unknown) => openAlert({ notification: { request: { content: { data: { url } } } } } as any);
  tap('https://evil.example/t/x');
  tap('https://igotu.onrender.com.evil.example/t/x');
  tap(42);
  expect(open).not.toHaveBeenCalled();
  tap('https://igotu.onrender.com/t/abc');
  expect(open).toHaveBeenCalledWith('https://igotu.onrender.com/t/abc');
});

it('lets the user invite a contact, and shows who accepted', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  mockContacts = [
    { id: 'c1', name: 'Mum', phone: '+447700900001', relationship: null, appUserName: 'Grace Obi' },
    { id: 'c2', name: 'Ben', phone: '+447700900002', relationship: null, appUserName: null },
  ];
  await render(<Contacts />);
  expect(screen.getByText('Gets alerts in the app as Grace Obi')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Invite Mum to the app' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Invite Ben to the app' }));
  expect(share.mock.calls[0][0].message).toContain(`/join?code=${CODE}`);
});
