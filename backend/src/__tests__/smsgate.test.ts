import http from 'http';
import { AddressInfo } from 'net';
import { SmsGateProvider } from '../services/sms/smsgate';

let server: http.Server;
let provider: SmsGateProvider;
let reply: { status: number; body: object };
let seen: { method?: string; url?: string; auth?: string; body: any }[];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let data = '';
    req.on('data', d => { data += d; }).on('end', () => {
      seen.push({
        method: req.method, url: req.url, auth: req.headers.authorization, body: data ? JSON.parse(data) : null,
      });
      res.writeHead(reply.status, { 'Content-Type': 'application/json' }).end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  provider = new SmsGateProvider({ url: `http://127.0.0.1:${port}`, username: 'u', password: 'p' });
});
beforeEach(() => { seen = []; reply = { status: 202, body: {} }; });
afterAll(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));

const message = { messageId: 'id-1', to: '+447700900001', text: 'hi' };

it('sends in the documented format', async () => {
  await provider.send(message);
  expect(seen[0]).toMatchObject({
    method: 'POST', url: '/messages', auth: `Basic ${Buffer.from('u:p').toString('base64')}`,
    body: { id: 'id-1', textMessage: { text: 'hi' }, phoneNumbers: ['+447700900001'] },
  });
});

it.each([[400, true], [401, false], [503, false]])('answer %i: permanent = %s', async (status, permanent) => {
  reply.status = status;
  await expect(provider.send(message)).rejects.toMatchObject({ permanent });
});

it('treats "already exists" as accepted, so a retry after a timeout is safe', async () => {
  reply.status = 409;
  await expect(provider.send(message)).resolves.toBeUndefined();
});

it.each([
  ['Pending', 'QUEUED'], ['Processed', 'QUEUED'], ['Sent', 'SENT'], ['Delivered', 'DELIVERED'], ['Failed', 'FAILED'],
])('reads state %s as %s', async (state, expected) => {
  reply = { status: 200, body: { state } };
  expect(await provider.status('id-1')).toBe(expected);
});
