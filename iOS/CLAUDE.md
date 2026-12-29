# VUS iOS: handoff notes

Last updated: 22 December 2026. Keep this file current when you change something.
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
* **The base schema SQL is not saved in this folder** (only in Supabase). Later changes are: `phone-numbers.sql`, then `requests-and-cleanup.sql`, then `unsend-and-receipts.sql`, then the snippet below, which replaces the old number rule. **Checked against the live database on 22 Dec 2026:** all of these have been run (the `blocks` and `unsent` tables, `accept_chat`, `unsend`, `can_call`, the `vus-cleanup` daily job at 09:00 UTC, and the any-7-digits `number_format` rule are all there).

```sql
alter table public.profiles drop constraint number_format;
alter table public.profiles add constraint number_format check (number ~ '^[2-9][0-9]{2}[0-9]{7}$');
```

* Tables: `profiles`, `conversations`, `conversation_members`, `messages`, `contacts`, `call_logs`, `blocks`, `unsent`.
* Functions the apps call: `username_available`, `username_for_number`, `set_number`, `touch`, `start_dm`, `create_group`, `add_to_group`, `accept_chat`, `chat_send`, `chat_ping`, `unsend`, `unsent_ids`, `send_signal` (wrapper; checks `can_call`, then calls `send_signal_raw`). Internal: `is_member`, `can_call`, `mark`, `cleanup`, triggers `on_message_insert` (keeps newest 25 and pushes to members), `on_message`, `on_member`, `on_call`, `handle_new_user`.
* Private realtime channels: `msg:<user id>` (Messages) and `call:<user id>` (call signals, Phone). **Call signals used to go to `user:<user id>`; they were moved to `call:` on 22 Dec and `Phone.html` now listens there.** The realtime policy `listen to own channels` allows only `msg:` and `call:` for your own id, so a new channel name needs that policy updated too.
* Row level security: users only access their own conversations. The database keeps the newest 25 messages per conversation; groups are capped at 20.
* Sign-in is username + password. Behind the scenes it is `damnbruhuser+username@gmail.com` (`EMAIL_USER` and `EMAIL_DOMAIN`, must match in both apps; the owner's spare Gmail). `vusphone.app` was rejected as invalid. No email is sent.
* "Confirm email" must be **off**. The owner hit "Email not confirmed" on an early account and later signed in.

## Calls

* Phone tabs: **Dial** is a number-only keypad; **Search** finds people by username or number (added 21 Dec 2026, not run).
* WebRTC audio, Google STUN plus a Metered TURN relay. The login is in the `TURN` constant in `Phone.html`. It is visible to anyone who views the code; the owner accepts the quota risk.
* Relay **not yet confirmed working**. To test: find `new RTCPeerConnection`, add `iceTransportPolicy: 'relay'`, call between two accounts, then remove it.
* Phone starts quietly after unlock (`startQuiet` in `index.html`), so it can ring without being opened first. If the user closes Phone in the app switcher, it stops listening until opened again. An incoming call brings Phone to the front through `window.vusPhone.open('b:phone')` (added to `index.html` 22 Dec; the old `parent.openApp` did not exist because the shell is wrapped in a function).
* **Who can ring whom:** the database drops a `call-invite` silently unless the person being called has saved the caller as a contact, or has accepted a DM with them (`can_call`). The caller just sees "No answer". When testing, make both accounts save each other as contacts first.

## 26 Dec 2026: Messages chat tools, blocked list, caller ID (parses, not run)

* Messages: press and hold any message for **Reply** (and Unsend on your own). A reply is sent as a `[[r:quoted text]]` first line, which Messages draws as a quote and strips from previews and banners (older copies would show the raw line). The `\u22ef` button in a chat header opens: search in chat, pin, **Clear chat** (this device only; saved messages stay) and **Delete chat** (hides it on this device until a newer message arrives; optionally unsends all your own messages for everyone). Pins, clears and hides are stored per account in the browser (`vusmsg.pin.`, `vusmsg.clear.`, `vusmsg.hide.`).
* "Delete for everyone" needs `delete-chat.sql` (`unsend_all`) run once. It only removes the user's own messages, never the other person's.
* **Blocked people** screen in Messages account settings and in Phone's account sheet (`blockedSheet`, in `Phone/account.js`).
* **Caller ID**: the call screen shows the caller's number, looked up from `profiles` (`withNumber` in `Phone/calls.js`), not taken from the call signal.
* The `.sql` files named under Backend are no longer in this folder; only `delete-chat.sql` is.
* While making these edits, `Phone.html` turned into a loader for the `Apps/Phone/*.js` modules. Edit the modules, not `Phone.html`.

## Change password (26 Dec 2026, not run)

* `passwordCard()` in `Phone/account.js` and `Messages.html`, in each account sheet. It checks the current password by signing in, then sends `PUT /auth/v1/user` with `password` and `current_password` (raw `fetch`, because the loaded supabase-js 2.49.1 predates the `currentPassword` option), then signs out the user's other devices. Five wrong tries lock the form for 5 minutes (in memory only; the real limit is Supabase's own).
* Dashboard settings to turn on (Authentication > Sign In / Providers > Email): **Require current password when updating**, a longer minimum password length, and any password-strength option the plan offers. The owner may not have done this yet.
* No password reset without an existing session (no real email). Owner resets by hand in Supabase if someone forgets.
* The owner does not want number changes (needs number history) or account deletion for now. No reporting for now.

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

