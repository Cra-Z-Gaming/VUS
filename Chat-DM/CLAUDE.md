# VUS D.C

Browser chat + DM app (chat, DMs, shop, crates, coins, quests, 1v1 crate games, bot practice). Plain HTML/JS/CSS front end, Firebase Realtime Database back end, small Vercel API in `api/`. File map, quest numbers, game rules and the to-do list are in:

@HANDOFF.md

## Working rules
- **Secrets stay outside the repo:** `staff-tool/` (it holds `service-account.json`), `staff-accounts.json` and database exports live in `E:\Claude\private\`, NOT in `E:\Claude\VUS` (the git repo). Never create, copy or save a key, token or export inside the repo folder, and say so if one is found there. The staff tool finds its key next to itself (`__dirname`), so it runs from any folder.
- **Push / publish:** the owner must push JS/CSS/HTML to GitHub (`Cra-Z-Gaming/VUS`, folder `Chat-DM/`) and publish Firebase rules; nothing works before that. Rules first, scripts last. Say which is needed at the end of every task.
- **Two copies of the same numbers:** quest rewards, goals, reset times and login amounts live in `quests.js` AND `vus-chat-rules.json`. Change both. The chess engine lives in `games.js` AND `api/game.js`. Keep them identical.
- **Security:** players can write to Firebase directly, so every reward must be enforced in the rules, not only in the client. Never put secrets, tokens or `staff-accounts.json` contents into notes, commits or replies.
- **Raw GitHub fetches:** never fetch from `raw.githubusercontent.com` without the jsDelivr backup (see "Location and hosting" below). The Chat-DM files are loaded as text and run from Blob URLs by `Chat-DM.html`, so a new JS file must also be added to its loader list.
- **Big files:** `chat.js` is ~730 KB: copy it to Claude's computer (`copy_file_user_to_claude`) and grep; never read it whole. `vus-chat-rules.json` has huge single lines: edit with small exact-substring replacements, then check it parses (`node -e "JSON.parse(require('fs').readFileSync('vus-chat-rules.json','utf8'))"`).
- **Checks:** run `node --check` on any JS file you edit. Rules can't be tested against the live database: for rule changes write a small Node simulator (mock `data`/`newData`/`root`) and test allowed and cheating cases. Don't use methods Firebase rules lack (e.g. `numChildren`).
- **Editing:** use small anchored `edit_file` edits (new text must avoid the `$` character: replacement uses String.replace semantics). Save every finished piece to the owner's disk right away; Claude's temporary workspace is wiped between chats.
- **Ask first** before large or irreversible changes; show the plan for new minigames or features. Gift crates (`gc`) stay off unless the owner asks.

## Update requests (2026-11-30)
1. **Nicknames:** click a profile and set a nickname; then people can mention with `@nickname`.
2. **New tag "99":** white, crisp, centered "99" in a solid black badge, generous padding, slightly rounded corners. Glow: tight white inner halo plus a wider black outer shadow so it stands out on any background. Owned by #767280 (99ricky), who can `/give` it.
3. **New tag "66":** owned by #474432 (can `/give` it). Style not specified.
4. **Bug:** 1v1 games stuck at the 0x bet option even when the player has crates.
5. **Bio:** raise the character limit to 500. Profile card shows only the start of the bio, fading out; click to expand, or open "View full profile" mode.

## When you finish a task
Update "Status" and "Log" in `HANDOFF.md`.

## Location and hosting (2026-12-04)
- The local folder moved from `E:\Claude\VUS D.C` to `E:\Claude\VUS\Chat-DM` (local path only).
- Served via `https://cdn.jsdelivr.net/gh/Cra-Z-Gaming/VUS/Chat-DM/Chat-DM.html`; the app list is `https://cdn.jsdelivr.net/gh/Cra-Z-Gaming/VUS/apps.json`.
- **Done 2026-12-05 (jsDelivr backup):** every file fetched from `raw.githubusercontent.com` also has a jsDelivr (`cdn.jsdelivr.net/gh`) fallback: `Chat-DM.html`, `dm.js` (`window.vusFetchWithBackup`, used by `chat.js` and `games.js`), the hub `index.html`, and the apps and tools in the repo. The full list, the few exceptions and the audit date are in `HANDOFF.md` under "jsDelivr backup status". **Rule: any new fetch from raw GitHub must use `window.vusFetchWithBackup(url, opts)` (or the same raw to jsDelivr swap) and be added to that list.** jsDelivr can lag a few minutes behind a push, so it is only ever the backup.

## Database split (2026-12-04)
Rules now live in `VUS-DC-rules.json` (vus-dc), `VUS-Chatz-rules.json` (vus-chatz) and `vus-dm-rules.json`. `vus-chat-rules.json` is the OLD file: do not publish it, and where these notes say `vus-chat-rules.json` make the change in the matching new file. vus-chatz cannot read vus-dc, so never copy ownership/paid checks into the Chatz file.
