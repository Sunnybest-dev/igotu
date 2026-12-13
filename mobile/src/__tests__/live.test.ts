/**
 * Runs the app's API code against a real backend: start `npm run dev:local` in
 * backend/, then `npm run test:live`. Skipped in a normal test run.
 */
import { api, ApiError, setApiToken } from '../lib/api';

const live = process.env.IGOTU_LIVE ? describe : describe.skip;

live('against a real backend', () => {
  jest.setTimeout(60_000);
  const email = `live-${Date.now()}@example.com`;
  const status = (p: Promise<unknown>) => p.then(() => 0, e => (e instanceof ApiError ? e.status : -1));

  it('covers everything the app uses', async () => {
    const { token, user } = await api.register({ email, password: 'first password', fullName: 'Live Test', deviceName: 'Phone A' });
    expect(user).toMatchObject({ email, fullName: 'Live Test', hasSafetyPin: false });
    setApiToken(token);

    expect(await status(api.setSafetyPin('wrong', '482913'))).toBe(403);
    await api.setSafetyPin('first password', '482913');
    expect(await status(api.verifySafetyPin('111111'))).toBe(403);
    await api.verifySafetyPin('482913');
    expect((await api.me()).hasSafetyPin).toBe(true);

    const contact = await api.addContact({ name: 'Bola', phone: '+44 7700 900123', relationship: null });
    expect(contact.phone).toBe('+447700900123');
    await api.updateContact(contact.id, { name: 'Bola A', phone: '+447700900124', relationship: 'Sister' });
    expect(await api.contacts()).toMatchObject([{ name: 'Bola A', phone: '+447700900124', relationship: 'Sister' }]);
    await expect(api.addContact({ name: 'X', phone: '0770', relationship: null })).rejects.toThrow(/\+|country|international/i);
    await api.deleteContact(contact.id);
    expect(await api.contacts()).toEqual([]);

    const second = await api.login({ email, password: 'first password', deviceName: 'Phone B' });
    const devices = await api.devices();
    expect(devices.map(d => [d.deviceName, d.current]).sort()).toEqual([['Phone A', true], ['Phone B', false]]);
    await api.signOutDevice(devices.find(d => !d.current)!.id);
    setApiToken(second.token);
    expect(await status(api.me())).toBe(401);

    setApiToken(token);
    await api.changePassword('first password', 'second password');
    expect((await api.me()).email).toBe(email);
    await api.logout();
    expect(await status(api.me())).toBe(401);
  });
});
