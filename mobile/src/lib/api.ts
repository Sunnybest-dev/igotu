import { API_URL } from './config';

export interface User { id: string; email: string; fullName: string; phone: string | null; hasSafetyPin: boolean }
export interface AuthResult { token: string; user: User }
export interface Device { id: string; deviceName: string | null; createdAt: string; lastUsedAt: string; current: boolean }
export interface Contact {
  id: string; name: string; phone: string | null; email: string | null; relationship: string | null;
  notifySms: boolean; notifyEmail: boolean; notifyWhatsapp: boolean; priority: number;
  /** The IGOT-U account that accepted this contact's invitation; they also get alerts in the app. */
  appUserName?: string | null;
}
export interface Recording {
  recordingId: string; sosEventId: string; createdAt: string; durationSeconds: number | null;
  uploadStatus: 'PENDING' | 'UPLOADING' | 'COMPLETE'; retentionExpiry: string; pieces?: number;
}
export interface RecordingPiece { chunkIndex: number; url: string; sha256: string | null; recordedAt: string | null }
export interface Invitation { code: string; expiresAt: string; appLink: string; webLink: string }
export interface Connection { connectionId: string; connectedUserName: string }
export type ContactInput = Pick<Contact, 'name' | 'phone' | 'relationship'>;

export interface Position {
  latitude: number; longitude: number; accuracyMeters: number | null; batteryPercent: number | null; recordedAt: string;
}
export interface Delivery {
  id: string; kind: string; channel: string; contactId: string | null; contactName: string | null;
  status: 'QUEUED' | 'SENT' | 'DELIVERED' | 'FAILED'; error: string | null;
}
export interface SosAnswer { contactId: string; name: string; answer: 'COMING' | 'CANNOT' | 'CALLED_SERVICES' | 'RECEIVED' }
export interface SosView { id: string; state: 'ACTIVE' | 'CANCELLED' | 'RESOLVED'; deliveries: Delivery[]; responses: SosAnswer[] }
export interface SosStart {
  sosEventId: string; triggerMethod: string; triggeredAt: string; silent: boolean; test: boolean;
  latitude?: number; longitude?: number; accuracyMeters?: number | null; batteryPercent?: number | null;
}

export interface SafetyTimer {
  id: string; label: string | null; dueAt: string; alertAt: string; state: 'ACTIVE' | 'DONE' | 'ALERTED'; createdAt: string;
}
type Place = { latitude: number; longitude: number };

/** The server answered with an error. `message` can be shown to the user. */
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); this.name = 'ApiError'; }
}
/** No answer: offline, or the server cannot be reached. */
export class OfflineError extends Error {
  constructor() {
    super('Could not reach IGOT-U. Check your internet connection and try again.');
    this.name = 'OfflineError';
  }
}

export const errorMessage = (err: unknown) =>
  err instanceof ApiError || err instanceof OfflineError ? err.message : 'Something went wrong. Please try again.';

// Long, because a sleeping server can need most of a minute to wake up.
const TIMEOUT_MS = 60_000;

let token: string | null = null;
let onSessionEnded: () => void = () => {};

export const setApiToken = (value: string | null) => { token = value; };
/** Called when the server no longer accepts this phone, e.g. it was signed out from another device. */
export const setOnSessionEnded = (handler: () => void) => { onSessionEnded = handler; };

