import { setApiToken } from '../lib/api';
import { evidence } from '../lib/evidence';
import { store } from '../testing/memoryVault';

jest.mock('expo-secure-store', () => jest.requireActual('../testing/memoryVault').secureStoreMock);
jest.mock('../lib/pin', () => ({ checkPin: async (pin: string) => (pin === '482913' ? { ok: true } : { ok: false, waitSeconds: 0 }) }));
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digest: async () => new Uint8Array(32).fill(171).buffer, // ab ab ab …
}));

/** A microphone and a disk in memory. */
const mockDisk = new Map<string, Uint8Array>();
const mockMic = { allowed: true, recording: false, pieces: 0 };
jest.mock('expo-audio', () => ({
  IOSOutputFormat: { MPEG4AAC: 'aac' }, AudioQuality: { MEDIUM: 64 },
  getRecordingPermissionsAsync: async () => ({ granted: mockMic.allowed, canAskAgain: false }),
  requestRecordingPermissionsAsync: async () => ({ granted: mockMic.allowed }),
  setAudioModeAsync: async () => {},
  AudioModule: {
    AudioRecorder: class {
      uri: string | null = null;
      async prepareToRecordAsync() {}
      record() { mockMic.recording = true; }
      async stop() {
        mockMic.recording = false;
        this.uri = `/cache/rec${mockMic.pieces++}.m4a`;
        mockDisk.set(this.uri, new Uint8Array([1, 2, 3]));
      }
      release() {}
    },
  },
}));
jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(a: any, b?: string) { this.uri = b === undefined ? a : `${a.uri}/${b}`; }
    get name() { return this.uri.split('/').pop()!; }
    move(to: File) { mockDisk.set(to.uri, mockDisk.get(this.uri)!); mockDisk.delete(this.uri); this.uri = to.uri; }
    async bytes() { return mockDisk.get(this.uri)!; }
    async upload(url: string) { mockUploads.push({ url, name: this.name }); return { status: mockUploadStatus.value, body: '', headers: {} }; }
    delete() { mockDisk.delete(this.uri); }
  }
  class Directory {
    uri: string;
    constructor(a: any, b: string) { this.uri = `${a.uri ?? a}/${b}`; }
    get exists() { return true; }
    create() {}
    list() { return [...mockDisk.keys()].filter(k => k.startsWith(`${this.uri}/`)).map(k => new File(k)); }
    delete() { for (const k of [...mockDisk.keys()]) if (k.startsWith(`${this.uri}/`)) mockDisk.delete(k); }
  }
  return { File, Directory, Paths: { document: { uri: '/doc' } }, UploadType: { BINARY_CONTENT: 0 } };
});
const mockUploads: { url: string; name: string }[] = [];
const mockUploadStatus = { value: 200 };

const SOS = '22222222-2222-4222-8222-222222222222';
let serverHasSos = true;
const requests: { path: string; body: any }[] = [];

beforeEach(async () => {
  jest.useFakeTimers();
  await evidence.reset();
  store.clear();
  mockDisk.clear();
  mockUploads.length = 0;
  mockUploadStatus.value = 200;
  Object.assign(mockMic, { allowed: true, recording: false, pieces: 0 });
  serverHasSos = true;
  requests.length = 0;
  setApiToken('token');
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const path = String(url).split('/v1')[1];
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ path, body });
    const answer = (status: number, b?: object) => ({ status, text: async () => (b ? JSON.stringify(b) : '') }) as Response;
    if (path === '/recordings') return serverHasSos ? answer(201, { recordingId: 'r1' }) : answer(404, { error: 'Not found' });
    if (path.endsWith('/upload')) return answer(200, { uploadUrl: `https://files.test/${body.chunkIndex}` });
    if (path.endsWith('/complete')) return answer(200, { recordingId: 'r1', uploadStatus: 'COMPLETE' });
    return answer(404, { error: 'Not found' });
  });
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

const seconds = (s: number) => jest.advanceTimersByTimeAsync(s * 1000);
const pieces = () => requests.filter(r => r.path.endsWith('/upload')).map(r => r.body);

it('is off by default and never records a practice', async () => {
  await evidence.onSosStart(SOS, false);
  await evidence.setAutoStart(true);
  await evidence.onSosStart(SOS, true);
  await seconds(30);
  expect(mockMic.pieces).toBe(0);
  expect(evidence.get().recording).toBe(false);
});

it('records in 10-second pieces, uploads each with its fingerprint, and keeps nothing on the phone', async () => {
  await evidence.setAutoStart(true);
  await evidence.onSosStart(SOS, false);
  expect(evidence.get()).toMatchObject({ recording: true, sosId: SOS });
  await seconds(25);
  expect(pieces()).toEqual([0, 1].map(chunkIndex => ({
    chunkIndex, sizeBytes: 3, sha256: 'ab'.repeat(32), recordedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
  })));
  expect(mockUploads.map(u => u.url)).toEqual(['https://files.test/0', 'https://files.test/1']);
  expect(evidence.get()).toMatchObject({ recorded: 2, uploaded: 2 });
  expect([...mockDisk.keys()].filter(k => k.startsWith('/doc/'))).toEqual([]);
});

it('stops only with the PIN, then finishes the recording on the server', async () => {
  await evidence.start(SOS);
  await seconds(12);
  expect(await evidence.stop('000001')).toBe('Wrong PIN.');
  expect(evidence.get().recording).toBe(true);
  expect(await evidence.stop('482913')).toBeNull();
  await seconds(6);
  expect(evidence.get().recording).toBe(false);
  expect(pieces().map(p => p.chunkIndex)).toEqual([0, 1]); // the last, shorter piece is kept too
  expect(requests.find(r => r.path === '/recordings/r1/complete')!.body.durationSeconds).toBe(12);
});

it('ending the SOS stops it for real, also when the end only looks real to whoever holds the phone', async () => {
  await evidence.start(SOS);
  await seconds(3);
  evidence.onSosEnd();
  await seconds(1);
  expect(mockMic.recording).toBe(false);
  expect(evidence.get().recording).toBe(false);
  await seconds(30);
  expect(mockMic.pieces).toBe(1);
});

it('keeps pieces on the phone until the server has the SOS and storage takes them', async () => {
  serverHasSos = false;
  await evidence.start(SOS);
  await seconds(11);
  expect(mockUploads).toHaveLength(0);
  expect(evidence.get()).toMatchObject({ recorded: 1, uploaded: 0 });
  serverHasSos = true;
  mockUploadStatus.value = 503;
  await seconds(6);
  expect([...mockDisk.keys()].filter(k => k.startsWith('/doc/'))).toHaveLength(1);
  mockUploadStatus.value = 200;
  await seconds(6); // 23 seconds in: the second piece is ready too
  expect(evidence.get()).toMatchObject({ recorded: 2, uploaded: 2 });
  expect([...mockDisk.keys()].filter(k => k.startsWith('/doc/'))).toHaveLength(0);
});

it('says so when the microphone is not allowed', async () => {
  mockMic.allowed = false;
  expect(await evidence.start(SOS)).toBe(false);
  expect(evidence.get().problem).toMatch(/may not use the microphone/);
});
