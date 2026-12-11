# IGOT-U Feature Expansion — Architecture

## Structure

```
IGot-U/
├── android/          Kotlin Android app
│   └── app/src/main/java/com/igotu/
│       ├── sos/          SOS engine (single state machine)
│       ├── voice/        Voice trigger provider abstraction + enrollment
│       ├── recording/    Emergency camera/audio recording
│       ├── privacy/      Privacy lockdown
│       ├── connections/  IGOT-U user connections
│       ├── messaging/    Multi-channel notification providers
│       ├── service/      Foreground services
│       ├── ui/           Activities + ViewModels
│       └── data/         Retrofit API service
├── backend/          Node.js / Express / PostgreSQL API
│   └── src/
│       ├── routes/       voice, recordings, connections, privacy, messaging
│       ├── services/     S3 storage (signed URLs)
│       ├── jobs/         Alert sending queue
│       ├── middleware/   Session auth + rate limits
│       └── db/           Knex migrations
└── ARCHITECTURE.md
```

---

## 1. SOS Engine

All trigger methods (button, voice, hardware, notification) call `SosEngine.activate()`.
There is one SOS state machine. Each action (location, recording, push, WhatsApp) runs
in an independent coroutine under `SupervisorJob`. Failure of any single action does NOT
cancel the SOS event or other actions.

```
SOS TRIGGER (any method)
        │
        ▼
   SosEngine.activate()
        │
   ┌────┴────┬──────────┬──────────┐
   ▼         ▼          ▼          ▼
Location  Recording  Contacts   WhatsApp
   │         │          │          │
 (each independent — failure isolated)
```

---

## 2. Voice Trigger

### Architecture

`VoiceTriggerProvider` is an interface. `OnDeviceVoiceTriggerProvider` uses Android
`SpeechRecognizer`. The implementation can be replaced (e.g. with a TFLite wake-word
model) without changing `SosEngine` or `VoiceTriggerService`.

### Android Limitations (enforced — not bypassed)

| Requirement | Implementation |
|---|---|
| Background microphone requires foreground service | `VoiceTriggerService` with `foregroundServiceType="microphone"` |
| Persistent notification mandatory | Built in `VoiceTriggerService.buildNotification()` |
| Android 14+ enforces microphone type at runtime | Declared in manifest |
| SpeechRecognizer session timeout | Service restarts session on `onError` / `onResults` |
| Manufacturer battery kill (MIUI, EMUI, One UI) | Documented; user must grant unrestricted battery |

### Voice Profile Privacy

```
Enrollment audio
      │
      ▼ (in-memory only)
Float embedding (RMS per frame)
      │
      ▼
EncryptedSharedPreferences (AES-256-GCM)
      │
      ▼
Never uploaded to backend by default
```

Raw audio is discarded after embedding extraction. The backend `voice_profiles` table
stores only enrollment status metadata, not the embedding.

### False-Positive Protection

- Phrase confidence threshold (configurable sensitivity: LOW/MEDIUM/HIGH)
- Optional voice profile similarity check (cosine similarity, advisory only)
- Cooldown period between triggers
- Optional countdown with cancel
- All trigger events logged to `voice_trigger_events`

**Voice recognition is NOT a guaranteed identity mechanism.** The app communicates
this clearly in the UI.

---

## 3. Emergency Recording

### Android Limitations (enforced — not bypassed)

| Requirement | Implementation |
|---|---|
| Background camera requires foreground service | `SosService` with `foregroundServiceType="location\|microphone\|camera"` |
| System camera-in-use indicator cannot be hidden | Not attempted — OS indicator is respected |
| Screen-off recording | Possible while foreground service active; manufacturer restrictions documented |

### Upload Resilience

```
Recording → local encrypted file
                │
                ▼
         WorkManager job
         (CONNECTED constraint)
                │
         Network available?
         YES → upload chunks → server confirms
         NO  → job retried automatically (exponential backoff, max 5 attempts)
```

### Access Control

- `recording_access_grants` table controls per-user access
- Every recording endpoint checks ownership
- Access logged to `recording_access_logs`
- Media served via S3 pre-signed URLs (15-minute expiry) — never public URLs

---

## 4. Privacy Lockdown

