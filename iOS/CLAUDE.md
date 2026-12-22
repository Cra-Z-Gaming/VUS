# VUS iOS: handoff notes

Last updated: 21 December 2026. Keep this file current when you change something.
Do not put passwords or keys in it (this folder is inside the `E:\Claude\VUS` git repo).

## Files

| File | What it is |
|---|---|
| `index.html` | The phone shell (about 5,800 lines, version 3.5, `VERSION` constant near "Settings you may want to change") |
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
* **The base schema SQL is not saved in this folder** (only in Supabase). Later changes are: `phone-numbers.sql`, then `requests-and-cleanup.sql`, then the snippet below, which replaces the old number rule. Not confirmed that the last two have been run.

```sql
alter table public.profiles drop constraint number_format;
alter table public.profiles add constraint number_format check (number ~ '^[2-9][0-9]{2}[0-9]{7}$');
```

* Tables: `profiles`, `conversations`, `conversation_members`, `messages`, `contacts`, `call_logs`.
* Functions: `username_available`, `start_dm`, `create_group`, `add_to_group`, `send_signal`.
* Private realtime channels: `msg:<user id>` (Messages), `user:<user id>` (call signals).
* Row level security: users only access their own conversations. The database keeps the newest 25 messages per conversation; groups are capped at 20.
* Sign-in is username + password. Behind the scenes it is `damnbruhuser+username@gmail.com` (`EMAIL_USER` and `EMAIL_DOMAIN`, must match in both apps; the owner's spare Gmail). `vusphone.app` was rejected as invalid. No email is sent.
* "Confirm email" must be **off**. The owner hit "Email not confirmed" on an early account and later signed in.

## Calls

* Phone tabs: **Dial** is a number-only keypad; **Search** finds people by username or number (added 21 Dec 2026, not run).
* WebRTC audio, Google STUN plus a Metered TURN relay. The login is in the `TURN` constant in `Phone.html`. It is visible to anyone who views the code; the owner accepts the quota risk.
* Relay **not yet confirmed working**. To test: find `new RTCPeerConnection`, add `iceTransportPolicy: 'relay'`, call between two accounts, then remove it.
* Incoming calls only ring while Phone is running.

## Testing so far

* Database rules were tested with fake users (25-message cap, strangers see nothing, forged sender rejected).
* Both apps were run against a mocked Supabase. The test setup was not saved.
* 21 Dec: the owner signed in to the live project and uploaded the files. Number search (every username search, plus the chat list) and the any-7-digits rule were added without being run.
* Sign-up and sign-in against the live project have not been tested by Claude.

## Known issues and to-do

* 22 Dec 2026: `index.html` is now version **3.5**. It is the Phone and Messages work in this file merged with the phone's other work from a separate working copy (Control Center tiles you choose, Flashlight, Timer, volume slider, status bar without cellular bars, Spotlight, Do Not Disturb, notification grouping). Nothing from this file was dropped. Edit this `index.html` from now on, not an older copy. The earlier label "3.2" in this file is replaced by 3.5.
* Two small changes made in the merge: `bundledApp` looks for the marker written in two pieces (`'SUPABASE' + '_URL'`), so keep it split (a server that answers every address with `index.html` would otherwise make the phone load itself over and over); and `permOf` reports notification permission as granted for Phone and Messages from the start (they are on until turned off in Settings), so `new Notification(...)` works without asking first.
* Tested in headless Chromium with stand-in pages for `Apps/Phone.html` and `Apps/Messages.html`; the real pages and the Supabase backend were not run in that test.
* Messages and Phone are **built into `index.html`** (`BUILTIN`, `BUNDLED`, `bundledApp`), added 20 Dec 2026, not yet run. The owner does **not** want them in `apps.json`. They always have full access, so no Settings step is needed. They load from `Apps/` next to `index.html`, else from GitHub `iOS/Apps/`.
* The owner reported that `phone-numbers.sql` ran successfully.
* Later, owner's job: pick a free incoming-call ringtone.

## In-app phone numbers (built 20 Dec 2026, syntax-checked only)

* Run `phone-numbers.sql` in Supabase first, or profile loading in Phone fails.
* The picker and area code list are in `Phone.html` only. Messages accepts sign-in by number and sends new users to Phone to sign up.
* Messages notifications now use `Notification` and `setAppBadge` (untested).

Original plan, for reference:

Owner's wishes: fake numbers with real area codes, no emails, no real phone verification.

* Sign-up: username, display name, password first. Then choose an area code and see a random number, with **New random number**, **Use custom number** and **Confirm**. Create the account only on Confirm. Custom numbers are open to everyone.
* Optional **Use my location** button picks the nearest area code from a built-in list, on the device only. Store just the chosen number. Fall back to the list. Default 315 where 315 and 680 overlap.
* Rules (changed 21 Dec): numbers unique; **any** 7 digits after the area code. Dialing 911 and similar shows a "not a real phone service" message. Usernames start with a letter; display names can't contain 7+ digits. The owner needs to run the SQL that replaces the `number_format` constraint.
* Sign in and dial by username or number. Existing accounts pick a number at next sign-in.
* These numbers may match real people's, so dial only inside the app. Dialing 911 should say it can't make emergency calls.
* No email means no "forgot password"; the owner would reset it.
* Implementation note: enforce uniqueness and rules in the database. Signing in by number needs a number-to-username lookup callable before sign-in.
* Database changes can go to the owner as an SQL script for Supabase's SQL Editor if no Supabase connection is available.

## Built 20 Dec 2026, NOT run or checked: cleanup, requests, block

* The owner must run `requests-and-cleanup.sql` once, before using the updated apps. It assumes `send_signal(uuid, text, jsonb)`.
* It wraps `send_signal` (old one renamed `send_signal_raw`), adds triggers, a `blocks` table and a daily `pg_cron` job.
* Existing accounts start their cleanup clock when the script runs.
* Unblock is on the contact card in Phone.

Agreed spec:

Enforce all of this in the database, not only in the apps. Deliver database changes as an SQL script.

### Number cleanup (daily scheduled job in Supabase)

* Activity = opening Messages or Phone while signed in, sending a message, making or answering a call. Receiving does not count. Being signed out does not count.
* Day 1 = sign-up day. Coming back on any day from 2 to 8 makes a **returning** user (one return day is enough).
* Returning user: number freed after 90 days with no activity. Account kept.
* No return by end of day 8: number freed. If they never sent a message or made a call, delete the whole account.
* A user without a number picks a new one at next sign-in (Phone already does this). Chats and contacts follow the account, not the number.
* Explain the rule on the sign-up screen.
* Suggestion, not discussed: start the clock for existing accounts when the script is first run.

### Message requests and block

* A stranger's new DM goes to **Requests**: no banner, no ringing, no calls. Sender can send **3 messages**, then sees "Waiting for a reply."
* A reply or Accept removes the limit permanently and allows calls. Ignoring keeps the sender stuck at 3.
* Senders the recipient has saved as contacts skip Requests. Chats that already exist count as accepted.
* Group adds from strangers go to Requests too.
* **Block** stops messages, calls and group adds. The blocked person is not told.

### Decided against

* Daily new-chat limits for new accounts, and exact-match-only search. The owner wants people to talk as much as they like.
* Trying to stop alt accounts. Logging out deletes nothing.
* Saved messages are stored per account id, so accounts sharing a browser don't see each other's.

## Unsend, read receipts, typing (built 21 Dec 2026, not run or checked)

* The owner must run `unsend-and-receipts.sql` after `requests-and-cleanup.sql`; the new `Messages.html` will not load chats without it.
* Press and hold your own message to unsend (newest 25 only). Saved copies are removed, including on devices that were offline (`unsent` table). Unsent messages still count toward the 3-message request limit.
* One per-device switch in Messages account settings; off means neither sending nor seeing receipts and typing. Nothing is sent from unaccepted requests.

## 21 Dec: after the owner's first phone test (changes not run)

* Owner saw: messages work, incoming call never showed, no read or delivered labels.
* Now: `index.html` starts Phone and Messages quietly after unlock (`startQuiet`); an incoming call brings Phone to the front; calling someone creates the DM. Calls still ring only for saved contacts or accepted chats.
* Messages shows Delivered (stored on the server) or Read. Saved messages highlight the row, bubble colour unchanged.
* Dial tab is now labelled Keypad and sized to fit without scrolling (reference: iOS keypad).

## Later

* Ring incoming calls when Phone has not been opened (idea: `index.html` starts Phone quietly after unlock).
* Ringtone file from the owner.
* Save the database schema SQL into this folder.

## Ideas raised, not agreed

* Bot protection: Cloudflare Turnstile on sign-up. Check it loads inside the phone first.

