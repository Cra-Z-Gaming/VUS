// VUS Phone, part "account": sign in and up, data, tabs and lists, user search, sheets.
// This file is glued to its sisters (the order is listed in Phone.html) and run as ONE script, so they share every name. No build step.

// ---------- sign in / up ----------
let signup = false;
function setAuthMode(s) {
  signup = s; $('#dn').classList.toggle('hidden', !s);
  $('#go').textContent = s ? 'Create Account' : 'Sign In';
  $('#swap').textContent = s ? 'I already have an account' : 'Create account';
  $('#asub').textContent = s ? 'Pick a username (3-20 letters, numbers, _)' : 'Sign in with your username';
  $('#pw').autocomplete = s ? 'new-password' : 'current-password'; $('#aerr').textContent = '';
}
function showAuth() { $('#main').classList.add('hidden'); $('#auth').classList.remove('hidden'); $('#pw').value = ''; setAuthMode(false); }
function friendly(msg) {
  if (/invalid login/i.test(msg)) return 'Wrong username or password.';
  if (/already registered|already been registered/i.test(msg)) return 'That username is taken.';
  if (/password should be at least/i.test(msg)) return 'Password must be at least 6 characters.';
  if (/rate limit|too many/i.test(msg)) return 'Too many tries. Wait a minute and try again.';
  return msg;
}
async function doAuth() {
  try { if (window.Notification && Notification.permission === 'default') Notification.requestPermission(); } catch (e) {}
  const err = $('#aerr'), btn = $('#go'); err.textContent = '';
  let uname = $('#u').value.trim().toLowerCase(), num = null; const pw = $('#pw').value;
  const digits = uname.replace(/\D/g, '').replace(/^1/, '');
  if (!signup && !/[a-z_]/.test(uname) && digits.length === 10) {
    const f = await sb.rpc('username_for_number', { n: digits });
    if (!f.data) { err.textContent = f.error ? f.error.message : 'No account has that number.'; return; }
    uname = f.data;
  }
  if (!/^[a-z0-9_]{3,20}$/.test(uname)) { err.textContent = 'Username: 3-20 letters, numbers or _'; return; }
  if (signup && !/^[a-z]/.test(uname)) { err.textContent = 'Username must start with a letter.'; return; }
  if (signup && $('#dn').value.replace(/\D/g, '').length >= 7) { err.textContent = 'Display name can\u2019t look like a phone number.'; return; }
  if (pw.length < 6) { err.textContent = 'Password must be at least 6 characters.'; return; }
  btn.disabled = true;
  try {
    const email = EMAIL_USER + '+' + uname + '@' + EMAIL_DOMAIN; let r;
    if (signup) {
      const av = await sb.rpc('username_available', { uname });
      if (av.data === false) throw new Error('That username is taken.');
      num = await pickNumber(true);
      if (!num) { btn.disabled = false; return; }
      r = await sb.auth.signUp({ email, password: pw, options: { data: { username: uname, display_name: $('#dn').value.trim() || uname } } });
      if (r.error) throw r.error;
      if (!r.data.session) throw new Error('Account created, but email confirmation is still ON in Supabase. Turn off "Confirm email" (Authentication > Providers > Email), then sign in.');
    } else { r = await sb.auth.signInWithPassword({ email, password: pw }); if (r.error) throw r.error; }
    if (num) await sb.rpc('set_number', { n: num });
    await enter(r.data.user);
  } catch (e) { err.textContent = friendly(e.message || String(e)); }
  btn.disabled = false;
}

