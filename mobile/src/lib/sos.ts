import * as Crypto from 'expo-crypto';
import { useSyncExternalStore } from 'react';
import { AppState, Vibration } from 'react-native';
import { api, ApiError, OfflineError, Position, setApiToken, SosView } from './api';
import { location, onPositions } from './location';
import { evidence } from './evidence';
import { checkPin } from './pin';
import { vault } from './vault';

/*
 * Runs an SOS on this phone. It lives outside the screens, so it carries on when the
 * app is locked, in the background, or started again after being closed.
 */
export const COUNTDOWN_SECONDS = 5;
const POLL_MS = 8_000;
const RETRY_MS = [1_000, 2_000, 4_000, 8_000, 15_000];
const MIN_GAP_MS = 8_000; // iPhones report every second
const QUIET_MS = 60_000; // a phone that lies still may report nothing
const MAX_WAITING = 1_000;
const BATCH = 100;

interface Sos { id: string; startedAt: string; silent: boolean; test: boolean; accepted: boolean }
export interface SosState {
  phase: 'idle' | 'countdown' | 'active';
  /** False during a silent SOS, until the user asks to see it. */
  visible: boolean;
  secondsLeft: number;
  sos: Sos | null;
  view: SosView | null;
  /** The last try to reach the server failed. */
  offline: boolean;
  located: 'starting' | 'on' | 'denied';
  position: Position | null;
  /** Why a practice could not start. */
  notice: string | null;
}
const IDLE: SosState = {
  phase: 'idle', visible: false, secondsLeft: 0, sos: null, view: null, offline: false, located: 'starting',
  position: null, notice: null,
};

let state = IDLE;
const listeners = new Set<() => void>();
const set = (change: Partial<SosState>) => {
  state = { ...state, ...change };
  listeners.forEach(l => l());
};
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
/** Never let a slow or failing sensor delay an alert. */
const soon = <T>(p: Promise<T>, ms: number) => Promise.race([p.catch(() => null), wait(ms).then(() => null)]);

let countdown: ReturnType<typeof setInterval> | undefined;
let polling: ReturnType<typeof setInterval> | undefined;
let sending: Promise<unknown> | null = null;
/** Positions not yet on the server, and the SOS they belong to. */
let waiting: Position[] = [];
let trackedId: string | null = null;
let flushing = false;
let tracking = false;

const current = (id: string) => state.sos?.id === id;

// One after the other, so a slow save cannot bring back an SOS that has ended.
let saving: Promise<unknown> = Promise.resolve();
const remember = (sos: Sos | null) => {
  saving = saving.then(() => (sos ? vault.set('sos', JSON.stringify(sos)) : vault.remove('sos'))).catch(() => {});
  return saving;
};

// Timers can stop while the app is in the background; a new position then wakes the next try.
let wake = () => {};
const waitOrWake = (ms: number) => Promise.race([wait(ms), new Promise<void>(resolve => { wake = resolve; })]);

// ── Starting ─────────────────────────────────────────────────────────────────

function begin({ silent = false, test = false } = {}) {
  if (state.phase === 'active') return set({ visible: true });
  if (state.phase === 'countdown') return;
  if (silent && !test) return activate(true, false);
  set({ ...IDLE, phase: 'countdown', visible: true, secondsLeft: COUNTDOWN_SECONDS });
  Vibration.vibrate(200);
  countdown = setInterval(() => {
    if (state.secondsLeft > 1) {
      Vibration.vibrate(200);
      return set({ secondsLeft: state.secondsLeft - 1 });
    }
    Vibration.vibrate(600);
    activate(false, test);
  }, 1000);
}

function cancelCountdown() {
  if (state.phase !== 'countdown') return;
  clearInterval(countdown);
  set(IDLE);
}

function activate(silent: boolean, test: boolean) {
  clearInterval(countdown);
  const sos: Sos = { id: Crypto.randomUUID(), startedAt: new Date().toISOString(), silent, test, accepted: false };
  set({ ...IDLE, phase: 'active', visible: !silent, sos });
  void remember(sos);
  run(sos);
  void evidence.onSosStart(sos.id, test);
}

function run(sos: Sos) {
  trackedId = sos.id;
  waiting = [];
  if (!sos.accepted) sending = send(sos);
  // Asking for permission shows a dialog, so it must not come before the alert.
  tracking = false;
  if (!sos.test) void track(sos.id);
  clearInterval(polling);
  polling = setInterval(() => { void tick(); }, POLL_MS);
  void tick();
}

async function sendOnce(sos: Sos) {
  const recent = sos.test ? null : state.position ?? await soon(location.recent(), 1500);
  await api.startSos({
    sosEventId: sos.id, triggerMethod: 'BUTTON', triggeredAt: sos.startedAt, silent: sos.silent, test: sos.test,
    ...(recent ? {
      latitude: recent.latitude, longitude: recent.longitude,
      accuracyMeters: recent.accuracyMeters, batteryPercent: recent.batteryPercent,
    } : {}),
  });
}