## FaceTime (video calls), added 22 Dec 2026, not yet tried on a real phone

Video lives inside the Phone app; no new files. Everything is in `Apps\Phone.html`.

* **Where the buttons are:** a FaceTime button next to Call on every contact card (contacts and non-contacts alike), and a FaceTime / camera button during any call, plus a flip-camera button once the camera is on and the device has more than one. The same rule as calls decides who can ring whom (`can_call`).
* **How it works:** every call sets up a video slot at the start (`addTransceiver('video')`), so turning the camera on or off is only `replaceTrack`, with no new negotiation. A small data channel called `ctl` tells the other side "my camera is on / off" so their screen switches between your video and your avatar. `call-invite` carries `video: true` when the caller started with FaceTime.
* **Quality is a cap on what you send, and each person chooses their own** in Account > Video quality (stored on the device as `phone_vq`): 360p (450 kbps, 15 fps), **480p default** (800 kbps, 24 fps), 720p (2 Mbps, 30 fps), 1080p (4 Mbps, 30 fps). The table is `VQ` in `Phone.html`. It applies the next time the camera turns on. Rough data use: about 6 MB a minute at 480p, 15 at 720p, 30 at 1080p.
* **Data on the free relay:** video only uses the Metered relay on networks that block direct connections (often schools). Check the Metered dashboard for the free allowance before leaving 720p or 1080p on for everyone.
* **Database:** one column added, `call_logs.video` (boolean, default false). Recents shows "FaceTime Outgoing / Incoming" for calls where either side used video.
* **`index.html`:** the bundled app frame already allows `camera *` (line near `ifr.setAttribute('allow', 'autoplay *; microphone *; camera *; ...')`). Walled apps still have the camera blocked.
* **Tested only with fakes** (a mocked camera and WebRTC): the invite carries the video flag, the camera attaches, the bitrate cap applies, camera off/on, flip button, the quality list and the history row all behaved. **Not tested:** real video between two phones, the phone's built-in Camera app holding the camera, 720p/1080p over the relay, Safari.
* **If video does not appear on the other side:** check that both are on the same build, that the camera permission prompt was accepted, and that `ctl` opened (the remote avatar only hides when the data channel reports `v: true`).

## More call features, added 22 Dec 2026 (tested with fakes only, not yet on real phones)

All in `Apps\Phone.html`; they sit in one block just before `function tone`, plus small hooks in `ui()`, `onSignal`, `finish` and the Options panel.

* **Screen stays on during a call** (Wake Lock, `wake()` / `unwake()`). Re-requested automatically from `ui()`, which runs every second, because the browser drops the lock when the page is hidden. It silently does nothing where the browser does not support it.
* **Sound output** (`refreshOuts`, `setOut`): a list in Options, remembered as `phone_out`. Only appears where the browser can choose an output (computers, some Android). iPhones do not allow it, so nothing shows there.
* **Connection quality** (`startStats`, `drawQ`): reads `getStats()` every 2 seconds. Four bars in the top-left of the call screen from round-trip time and packet loss (green, yellow, red) and the words "poor connection" and "via relay" when they apply. "Via relay" is worth watching: it means the call is using the Metered free allowance.
* **Automatic quality** (`autoQuality`): on a poor connection for about 6 seconds it steps the video you send down one level (never below 360p) and shows a message. After about 20 seconds of a good connection it steps back up, but never above what was chosen. Picking a quality by hand in Options resets this. Switch in Account ("Lower video quality on a poor connection", stored as `phone_auto`, on by default).
* **Call waiting** (`waiting`, `drawWaiting`, `waitAccept`, `promoteWaiting`): while you are on a call, a second caller shows a banner with Decline and "End & Accept". Decline tells them you are busy. If the first call ends first, the waiting caller rings as a normal incoming call. If they hang up, you get a missed-call notice. There is no Hold, because that would mean two connections at once.
* **Screen sharing** (`shareStart`, `shareEnd`): computers only, from the Options panel. It swaps your camera picture for your screen on the same video connection, raises the cap to 2.5 Mbps at 15 fps, and tells the other side through the `ctl` channel (`{v:true, s:true}`) so it is shown uncropped. Turning the camera on again, or the browser's own "Stop sharing", ends it.
* **Two sessions edit this file.** Another Claude session was building the draggable, swappable self-view (`phone_pip`) in its own copy at the same time. Anything saved by overwriting the whole file from an older copy will remove these features, so re-read `Phone.html` before saving.