async function enter(user) {
  const r = await sb.from('profiles').select('id,username,display_name,number').eq('id', user.id).single();
  if (r.error || !r.data) { showAuth(); $('#aerr').textContent = 'Could not load your profile. ' + (r.error ? r.error.message : ''); return; }
  me = r.data;
  while (!me.number) {
    const n = await pickNumber(false), s = await sb.rpc('set_number', { n });
    if (s.error) toast(s.error.message); else me.number = n;
  }
  $('#auth').classList.add('hidden'); $('#main').classList.remove('hidden');
  await avLoad(); paintAcct(); avRefresh(me.id);   // my own picture: the one on this phone may be old (changed on another device)
  sb.rpc('touch').then(() => {});
  drawTabs(); await refresh(); startRealtime();
}
function leave() {
  if (call) endLocal('Signed out');
  if (ch) { try { sb.removeChannel(ch); } catch (e) {} ch = null; }
  stopOnline(); online = new Set(); clearInterval(chWatch); clearTimeout(chRetryT); logSeed = false; noted.clear(); try { navigator.setAppBadge && navigator.setAppBadge(0); } catch (e) {}
  me = null; contacts = []; logs = []; $('#sheets').textContent = ''; showAuth();
}

// ---------- data ----------
const LOG_SEL = 'id,caller_id,callee_id,status,video,started_at,duration_seconds,caller:profiles!call_logs_caller_id_fkey(id,username,display_name),callee:profiles!call_logs_callee_id_fkey(id,username,display_name)';
async function refresh() {
  const [c, l] = await Promise.all([
    sb.from('contacts').select('contact_id,nickname,favorite,p:profiles!contacts_contact_id_fkey(id,username,display_name)').eq('owner_id', me.id),
    sb.from('call_logs').select(LOG_SEL).order('started_at', { ascending: false }).limit(50)
  ]);
  if (c.error) toast('Could not load contacts', c.error.message);
  else contacts = (c.data || []).filter(x => x.p).map(x => ({ id: x.p.id, username: x.p.username, display_name: x.p.display_name, nickname: x.nickname, favorite: x.favorite }));
  if (!l.error) logs = l.data || [];
  checkMissed(); render();
  if (seenMode === true) seenPoll();
}
// every so often, a look at the call history alone: a call that never rang here (page asleep, signal lost) still shows up as "Missed call"
async function pollLogs() {
  if (!me || call) return;
  try {
    const l = await sb.from('call_logs').select(LOG_SEL).order('started_at', { ascending: false }).limit(50);
    if (l.error || !me) return;
    const was = logs.length ? logs[0].id : null; logs = l.data || [];
    checkMissed(); if ((logs.length ? logs[0].id : null) !== was) render(); else paintBadge();
  } catch (e) {}
}
// missed calls: the red number on the Phone icon counts the ones you have not looked at in Recents
let logSeed = false; const noted = new Set();
const seenLogKey = () => 'phone_seenlog_' + (me ? me.id : '');
const isMiss = l => l.callee_id === me.id && (l.status === 'missed' || l.status === 'cancelled');
function missedNew() {
  if (!me) return 0;
  let t = ls.get(seenLogKey()); if (t == null) { t = String(Date.now()); ls.set(seenLogKey(), t); }
  return logs.filter(l => isMiss(l) && Date.parse(l.started_at) > +t).length;
}
function paintBadge() { try { if (!me || !navigator.setAppBadge) return; navigator.setAppBadge(tab === 'recents' && isShown() ? 0 : missedNew()); } catch (e) {} }
function markLogsSeen() { if (me && tab === 'recents' && isShown()) ls.set(seenLogKey(), String(Date.now())); paintBadge(); }
function checkMissed() {   // a missed call in the history that nothing rang for: tell the phone (once)
  if (!me) return;
  const miss = logs.filter(isMiss);
  if (!logSeed) { logSeed = true; miss.forEach(l => noted.add(l.id)); return; }
  for (const l of miss) {
    if (noted.has(l.id)) continue; noted.add(l.id);
    if (Date.now() - Date.parse(l.started_at) > 10 * 60000) continue;
    if (missAt[l.caller_id] && Date.now() - missAt[l.caller_id] < 120000) continue;   // already announced when it rang
    plog('missed call found in the history (nothing rang here)'); missNote(l.caller ? { id: l.caller_id, name: contactName(l.caller) } : { id: l.caller_id, name: 'Someone' });
  }
}

