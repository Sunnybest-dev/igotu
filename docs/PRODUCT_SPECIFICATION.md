# IGOT-U product specification

**You're Never Alone.** · Version 1, 11 December 2026 · Status: draft for founder review

**How to read this document**

- **Scope:** IGOT-U is for people in any country. It is built for worldwide use from the start. Nigeria is the first market it is tuned for, as the founder's brief asks. Everything that differs by country sits in a *country pack* (section 8.3).
- **Evidence:** linked facts come from web research in December 2026, mostly search summaries and secondary sources. Not every source was read in full, so open the source before relying on one. Items marked **[estimate]** are planning judgements, not quotes. Items marked **[verify]** need checking at the source before anyone relies on them.
- **Legal:** this is not legal advice. Section 10 lists what qualified lawyers must review.
- **"Built"** means the code exists on the `backend-security-hardening` branch. It is not live.

---

## 1. Executive product assessment

**Verdict: worth building, if it is narrowed.** The need is real, and most of the brief is possible. It is too much for a first release, and five items cannot work as written.

### What must be true for IGOT-U to succeed

1. **An alert must arrive.** Every other feature is secondary. The product should be judged on one number: the share of SOS alerts that a human acknowledges within two minutes.
2. **The user must trust it with their location.** A safety app that leaks location, or helps a controlling partner, is worse than no app.
3. **It must never promise what it cannot do.** IGOT-U reaches people who can help. It does not send police, and cannot guarantee a response.

### The five changes that matter most

| As written | Problem | Recommended instead |
|---|---|---|
| Voice activation that always listens | iOS does not allow a reliable version. Android needs a permanent notification and drains the battery. | Optional on Android. On iPhone: Siri shortcut, Action Button, widget, Apple Watch. |
| Background video evidence | iOS stops the camera when the app leaves the screen | Video while the app is open, audio when it is not |
| Last location of a powered-off phone | Impossible: a phone that is off cannot report | Frequent updates during a session, a final update at low battery, and a server alert when updates stop |
| Permanent watermark on evidence | Burning a watermark in changes the file, which weakens it as evidence | Keep the original untouched and signed. Put the watermark on every shared copy. |
| Identity document at registration | Stops people in danger from signing up, and creates a store of sensitive data | SOS needs only a phone number or email. ID checks only for roles that need trust. |

### Main business risks

