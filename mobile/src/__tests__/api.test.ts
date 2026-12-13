import { api, ApiError, OfflineError, setApiToken, setOnSessionEnded } from '../lib/api';

const reply = (status: number, body: string) =>
  jest.spyOn(globalThis, 'fetch').mockResolvedValue({ status, text: async () => body } as Response);
const ended = jest.fn();

beforeEach(() => { ended.mockClear(); setOnSessionEnded(ended); setApiToken('secret'); });
afterEach(() => jest.restoreAllMocks());

it('sends the token and reads the answer', async () => {
  const fetch = reply(200, '[]');
  expect(await api.contacts()).toEqual([]);
  expect((fetch.mock.calls[0][1]!.headers as any).Authorization).toBe('Bearer secret');
});

it('shows the most helpful message', async () => {
  reply(400, JSON.stringify({ error: 'Invalid request', details: [{ field: 'phone', message: 'Use the international format' }] }));
  await expect(api.addContact({ name: 'A', phone: '1', relationship: null })).rejects.toThrow('Use the international format');
});

it('ends the session when the server has ended it', async () => {
  reply(401, '{"error":"Session expired"}');
  await expect(api.contacts()).rejects.toBeInstanceOf(ApiError);
  expect(ended).toHaveBeenCalledTimes(1);
});

it('does not delete the account from the phone for a wrong password, a Wi-Fi login page or no internet', async () => {
  setApiToken(null);
  reply(401, '{"error":"Invalid credentials"}');
  await expect(api.login({ email: 'a', password: 'b' })).rejects.toThrow('Invalid credentials');
  setApiToken('secret');
  reply(401, '<html>Hotel Wi-Fi</html>');
  await expect(api.contacts()).rejects.toBeInstanceOf(ApiError);
  reply(200, '<html>Hotel Wi-Fi</html>');
  await expect(api.contacts()).rejects.toBeInstanceOf(OfflineError);
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Network request failed'));
  await expect(api.contacts()).rejects.toBeInstanceOf(OfflineError);
  expect(ended).not.toHaveBeenCalled();
});
