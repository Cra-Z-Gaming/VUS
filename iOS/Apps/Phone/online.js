// VUS Phone, part "online": realtime and the online dots.
// This file is glued to its sisters (the order is listed in Phone.html) and run as ONE script, so they share every name. No build step.

// ---------- realtime ----------
// Call signals travel on one private channel, call:<my id>. A signal sent while this channel is not joined is gone for good (nobody keeps it),
// so the channel is watched: it is joined again when it fails, when the page wakes up, when the network comes back, and every 20 s it is checked.
let chN = 0, chRetryT = 0, chWatch = 0, chBound = false, chHiddenAt = 0, chStatus = 'none', chSigAt = 0;
const readyCbs = new Set();
const readyChanged = () => readyCbs.forEach(f => { try { f(); } catch (e) {} });
const callsReady = () => !!(ch && ch.state === 'joined');
function startRealtime() { subscribeCalls('start'); startOnline(); watchRealtime(); }
async function subscribeCalls(why) {
  clearTimeout(chRetryT);
  const who = me; if (!who) return;
  const old = ch; ch = null;
  if (old) { try { sb.removeChannel(old); } catch (e) {} }
  try { await sb.realtime.setAuth(); } catch (e) {}
  if (me !== who) return;
  const mine = sb.channel('call:' + who.id, { config: { private: true } });
  ch = mine; chStatus = 'joining'; readyChanged();
  mine.on('broadcast', { event: 'signal' }, ({ payload }) => { chSigAt = Date.now(); try { onSignal(payload); } catch (e) { plog('signal error: ' + (e && e.message)); } })
    .subscribe((status, err) => {
      if (ch !== mine) return;
      chStatus = status; plog('calls channel: ' + status + (err ? ' (' + (err.message || err) + ')' : '') + (why ? ' [' + why + ']' : ''));
      if (status === 'SUBSCRIBED') { chN = 0; clearTimeout(chRetryT); rnCheck('channel joined'); }
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') { clearTimeout(chRetryT); chRetryT = setTimeout(() => subscribeCalls('retry'), Math.min(20000, 1500 * 2 ** Math.min(chN++, 4))); }
      readyChanged();
    });
}
function realtimeCheck(woke) {
  if (!me) return;
  if (woke) rnCheck('page woke');
  const bad = !ch || ch.state !== 'joined', slept = !!woke && chHiddenAt && Date.now() - chHiddenAt > 25000;
  if (woke) chHiddenAt = 0;
  if (bad || slept) { plog('calls channel check: ' + (bad ? 'not joined (' + (ch ? ch.state : 'none') + ')' : 'page was asleep') + ', joining again'); subscribeCalls(bad ? 'check' : 'woke'); }
}
function watchRealtime() {
  clearInterval(chWatch); chWatch = setInterval(() => { realtimeCheck(false); if (!document.hidden) rnCheck('timer'); }, 20000);
  if (chBound) return; chBound = true;
  document.addEventListener('visibilitychange', () => { if (document.hidden) chHiddenAt = Date.now(); else realtimeCheck(true); });
  addEventListener('online', () => realtimeCheck(true)); addEventListener('pageshow', () => realtimeCheck(true)); addEventListener('focus', () => realtimeCheck(false));
}

// ---------- online dots ----------
// Cheap way (needs the SQL in HANDOFF.md, "Online dots"): every 90 s Phone writes "I am here" with seen(), and every 60 s it asks
// online_now() which of your contacts did that in the last 4 minutes. Costs a few small requests, no Realtime messages.
// If seen() is not installed yet, it falls back to the old way (one shared Realtime presence channel), which costs more with many users.
let seenMode = null, seenPing_ = null, seenPoll_ = null, seenWatch = new Set(), seenBound = false;
function stopOnline() {
  clearInterval(seenPing_); clearInterval(seenPoll_); seenPing_ = seenPoll_ = null; seenMode = null;
  if (pch) { try { sb.removeChannel(pch); } catch (e) {} pch = null; }
}
async function seenPing() { try { const r = await sb.rpc('seen'); return !r.error; } catch (e) { return false; } }
async function seenPoll() {
  if (!me || seenMode !== true) return;
  const ids = new Set(contacts.map(c => c.id)); seenWatch.forEach(i => ids.add(i));
  if (!ids.size) { if (online.size) { online = new Set(); paintOnline(); } return; }
  try {
    const r = await sb.rpc('online_now', { ids: [...ids] });
    if (r.error || !me) return;
    online = new Set((r.data || []).map(x => (x && typeof x === 'object') ? (x.online_now || x.id || Object.values(x)[0]) : x));
    paintOnline();
  } catch (e) {}
}
async function startOnline() {
  stopOnline();
  const who = me;
  const ok = await seenPing();
  if (!me || me !== who) return;
  if (ok) {
    seenMode = true;
    seenPoll();
    seenPing_ = setInterval(seenPing, 90000);
    seenPoll_ = setInterval(() => { if (!document.hidden) seenPoll(); }, 60000);
    if (!seenBound) {
      seenBound = true;
      document.addEventListener('visibilitychange', () => { if (me && seenMode === true && !document.hidden) { seenPing(); seenPoll(); } });
      addEventListener('online', () => { if (me && seenMode === true) { seenPing(); seenPoll(); } });
    }
    return;
  }
  seenMode = false;
  const pc = sb.channel('online', { config: { presence: { key: me.id } } });
  pch = pc;
  pc.on('presence', { event: 'sync' }, () => { try { online = new Set(Object.keys(pc.presenceState())); } catch (e) { online = new Set(); } paintOnline(); })
    .subscribe(s => { if (s === 'SUBSCRIBED') { try { pc.track({ at: Date.now() }); } catch (e) {} } });
}
// send_signal(to, kind, data): cb(error, answer) is told how it went. A network failure is tried again (up to two more times).
function sig(to, kind, data, cb) {
  if (kind !== 'ice') plog('send ' + kind);
  const go = n => {
    const again = e => { if (n < 2) { setTimeout(() => go(n + 1), 700 * (n + 1)); return true; } return false; };
    Promise.resolve(sb.rpc('send_signal', { to_user: to, kind, data: data || {} })).then(r => {
      if (r && r.error) { plog('send ' + kind + ' failed: ' + r.error.message); if (/fetch|network|timeout|load failed/i.test(r.error.message || '') && again()) return; if (cb) cb(r.error); }
      else if (cb) cb(null, r ? r.data : null);
    }, e => { plog('send ' + kind + ' error: ' + (e && e.message)); if (!again() && cb) cb(e || new Error('failed')); });
  };
  go(0);
}