- **A crowded market.** Nigeria alone has [Reskua](https://play.google.com/store/apps/details?id=com.betacarry.reskua), [Urikaa](https://www.urikaa.org/), [SOS NAIJA](https://sosnaija.ng/), [Amba](https://ambaapp.com/), [VesnaGuard](https://www.vesnaguard.com/) and others. Reskua already lists a duress PIN. Features alone will not set IGOT-U apart; reliability can.
- **The name.** "i-gotU" has been used for GPS trackers by another company, which is close to this product. **Get a trademark search before spending on branding. [verify]**
- **The tagline.** "You're Never Alone" can read as a guarantee. Keep it, but pair it with plain limits in the app and terms, and have a lawyer review it.

---

## 2. Feature-by-feature evaluation

**Verdicts:** ✅ build as intended · 🟡 build with limits · 🔁 redesign · ⏳ later

### 2.1 Original features

| Feature | Objective | Verdict | Assessment | Phase |
|---|---|---|---|---|
| Emergency SOS | Reach help fast | ✅ | The core. Server side built: texts, retries, true delivery status. Push and the app screens are next. | 1 |
| Safety Circle | Trusted people | ✅ | The backend has two separate lists, "contacts" and "connections". Merge them into one circle, so users are not confused in a crisis. | 1 |
| Real-time location | Find the person | ✅ | During an SOS or a journey only. Never permanent by default. | 1 |
| Safe Journey | Notice when someone does not arrive | ✅ | The server holds the timer, so it works even if the phone is destroyed. | 2 |
| Safety check-ins | Notice silence | ✅ | Same engine as Safe Journey. | 1 (simple timer), 2 (scheduled) |
| Community alerts | Warn others nearby | 🔁 | High harm potential: false accusations, mob violence, panic. Needs moderation staff. Start with verified sources only. | 4 |
| Verified security providers | Professional help | 🔁 | Start with a directory of licensed firms. Live dispatch needs contracts and round-the-clock staff. | 3 directory, 4 dispatch |
| Emergency service directory | The right number | ✅ | Cheap and valuable. Needs an owner who re-checks every number. | 1 |
| Family location sharing | Daily reassurance | 🟡 | Store rules against tracking apps apply (section 10.4). Must be mutual, visible and easy to stop. | 2 |
| AI Safety Assistant | Guidance | 🟡 | Guidance from approved content only. It must never decide whether an SOS is real. | 3 |
| Emergency notifications | Alerts that get noticed | 🟡 | iPhone alerts that sound in silent mode need [Apple's approval](https://developer.apple.com/forums/thread/792320). Apply early. | 1 |
| Response dashboard | Coordinate | ✅ | First for support and abuse handling, later for organizations. | 1 basic, 4 full |

### 2.2 Founder requirements

**A. Registration and identity verification: 🔁 redesign as steps**

- *Objective:* know that people are who they say.
- *Limit:* demanding a government ID before SOS excludes those most at risk, and each stored document is a liability.
- *Recommendation:* four trust levels (section 6). SOS works at the lowest. IGOT-U stores the result of a check, not the document.

**B. Voice recognition: 🟡 Android option, with different tools on iPhone**

| Requirement | What is realistic |
|---|---|
| User-defined phrase | Possible on Android with on-device recognition. Two or three uncommon words work best. |
| Voice authentication | Weak, and it fails when it matters: a frightened, hoarse or whispering voice does not match. **Never let a failed voice match block an SOS.** Use it at most to shorten the countdown. |
| Anti-spoofing and replay | Real protection asks the speaker to repeat random words, which is wrong in an emergency. The harm from a replay is a false alarm, so handle it as one: countdown, PIN to cancel, rate limits. |
| Accidental activation | Countdown of 5 to 10 seconds with sound and vibration, then a PIN to stop it. |
| Background listening, Android | Needs a visible microphone notification. It cannot restart by itself after a reboot on recent versions. Some phone makers stop background apps. |
| Background listening, iPhone | Not dependable and likely to fail review. Use "Hey Siri, *phrase*" through a shortcut. |
| Backup activation | Hold button, widget, notification button, Action Button, watch, later a Bluetooth button. |

The voice code in the old Kotlin app only measures loudness and cannot recognise a person. Do not carry it over.

**C. Recording and evidence: 🟡 build with limits**

- *iPhone:* video only while the app is on screen ([Apple](https://developer.apple.com/forums/thread/61406)); audio can continue in the background.
- *Android:* video and audio can continue behind a visible notification. Recent versions restrict *starting* them from the background, so the user's SOS action must start them.
- Record in pieces of about 10 seconds and upload each one at once, so evidence survives a smashed phone. The server side of this is built.
- Contacts see a recording only if the user granted it beforehand, or grants it later.
- No covert mode. The old app's text "Silent Recording" must go.

**D. Facial recognition: 🔁 split into three different things**

| Term | Question it answers | Use in IGOT-U |
|---|---|---|
| **Facial identification** (one to many) | "Who is this face, out of everyone?" | **No.** This is surveillance, with serious legal and misidentification risk. |
| **Facial verification** (one to one) | "Is this selfie the person on this ID?" | Yes, once, at trust level 2, by a specialist provider with liveness detection. Consent required, always with an alternative. |
| **Device biometrics** (Face ID, fingerprint) | "Is this the phone's owner?" | Yes, for app lock. The phone does the matching, and IGOT-U never receives a face or fingerprint. |

IGOT-U should store **no biometric templates of its own**. Always offer a PIN: faces fail in the dark, with injuries and with coverings. An attacker can also hold a phone to a victim's face, so **cancelling an SOS must need the PIN, never a face or fingerprint**.

**E. Safety Circle: ✅ build**

- Five people at first, each reached by app, by text, or both. The backend currently allows 20 contacts; set this to five and make it adjustable.
- Permissions per person: SOS alerts (on), location during SOS (on), journeys (off), recordings (off), everyday location (off).
- Each person must accept. They can leave at any time.
- Contacts answer with **"I'm on it"**, **"I can't help"** or **"I called emergency services"**. Everyone in the circle sees the answers.
- No answer in 60 to 120 seconds: alert again, louder, then move to the next person.

**F. Last known location: 🟡 an honest version**

- **Live** means received within the last 30 seconds during an active session. Anything older is labelled **"Last known, 14 minutes ago"** in a different colour. Never show an old point as live.
- Update about every 10 seconds in an SOS and every 30 to 60 seconds on a journey. Send one final update at 15% and at 5% battery. **[estimate, tune on real phones]**
- Points are saved on the phone when offline and sent later with their original times.
- If updates stop, the server tells the circle: *"Ada's phone stopped updating at 21:04. This can mean no signal, a flat battery, or trouble."* State the fact, not a conclusion.
- Apple and Google do not let other apps read their device-finding networks. Provide a guided shortcut to Find My and Find Hub, and ask users to switch them on during setup.

**G. Background safety services: 🟡 possible with platform limits**

| Service | Android | iPhone |
|---|---|---|
| Location in a session | Foreground service with notification | Allowed, with the blue indicator |
| Timers and check-ins | Run on the **server**; the phone only shows them | Same |
| Retry when back online | Background work, timing decided by the system | Same, less predictable |
| After the user force-closes the app | Often stops | Mostly stops |

So the rule is: **anything that must happen is scheduled on the server, never only on the phone.** Microphone and camera start only from a user action.

**H. Emergency connectivity: 🔁 redesign around SMS**

| Idea | Reality |
|---|---|
| Join any nearby Wi-Fi | Apps cannot do this silently. IGOT-U will not attempt to get around passwords. |
| List Wi-Fi networks | Limited on Android, not available to ordinary iPhone apps |
| Approved networks | The phone already rejoins these. Help the user save trusted ones beforehand. |
| Open public Wi-Fi | Risky and often needs a login page. Offer the system Wi-Fi screen; the user decides. |

What works, in order: (1) mobile data or Wi-Fi with retries; (2) **a text from the phone itself**, automatic on Android if Google approves, and one tap to confirm on iPhone; (3) a normal phone call; (4) the phone's own satellite SOS, where the model and country support it; (5) a saved queue that sends later. The app always shows which one is working.

**I. Emergency privacy protection: ✅ build as guidance plus account lock**

- *Built:* sign out one device or all others at once.
- *Add:* "My phone was taken" on the web. After sign-in it ends sessions, hides the circle and evidence, and shows next steps. Active alerts and evidence uploads continue.
- *Bank help:* a list of official block codes and phone numbers for each country. There is **no general code from Nigeria's central bank**; [a fact-check found](https://dailytrust.com/?p=1123780) that the code people share belongs to one bank. Published lists disagree, so confirm every code with the bank and show the date it was checked.
- IGOT-U never asks for card numbers, PINs or bank passwords, never deletes messages, and never removes banking apps.
- The unused remote factory reset in the old code must not be connected: it could be used to destroy a victim's evidence.

**J. Evidence integrity: ✅ high priority, redesigned** (full design in section 9.4)

- The **original** is hashed, signed and never changed.
- Every **shared copy** carries the visible IGOT-U mark, evidence ID, time and, if allowed, location.
- A public page checks whether a file matches the sealed original.

---

## 3. Features that are technically feasible

**Ready to build with known technology:** SOS by button, widget and shortcut · safety circle · location during sessions · server timers · push, text and email alerts · tracking page · acknowledgement and escalation · app lock · duress PIN · medical profile · emergency directory · encrypted evidence · hashing and signatures · account lock · admin dashboard.

**Feasible, but depends on someone else's approval:**

| Feature | Who decides | What to do |
|---|---|---|
| iPhone alerts that break through silent mode | Apple | Apply in month one |
| Automatic texts from Android | Google, [case by case](https://support.google.com/googleplay/android-developer/answer/9047303) | Declare "physical safety" use. Have server texts ready if refused. |
| Background location | Google [asks for justification](https://support.google.com/googleplay/android-developer/answer/9799150?hl=en) | Prepare a video and a clear in-app explanation |
| Texts that reach Nigerian do-not-disturb numbers | Mobile networks, through the SMS provider | Register the sender name; [at least two weeks](https://help.africastalking.com/en/articles/2241664-does-africa-s-talking-support-sending-of-sms-to-dnd-numbers-in-nigeria) |
| Direct link to emergency services | Government bodies | Long partnership work, phase 4 |

---

## 4. Features requiring limitations or redesign

| Requirement | What cannot be done | What we do | What we tell users |
|---|---|---|---|
| Always-on voice | Reliable on iPhone | Siri shortcut; optional on Android | "Voice is a backup. Practise the button." |
| Voice as identity | Secure or dependable under stress | PIN | Nothing; not offered as security |
| Background video | On iPhone | Audio continues, video while open | Shown before recording starts |
| Powered-off location | Any fresh position | Last known, with its time | "Last known", never "live" |
| Silent Wi-Fi connection | Everywhere | Text fallback | "Connected by: text message" |
| Watermark on the original | Without altering evidence | Watermark on copies | Explained on export |
| Proof that events are real | By any hash or watermark | Prove the file is unchanged | "Shows the file has not changed, not that events are true" |
| Automatic police dispatch | No public connection exists | One tap to call; circle is asked to call | "IGOT-U does not contact the police for you" |
| Deleting bank apps or messages | Unsafe, and not possible on iPhone | Block codes and account lock | Guidance screen |
| Spying on a partner or employee | Banned by the stores | Mutual, visible sharing | Sharing status always on screen |

---

## 5. Recommended additional features

**Essential (phase 1)**

| Feature | Why |
|---|---|
| **Duress PIN** | Appears to cancel the SOS while it continues. Contacts are told: "Do not call or text this phone." The screen must look exactly the same as a real cancel. |
| **Silent SOS** | No sound, flash or visible change. Chosen in setup, not during danger. |
| **Acknowledgement and escalation** | Turns "sent" into "someone is coming" |
| **Practice mode** | Sends a clearly marked test. Finds wrong numbers and silent phones before an emergency. |
| **Readiness check** | Warns when permissions, battery settings, notifications or contacts would make an SOS fail |
| **Quick exit and neutral notifications** | Protects people living with an abuser |
| **Sharing reminder** | Regular notice of who can see your location |

**Important (phase 2 and 3)**

| Feature | Notes | Phase |
|---|---|---|
| Medical profile | Blood type, allergies, conditions. Optional, shown only to chosen people during an SOS. | 2 |
| Wearables | Apple Watch first, then Wear OS | 2 |
| Bluetooth panic button | Use an existing certified button; do not make hardware | 3 |
| Offline guide | Emergency numbers and first steps without internet | 2 |
| Local languages | English first, then by market: Pidgin, Hausa, Yoruba, Igbo, French, Swahili | 2 |
| Phone stolen or hacked guide | With country-specific bank help | 2 |
| Child and family controls | Separate design, parental consent and store rules | 3 |

**Later or with caution (phase 4)**

- **Organization safety:** staff, schools, estates, transport. The best source of income. The employer sees a worker's location only during an SOS or an agreed shift.
- **AI classification:** may sort and summarise for a human. It must never lower, delay or close an alert.
- **Verified incident reports** and **service integrations:** need partners and moderation staff.

**Every extra feature named in the brief**

| Feature | Verdict | Phase |
|---|---|---|
| Silent SOS, duress PIN, escalation, contact acknowledgement | Essential | 1 |
| Emergency location history | Essential: the trail during an event, deleted after 30 days. No everyday history. | 1 |
| Offline emergency mode | Essential: saved alerts, phone text, emergency numbers. Full offline guide later. | 1, then 2 |
| Scheduled family check-ins | Important; same server timer as journeys | 2 |
| Medical profile, device compromise guidance | Important | 2 |
| Wearables | Optional | 2 |
| Evidence management | Important: basic list first, full vault later | 1, then 3 |
| Bluetooth panic buttons, child and family controls | Optional | 3 |
| Security organization partnerships | Later: directory, then dispatch | 3, then 4 |
| Response management, organization and employee safety | Later, and the main source of income | 4 |
| AI classification, verified incident reports, emergency service integrations | Later, with human control | 4 |

**Not recommended:** face search, hidden recording, an offender database, crime prediction by area or person, and remote factory reset.

---

## 6. User registration and identity verification

### 6.1 Trust levels

| Level | Needed | Unlocks |
|---|---|---|
| **0 Start** | Phone or email, name, confirmation of age 18+ | SOS, circle, tracking page. **The free safety core is complete here.** |
| **1 Confirmed** | Code sent to the phone and email | Inviting others, recovery, public-facing name |
| **2 Verified person** | Government ID and selfie check by a provider | Verified badge, community reports, organization roles |
| **3 Verified organization** | Company registration, licence, named responsible person, manual review | Provider listing, dispatch, dashboards |

Profile photo: optional. Date of birth: ask only for confirmation of age at level 0. Level 2 takes it from the ID.

### 6.2 Flow at level 2

1. Explain why, what is collected, who processes it and how long it is kept.
2. Ask for separate, explicit consent for the face check. Offer manual review as the alternative.
3. The provider's own screen captures the ID and the selfie, with liveness detection.
4. The provider answers our **server**, never the app.
5. IGOT-U stores: result, provider, reference, ID type, country and date. **No ID image, no full ID number, no selfie.** Agree in writing that the provider deletes its copies.

### 6.3 Providers

| Need | Candidates | Notes |
|---|---|---|
| Nigeria and other African countries | Smile ID, Dojah, Youverify, Prembly | Get written quotes. [Published comparisons](https://neobottech.org/blog/smile-id-vs-prembly-vs-youverify-benchmarking-latency-nimc-downtime-handling-and-muluprmwrzk5) put a NIN check near ₦75 to ₦120. |
| Rest of the world | Veriff, Onfido (Entrust), Sumsub, Stripe Identity, Didit | Names from general knowledge, not compared yet. Didit advertises [one price for every country](https://didit.me/solutions/countries/nigeria/). |

Hide the provider behind one interface, as the SMS code does already. Compare on failed-check billing, uptime of the national ID service, deletion terms and where data is kept. Confirm each provider is authorised for national ID lookups **[verify]**.

### 6.4 Account recovery

Recovery is how most accounts are stolen. Use two confirmed channels plus a 24-hour delay with a warning to all devices. Never let a circle member recover an account, since that person may be the abuser.

---

## 7. Application navigation and user flows

### 7.1 Navigation

Four tabs: **Home** (SOS) · **Circle** (people and map) · **Journey** · **Me** (evidence, medical, privacy, settings).

The SOS button is on Home, in a widget, on the lock-screen notification and in shortcuts. It is never more than one step away, and **never behind the app lock**. Starting an SOS needs no sign-in step; ending one needs the PIN.

### 7.2 Flows

**First use (target: under two minutes)**
Welcome → name and phone or email → add one person → choose a PIN → try a practice SOS → done. Permissions are requested when first needed, each with one plain sentence. Everything else waits.

**Registration**
Name → phone or email → code → age confirmation and privacy summary → PIN. If the code is slow, the person can continue and confirm later.

**Identity verification (only when a feature needs it)**
Why it is needed → consent → ID and selfie in the provider's screen → "We are checking" → verified, try again, or manual review. The full steps are in section 6.2. The safety features keep working whatever the result.

**Safety Circle setup**
Add from the phone's contacts or type a number → choose what this person may see → send the invitation → they accept in the app or on a web page → status shows *Invited*, *Accepted* or *Cannot be reached*. Drag to set who is alerted first. Removing someone takes effect at once.

**Permission onboarding**

| Order | Permission | When |
|---|---|---|
| 1 | Notifications | When adding the first person |
| 2 | Location while using the app | In the practice SOS |
| 3 | Background location | Starting the first journey |
| 4 | Microphone, camera | Turning on evidence |
| 5 | Battery exemption (Android) | In the readiness check |

If a permission is refused, SOS still works with what is left, and the app says what is missing.

**SOS**
Hold 2 seconds (it triggers while holding, not on release) → 5-second countdown → alert sent.
The active screen shows only: who was alerted and who answered · connection status · **Call emergency services** · **End (PIN)**.
Silent SOS skips the countdown and shows an ordinary-looking screen. It starts a recording only if the user chose that beforehand, and warns in setup that the phone's own microphone or camera indicator will still show. IGOT-U never tries to hide that indicator.

**Emergency recording**
Starts with the SOS if turned on, or with one tap. Always shown: a recording sign, the time, and how much is safely uploaded. Stopping needs the PIN during an SOS. Afterwards: keep, share with a person, or delete.

**Live map**
One person or event at a time. A solid marker and "Live" for a current position; a hollow amber marker and "Last known, 14 minutes ago" otherwise. Also shows accuracy, battery, the trail during the event, directions and a call button.

**A contact receives an alert**
Loud notification or text → map with name, time and battery → **I'm on it** / **I can't help** / **Call them** → others see the answer → an "ended" message later. People without the app use the web page. The page itself is built; the answer buttons are not.

**Ending an SOS**
PIN → "Are you safe?" → contacts are told. Duress PIN → the same screens, but the alert continues. Three wrong PINs → still active, contacts told.

**Safe Journey**
Destination and arrival time → choose who watches → start. Late: ask the user first; no answer in 5 minutes: tell the circle. Extending takes one tap.

**Voice (Android)**
Setup explains battery use and the permanent notification → record the phrase → test five times → switch on. Detection starts the normal countdown.

**Evidence vault**
Locked by device biometrics or PIN. List by event → details, integrity status and access history → share with a person until a date → export a package.

**Profile and privacy controls**
One page answers three questions: *Who can see me? What is stored? How do I stop it?* It holds sharing permissions, signed-in devices, retention, consent history, data download, "My phone was taken" and account deletion.

### 7.3 Design for panic

- Large targets (SOS at least 160 points across), one decision per screen, short words.
- Every status uses words, an icon and colour, never colour alone.
- Works one-handed, with large text, with a screen reader, on a cracked or wet screen, and on low-cost Android phones.
- Vibration confirms the SOS without looking.
- Test with real people under time pressure, not only in the office.

### 7.4 Visual identity

Keep the existing navy and cyan shield; it is calm and distinctive.

| Use | Colour |
|---|---|
| Background, dark | Navy `#0D1B2A`, card `#1A2E42` |
| Brand and actions | Cyan `#00C9FF` with **navy** text on it |
| **SOS only** | Red `#D32F2F`. Use red nowhere else, so it always means SOS. |
| Safe, confirmed | Green `#388E3C` as a fill with white text; use a lighter green for text on navy |
| Last known, warning | Amber `#FFB300` |
| Text on navy | White; secondary `#7AAFC8`. The old hint colour `#4A6A80` is too dim on navy and must not be used for text. |

- **Type:** the phone's own font. It is the most readable, supports every language and respects the user's text size.
- **Icon:** the cyan shield with the location pin, no text. Offer a neutral alternative icon for people whose phone is checked by others; check store rules first **[verify]**.
- **Light mode:** required for sunlight.

---

## 8. Technical architecture

### 8.1 Choices

| Topic | Decision | Why |
|---|---|---|
| **Flutter or React Native** | **React Native with Expo** | Both can do the job. The backend is TypeScript, so types and validation are shared, and iPhone builds work from Windows through a cloud service. Flutter would mean a second language. Cost: some Kotlin and Swift is still needed for recording, widgets, watch and voice. |
| **Firebase or Supabase** | **Neither as the main backend. Keep Node and PostgreSQL.** | It is written and tested. SOS needs transactions, a reliable send queue and strict rules about who sees what. Firebase's database fits that poorly and ties us to one company. Supabase is PostgreSQL and a fair option, but moving gains little now. Use Firebase only to deliver Android push. |
| **Database** | PostgreSQL, adding PostGIS in phase 4 | Transactions, relations, location queries |
| **Sign-in** | Own sessions (built), then passkeys | Can be ended instantly |
| **API** | REST with JSON, shared validation, versioned paths | Simple and repeatable after lost signal |
| **Live updates** | Server-sent events or WebSocket for watchers, with polling as fallback. The phone in danger sends plain HTTPS. | Ordinary requests survive poor networks better |
| **Maps** | The phone's own maps in the app, links to Google or Apple Maps for directions | Low cost. Show coordinates and a nearby place name too. |
| **Push** | Apple and Google push services, directly or through Expo | Push is **never guaranteed**, so text is always the second channel |
| **Text messages** | One interface (built). Test: own Android phone. Nigeria: Termii or Africa's Talking. Elsewhere: Twilio or similar. | Two providers for each country before launch |
| **Evidence storage** | S3-compatible private storage (built) with object lock for sealed files | Direct upload in pieces |
| **Phone storage** | System key store plus encrypted SQLite | Standard |
| **Monitoring** | Error tracking without personal data, outside uptime checks, and a **test SOS every 5 minutes** that raises an alarm if it does not arrive | The only honest way to know SOS works |

### 8.2 Structure

```
 Phone (Expo)                 Contact's phone or browser
   │  HTTPS, retries            ▲ push   ▲ text   ▲ tracking page
   ▼                            │        │        │
 API (Node) ──► PostgreSQL ──► Alert worker ──► Apple/Google, SMS A, SMS B, email
   │                │
   │                └──► Timer worker: journeys, check-ins, silence, escalation
   ├──► Evidence storage (encrypted pieces) ──► Signing service (keys in KMS)
   └──► Admin dashboard (separate address, separate sign-in)
```

Run workers apart from the API, with at least two copies of each. A server that sleeps when idle is **not acceptable** for real users.

### 8.3 Country packs: how it works worldwide

Each country is a set of reviewed settings, not separate code:

| Setting | Example: Nigeria |
|---|---|
| Emergency numbers, with source and date checked | 112; Lagos also 767 |
| SMS providers and sender name | Termii, Africa's Talking |
| ID checks available | NIN and others |
| Legal texts, consent wording, age rules, retention limits | Reviewed by Nigerian counsel |
| Recording notice | Conservative default |
| Data storage region | Decided with counsel |
| Bank help | Confirmed codes only |
| Languages, currency, prices | English, Pidgin, Hausa, Yoruba, Igbo; ₦ |
| Features switched off | Community alerts, dispatch |

Three levels of support: **Full** (pack reviewed), **Basic** (push, tracking page, tested texts and checked emergency number) and **Not offered** (law or delivery makes it unsafe). A traveller gets the numbers for the country they are in, while their contacts are texted in theirs. Never guess an emergency number: published lists contradict each other for [Kenya](https://www.globalrescue.com/common/blog/detail/africa-countries-emergency-phone-numbers-guide/) and Ghana, for example, so each one must be confirmed with a national authority.

Text messages also need setup per country. In the United States, [a registered sender is required and sender names are not supported](https://www.twilio.com/docs/numbers-and-senders/alphanumeric-senders). AWS estimates [about 30 days](https://docs.aws.amazon.com/sms-voice/latest/userguide/registration-eta.html) to register a sender name in Kenya. Start this before announcing a country.

**Suggested order [estimate]:** Nigeria in full first. At the same time, offer Basic support wherever texts and the emergency number have been tested. Then one English-speaking African market (Ghana, Kenya or South Africa), then the UK, then the EU and the US, where recording and biometric rules cost most to meet. Change the order if real demand points elsewhere.

### 8.4 Limits to state openly

| Area | Limit |
|---|---|
| Delivery | Networks and phones can delay or drop any message. We report what is confirmed. |
| Location | Poor indoors and in dense areas; always show accuracy |
| Background work | Phone makers can stop apps; the readiness check helps, but cannot fix everything |
| Offline | Without data or mobile signal, only satellite SOS on some phones can reach out |
| Force-closed app | Much of the protection stops; say so |

---

## 9. Security and privacy architecture

### 9.1 Who we defend against

1. **Someone holding the unlocked phone.** PIN to end an SOS, duress PIN, locked vault.
2. **A partner or relative who controls the user.** Mutual consent, reminders, quiet removal, no recovery through contacts.
3. **A thief of the account.** Instant sign-out, warnings, delayed recovery.
4. **Attackers on the server.** Minimal data, encryption, tested access rules.
5. **Our own staff.** No default access to location or evidence; every access is logged.
6. **Spammers and pranksters.** Limits, progressive restrictions.

### 9.2 Controls

| Control | Design | Status |
|---|---|---|
| In transit | HTTPS only. Certificate pinning only with a tested backup, since a mistake would stop every SOS. | HTTPS ready |
| At rest | Database and storage encryption, plus separate encryption for medical data | Planned |
| Sessions | Random tokens, stored as hashes, ended at will | Built |
| Device list | See and remove devices; warn on new sign-in | List built |
| Rate limits | Per user; SOS has its own | Built |
| Access rules | Owner or explicit permission; others get "not found" | Built |
| Staff roles | Support, moderator, evidence officer, admin. Strong two-step sign-in. | Planned |
| Audit log | Append-only; users see who opened their evidence | Partly built |
| Keys | Cloud key service, yearly rotation, no keys in code | Planned |
| App integrity | Detect tampered phones and **warn only; never block an SOS** | Planned |
| Outside test | Independent penetration test before launch and each year | Planned |

### 9.3 End-to-end encryption

| Data | Approach | Trade-off |
|---|---|---|
| Evidence | Encrypted on the phone with a new key per recording. That key is then locked for the owner and for each person given access. | If every key is lost, the recording is lost. Offer a printed recovery code. |
| Location in an SOS | Phase 1: readable by the server, because texts and late-phone alerts need it. Phase 3: aim for end-to-end, with the key in the part of the link after `#`, which is not sent to the server. | The server could then not include a place in texts. Decide with user research. |
| Medical profile | Encrypted for chosen contacts | Not searchable by us |
| Name, contacts, event times | Readable by the server | Needed to send alerts |

Say exactly this in the privacy policy. Do not claim "everything is end-to-end encrypted".

### 9.4 Evidence Integrity System

**Sealing**

1. The phone records in pieces and calculates the SHA-256 hash of each.
2. Each hash includes the one before it, so a missing or reordered piece shows.
3. The phone signs the list with a key from its secure hardware.
4. Pieces are encrypted and uploaded at once. The server notes when each arrived.
5. When recording ends, the server signs a **manifest** with a key from the key service: evidence ID (such as `IGU-2026-7F3K-9Q2M`), hashes, times, time difference between phone and server, device model, app version and, if authorised, locations.
6. An independent time-stamping authority (RFC 3161) stamps the manifest. This shows it existed at that moment, without trusting IGOT-U.
7. The sealed file is stored so it cannot be overwritten during its retention period.

**What each part proves**

| Part | Shows | Does not show |
|---|---|---|
| Visible watermark | Where a copy came from | Anything about changes; it can be cropped or copied |
| Hash | The file is identical to the one hashed | Who made it, when, or if the scene was staged |
| Digital signature | Which key sealed it and that it is unchanged since | That the key's owner told the truth |
| Trusted timestamp | It existed no later than that time | When the events happened |
| Location data | What the phone reported | That the phone was not fooled |
| Access log | Who opened it in IGOT-U | What happened to copies outside |

**Why a hash or watermark is not proof of events:** both start working only when the file is sealed. A staged scene, or a screen filmed by another camera, can be sealed perfectly. Together the parts support a claim that *this phone made this file around this time, and it has not changed*. Whether the events are genuine is for witnesses, other evidence and a court.

**Detecting changes:** anyone can give a file to the verification page. Its hash is calculated in the browser, so the file is not uploaded, and is compared with the sealed manifest. One changed bit gives a different result. A re-compressed copy, for example from WhatsApp, will **not** match even if nobody edited it. The page must say "not the sealed original", not "fake".

**Export package:** the untouched original · a watermarked viewing copy · signed manifest · timestamp · access and custody record · plain-language explanation · checking instructions that work without IGOT-U. For Nigeria, add a draft of the certificate lawyers may need under section 84 of the Evidence Act (section 10.2).

**Retention:** 30 days by default; choose 7 days to 1 year, or "keep" for a case. Warn 7 days before deletion. The current code uses 7 days, which is too short for someone recovering from an attack: **change this in phase 1.**

### 9.5 Protection against misuse

**Tracking without consent:** both sides accept · a visible sign whenever sharing is on · weekly reminder · stop without the other person being told "Ada stopped sharing"; they see only "not available" · everyday sharing ends after a set time unless renewed · no way to install or hide the app for someone else.

**False alarms:** hold, countdown and PIN first. Afterwards, a friendly question, not a punishment. Repeated false alarms lead to a longer countdown and limits on texts to new contacts. **Never disable SOS automatically.**

**Breach response:** named lead, contact list and practice twice a year. Nigeria requires the regulator to be told [within 72 hours](https://www.legal500.com/intelligence/nigeria/privacy/review-of-nigeria-data-protection-act-ndpa-2023-%26-gaid-2025-data-privacy-in-nigeria); the EU and UK have the same period. A leak of live location counts as high risk, so tell users immediately.

**Deletion:** users delete the account in the app. Data goes within 30 days and from backups within 90 **[estimate]**, except what a legal hold requires. Warn clearly that evidence will be lost.

---

## 10. Legal and regulatory considerations

### 10.1 Nigeria: data protection

| Topic | What we found | Action |
|---|---|---|
| Main law | Nigeria Data Protection Act 2023, with a detailed [2025 directive (GAID)](https://ndpc.gov.ng/wp-content/uploads/2025/07/NDP-ACT-GAID-2025-MARCH-20TH.pdf) in force since September 2025. It also applies to companies abroad that target people in Nigeria. | Counsel and a data protection officer |
| Registration | Organizations of "major importance" must register. [One summary](https://estreat.ng/guides/data-controller-of-major-importance/) puts the threshold at 200 people in six months, so plan for it from launch. | **Review** exact level and fee |
| Sensitive data | Biometric and health data need a listed legal basis, such as explicit consent | Separate consent; impact assessment **before** launch |
| Children | Under 18 counts as a child; a parent's consent is generally needed and age must be checked | **Adults only at first** |
| Data abroad | Transfers need a legal basis | **Review** hosting region and every provider's contract |
| Legal basis for SOS | Consent alone is fragile, as it can be withdrawn. Protecting vital interests may fit better. | **Review** |

### 10.2 Nigeria: other matters

| Topic | What we found | Action |
|---|---|---|
| Recording | [Sources conflict](https://www.recordinglaw.com/world-laws/world-recording-laws/nigeria-recording-laws/). No clear ban on recording a conversation you take part in was found, and no settled court rule. Sharing carries more risk. | **Review.** Record only with the user present, always visibly; warn before sharing |
| Cybercrimes Act | Covers interception and certain harmful or false messages; amended in 2024 and [still criticised as unclear](https://thenigerialawyer.com/a-review-of-the-cybercrimes-amendment-act-2024/) | **Review** community alerts and sharing |
| Electronic evidence | The 2023 change extends the rules to [electronic records and digital signatures](https://www.templars-law.com/app/uploads/2023/08/Evidence-Amendment-Act-2023-2.pdf). Courts have required a certificate or testimony. | **Review** the export package. Never advertise "accepted in court" |
| Emergency services | 112 was [approved nationally](https://statehouse.gov.ng/nec-moves-to-strengthen-national-emergency-response-okays-112-as-lifeline/) in 2026, but [coverage is uneven](https://allafrica.com/stories/202608200177.html) and some centres were listed as not working | Offer 112 plus checked state numbers |
| Security firms | Guard companies need a licence through [the NSCDC](https://nscdc.gov.ng/?p=2566). No rule for app-based dispatch was found. | **Review** whether dispatch makes IGOT-U a regulated firm. Directory only until answered |
| National ID | Lookup of NIN data is controlled | Use an authorised provider |

### 10.3 Other countries

The app is for people everywhere, so these rules matter as much as Nigeria's. This is a first look, and **every country needs local review before it gets Full support.**

| Market | What we found | Effect on the product |
|---|---|---|
| **UK** | Biometric and health data need [a special legal condition](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/lawful-basis/special-category-data/what-are-the-conditions-for-processing/), such as explicit consent. Children can consent to online services [from 13](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/childrens-information/children-and-the-uk-gdpr/what-are-the-rules-about-an-iss-and-consent). | Separate consent for face checks and medical data; impact assessment first |
| **EU** | GDPR is close to the UK rules. Countries set the child consent age between 13 and 16, and a company outside the EU may need a local representative. **[verify]** | As for the UK, plus a representative |
| **South Africa** | POPIA treats [biometric data as special](https://gdprlocal.com/gdpr-and-data-protection-laws-in-africa-a-comparison/) and protects children up to 18 | Adults-only start fits |
| **Ghana** | Controllers register and [renew every two years](https://gdprlocal.com/gdpr-and-data-protection-laws-in-africa-a-comparison/); breaches are reported to the regulator and the people affected | Register before launch |
| **Kenya** | A 2019 law similar to GDPR, with [fines and prison terms](https://gdprlocal.com/gdpr-and-data-protection-laws-in-africa-a-comparison/) | Review registration and transfers |
| **United States** | About 9 to 12 states need **everyone's** consent to record; [lists](https://recordinglaw.com/united-states-recording-laws/) [disagree](https://rev.com/blog/phone-call-recording-laws-state). Illinois, Texas and Washington have [biometric laws](https://gpg-pdf.chambers.com/view/158325293/532/), and Illinois requires written consent. | Recording off by default until reviewed state by state; no face checks in Illinois without counsel |

**Worldwide defaults, until a country pack says otherwise:** adults only · recording off until the user turns it on, and always visible · a spoken notice option · no face check without separate consent · the shortest retention · breach reports prepared within 72 hours.

### 10.4 App stores

- **Google, tracking apps:** apps that monitor *another person* are banned, except for parents watching their children or employers managing staff, with a [declaration, a lasting notification and no hiding](https://support.google.com/googleplay/android-developer/answer/12955211?hl=en). Family sharing must therefore be *each person sharing their own location*, never "track your wife's phone", also in adverts.
- **Google, background location:** physical safety counts as a [valid reason](https://support.google.com/googleplay/android-developer/answer/9799150?hl=en), but it must be justified and ended when no longer needed.
- **Apple:** plan for clear consent and a visible sign when recording, account deletion inside the app, and a good reason for background location. The guidelines changed during 2026, so read the [current text](https://developer.apple.com/app-store/review/guidelines/) before submitting **[verify]**.

### 10.5 Questions for counsel, in order

1. Impact assessment and legal basis for each kind of data.
2. Terms: no guarantee of rescue, liability, the tagline.
3. Recording and sharing recordings.
4. Hosting and transfers abroad.
5. Wording of the evidence export.
6. Security provider listings and dispatch.
7. Community alerts: defamation and false reports.
8. Requests for data from police and courts: require proper legal process, and tell the user where allowed.
9. Trademark for IGOT-U.

---

## 11. Database and backend structure

### 11.1 Tables

| Area | Tables | Status |
|---|---|---|
| Accounts | `users`, `sessions` | Built. Add `trust_level`, `country`, `language`, `duress_pin_hash` |
| Devices | `devices` (push token, model, readiness) | New |
| Identity | `identity_checks` (result and reference only) | New |
| Circle | `emergency_contacts`, `igotu_connections`, `connection_permissions`, `connection_requests` | Built. Combine into `circle_members` |
| SOS | `sos_events`, `emergency_share_links`, `emergency_delivery_attempts` | Built. Add `silent`, `duress`, `test` |
| Responses | `sos_responses` | New, phase 1 |
| Locations | `location_points`, deleted 30 days after the event unless kept | New. Only the latest point is stored now |
| Timers | `safety_timers` for journeys and check-ins | New |
| Evidence | `emergency_recordings`, `recording_chunks`, `recording_access_grants`, `recording_access_logs` | Built. Add `evidence_manifests`, `evidence_keys` |
| Medical | `medical_profiles` (encrypted) | New |
| Organizations | `organizations`, `members`, `provider_licences` | Phase 3 and 4 |
| Control | `consents`, `audit_log`, `country_packs`, `directory_entries` | New, phase 1 |

Every consent is stored with its text version, language and time.

### 11.2 Main API groups

`/v1/auth` · `/v1/sos` · `/v1/recordings` · `/v1/connections` · `/v1/emergency-contacts` · `/t/{token}` are built.
To add: `/v1/circle` · `/v1/sos/{id}/responses` · `/v1/timers` · `/v1/devices` · `/v1/directory` · `/v1/evidence/{id}/export` · `/v1/verify` · `/admin`.

### 11.3 Reliability targets **[estimate, confirm by testing]**

| Measure | Target |
|---|---|
| SOS accepted by the server, with signal | 95% within 3 seconds |
| First alert handed to a provider | 95% within 10 seconds |
| SOS service available | 99.9% at launch, then 99.95% |
| Lost SOS after acceptance | Zero |
| Restore from backup | Tested monthly |

---

## 12. Administrative dashboard

A separate website with its own sign-in, strong two-step protection and full logging.

| Phase | Contents |
|---|---|
| 1 | Delivery health by country and provider · failed alerts · user lookup by exact email or phone · sign out or suspend · abuse reports · emergency directory editor with second-person approval · staff audit log |
| 3 | Identity check results · provider licence review with expiry dates · legal hold and evidence requests |
| 4 | Organization dashboards · alert moderation · coordination with partners |

**Rules:** staff never see a live location, medical data or recordings by default. Emergency access needs a reason and a second person, and the user is told afterwards. The team sees totals, not people. Suspending an account never stops an active SOS.

Organizations see only their own members, only during an SOS or an agreed shift.

---

## 13. MVP scope

**Promise of the MVP:** *press one button, and your people know where you are, even if your phone is then taken.*

| In | Out, and why |
|---|---|
| Sign-up at level 0 and 1, app lock | Government ID: not needed for SOS |
| Circle of five, with consent | Community alerts: moderation |
| SOS by button and widget, silent SOS | Voice: unreliable |
| Push and text alerts, with retries | WhatsApp automation: needs approval |
| Live and last known location, web page | Everyday family location: store rules |
| "I'm on it" and escalation | Dispatch: licensing |
| PIN to end, duress PIN | Watch and button: after the core |
| Simple timer ("home by 10pm") | Full journey with route |
| Audio evidence, encrypted and hashed | Video, signatures and export |
| Practice mode, readiness check | AI assistant |
| Emergency directory for supported countries | Face verification |
| Account lock and deletion, basic dashboard | Organizations |

Audio evidence is the first to move to phase 2 if time runs short. Alerts, PIN, duress PIN and practice mode are not negotiable.

**Ready to launch when:** 1,000 test SOS runs with none lost · delivery measured on every main network in each Full country · tested on at least 10 phone models, including low-cost Android · 50 to 100 people used it for four weeks · outside security test passed · lawyers have signed off · staff on call day and night.

---

## 14. Development roadmap

**[estimate]** for a team of two mobile developers, one backend developer, and part-time design, testing and security. One developer would need roughly two to three times as long. Phases overlap little on purpose.

### Phase 1: Core MVP, 4 to 5 months

| | |
|---|---|
| **Features** | Section 13 |
| **Depends on** | Expo app, push, paid SMS, always-on hosting, Apple and Google approvals |
| **Complexity** | Medium to high; background behaviour is the hard part |
| **Testing** | Real phones, no signal, low battery, force-close, switched networks, abuse cases |
| **Risks** | Texts blocked, approvals refused, phone makers stopping the app |
| **Deliverables** | Apps in closed testing, dashboard, impact assessment, security report |

### Phase 2: Advanced personal safety, 3 to 4 months

| | |
|---|---|
| **Features** | Safe Journey, scheduled check-ins, mutual family sharing, medical profile, Apple Watch, Android voice, iPhone shortcuts, video, stolen phone guide, more languages, second country |
| **Depends on** | Measured reliability in phase 1 |
| **Complexity** | High: native code on both systems |
| **Testing** | Battery use, false voice alarms over 1,000 hours, journeys on real roads |
| **Risks** | Battery complaints, family sharing misused |
| **Deliverables** | Public launch, paid plan |

### Phase 3: Evidence and security intelligence, 4 to 5 months

| | |
|---|---|
| **Features** | Full evidence integrity and export, verification page, identity checks, licensed provider directory, guided AI assistant, child and family design, Bluetooth button |
| **Depends on** | Key service, time-stamp provider, ID provider, legal advice on evidence |
| **Complexity** | High: cryptography and law |
| **Testing** | Outside review of the cryptography, mock court exercise with a lawyer, AI safety tests |
| **Risks** | Too much promised about evidence, lost keys, wrong AI advice |
| **Deliverables** | Evidence vault, public verification, provider listings |

### Phase 4: Integrations and ecosystem, 6 months and onward

| | |
|---|---|
| **Features** | Organization product, partner response dashboard, dispatch through licensed firms, verified community alerts, emergency service links, more countries |
| **Depends on** | Signed partners, licences, operations staff |
| **Complexity** | Very high, mostly outside the software |
| **Testing** | Live drills with partners, moderation tests |
| **Risks** | Partner fails to respond, liability, misuse of community alerts |
| **Deliverables** | Contracts, service levels, yearly transparency report |

**Gate between phases:** do not start the next one while any target in section 11.3 is missed.

---

## 15. Complexity and cost

All amounts are **[estimate]** for planning. Replace them with quotes.

### 15.1 Building

| Item | Range |
|---|---|
| Phase 1 with African contractors | $30,000 to $80,000 |
| Phase 1 with a European or US agency | $150,000 to $350,000 |
| Outside security test | $4,000 to $15,000 |
| Legal work, first country | $3,000 to $15,000 |
| Test phones | $1,000 to $2,500 |

### 15.2 Running each month

| Stage | Hosting and tools | Main variable cost |
|---|---|---|
| Testing | $25 to $75 | SMS |
| 10,000 users | $200 to $600 | SMS, evidence storage |
| 100,000 users | $1,500 to $5,000 | SMS, support staff, people on call |

Around-the-clock human monitoring is far more expensive than all technology together. It belongs only in plans whose customers pay for it.

### 15.3 What one SOS costs

An alert with a tracking link and map link is about two text parts; the "ended" message is about one. With five contacts: 5 × 3 = **15 text parts per SOS**. Multiply by the quoted price for each country. App users get push as well; keep the text for anyone who has not confirmed within 30 seconds, once push has proved reliable.

Identity checks should stay off the free sign-up path: at [₦75 to ₦120](https://neobottech.org/blog/smile-id-vs-prembly-vs-youverify-benchmarking-latency-nimc-downtime-handling-and-muluprmwrzk5) each, before any face check, 100,000 sign-ups would cost ₦7.5 to ₦12 million.

### 15.4 Business model

**Always free, in every country:** SOS, silent SOS, duress PIN, five contacts, push and text alerts, location during an SOS, tracking page, emergency numbers, account lock, and access to evidence already recorded. Never let a missed payment weaken an emergency.

| Plan | Adds | Price to test |
|---|---|---|
| **Free** | The full safety core | 0 |
| **Plus** | Unlimited journeys and check-ins, longer evidence storage, watch, extra contacts | ₦1,500 to ₦2,500 a month; $3 to $5 elsewhere |
| **Family** (up to 6) | Plus for all, family view | ₦3,500 to ₦6,000; $7 to $10 |
| **Organization** | Dashboard, staff check-ins, reports, support | Per person; $1 to $4 a month |
| **Enterprise** | Own rules, partner response, service agreement | By contract |
| **Security provider partners** | Verified listing, later dispatch tools | Flat verification or software fee, never payment for rank |
| **Institutions** (universities, NGOs, cities) | Sponsored access for their community | Yearly sponsorship; the sponsor never sees personal data |

One local competitor advertises [90 days for ₦500](https://download.safetyonthegoapp.com/), so individuals in Nigeria will be price-sensitive. **Expect schools, estates, transport and employers to pay for the free users.** Support yearly and prepaid payments by local methods; check the stores' payment rules.

**Never:** sell location or personal data, show adverts, or let providers pay for a higher place in an emergency list.

---

## 16. Risks and mitigation

| Risk | Likelihood | Harm | Mitigation |
|---|---|---|---|
| An SOS is not delivered | Medium | Extreme | Several channels, two SMS providers, test SOS every 5 minutes, honest status |
| Used to control or stalk someone | High | Extreme | Section 9.5; advice from domestic violence organizations |
| Location data leaks | Low to medium | Extreme | Little data kept, short retention, outside tests |
| Contacts ignore the alert | High | High | Practice mode, louder repeat, escalation |
| User relies on it too much | High | High | Plain limits, always show the emergency number |
| A text provider fails or blocks us | Medium | High | Second provider, registered sender |
| Phone maker stops the app | High | High | Readiness check, server timers |
| Wrong emergency number | Medium | High | Two-person check, date shown, review every 3 months |
| Store rejects the app | Medium | High | Early requests, no tracking language |
| False alarms | High | Medium | Countdown, PIN, gentle limits |
| A contact is hurt while helping | Medium | High | Tell contacts: do not put yourself in danger; call emergency services |
| Community alerts lead to violence | Medium | Extreme | Verified sources only, no faces or names, late phase |
| AI gives dangerous advice | Medium | High | Approved content, tests, emergency number first |
| Too many features at once | **High** | High | Section 13 and the phase gates |
| Trademark conflict | Medium | Medium | Search now |

---

## 17. Competitive differentiation

The Nigerian apps found offer one-touch SOS, location and contacts, and some offer duress PINs, community alerts or estate links. Worldwide, phones now include their own SOS features, which are free and need no app.

IGOT-U should win on five things, in this order:

1. **Proof that it works.** Practice mode, a readiness check and true delivery status. Publish the real delivery figures.
2. **The answer, not only the alert.** "Tunde is on his way" is the moment the tagline comes true.
3. **Works when the phone is gone.** Server timers, last known location and evidence already uploaded.
4. **Safe for people at risk from those close to them.** Few safety apps design for this.
5. **Evidence that can be checked.** An open verification page that does not need our word.

**Do not compete on:** number of features, community news, or claims about artificial intelligence.

**Routes to users:** one campus, estate group, transport company or women's organization at a time. A circle brings its own new users, so make accepting an invitation take under a minute.

---

## 18. Final recommended product specification

| | |
|---|---|
| **Product** | A personal safety app that reaches trusted people, shows them where you are, and keeps trying until someone answers |
| **For** | Adults in any country; Nigeria is the first market with a full country pack |
| **Core** | SOS → circle → answer → evidence |
| **App** | Expo (React Native), TypeScript, small native parts |
| **Backend** | Existing Node and PostgreSQL service, with separate alert and timer workers |
| **Alerts** | Push and text for everyone; phone text as fallback; email as an extra |
| **Identity** | Four levels; SOS at the lowest; no ID images or face data stored |
| **Security** | Ends only with a PIN; duress PIN; instant sign-out; encrypted evidence; logged staff access |
| **Evidence** | Original sealed and signed; watermark on copies; public verification |
| **Privacy** | Location only in sessions; mutual sharing; short retention; no adverts or data sales |
| **Income** | Free safety core, paid by Plus, Family and above all organizations |
| **Not doing** | Hidden recording, face search, silent Wi-Fi access, remote wipe, guaranteed rescue |

### Changes to the current code

1. Merge contacts and connections into one circle of five.
2. Add duress PIN, silent SOS, practice SOS and responses.
3. Add escalation and the server timer.
4. Raise default evidence retention from 7 to 30 days.
5. Store location history during an event, deleted after 30 days.
6. Add country packs and the emergency directory.
7. Encrypt and hash evidence on the phone.

### Decisions needed from the founder

1. **Which countries come after Nigeria?** This decides SMS providers, hosting and legal work.
2. **Adults only for the first version?** Recommended.
3. **Who is on call at night from launch?**
4. **Who pays first: individuals or organizations?** Recommended: one pilot organization.
5. **Is the name clear to use?** Search before design work.

---

### Main sources

International: [ICO on special data](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/lawful-basis/special-category-data/what-are-the-conditions-for-processing/) · [African laws compared](https://gdprlocal.com/gdpr-and-data-protection-laws-in-africa-a-comparison/) · [US recording laws](https://recordinglaw.com/united-states-recording-laws/) · [Twilio sender names](https://www.twilio.com/docs/numbers-and-senders/alphanumeric-senders)

Nigerian law: [GAID 2025](https://ndpc.gov.ng/wp-content/uploads/2025/07/NDP-ACT-GAID-2025-MARCH-20TH.pdf) · [NDPA text, KPMG copy](https://assets.kpmg.com/content/dam/kpmg/ng/pdf/nigeria-data-protection-act2023.pdf) · [FPF on the NDPA](https://fpf.org/blog/nigerias-new-data-protection-act-explained/) · [Evidence (Amendment) Act 2023, Templars](https://www.templars-law.com/app/uploads/2023/08/Evidence-Amendment-Act-2023-2.pdf) · [Recording law overview](https://www.recordinglaw.com/world-laws/world-recording-laws/nigeria-recording-laws/) · [Cybercrimes amendment review](https://thenigerialawyer.com/a-review-of-the-cybercrimes-amendment-act-2024/) · [NSCDC licensing](https://nscdc.gov.ng/?p=2566)

Emergency services: [State House on 112](https://statehouse.gov.ng/nec-moves-to-strengthen-national-emergency-response-okays-112-as-lifeline/) · [State numbers, August 2026](https://allafrica.com/stories/202608200177.html)

Stores: [Google background location](https://support.google.com/googleplay/android-developer/answer/9799150?hl=en) · [Google monitoring apps](https://support.google.com/googleplay/android-developer/answer/12955211?hl=en) · [Google SMS permission](https://support.google.com/googleplay/android-developer/answer/9047303) · [Apple guidelines](https://developer.apple.com/app-store/review/guidelines/)

Providers: [Termii messaging](https://developers.termii.com/messaging-api) · [Africa's Talking do-not-disturb rules](https://help.africastalking.com/en/articles/2241664-does-africa-s-talking-support-sending-of-sms-to-dnd-numbers-in-nigeria) · [ID check price comparison](https://neobottech.org/blog/smile-id-vs-prembly-vs-youverify-benchmarking-latency-nimc-downtime-handling-and-muluprmwrzk5)

Much of the legal material is commentary rather than the law itself, and provider prices come from third parties. Confirm both before relying on them.
