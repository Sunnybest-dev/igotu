# IGOT-U mobile app

One app for Android and iPhone, built with Expo (React Native) and TypeScript.

## Try it

1. Start the backend on your computer: in `backend/`, run `npm run dev:local`. It prints an address.
2. In `mobile/`, copy `.env.example` to `.env.local` and put that address in it.
3. Build and install the app. Expo Go does not work, because it has no database encryption.
   - Android phone connected by USB, with USB debugging on: `npm run android`
   - iPhone: needs a Mac (`npm run ios`) or Expo's cloud builds (`npx eas-cli build --profile development`)
4. After that, `npm start` is enough for changes that are not in `app.json` or the packages.

Phone and computer must be on the same Wi-Fi, and Windows Firewall must allow Node.js on private networks.

## Checks

`npm test`, `npm run typecheck`, `npm run lint`, and `npm run test:live` while the local backend is running.

## How the security works

| What | Where |
| --- | --- |
| Sign-in token, PIN hash and database key are in the iPhone Keychain or encrypted by the Android Keystore, and never in a backup | `src/lib/vault.ts` |
| Offline data is in a database encrypted with SQLCipher. The app refuses to store anything if the encryption is missing | `src/lib/database.ts` |
| The PIN opens the app and ends an SOS. Wrong tries lead to longer and longer waits, but never sign the user out, as that would switch SOS off | `src/lib/pin.ts` |
| Fingerprint or face unlock turns itself off when one is added to the phone | `src/lib/vault.ts` |
| The app locks at start and after 30 seconds in the background. Its screens are removed while locked | `src/state/appLock.tsx` |
| Screenshots and screen recording are blocked, and the app is hidden in the list of recent apps | `src/app/_layout.tsx` |
| Released apps only talk to the backend over https | `src/lib/config.ts` |

## How SOS works

| What | Where |
| --- | --- |
| Hold the button for 2 seconds, then a 5-second countdown that can be cancelled. Works from the lock screen too, without the PIN | `src/components/SosButton.tsx`, `src/state/appLock.tsx` |
| Keeps trying until the server has the SOS, also after the app was closed. Repeats are safe: the server alerts people once | `src/lib/sos.ts` |
| Position every 10 seconds, also while the phone is locked; saved while offline and sent later | `src/lib/location.ts` |
| Ending needs the safety PIN. The duress PIN looks the same on the phone, but the SOS goes on and contacts are warned | `src/lib/sos.ts`, `src/app/duress-pin.tsx` |
| Silent SOS: no countdown, sound or vibration; hold the button again to see it | `src/lib/sos.ts` |
| Without internet: one tap opens a text to the contacts in the phone's own app | `src/screens/SosScreen.tsx` |
| Safety timer: "check in within 1 hour". The phone reminds 10 minutes before and at the time; 5 minutes after it, the server alerts the contacts with the last known place, even if the phone is off. Checking in or adding time needs the PIN; the duress PIN looks the same but alerts quietly | `src/app/timer.tsx`, `src/lib/reminders.ts` |
| App alerts: a contact who has IGOT-U accepts an invitation the user shares, then gets a push as well as each text. Never matched by phone number. Tapping the push opens the live status page | `src/lib/push.ts`, `src/app/join.tsx`, `src/app/contacts.tsx` |
| Sound recording during an SOS: off until the user turns it on in Account. Always shown on the SOS screen with a red dot, the time and how much is stored. Recorded in 10-second pieces, each uploaded at once with its SHA-256, and deleted from the phone after upload. Stopping needs the safety PIN; the SOS stays on. Never in practice mode and never hidden | `src/lib/evidence.ts`, `src/screens/SosScreen.tsx`, `src/app/recordings.tsx` |

### Before app alerts work in a real build

1. Run `npx eas init` once. It adds the project id to `app.json`; without it the app cannot get a push token and says so.
2. For Android, add the Firebase (FCM) credentials to the EAS project: `npx eas credentials`. Expo Go cannot receive pushes on Android.
3. The server sends through Expo's free push service (`PUSH_PROVIDER=expo`, the default in production).

### Before sound recording works

The server needs private storage for the pieces: an S3 bucket, or an S3-compatible one such as
Cloudflare R2. Set `RECORDINGS_BUCKET`, `AWS_REGION`, `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`,
and for R2 also `S3_ENDPOINT`. Without it the phone keeps the pieces and keeps trying.

Not built yet: end-to-end encryption of recordings, and sharing a recording with a person. The emergency numbers in
`src/lib/emergencyNumbers.ts` must be confirmed with each national authority before launch. Background
location has only been tested in code, not on a real phone.

Do not edit the `android/` and `ios/` folders in here: they are generated from `app.json`.
