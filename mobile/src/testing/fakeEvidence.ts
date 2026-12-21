import type { EvidenceState } from '../lib/evidence';

/** A stand-in for sound recording, for tests that are not about it. It never records. */
const idle: EvidenceState = { recording: false, sosId: null, startedAt: null, recorded: 0, uploaded: 0, problem: null };
export const PIECE_SECONDS = 10;
export const evidence = {
  onSosStart: jest.fn(async () => {}),
  start: jest.fn(async () => false),
  stop: jest.fn(async () => null),
  onSosEnd: jest.fn(() => {}),
  restore: jest.fn(async () => {}),
  reset: jest.fn(async () => {}),
  autoStart: async () => false,
  setAutoStart: async () => {},
  get: () => idle,
  subscribe: () => () => {},
};
export const useEvidence = () => idle;
