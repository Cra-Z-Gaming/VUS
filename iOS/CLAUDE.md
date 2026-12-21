# VUS iOS: handoff notes

Last updated: 20 December 2026. Keep this file current when you change something.
Do not put passwords or keys in it (this folder is inside the `E:\Claude\VUS` git repo).

## Files

| File | What it is |
|---|---|
| `index.html` | The phone shell (about 5,400 lines, `VERSION` constant near "Settings you may want to change") |
| `Apps/Messages.html` | Single-file messaging app |
| `Apps/Phone.html` | Single-file voice calling app |
| `..\apps.json` | App list for the phone's App Store |

The shell loads `apps.json` from GitHub `Cra-Z-Gaming/VUS`, branch `main` (jsDelivr first, raw GitHub as backup), so local edits are not live until pushed.

## How the shell runs apps

* Apps are **walled off** by default: sandboxed frame without `allow-same-origin`, no camera or microphone. The user can give an app **full access** in Settings. Phone needs it for the microphone.
* Walled apps get a stand-in `localStorage`, `Notification` and `navigator.setAppBadge`.
* `geolocation` is in the frame's allow list, but it may still fail in a walled app. Untested.

## Backend (Supabase)

* Project `vus-phone` (free tier, US East). URL and public anon key are at the top of both apps. Free projects pause after a week of inactivity.
* **The schema SQL is not saved in this folder.** It exists only in the Supabase project.
* Tables: `profiles`, `conversations`, `conversation_members`, `messages`, `contacts`, `call_logs`.
* Functions: `username_available`, `start_dm`, `create_group`, `add_to_group`, `send_signal`.
* Private realtime channels: `msg:<user id>` (Messages), `user:<user id>` (call signals).
* Row level security: users only access their own conversations. The database keeps the newest 25 messages per conversation; groups are capped at 20.
* Sign-in is username + password. Behind the scenes it is `username@vusphone.app` (`EMAIL_DOMAIN`, must match in both apps). No email is sent.
* "Confirm email" must be **off** (Authentication > Providers > Email). Not confirmed whether this has been done.

## Calls

* WebRTC audio, Google STUN plus a Metered TURN relay. The login is in the `TURN` constant in `Phone.html`. It is visible to anyone who views the code; the owner accepts the quota risk.
* Relay **not yet confirmed working**. To test: find `new RTCPeerConnection`, add `iceTransportPolicy: 'relay'`, call between two accounts, then remove it.
* Incoming calls only ring while Phone is running.

## Testing so far

* Database rules were tested with fake users (25-message cap, strangers see nothing, forged sender rejected).
* Both apps were run against a mocked Supabase. The test setup was not saved.
* Sign-up and sign-in against the live project have not been tested by Claude.

## Known issues and to-do

* Messages and Phone are **built into `index.html`** (`BUILTIN`, `BUNDLED`, `bundledApp`), added 20 Dec 2026, not yet run. The owner does **not** want them in `apps.json`. They always have full access, so no Settings step is needed. They load from `Apps/` next to `index.html`, else from GitHub `iOS/Apps/`.
* The owner reported that `phone-numbers.sql` ran successfully.
* Later, owner's job: pick a free incoming-call ringtone.
* From reading the code: Messages sends banners and badges with `postMessage({vusph:1,...})`, which `index.html` does not listen for. It should use `Notification` (with `requestPermission`) and `navigator.setAppBadge`.

## In-app phone numbers (built 20 Dec 2026, syntax-checked only)

* Run `phone-numbers.sql` in Supabase first, or profile loading in Phone fails.
* The picker and area code list are in `Phone.html` only. Messages accepts sign-in by number and sends new users to Phone to sign up.
* Messages notifications now use `Notification` and `setAppBadge`, so the Messages item under Known issues is fixed (untested).

Original plan, for reference:

Owner's wishes: fake numbers with real area codes, no emails, no real phone verification.

* Sign-up: username, display name, password first. Then choose an area code and see a random number, with **New random number**, **Use custom number** and **Confirm**. Create the account only on Confirm. Custom numbers are open to everyone.
* Optional **Use my location** button picks the nearest area code from a built-in list, on the device only. Store just the chosen number. Fall back to the list. Default 315 where 315 and 680 overlap.
* Proposed rules: numbers unique; 7 digits after the area code, first one 2-9, no N11 (911, 411); usernames start with a letter; display names can't contain 7+ digits (not a serious concern to the owner).
* Sign in and dial by username or number. Existing accounts pick a number at next sign-in.
* These numbers may match real people's, so dial only inside the app. Dialing 911 should say it can't make emergency calls.
* No email means no "forgot password"; the owner would reset it.
* Implementation note: enforce uniqueness and rules in the database. Signing in by number needs a number-to-username lookup callable before sign-in.
* Database changes can go to the owner as an SQL script for Supabase's SQL Editor if no Supabase connection is available.

## Ideas raised, not agreed

* Bot protection: Cloudflare Turnstile on sign-up and database rate limits. Check Turnstile loads inside the phone first.
