import {
  AudioModule, AudioQuality, getRecordingPermissionsAsync, IOSOutputFormat, requestRecordingPermissionsAsync, setAudioModeAsync,
} from 'expo-audio';
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths, UploadType } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { api } from './api';
import { checkPin } from './pin';
import { vault } from './vault';

/*
 * Audio evidence during an SOS. Always visible: the SOS screen shows that it is recording,
 * for how long and how much is safely uploaded, and the phone shows its own microphone sign.
 * There is no hidden mode. Stopping during an SOS needs the PIN; ending the SOS stops it.
 *
 * Sound is recorded in pieces of 10 seconds. Each piece is uploaded as soon as it is ready,
 * with a fingerprint (SHA-256) taken first, and deleted from the phone once it is stored.
 * A smashed phone loses at most the piece being recorded.
 */
export const PIECE_SECONDS = 10;
const RETRY_MS = 5_000;

/** Small: 32 kbit/s mono is enough for voices and costs little data. */
const OPTIONS = {
  extension: '.m4a', sampleRate: 22050, numberOfChannels: 1, bitRate: 32000, isMeteringEnabled: false,
  ...(Platform.OS === 'ios'
    ? { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM }
    : { outputFormat: 'mpeg4', audioEncoder: 'aac' }),
};

/** One recording for one SOS. Saved, so uploads go on after the app was closed. */
interface Job { sosId: string; recordingId: string | null; pieces: number; seconds: number; uploaded: number; stopped: boolean }
export interface EvidenceState {
  recording: boolean;
  sosId: string | null;
  startedAt: number | null;
  recorded: number;
  uploaded: number;
  problem: string | null;
}
const IDLE: EvidenceState = { recording: false, sosId: null, startedAt: null, recorded: 0, uploaded: 0, problem: null };

let state = IDLE;
const listeners = new Set<() => void>();
const set = (change: Partial<EvidenceState>) => { state = { ...state, ...change }; listeners.forEach(l => l()); };

let jobs: Job[] = [];
let saving: Promise<unknown> = Promise.resolve();
const save = () => {
  const copy = JSON.stringify(jobs);
  saving = saving.then(() => (jobs.length ? vault.set('evidence', copy) : vault.remove('evidence'))).catch(() => {});
  return saving;
};
const job = (sosId: string) => jobs.find(j => j.sosId === sosId);
const show = (j: Job) => { if (state.sosId === j.sosId) set({ recorded: j.pieces, uploaded: j.uploaded }); };

const folder = () => {
  const dir = new Directory(Paths.document, 'evidence');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
};
/** Waiting pieces are the files themselves: `<sos id>.<index>.<recorded at>.m4a`. */
const waiting = (sosId: string) => folder().list()
  .filter((f): f is File => f instanceof File && f.name.startsWith(`${sosId}.`))
  .map(file => { const [, index, at] = file.name.split('.'); return { file, index: Number(index), recordedAt: Number(at) }; })
  .sort((a, b) => a.index - b.index);

/** The recording now running. Each has its own stop switch, so an old one ending late cannot keep a new one going. */
interface Run { stop: boolean; wake: () => void; done: Promise<void> }
let run: Run | null = null;
let wakeUploader = () => {};
const pause = (ms: number, onWake: (wake: () => void) => void) =>
  new Promise<void>(resolve => { const t = setTimeout(resolve, ms); onWake(() => { clearTimeout(t); resolve(); }); });

// ── Recording ────────────────────────────────────────────────────────────────

async function start(sosId: string): Promise<boolean> {
  if (run && !run.stop) return true;
  await run?.done; // one that is stopping saves its last piece first
  let permission = await getRecordingPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) permission = await requestRecordingPermissionsAsync();
  if (!permission.granted) {
    set({ sosId, problem: 'IGOT-U may not use the microphone. You can allow it in Settings.' });
    return false;
  }
  await setAudioModeAsync({ allowsRecording: true, allowsBackgroundRecording: true, playsInSilentMode: true });
  let j = job(sosId);
  if (!j) {
    j = { sosId, recordingId: null, pieces: 0, seconds: 0, uploaded: 0, stopped: false };
    jobs.push(j);
  }
  j.stopped = false;
  await save();
  set({ recording: true, sosId, startedAt: Date.now(), recorded: j.pieces, uploaded: j.uploaded, problem: null });
  const r: Run = { stop: false, wake: () => {}, done: Promise.resolve() };
  run = r;
  r.done = record(j, r);
  return true;
}

async function record(j: Job, r: Run) {
  // The class that useAudioRecorder uses; the linter does not see it in the module's types.
  // eslint-disable-next-line import/namespace
  const recorder = new AudioModule.AudioRecorder(OPTIONS);
  try {
    while (!r.stop) {
      await recorder.prepareToRecordAsync();
      const startedAt = Date.now();
      recorder.record();
      await pause(PIECE_SECONDS * 1000, w => { r.wake = w; });
      await recorder.stop();
      if (!recorder.uri) throw new Error('No file');
      new File(recorder.uri).move(new File(folder(), `${j.sosId}.${j.pieces}.${startedAt}.m4a`));
      j.pieces += 1;
      j.seconds += (Date.now() - startedAt) / 1000;
      await save();
      show(j);
      void upload();
    }
  } catch {
    set({ problem: 'Recording stopped unexpectedly.' });
  } finally {
    recorder.release();
    j.stopped = true;
    if (run === r) run = null;
    await save();
    if (!run) set({ recording: false, startedAt: null });
    void upload();
  }
}