// ---------- "ringing now": a safety net under the live call invites ----------
// Needs calls-ringing.sql in Supabase; without it everything below switches itself off and calls work as before.
// The caller's invite is also written to a small table (ring_start). The live signal is still the fast way, but a phone that missed it
// (channel not joined, page asleep, dead socket) finds the call in the table: when the channel joins, when the page wakes, and every 20 s.
// Both phones also watch that row while it rings, so "their phone is ringing", "declined", "answered" and "hung up" get through even if
// the live signals back are lost.
let rnMode = 'on', rnBusy = false;
const rnMissing = e => /PGRST202|PGRST205|42883|42P01|schema cache|does not exist|Could not find the function/i.test(((e && e.message) || '') + ' ' + ((e && e.code) || ''));
async function rnCheck(why) {   // is a call ringing for me that the live channel never delivered?
  if (rnMode === 'off' || !me || rnBusy) return; rnBusy = true; const who = me;
  try {
    const r = await sb.rpc('ring_pending');
    if (me !== who) return;
    if (r.error) { if (rnMissing(r.error)) { rnMode = 'off'; plog('ringing table: not installed (run calls-ringing.sql), live signals only'); } return; }
    for (const x of (Array.isArray(r.data) ? r.data : [])) {
      if (!x || !x.call_id || !x.from || ended.has(x.call_id) || (call && call.id === x.call_id) || (waiting && waiting.id === x.call_id)) continue;
      plog('a call from @' + (x.username || '?') + ' was waiting in the ringing table (' + why + '): the live invite never arrived');
      onSignal({ kind: 'call-invite', from: x.from, from_username: x.username, data: { callId: x.call_id, name: x.name, video: !!x.video, v: 2 } });
    }
  } catch (e) {} finally { rnBusy = false; }
}
function rnTell(fn, args) { if (rnMode === 'off' || !args.p_call) return; try { Promise.resolve(sb.rpc(fn, args)).then(r => { if (r && r.error && rnMissing(r.error)) rnMode = 'off'; }, () => {}); } catch (e) {} }
const rnAck = id => rnTell('ring_ack', { p_call: id });
const rnEnd = (id, state) => rnTell('ring_end', { p_call: id, p_state: state });
function rnWatch(cl) {   // while it rings (caller: "calling", callee: "ringing"), look at the row every 3 s
  clearInterval(cl.rnT); if (rnMode === 'off') return;
  const mine = cl.dir === 'out' ? 'calling' : 'ringing';
  cl.rnT = setInterval(async () => {
    if (call !== cl || cl.state !== mine || rnMode === 'off') { clearInterval(cl.rnT); return; }
    let r; try { r = await sb.rpc('ring_state', { p_call: cl.id }); } catch (e) { return; }
    if (call !== cl || cl.state !== mine || !r) return;
    if (r.error) { if (rnMissing(r.error)) rnMode = 'off'; return; }
    const s = r.data && typeof r.data === 'object' ? r.data : {};
    if (cl.dir === 'out') {
      if (s.acked && !cl.acked) { cl.acked = true; cl.sigErr = ''; plog('their phone is ringing (seen in the ringing table)'); ui(); }
      if (s.state === 'declined') { plog('declined (seen in the ringing table)'); cl.outcome = 'declined'; finish(cl, 'Declined'); }
      else if (s.state === 'answered') { plog('answered (seen in the ringing table)'); onSignal({ kind: 'call-accept', from: cl.peer.id, data: { callId: cl.id, v: 2 } }); }
    } else if (s.state === 'cancelled') { plog('the caller hung up (seen in the ringing table)'); finish(cl, 'Missed call'); }
  }, 3000);
}