### What IGOT-U can do (legitimate Android APIs only)

| Mode | Capability | Available |
|---|---|---|
| Notification privacy | Set IGOT-U notification channel visibility | ✅ |
| Recents protection | `FLAG_SECURE` on EmergencyStatusActivity | ✅ |
| Guided settings | Open `Settings.ACTION_SECURITY_SETTINGS` | ✅ |
| Direct app lock | Lock another app | ❌ — requires device-owner |
| App hide/uninstall | Hide or remove another app | ❌ — requires root / device-owner |

The UI clearly states: *"Android may restrict some application-control features."*
`LockdownResult.actions` carries a `limitation` string for every action that could
not be completed, so the UI never falsely claims success.

---

## 5. Connections

- Bidirectional connection rows created on accept
- Default permissions: SOS alerts only — location NOT granted automatically
- Permissions revocable immediately via `PATCH /connections/:id/permissions`
- Invitation tokens: 48-hour expiry, single-use, contain no PII
- QR code data = token only

---

## 6. WhatsApp Integration

### What is implemented (legitimate only)

| Feature | Method |
|---|---|
| Send emergency alert | Android share intent → user confirms |
| Invite contact | Share URL containing short-lived token |
| Automated background send | NOT implemented — requires Meta WhatsApp Business API approval |

`WhatsAppProvider` implements `MessagingProvider`. When WhatsApp Business API
approval is obtained, a `WhatsAppBusinessProvider` can be added behind the same
interface without changing `MessagingOrchestrator`.

---

## 7. Messaging Provider Abstraction

```
MessagingOrchestrator
        │
   ┌────┼────┬────┐
   ▼    ▼    ▼    ▼
Push  IGOT-U WA  SMS
```

Each provider implements `MessagingProvider`. `DeliveryResult.status` is set to
`SENT` (not `DELIVERED`) for channels where delivery confirmation is unavailable.
`DELIVERED` / `READ` are only set when the underlying provider confirms them.

---

## 8. Backend security and alerts

**Accounts**
- Sessions are random tokens stored as hashes in `sessions`. Signing out takes effect at once; unused sessions end after 30 days.
- Changing the password signs out every other device.
- A safety PIN or the password is needed to cancel or resolve an SOS.

**Requests**
- All input is validated (`lib/http.ts`, `lib/fields.ts`). Every async route uses `route()`, so an error cannot crash the server.
- Rate limits count per user after sign-in, and SOS has its own limit. Sign-in and tracking pages count per IP address; this needs the right `TRUST_PROXY_HOPS`.
- Data that belongs to someone else is answered with 404.

**SOS alerts**
- `POST /v1/sos` saves the SOS and its alerts in one transaction. It is safe to repeat with the same `sosEventId`.
- `jobs/outbox.ts` sends the alerts and retries after failures. Statuses are `QUEUED`, `SENT`, `DELIVERED` and `FAILED`, and only report what the provider confirmed.
- To change SMS provider, implement `services/sms/types.ts` and set `SMS_PROVIDER`.
- `/t/:token` is the page contacts open. Links expire after 24 hours, can be revoked, and hide the location once the SOS ends.
- Not built yet: push, email and automatic WhatsApp alerts. They are reported as failed or left out, never as sent.

**Recordings**
- Files go straight to private storage through links that last 15 minutes. A recording is complete only after the server has checked every piece.
- Deleting a recording, or reaching the end of its retention period, deletes the files too.

**Tests:** `npm test` in `backend/` starts its own temporary PostgreSQL.

---

## 9. Permissions Required (Android)

| Permission | Purpose |
|---|---|
| `RECORD_AUDIO` | Voice trigger + audio recording |
| `CAMERA` | Emergency video recording |
| `ACCESS_FINE_LOCATION` | SOS location sharing |
| `FOREGROUND_SERVICE_MICROPHONE` | Background voice listening |
| `FOREGROUND_SERVICE_CAMERA` | Background camera recording |
| `FOREGROUND_SERVICE_LOCATION` | Background location during SOS |
| `POST_NOTIFICATIONS` | Android 13+ notification permission |
| `RECEIVE_BOOT_COMPLETED` | Restart voice service after reboot |

No root, device-admin, accessibility-abuse, or device-owner permissions are used.
