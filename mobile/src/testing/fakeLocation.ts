import type { Position } from '../lib/api';

/** A stand-in for the phone's location. `move` is what the phone does when it has a new position. */
export const phone = { allowed: true, start: jest.fn(async () => {}), startWhileOpen: jest.fn(async () => {}), stop: jest.fn(async () => {}) };
let listener: (p: Position[]) => Promise<void> = async () => {};
export const onPositions = (l: typeof listener) => { listener = l; };
export const at = (latitude: number, time = Date.now()): Position =>
  ({ latitude, longitude: 3, accuracyMeters: 5, batteryPercent: 80, recordedAt: new Date(time).toISOString() });
export const move = (...points: Position[]) => listener(points);
export const location = {
  allowed: async () => phone.allowed,
  ask: async () => phone.allowed,
  recent: async () => (phone.allowed ? at(1) : null),
  current: () => new Promise<Position>(() => {}), // no satellite signal
  start: () => phone.start(), startWhileOpen: () => phone.startWhileOpen(), stop: () => phone.stop(),
  country: async () => 'NG',
};