// ---------- tabs + lists ----------
const TABS = [['favorites', 'Favorites', 'star'], ['recents', 'Recents', 'clock'], ['contacts', 'Contacts', 'person'], ['dial', 'Keypad', 'dial'], ['search', 'Search', 'search']];
function drawTabs() {
  const t = $('#tabs'); t.textContent = '';
  TABS.forEach(([k, label, ic]) => { const b = el('button', k === tab ? 'on' : ''); b.innerHTML = ICONS[ic]; b.append(el('span', '', label)); b.onclick = () => { tab = k; drawTabs(); render(); }; t.append(b); });
}
function personRow(u, sub, right, onTap, callBtn) {
  const row = el('div', 'row'); row.append(withDot(avatar(contactName(u), u.username, 42, u.id), u.id));
  const mid = el('div', 'mid'); mid.append(el('div', 'nm', contactName(u)), el('div', 'sm', sub)); row.append(mid);
  if (right) row.append(el('div', 'tm', right));
  if (callBtn) { const g = el('button', 'go'); g.innerHTML = ICONS.phone; g.onclick = e => { e.stopPropagation(); startCall(u); }; row.append(g); }
  row.onclick = onTap; return row;
}
function render() {
  if (!me) return;
  const body = $('#body'); body.textContent = ''; $('#h1').textContent = TABS.find(t => t[0] === tab)[1];
  $('#plus').classList.toggle('hidden', tab !== 'contacts'); $('#h1').classList.toggle('hidden', tab === 'dial');
  if (tab === 'recents') {
    if (!logs.length) body.append(el('div', 'empty tab', 'No recent calls.\nFind someone in Contacts or Dial.'));
    for (const l of logs) {
      const out = l.caller_id === me.id, other = out ? l.callee : l.caller; if (!other) continue;
      const missed = !out && (l.status === 'missed' || l.status === 'cancelled');
      let sub = (l.video ? 'FaceTime ' : '') + (out ? 'Outgoing' : 'Incoming');
      if (l.status === 'answered' && l.duration_seconds) sub += ' \u00b7 ' + mmss(l.duration_seconds);
      else if (missed) sub = contacts.some(c => c.id === other.id) ? 'Missed' : 'Missed \u00b7 save as a contact so their calls ring'; else if (l.status === 'declined') sub = out ? 'Declined' : 'Declined by you'; else if (out) sub = 'No answer';
      const r = personRow(other, sub, fmtTime(l.started_at), () => openPerson(other), false);
      if (missed) r.querySelector('.nm').classList.add('red');
      body.append(r);
    }
  } else if (tab === 'favorites') {
    const f = contacts.filter(c => c.favorite);
    if (!f.length) body.append(el('div', 'empty tab', 'No favorites yet.\nOpen a contact and tap Favorite.'));
    f.sort((a, b) => contactName(a).localeCompare(contactName(b))).forEach(u => body.append(personRow(u, '@' + u.username, '', () => openPerson(u), true)));
  } else if (tab === 'contacts') {
    if (!contacts.length) body.append(el('div', 'empty tab', 'No contacts yet.\nTap + to add someone by username.'));
    [...contacts].sort((a, b) => contactName(a).localeCompare(contactName(b))).forEach(u => body.append(personRow(u, '@' + u.username, '', () => openPerson(u), false)));
  } else if (tab === 'search') renderSearch(body); else renderDial(body);
  markLogsSeen();
}
let dialed = '';
function renderDial(body) {
  const box = el('div', 'dialbox'), num = el('h2'), who = el('div'), pad = el('div');
  box.style.cssText = 'align-items:center;text-align:center;gap:4px;padding-top:4px';
  num.style.cssText = 'margin:0;height:42px;line-height:42px;font-size:34px;font-weight:300;white-space:nowrap;flex:none';
  who.style.cssText = 'align-self:stretch;height:58px;overflow:hidden;flex:none;font-size:13px';
  pad.style.cssText = '--k:min(76px,10vh,22vw);display:grid;grid-template-columns:repeat(3,var(--k));gap:1.4vh 24px;flex:none';
  let found = null, tok = 0;
  const key = (text, fn, bg) => {
    const b = el('button', '', text);
    b.style.cssText = 'width:var(--k);height:var(--k);border:0;padding:0;border-radius:50%;font-size:calc(var(--k)*.46);line-height:1;color:inherit;display:flex;flex-direction:column;align-items:center;justify-content:center;background:' + (bg || 'rgba(128,128,128,.28)');
    b.onclick = fn; pad.append(b); return b;
  };
  const note = t => { who.textContent = ''; const n = el('div', 'empty', t); n.style.padding = '4px 0'; n.style.fontSize = '13px'; who.append(n); };
  const update = async () => {
    const d = dialed, n = d.replace(/^1/, ''), t = ++tok;
    num.textContent = n.length > 10 || d.length < 4 ? d : n.length > 6 ? fmtNum(n) : n.slice(0, 3) + '-' + n.slice(3);
    found = null; who.textContent = '';
    if (EMERGENCY.test(d)) return note(NOT_REAL);
    if (n.length !== 10) return;
    const r = await sb.from('profiles').select('id,username,display_name').eq('number', n).neq('id', me.id);
    if (t !== tok) return;
    found = (r.data || [])[0] || null;
    if (found) who.append(resultRow(found, () => openPerson(found))); else note('No account has that number.');
  };
  const ABC = { 2: 'ABC', 3: 'DEF', 4: 'GHI', 5: 'JKL', 6: 'MNO', 7: 'PQRS', 8: 'TUV', 9: 'WXYZ', 0: '+' };
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'].forEach(k => {
    const b = key(k, () => { if (dialed.length < 11) { dialed += k; update(); } }), s = el('span', '', ABC[k] || (k === '1' ? '\u00a0' : ''));
    s.style.cssText = 'font-size:calc(var(--k)*' + (k === '0' ? '.22' : '.13') + ');font-weight:700;letter-spacing:2px' + (k === '0' ? ';line-height:.8' : ''); if (s.textContent) b.append(s);
  });
  pad.append(el('span'));
  const call = key('', () => { if (found) startCall(found); else if (EMERGENCY.test(dialed)) toast(NOT_REAL); else toast(dialed ? 'No account at that number' : 'Enter a number'); }, '#30c14e');
  call.innerHTML = ICONS.phone; call.style.color = '#fff';
  key('\u232b', () => { dialed = dialed.slice(0, -1); update(); }, 'transparent');
  box.append(num, who, pad, Object.assign(el('div', 'dim', 'Your number: ' + fmtNum(me.number)), { style: 'margin-top:10px;font-size:13px' })); body.append(box); update();
}
function renderSearch(body) {
  const box = el('div', 'dialbox'), inp = el('input', 'field search'), res = el('div');
  inp.placeholder = 'Username or number'; inp.autocapitalize = 'none'; inp.spellcheck = false;
  box.append(inp, res); body.append(box);
  const show = list => {
    res.textContent = ''; list.forEach(u => res.append(resultRow(u, () => openPerson(u))));
    if (!list.length && inp.value.trim()) res.append(el('div', 'empty', 'No one found'));
  };
  inp.oninput = async () => {
    const v = inp.value, d = v.replace(/\D/g, '');
    if (/[a-z_]/i.test(v) || !d) { searchUsers(v, l => { if (inp.value === v) show(l); }); return; }
    res.textContent = '';
    if (EMERGENCY.test(d)) { res.append(el('div', 'empty', NOT_REAL)); return; }
    const n = d.replace(/^1/, ''); if (n.length !== 10) return;
    const r = await sb.from('profiles').select('id,username,display_name').eq('number', n).neq('id', me.id);
    if (inp.value === v) show(r.data || []);
  };
}