/** Tries until the server has the SOS. Repeating is safe: the server alerts people only once. */
async function send(sos: Sos) {
  for (let tries = 0; current(sos.id); tries++) {
    try {
      await sendOnce(sos);
      if (!current(sos.id)) return;
      const accepted = { ...sos, accepted: true };
      set({ sos: accepted, offline: false });
      await remember(accepted);
      void tick();
      return;
    } catch (err) {
      if (!current(sos.id)) return;
      if (sos.test && err instanceof ApiError && err.status < 500) {
        finish();
        return set({ notice: err.message });
      }
      set({ offline: true });
      await waitOrWake(RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
    }
  }
}

// ── While it is on ───────────────────────────────────────────────────────────

async function track(id: string) {
  if (tracking) return;
  tracking = true;
  try {
    if (!(await location.allowed()) && !(await location.ask())) return set({ located: 'denied' });
    if (current(id)) await location.start();
    if (!current(id)) return;
    const now = await soon(location.current(), 20_000);
    if (now) await addPositions([now]);
  } catch {
    tracking = false; // for example, location is switched off; the next tick tries again
  }
}

async function addPositions(points: Position[]) {
  if (!trackedId) await restore(); // the phone started the app only to hand over positions
  if (!trackedId) return;
  for (const p of points) {
    const last = waiting.at(-1) ?? state.position;
    if (last && Math.abs(Date.parse(p.recordedAt) - Date.parse(last.recordedAt)) < MIN_GAP_MS) continue;
    waiting.push(p);
    if (state.sos) set({ position: p, located: 'on' });
  }
  if (waiting.length > MAX_WAITING) waiting = waiting.slice(-MAX_WAITING);
  if (state.sos && !state.sos.accepted) wake();
  await flush();
}
onPositions(addPositions);

async function flush() {
  const id = trackedId;
  if (flushing || !id || waiting.length === 0 || (state.sos && !state.sos.accepted)) return;
  flushing = true;
  try {
    while (trackedId === id && waiting.length > 0) {
      const batch = waiting.slice(0, BATCH);
      await api.sendPositions(id, batch);
      waiting = waiting.filter(p => !batch.includes(p));
    }
    if (current(id)) set({ offline: false });
  } catch (err) {
    if (err instanceof OfflineError) {
      if (current(id)) set({ offline: true });
    } else if (err instanceof ApiError && (err.status === 409 || err.status === 404) && trackedId === id) {
      finish(); // it was ended, perhaps from another phone
    }
  } finally {
    flushing = false;
  }
}

async function tick() {
  const sos = state.sos;
  if (!sos || AppState.currentState === 'background') return;
  void flush();
  if (!sos.test && state.located !== 'denied') void track(sos.id);
  const last = state.position ? Date.parse(state.position.recordedAt) : 0;
  if (!sos.test && state.located !== 'denied' && Date.now() - last > QUIET_MS && await location.allowed().catch(() => false))
    void location.current().then(p => addPositions([p])).catch(() => {});
  if (!state.sos?.accepted) return;
  try {
    const view = await api.sos(sos.id);
    if (!current(sos.id)) return;
    if (view.state !== 'ACTIVE') return finish();
    set({ view, offline: false });
  } catch (err) {
    if (current(sos.id) && err instanceof OfflineError) set({ offline: true });
  }
}

// ── Ending ───────────────────────────────────────────────────────────────────

/** Throws with a message for the user when the SOS goes on. */
async function end(pin: string) {
  const sos = state.sos;
  if (!sos) return;
  const { id } = sos;
  try {
    finish((await api.endSos(id, pin)).keepUpdating);
  } catch (err) {
    const neverArrived = !state.sos?.accepted && (err instanceof OfflineError || (err instanceof ApiError && err.status === 404));
    if (!neverArrived) throw err;
    if ((await checkPin(pin)).ok) {
      const lastTry = sending;
      finish();
      void confirmEnd(id, pin, lastTry); // a try that seemed to fail may have arrived after all
      return;
    }
    // Not the safety PIN, but maybe the duress PIN, which this phone does not know on
    // purpose. Only the server can tell, so without it the answer stays "no connection".
    if (err instanceof OfflineError) throw err;
    await sendOnce(sos);
    finish((await api.endSos(id, pin)).keepUpdating);
  }
}

async function confirmEnd(id: string, pin: string, lastTry: Promise<unknown> | null) {
  await lastTry?.catch(() => {});
  for (let i = 0; i < 100; i++) {
    try {
      await api.endSos(id, pin);
      return;
    } catch (err) {
      if (!(err instanceof OfflineError)) return; // it never arrived, which is fine
      await wait(5_000);
    }
  }
}

/** `keepUpdating`: the duress PIN was used. Show nothing, but keep sending while the app is open. */
function finish(keepUpdating = false) {
  clearInterval(polling);
  clearInterval(countdown);
  const id = state.sos?.id;
  trackedId = keepUpdating && id ? id : null;
  if (!trackedId) waiting = [];
  tracking = false;
  set(IDLE);
  evidence.onSosEnd();
  void remember(null);
  void location.stop().then(() => { if (trackedId && !state.sos) return location.startWhileOpen(); }).catch(() => {});
}

// ── After the app was closed ─────────────────────────────────────────────────

async function restore() {
  const saved = await vault.get('sos').catch(() => null);
  if (!saved && state.phase === 'idle') void evidence.restore(null); // recordings still waiting to upload
  if (!saved || state.phase !== 'idle') return;
  const token = await vault.get('token');
  if (!token) return;
  setApiToken(token);
  if (state.phase !== 'idle') return; // another call was faster
  const sos: Sos = JSON.parse(saved);
  set({ ...IDLE, phase: 'active', visible: !sos.silent, sos });
  run(sos);
  void evidence.restore(sos.id);
}

export const sos = {
  begin, cancelCountdown, end, restore,
  hide: () => { if (state.sos?.silent) set({ visible: false }); },
  clearNotice: () => set({ notice: null }),
  /** The account was removed from this phone. */
  reset: () => { finish(); void evidence.reset(); },
  get: () => state,
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
};
export const useSos = () => useSyncExternalStore(sos.subscribe, sos.get);

export const silentSos = {
  enabled: async () => (await vault.get('silentSos')) === 'yes',
  set: (on: boolean) => (on ? vault.set('silentSos', 'yes') : vault.remove('silentSos')),
};