async function call<T>(method: string, path: string, body?: object): Promise<T> {
  const usedToken = token;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let status: number;
  let text: string;
  try {
    const res = await fetch(API_URL + path, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(usedToken ? { Authorization: `Bearer ${usedToken}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    status = res.status;
    text = await res.text();
  } catch {
    throw new OfflineError();
  } finally {
    clearTimeout(timer);
  }

  // The account changed while waiting: this answer belongs to the previous one.
  if (usedToken !== token) throw new OfflineError();

  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not from our server, e.g. a Wi-Fi login page */ }
  if (status >= 200 && status < 300) {
    if (text && data === null) throw new OfflineError();
    return data as T;
  }
  // Only our own JSON 401 counts, not one from a Wi-Fi login page.
  if (status === 401 && usedToken && data?.error) onSessionEnded();
  const detail = data?.details?.[0]?.message;
  throw new ApiError(status, detail ?? data?.error ?? 'The server has a problem. Please try again.');
}

export const api = {
  register: (b: { email: string; password: string; fullName: string; deviceName?: string }) =>
    call<AuthResult>('POST', '/auth/register', b),
  login: (b: { email: string; password: string; deviceName?: string }) => call<AuthResult>('POST', '/auth/login', b),
  logout: () => call<null>('POST', '/auth/logout'),
  me: () => call<User>('GET', '/auth/me'),
  changePassword: (currentPassword: string, newPassword: string) =>
    call<null>('POST', '/auth/password', { currentPassword, newPassword }),
  setSafetyPin: (password: string, pin: string) => call<null>('PUT', '/auth/safety-pin', { password, pin }),
  verifySafetyPin: (pin: string) => call<null>('POST', '/auth/safety-pin/verify', { pin }),

  setDuressPin: (password: string, pin: string | null) => call<null>('PUT', '/auth/duress-pin', { password, pin }),

  startSos: (b: SosStart) => call<unknown>('POST', '/sos', b),
  sos: (id: string) => call<SosView>('GET', `/sos/${id}`),
  sendPositions: (id: string, points: Position[]) => call<null>('POST', `/sos/${id}/locations`, { points }),
  endSos: (id: string, pin: string) => call<{ keepUpdating: boolean }>('POST', `/sos/${id}/resolve`, { pin }),
  endEverySos: (pin: string) => call<null>('POST', '/sos/end-active', { pin }),

  timers: () => call<SafetyTimer[]>('GET', '/timers'),
  startTimer: (b: { id: string; dueAt: string; label: string | null; position?: Place }) => call<SafetyTimer>('POST', '/timers', b),
  extendTimer: (id: string, dueAt: string, pin: string, position?: Place) =>
    call<SafetyTimer>('POST', `/timers/${id}/extend`, { dueAt, pin, position }),
  finishTimer: (id: string, pin: string) => call<SafetyTimer>('POST', `/timers/${id}/finish`, { pin }),

  devices: () => call<Device[]>('GET', '/auth/sessions'),
  signOutDevice: (id: string) => call<null>('DELETE', `/auth/sessions/${id}`),
  signOutOtherDevices: () => call<null>('DELETE', '/auth/sessions'),

  contacts: () => call<Contact[]>('GET', '/emergency-contacts'),
  addContact: (c: ContactInput) => call<Contact>('POST', '/emergency-contacts', c),
  updateContact: (id: string, c: Partial<ContactInput>) => call<Contact>('PATCH', `/emergency-contacts/${id}`, c),
  deleteContact: (id: string) => call<null>('DELETE', `/emergency-contacts/${id}`),
  inviteContact: (id: string) => call<Invitation>('POST', `/emergency-contacts/${id}/invite`),

  previewInvitation: (token: string) =>
    call<{ fromUserName: string; expiresAt: string; emergencyContact: boolean }>('POST', '/connections/invitation/preview', { token }),
  acceptInvitation: (token: string) => call<Connection>('POST', '/connections/invitation/accept', { token }),
  /** People whose alerts this user gets, and who get theirs. */
  connections: () => call<Connection[]>('GET', '/connections'),
  removeConnection: (id: string) => call<null>('DELETE', `/connections/${id}`),
  setPushToken: (token: string | null) => call<null>('PUT', '/auth/push-token', { token }),

  recordings: () => call<Recording[]>('GET', '/recordings'),
  recording: (id: string) => call<Recording & { chunks: RecordingPiece[] }>('GET', `/recordings/${id}`),
  startRecording: (sosEventId: string) => call<Recording>('POST', '/recordings', { sosEventId, mediaType: 'AUDIO_ONLY' }),
  recordingPiece: (id: string, piece: { chunkIndex: number; sizeBytes: number; sha256: string; recordedAt: string }) =>
    call<{ uploadUrl: string }>('POST', `/recordings/${id}/upload`, piece),
  completeRecording: (id: string, durationSeconds: number) => call<Recording>('POST', `/recordings/${id}/complete`, { durationSeconds }),
  deleteRecording: (id: string) => call<null>('DELETE', `/recordings/${id}`),
};
