// VUS Phone, part "online": realtime and the online dots.
// This file is glued to its sisters (the order is listed in Phone.html) and run as ONE script, so they share every name. No build step.

// ---------- realtime ----------
function startRealtime() {
  (async () => {
    if (ch) { try { sb.removeChannel(ch); } catch (e) {} ch = null; }
    try { await sb.realtime.setAuth(); } catch (e) {}
    ch = sb.channel('call:' + me.id, { config: { private: true } })
      .on('broadcast', { event: 'signal' }, ({ payload }) => onSignal(payload))
      .subscribe();
    startOnline();
  })();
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
function sig(to, kind, data) { sb.rpc('send_signal', { to_user: to, kind, data: data || {} }).then(r => { if (r.error) console.warn('signal failed', r.error.message); }); }