/** Stops the recording, and lets the last piece be saved. */
function halt() {
  if (!run) return Promise.resolve();
  run.stop = true;
  run.wake();
  return run.done;
}

// ── Uploading ────────────────────────────────────────────────────────────────

let uploading: Promise<void> | null = null;
let again = false;
let generation = 0; // goes up on reset, so a loop from before ends
let current: object | null = null; // the loop now running
const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');

/** One loop at a time. A call while it runs makes it look again, so no new piece is left waiting. */
function upload() {
  again = true;
  wakeUploader();
  if (uploading) return uploading;
  const mine = generation;
  const loop = { done: Promise.resolve() };
  current = loop;
  loop.done = (async () => {
    await null; // so that `uploading` is set before this loop can finish
    try {
      while (again && mine === generation) {
        again = false;
        while (jobs.length > 0 && mine === generation) {
          if (await uploadOnce()) break;
          await pause(RETRY_MS, w => { wakeUploader = w; });
        }
      }
    } finally {
      if (current === loop) { current = null; uploading = null; }
    }
  })();
  uploading = loop.done;
  return uploading;
}

/** True when nothing is left to do for now. */
async function uploadOnce(): Promise<boolean> {
  let done = true;
  for (const j of [...jobs]) {
    try {
      // Fails until the server has the SOS; then it is tried again.
      j.recordingId ??= (await api.startRecording(j.sosId)).recordingId;
      await save();
      for (const piece of waiting(j.sosId)) {
        const bytes = await piece.file.bytes();
        const { uploadUrl } = await api.recordingPiece(j.recordingId, {
          chunkIndex: piece.index, sizeBytes: bytes.length, recordedAt: new Date(piece.recordedAt).toISOString(),
          sha256: hex(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes)),
        });
        const result = await piece.file.upload(uploadUrl, { httpMethod: 'PUT', uploadType: UploadType.BINARY_CONTENT });
        if (result.status < 200 || result.status >= 300) throw new Error('Upload refused');
        piece.file.delete();
        j.uploaded += 1;
        await save();
        show(j);
      }
      if (!j.stopped || state.recording && state.sosId === j.sosId) { done = false; continue; }
      await api.completeRecording(j.recordingId, Math.round(j.seconds));
      jobs = jobs.filter(x => x !== j);
      await save();
    } catch {
      done = false;
    }
  }
  return done;
}

// ── For the rest of the app ──────────────────────────────────────────────────

export const evidence = {
  /** Called when an SOS starts: records only if the user turned it on beforehand. Never for practice. */
  async onSosStart(sosId: string, test: boolean) {
    set({ ...IDLE, sosId });
    if (!test && await evidence.autoStart()) await start(sosId).catch(() => set({ problem: 'Recording could not start.' }));
  },
  /** One tap on the SOS screen. */
  start: (sosId: string) => start(sosId).catch(() => { set({ problem: 'Recording could not start.' }); return false; }),
  /** During an SOS, stopping needs the PIN, so that whoever holds the phone cannot just switch it off. */
  async stop(pin: string): Promise<string | null> {
    const result = await checkPin(pin);
    if (!result.ok) return result.waitSeconds > 0 ? `Too many tries. Wait ${result.waitSeconds} seconds.` : 'Wrong PIN.';
    void halt();
    return null;
  },
  /** The SOS ended, also with the duress PIN: the recording really stops, it never goes on hidden. */
  onSosEnd() {
    void halt();
    set({ ...IDLE });
  },
  /** After the app was closed: a recording cannot go on, but waiting pieces are still uploaded. */
  async restore(sosId: string | null) {
    if (state.recording) return;
    jobs = JSON.parse((await vault.get('evidence').catch(() => null)) ?? '[]');
    for (const j of jobs) j.stopped = true;
    const j = sosId ? job(sosId) : undefined;
    if (j) set({ ...IDLE, sosId, recorded: j.pieces, uploaded: j.uploaded, problem: 'Recording stopped when IGOT-U closed.' });
    if (jobs.length) { await save(); void upload(); }
  },
  /** The account was removed from this phone. */
  async reset() {
    await halt();
    jobs = [];
    generation += 1;
    current = null;
    uploading = null;
    wakeUploader(); // the old loop ends: nothing is left to upload
    await save();
    try { const dir = new Directory(Paths.document, 'evidence'); if (dir.exists) dir.delete(); } catch { /* nothing to delete */ }
    set(IDLE);
  },
  autoStart: async () => (await vault.get('recordAudio')) === 'yes',
  setAutoStart: (on: boolean) => (on ? vault.set('recordAudio', 'yes') : vault.remove('recordAudio')),
  get: () => state,
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
};

export const useEvidence = () => useSyncExternalStore(evidence.subscribe, evidence.get);