// ---------- user search + sheets ----------
let sTok = 0, sTimer;
function searchUsers(q, cb) {
  q = q.toLowerCase().replace(/[^a-z0-9_]/g, ''); clearTimeout(sTimer); const tok = ++sTok;
  if (!q) { cb([]); return; }
  sTimer = setTimeout(async () => {
    const s = sb.from('profiles').select('id,username,display_name').neq('id', me.id);
    const r = await (/[a-z_]/.test(q) ? s.ilike('username', q + '%') : s.eq('number', q.replace(/^1/, ''))).order('username').limit(8);
    if (tok === sTok) cb(r.data || []);
  }, 250);
}
function resultRow(u, onPick) {
  const r = el('div', 'res'); r.append(avatar(nameOf(u), u.username, 38, u.id));
  const t = el('div'); t.append(el('div', 't1', nameOf(u)), el('div', 't2', '@' + u.username)); r.append(t); r.onclick = () => onPick(u); return r;
}
function openSheet(ttl, doneLabel) {
  const wrap = el('div', 'sheet'), pane = el('div', 'pane'), head = el('div', 'shead');
  const done = el('button', 'link', doneLabel || 'Done'), body = el('div', 'sbody');
  head.append(el('span', 'dim', '\u00a0'), el('span', '', ttl), done); pane.append(head, body); wrap.append(pane);
  const close = () => wrap.remove(); done.onclick = close; wrap.onclick = e => { if (e.target === wrap) close(); };
  $('#sheets').append(wrap); return { body, close };
}
function openAdd() {
  const S = openSheet('Add Contact', 'Cancel'), inp = el('input', 'field search'), res = el('div');
  inp.placeholder = 'Search by username or number'; inp.autocapitalize = 'none'; inp.spellcheck = false; S.body.append(inp, res);
  inp.oninput = () => searchUsers(inp.value, list => {
    res.textContent = ''; list.forEach(u => res.append(resultRow(u, async () => {
      if (contacts.some(c => c.id === u.id)) { toast('Already in your contacts'); return; }
      const r = await sb.from('contacts').insert({ owner_id: me.id, contact_id: u.id }); if (r.error) { fail(r.error); return; }
      S.close(); await refresh(); toast(nameOf(u) + ' added');
    })));
    if (!list.length && inp.value.trim()) res.append(el('div', 'empty', 'No one found'));
  }); inp.focus();
}
function openPerson(u) {
  const S = openSheet('Contact'), b = S.body, c = contacts.find(x => x.id === u.id);
  seenWatch.add(u.id); if (seenMode === true) seenPoll();
  avRefresh(u.id);   // their picture may have changed: this is the one time it is looked at again
  const p = el('div', 'person'); const ol = el('div', 'olt', online.has(u.id) ? 'Online' : ''); ol.dataset.u = u.id;
  p.append(withDot(avatar(contactName(u), u.username, 84, u.id), u.id), el('div', 'n', contactName(u)), el('div', 'dim', '@' + u.username), ol); b.append(p);
  const blk = el('button', 'link', '\u2026'); b.append(blk);
  const drawBlk = async () => {
    const r = await sb.from('blocks').select('blocked').eq('blocked', u.id), on = !!(r.data && r.data.length);
    blk.textContent = on ? 'Unblock' : 'Block';
    blk.onclick = async () => {
      const x = on ? await sb.from('blocks').delete().eq('blocker', me.id).eq('blocked', u.id) : await sb.from('blocks').upsert({ blocker: me.id, blocked: u.id });
      if (x.error) fail(x.error); else drawBlk();
    };
  };
  drawBlk();
  const acts = el('div', 'actions'), call1 = el('button', 'act g'); call1.innerHTML = ICONS.phone; call1.append(el('span', '', 'Call')); call1.onclick = () => { S.close(); startCall(u); }; acts.append(call1);
  const ft = el('button', 'act g'); ft.innerHTML = ICONS.cam; ft.append(el('span', '', 'FaceTime')); ft.onclick = () => { S.close(); startCall(u, true); }; acts.append(ft);
  if (c) { const f = el('button', 'act'); f.innerHTML = ICONS.star; f.append(el('span', '', c.favorite ? 'Unfavorite' : 'Favorite'));
    f.onclick = async () => { const r = await sb.from('contacts').update({ favorite: !c.favorite }).eq('owner_id', me.id).eq('contact_id', u.id); if (r.error) { fail(r.error); return; } S.close(); refresh(); }; acts.append(f); }
  b.append(acts);
  if (c) {
    const nn = el('input', 'field'); nn.placeholder = 'Nickname'; nn.maxLength = 40; nn.value = c.nickname || ''; b.append(nn);
    const sv = el('button', 'bigbtn', 'Save nickname'); sv.onclick = async () => { const r = await sb.from('contacts').update({ nickname: nn.value.trim() || null }).eq('owner_id', me.id).eq('contact_id', u.id); if (r.error) { fail(r.error); return; } S.close(); refresh(); }; b.append(sv);
    const rm = el('div', 'card'), rb = el('button', 'it red', 'Remove from Contacts');
    rb.onclick = async () => { if (!confirm('Remove this contact?')) return; const r = await sb.from('contacts').delete().eq('owner_id', me.id).eq('contact_id', u.id); if (r.error) { fail(r.error); return; } S.close(); refresh(); }; rm.append(rb); b.append(rm);
  } else {
    const ad = el('button', 'bigbtn', 'Add to Contacts');
    ad.onclick = async () => { const r = await sb.from('contacts').insert({ owner_id: me.id, contact_id: u.id }); if (r.error) { fail(r.error); return; } S.close(); refresh(); }; b.append(ad);
  }
}
async function blockedSheet() {
  const S = openSheet('Blocked people'), r = await sb.from('blocks').select('blocked'), ids = (r.data || []).map(x => x.blocked);
  if (!ids.length) { S.body.append(el('div', 'empty', 'No one is blocked.')); return; }
  const p = await sb.from('profiles').select('id,username,display_name').in('id', ids);
  for (const u of p.data || []) {
    const row = el('div', 'dim'), un = el('button', 'link', 'Unblock'); row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:8px 0';
    un.onclick = async () => { const x = await sb.from('blocks').delete().eq('blocker', me.id).eq('blocked', u.id); if (x.error) return fail(x.error); row.remove(); };
    row.append(el('span', '', (u.display_name || u.username) + ' @' + u.username), un); S.body.append(row);
  }
}
// ---------- change password ----------
let pwFails = 0, pwLock = 0;
function passwordCard() {
  const card = el('div', 'card'), mk = (ph, ac) => { const i = el('input', 'field'); i.type = 'password'; i.placeholder = ph; i.autocomplete = ac; i.maxLength = 72; return i; };
  const cur = mk('Current password', 'current-password'), nw = mk('New password (8+ characters)', 'new-password'), cf = mk('New password again', 'new-password');
  const msg = el('div', 'dim'), go = el('button', 'bigbtn', 'Change password'), say = t => { msg.textContent = t; };
  go.onclick = async () => {
    const c = cur.value, n = nw.value, low = n.toLowerCase();
    if (Date.now() < pwLock) return say('Too many wrong attempts. Try again in a few minutes.');
    if (!c || !n) return say('Fill in every box.');
    if (n !== cf.value) return say('The new passwords don\u2019t match.');
    if (n.length < 8) return say('Use at least 8 characters.');
    if (n === c) return say('Pick a password you haven\u2019t used.');
    if (low.includes(me.username) || /^(.)\1+$/.test(n) || ['password', '12345678', 'qwertyui', 'iloveyou'].some(w => low.includes(w))) return say('That password is too easy to guess.');
    go.disabled = true; say('Checking\u2026');
    try {
      // 1. prove you know the current password  2. change it (the server checks it again)  3. sign out every other device
      const v = await sb.auth.signInWithPassword({ email: EMAIL_USER + '+' + me.username + '@' + EMAIL_DOMAIN, password: c });
      if (v.error) { if (++pwFails >= 5) { pwLock = Date.now() + 300000; pwFails = 0; } return say('Your current password is wrong.'); }
      const r = await fetch(SUPABASE_URL + '/auth/v1/user', { method: 'PUT', headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + v.data.session.access_token, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: n, current_password: c }) });
      if (!r.ok) { const j = await r.json().catch(() => ({})); return say(j.msg || j.message || 'Couldn\u2019t change the password.'); }
      await sb.auth.signOut({ scope: 'others' });
      pwFails = 0; cur.value = nw.value = cf.value = ''; say('Password changed. Other devices were signed out.'); toast('Password changed');
    } catch (e) { say('Couldn\u2019t reach the server. Try again.'); } finally { go.disabled = false; }
  };
  const note = el('div', 'dim', 'You need your current password to change it. A forgotten password can\u2019t be reset from here, so make sure you remember the new one.'); note.style.cssText = 'font-size:12.5px;line-height:1.35;padding:2px 2px 8px';
  card.append(note, cur, nw, cf, go, msg); return card;
}
// ---------- calls: is this phone ready, does the relay work, what happened ----------
async function testConnection(out) {
  out.textContent = 'Testing\u2026 (about 10 seconds)';
  const res = {}, errs = []; let pc;
  try {
    pc = new RTCPeerConnection({ iceServers: ICE }); pc.createDataChannel('t');
    pc.onicecandidate = e => { if (e.candidate) { const m = / typ (\w+)/.exec(e.candidate.candidate || ''); if (m) res[m[1]] = (res[m[1]] || 0) + 1; } };
    pc.onicecandidateerror = e => { if (/^turns?:/.test(e.url || '')) errs.push(String(e.errorCode) + ' ' + e.url); };
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise(r => { const t = setTimeout(r, 9000); pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); r(); } }; });
  } catch (e) { errs.push(e && e.message); }
  try { if (pc) pc.close(); } catch (e) {}
  const lines = ['Found by this phone: ' + ctStr(res) + '.'];
  lines.push(res.srflx ? 'Direct connection (STUN): works.' : 'Direct connection (STUN): no answer. This network may block it.');
  if (res.relay) lines.push('Relay (TURN): works. Calls can connect even between networks that block direct connections.');
  else if (errs.some(x => /^40[13] /.test(x))) lines.push('Relay (TURN): refused the login (' + errs.filter(x => /^40[13] /.test(x))[0] + '). The relay login is wrong or its free data is used up. Calls between different networks will often fail.');
  else lines.push('Relay (TURN): no answer. Either this network blocks it, or the relay is down or out of data. Calls between different networks will often fail.');
  plog('connection test: ' + lines.join(' '));
  out.textContent = lines.join('\n');
}
function callsCard() {
  const wrap = el('div'); wrap.style.cssText = 'display:flex;flex-direction:column;gap:10px';
  const card = el('div', 'card'), row = el('div', 'it'), st = el('span', 'dim');
  row.append(el('span', '', 'Calls on this phone'), st); card.append(row);
  const paint = () => { const ok = callsReady(); st.textContent = ok ? 'Ready' : chStatus === 'joining' ? 'Connecting\u2026' : 'Not connected'; st.style.color = ok ? '#30d158' : '#ff9f0a'; };
  const draw = () => { if (!st.isConnected) { readyCbs.delete(draw); return; } paint(); };   // (when the sheet is gone, this stops listening)
  readyCbs.add(draw); paint();
  const rc = el('button', 'it', 'Connect again'); rc.onclick = () => { subscribeCalls('manual'); toast('Connecting calls\u2026'); }; card.append(rc);
  const tb = el('button', 'it', 'Test call connection'), out = el('div', 'dim'); out.style.cssText = 'white-space:pre-line;font-size:13px;line-height:1.4';
  tb.onclick = () => { tb.disabled = true; testConnection(out).then(() => { tb.disabled = false; }); }; card.append(tb);
  let last = null; try { last = JSON.parse(ls.get('phone_last') || 'null'); } catch (e) {}
  const lt = el('div', 'dim', last ? 'Last call: ' + (last.dir === 'out' ? 'to ' : 'from ') + last.who + ' \u00b7 ' + last.how + (last.live ? ' \u00b7 ' + mmss(last.live) : '') : 'No calls yet on this phone.'); lt.style.cssText = 'font-size:12.5px;line-height:1.35';
  const lg = el('textarea'); lg.readOnly = true; lg.value = LOG.join('\n'); lg.style.cssText = 'width:100%;height:120px;background:#2c2c2e;border-radius:10px;padding:8px;font:11px/1.35 ui-monospace,Menlo,monospace;color:#d1d1d6;resize:none;border:0;outline:0';
  const cp = el('button', 'link', 'Copy call log');
  cp.onclick = async () => { try { await navigator.clipboard.writeText(lg.value); toast('Call log copied'); } catch (e) { lg.focus(); lg.select(); try { document.execCommand('copy'); toast('Call log copied'); } catch (e2) { toast('Select the text and copy it'); } } };
  const nt = el('div', 'dim', 'A call can only ring while this phone is open in the browser (Phone runs in the background after you unlock). If calls do not ring or do not connect, test the connection on both phones and send the call log.'); nt.style.cssText = 'font-size:12.5px;line-height:1.35';
  wrap.append(card, out, lt, lg, cp, nt); return wrap;
}
function openAccount() {
  const S = openSheet('Account'), b = S.body;
  const blk = el('button', 'link', 'Blocked people'); blk.onclick = blockedSheet; b.append(blk);
  const who = el('div', 'card'), it = el('div', 'it'); it.append(el('span', '', 'Username'), el('span', 'dim', '@' + me.username)); who.append(it);
  const dn = el('input', 'field'); dn.value = me.display_name || ''; dn.maxLength = 40; dn.placeholder = 'Display name';
  const save = el('button', 'bigbtn', 'Save display name');
  save.onclick = async () => { const v = dn.value.trim(); if (!v) return; const r = await sb.from('profiles').update({ display_name: v }).eq('id', me.id); if (r.error) { fail(r.error); return; } me.display_name = v; paintAcct(); toast('Saved'); };
  const out = el('div', 'card'), ob = el('button', 'it red', 'Sign out'); ob.onclick = async () => { S.close(); await sb.auth.signOut(); leave(); }; out.append(ob);
  const vq = el('div', 'card'), vi = el('div', 'it'), vs = el('select');
  Object.keys(VQ).forEach(k => vs.append(new Option(VQ[k].label, k))); vs.value = vqKey();
  vs.style.cssText = 'background:transparent;color:inherit;border:0;font:inherit;text-align:right;max-width:62%';
  vs.onchange = () => { ls.set('phone_vq', vs.value); toast('Video quality set', VQ[vs.value].label); };
  vi.append(el('span', '', 'Video quality'), vs); vq.append(vi);
  const vn = el('div', 'dim', 'Sets the quality of the video you send, on this device, from the next time your camera turns on. Higher quality uses more data (about 6 MB a minute at 480p, 15 at 720p, 30 at 1080p) and needs a strong connection.');
  vn.style.cssText = 'font-size:12.5px;line-height:1.35';
    const au = el('div', 'card'), ai = el('div', 'it'), ac = el('input'); ac.type = 'checkbox'; ac.checked = ls.get('phone_auto') !== 'off'; ac.style.cssText = 'width:22px;height:22px;accent-color:#30d158;flex:none';
  ac.onchange = () => ls.set('phone_auto', ac.checked ? 'on' : 'off');
  ai.append(el('span', '', 'Lower video quality on a poor connection'), ac); au.append(ai);
  const pr = el('div', 'person'), pe = el('button', 'link', avPic(me.id) ? 'Edit Picture' : 'Add Picture'); pe.dataset.picbtn = '1'; pe.onclick = openPicture; pr.append(avatar(nameOf(me), me.username, 84, me.id), pe);
  b.append(who, dn, save, callsCard(), vq, vn, au, passwordCard(), out); b.prepend(pr);
}

