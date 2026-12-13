import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import type { Position } from './api';

/*
 * The phone's position during an SOS. Started by the user's own action, so the
 * "while using the app" permission is enough, also after the phone is locked. The
 * phone shows that its location is in use; IGOT-U never tries to hide that.
 */
const TASK = 'sos-location';
const EVERY_MS = 10_000;

let listener: (points: Position[]) => Promise<void> = async () => {};
export const onPositions = (handler: typeof listener) => { listener = handler; };

async function toPositions(locations: Location.LocationObject[]): Promise<Position[]> {
  const level = await Battery.getBatteryLevelAsync().catch(() => -1);
  return locations.map(({ coords, timestamp }) => ({
    latitude: coords.latitude, longitude: coords.longitude,
    accuracyMeters: coords.accuracy === null ? null : Math.max(0, coords.accuracy),
    batteryPercent: level >= 0 ? Math.round(level * 100) : null,
    recordedAt: new Date(timestamp).toISOString(),
  }));
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(TASK, async ({ data, error }) => {
  if (!error && data?.locations?.length) await listener(await toPositions(data.locations));
});

let watching: Location.LocationSubscription | null = null;

export const location = {
  allowed: async () => (await Location.getForegroundPermissionsAsync()).granted,
  ask: async () => (await Location.requestForegroundPermissionsAsync()).granted,

  /** A recent position without waiting, for the first alert. */
  async recent(): Promise<Position | null> {
    if (!(await location.allowed())) return null;
    const last = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 });
    return last ? (await toPositions([last]))[0] : null;
  },
  async current(): Promise<Position> {
    return (await toPositions([await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High })]))[0];
  },

  /** Keeps going while the phone is locked. */
  async start() {
    await Location.startLocationUpdatesAsync(TASK, {
      accuracy: Location.Accuracy.High, timeInterval: EVERY_MS, distanceInterval: 0,
      showsBackgroundLocationIndicator: true, pausesUpdatesAutomatically: false,
      foregroundService: { notificationTitle: 'IGOT-U', notificationBody: 'IGOT-U is using your location.' },
    });
  },
  /** Only while the app is open. */
  async startWhileOpen() {
    watching?.remove();
    watching = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.High, timeInterval: EVERY_MS, distanceInterval: 0 },
      l => { void toPositions([l]).then(listener).catch(() => {}); },
    );
  },
  async stop() {
    watching?.remove();
    watching = null;
    if (await Location.hasStartedLocationUpdatesAsync(TASK)) await Location.stopLocationUpdatesAsync(TASK);
  },

  /** The country the phone is in, for example "NG". Needs internet. */
  async country(p: Position): Promise<string | null> {
    const [place] = await Location.reverseGeocodeAsync({ latitude: p.latitude, longitude: p.longitude });
    return place?.isoCountryCode ?? null;
  },
};