## 22 Dec: calling did not work (fixed, working per the owner)

* Cause 1, a bug: call signals had been moved to the `call:` channel in the database, but `Phone.html` still listened on `user:`, so no signal ever arrived. Fixed in `Phone.html` (`startRealtime`).
* Cause 2, by design but confusing: invites to someone who has not saved you as a contact (or accepted your chat) are dropped, and the caller sees "No answer" (see `can_call` above).
* Cause 3, bring-to-front: `parent.openApp` did not exist, so Phone did not come to the front on a ring. Now uses `parent.vusPhone.open`.
* To test: two accounts on two devices or browsers, each saved as a contact of the other, both signed in to Phone with microphone allowed. Call from one. If it rings but never connects, try the relay test above (`iceTransportPolicy: 'relay'`) to check the Metered login.

## 26 Dec: calls on the Lock Screen, call reliability, message alerts (shell 3.8)

* **Invite ack:** the caller resends `call-invite` until the other phone answers `call-ringing {callId, v:2}`; no ack shows a hint on the call screen. Signals go through `sig()` with retries; `subscribeCalls`, `realtimeCheck` and `watchRealtime` (online.js) keep the `call:<id>` channel joined. Missed calls are also found by polling the history (`pollLogs`, `checkMissed` in account.js).
* **Shell and Phone contract:** Phone calls `parent.vusPhone.callUI(s)` (or null), `phoneReg({accept, decline, end})`, `ringMode()` ('shell', 'quiet' or 'own') and `quiet(k)`. The shell draws the ringing card on the Lock Screen, asks for the passcode to answer (setting `S.callCode`, default on), and posts `{vusph:1, a:'shown'}` to Phone and Messages when they come to the front.
* **Do Not Disturb:** `dndQuiet(k)` in the shell. A silenced app gets no banner, no ring and no Lock Screen entry, but its notifications are still stored, so icon numbers stay.
* **Messages:** per-chat mute is stored in the browser (`vusmsg.mute.<account>`); muted chats send no banner and do not count in the icon number.
* **Never put passwords or keys in this file.** The call-connection tools are in Account: "Test call connection" and "Copy call log".

## Calls on a bad connection and the ringing table (28 Dec)

* A live call whose connection looks gone is kept for up to `RECON_MAX` (30 s, `Phone/core.js`). `reconStart`, `endNet` and `hintOf` are in `Phone/calls.js`. The other phone is told with `call-recon` (and `recon:true` on restart offers) and shows "waiting for them". After 30 s the call ends with "No internet" or "Connection lost".
* `send_signal` must pass the kind `call-recon` through.
* `calls-ringing.sql` adds table `ringing` plus `ring_start`, `ring_pending`, `ring_ack`, `ring_state`, `ring_end`. Invites go through `ring_start` (it calls `send_signal`, so `can_call` still decides). A phone that missed the live invite finds it in the table (`rnCheck` in `Phone/online.js`: channel join, page wake, every 20 s). Without the SQL, Phone switches the table off by itself.

## Profile pictures (27 Dec)

* Table `public.avatars` (SQL in `avatars.sql`, run once in Supabase). Picture = 256 x 256 JPEG data URL plus a version number `v`.
* Shared cache in IndexedDB `vus-avatars` (+ `BroadcastChannel('vus-avatars')`). The block between `AVLIB begin` and `AVLIB end` is the same text in `Apps/Phone/avatar.js` and `Apps/Messages.html`: change both together.
* A picture is fetched once per person. It is checked again only when that person's contact is opened (`avRefresh`), and for your own picture at sign-in.
* The editor lives only in Phone (`Apps/Phone/avatar.js`, listed in the parts of `Apps/Phone.html`). Messages shows pictures and links to Phone to change yours.

## Later

* Check on a real phone that `startQuiet` makes a call ring when Phone was never opened (the Dec 21 test was before this existed).
* Ringtone file from the owner.
* Save the database schema SQL into this folder.

## Ideas raised, not agreed

* Bot protection: Cloudflare Turnstile on sign-up. Check it loads inside the phone first.

