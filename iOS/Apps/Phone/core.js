// VUS Phone, part "core": settings, helpers, state, phone numbers.
// This file is glued to its sisters (the order is listed in Phone.html) and run as ONE script, so they share every name. No build step.

// ---------- settings ----------
const SUPABASE_URL = 'https://xeuznpwcyogobhwqfymv.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhldXpucHdjeW9nb2Jod3FmeW12Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc3OTM4NTksImV4cCI6MjExMzM2OTg1OX0.I3PZEk7LfPHt2Bnp_GdaNcr0FLsdPiqp2hBLZnDvGsI'; // public "anon" key, safe in the browser (row level security protects the data)
const EMAIL_USER = 'damnbruhuser', EMAIL_DOMAIN = 'gmail.com';   // must match the Messages app
const LIB_URLS = [
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.1/dist/umd/supabase.js',
  'https://unpkg.com/@supabase/supabase-js@2.49.1/dist/umd/supabase.js'
];
// Calls use free Google STUN servers. Strict networks (many schools) need a TURN relay as well.
// Paste yours here, e.g. { urls: ['turn:your.host:443?transport=tcp', 'turns:your.host:443?transport=tcp'], username: '...', credential: '...' }
// Metered's free plan only offers the "standard" address (the "global" one is for paid plans), so both are listed with the same login:
// whichever the account may use, answers.
const TURN = [{
  urls: [
    'turn:standard.relay.metered.ca:80',
    'turn:standard.relay.metered.ca:80?transport=tcp',
    'turn:standard.relay.metered.ca:443',
    'turns:standard.relay.metered.ca:443?transport=tcp',
    'turn:global.relay.metered.ca:443',
    'turns:global.relay.metered.ca:443?transport=tcp'
  ],
  username: '4723b8d844212fbbdb20d02a',
  credential: 'J+YeiA3813Ibn2qJ'
}];
const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }].concat(TURN);
const RING_TIMEOUT = 45000;
const RECON_MAX = 30000;   // a call that loses its connection is kept for up to this long (ms) while Phone tries to get it back; then it ends

// ---------- helpers ----------
const $ = s => document.querySelector(s);
function el(tag, cls, txt) { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
const mem = {};
const ls = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return k in mem ? mem[k] : null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { mem[k] = v; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { delete mem[k]; } }
};
const authStorage = { getItem: k => ls.get(k), setItem: (k, v) => ls.set(k, v), removeItem: k => ls.del(k) };
const PAL = [['#ff9f0a', '#ff6a00'], ['#30d158', '#12a13a'], ['#0a84ff', '#0058d6'], ['#bf5af2', '#8e2de2'], ['#ff375f', '#d6003a'], ['#64d2ff', '#1e90c9'], ['#ffd60a', '#d4a600']];
function hash(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; }
function avatar(name, key, size, uid) {
  const a = el('div', 'av'), p = PAL[hash(key || name || '?') % PAL.length];
  a.style.cssText = 'width:' + size + 'px;height:' + size + 'px;font-size:' + Math.round(size * .42) + 'px;background:linear-gradient(160deg,' + p[0] + ',' + p[1] + ')';
  a.textContent = (name || '?').trim().charAt(0).toUpperCase(); return uid ? avDecorate(a, uid) : a;   // uid: show their picture (part "avatar")
}
function fmtTime(iso) {
  const d = new Date(iso), n = new Date();
  if (d.toDateString() === n.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const y = new Date(n); y.setDate(n.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  if (n - d < 6 * 864e5) return d.toLocaleDateString([], { weekday: 'long' });
  return d.toLocaleDateString([], { month: 'numeric', day: 'numeric', year: '2-digit' });
}
const mmss = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
let toastT;
function toast(title, sub) {
  const t = $('#toast'); t.textContent = ''; t.append(el('b', '', title)); if (sub) t.append(el('span', '', sub));
  t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3500);
}
function fail(e) { toast('Something went wrong', (e && e.message) || String(e)); }
function notify(title, body, tag) { try { if (window.Notification && Notification.permission === 'granted') new Notification(title, { body, tag: tag || '' }); } catch (e) {} }
// the phone around this app (the VUS iOS shell), when there is one: Lock Screen call card, Do Not Disturb, ringing
function shell() { try { return window.parent !== window && parent.vusPhone ? parent.vusPhone : null; } catch (e) { return null; } }
// who rings: 'shell' (the phone rings and shows the call on the Lock Screen), 'quiet' (Do Not Disturb: no ring, no screen), 'own' (no phone around: this page rings)
function ringMode() { const sh = shell(); if (!sh || !sh.callUI || !sh.ringMode) return 'own'; try { return sh.ringMode(); } catch (e) { return 'own'; } }
// is this app on the screen right now (not behind another app, not a hidden tab)?
function isShown() { try { return !document.hidden && (!window.frameElement || !frameElement.checkVisibility || frameElement.checkVisibility({ visibilityProperty: true, opacityProperty: true })); } catch (e) { return true; } }
// a short log of what the calls did (kept on this device, copied from Account), to find out why a call did not work
const LOGK = 'phone_log'; let LOG = [], logT = 0;
try { LOG = JSON.parse(ls.get(LOGK) || '[]') || []; if (!Array.isArray(LOG)) LOG = []; } catch (e) { LOG = []; }
function plog(msg) {
  LOG.push(new Date().toTimeString().slice(0, 8) + ' ' + String(msg).slice(0, 300)); if (LOG.length > 160) LOG.splice(0, LOG.length - 160);
  clearTimeout(logT); logT = setTimeout(() => ls.set(LOGK, JSON.stringify(LOG)), 800);
}
plog('---- Phone opened ' + new Date().toLocaleString() + ' · ' + (navigator.userAgent.match(/(Firefox|Edg|Chrome|Version)\/[\d.]+/) || ['?'])[0]);
const ICONS = {
  search: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>',
  star: '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="m12 2.8 2.8 5.8 6.4.9-4.6 4.5 1.1 6.3L12 17.2l-5.7 3.1 1.1-6.3L2.8 9.5l6.4-.9z"/></svg>',
  clock: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>',
  person: '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="4.2"/><path d="M3.5 21c0-4.6 3.8-7.2 8.5-7.2s8.5 2.6 8.5 7.2z"/></svg>',
  dial: '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="5" r="2"/><circle cx="12" cy="5" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="12" cy="19" r="2"/><circle cx="19" cy="19" r="2"/></svg>',
  phone: '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>',
  mic: '<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  end: '<svg width="30" height="30" viewBox="0 0 24 24" fill="#fff" style="transform:rotate(135deg)"><path d="M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>',
  ans: '<svg width="30" height="30" viewBox="0 0 24 24" fill="#fff"><path d="M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>'
};

ICONS.cam = '<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><rect x="2" y="6" width="13" height="12" rx="3"/><path d="m16.5 10.2 5-3v9.6l-5-3z"/></svg>';
ICONS.more = '<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
ICONS.flip = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7h-3l-1.5-2h-7L7 7H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1z"/><path d="M9.5 14a3 3 0 0 1 5-1.6M14.5 14a3 3 0 0 1-5 1.6"/></svg>';

// ---------- state ----------
let sb = null, me = null, ch = null, pch = null, tab = 'recents', contacts = [], logs = [];
let online = new Set();   // who has Phone open right now (see "online dots" below)
function withDot(av, id) { const w = el('div', 'avw'), d = el('i', 'dot' + (online.has(id) ? ' on' : '')); d.dataset.u = id; w.append(av, d); return w; }
function paintOnline() {
  document.querySelectorAll('.dot[data-u]').forEach(d => d.classList.toggle('on', online.has(d.dataset.u)));
  document.querySelectorAll('.olt[data-u]').forEach(d => { d.textContent = online.has(d.dataset.u) ? 'Online' : ''; });
}
const nameOf = u => (u && (u.display_name || u.username)) || 'Unknown';
function contactName(u) { const c = contacts.find(x => x.id === u.id); return (c && c.nickname) || nameOf(u); }

async function loadLib() {
  if (window.supabase && window.supabase.createClient) return;
  for (const u of LIB_URLS) {
    try { await new Promise((res, rej) => { const s = document.createElement('script'); s.src = u; s.onload = res; s.onerror = rej; document.head.append(s); }); if (window.supabase) return; } catch (e) {}
  }
  throw new Error('Could not load the Supabase library. Check your connection.');
}

// ---------- phone numbers ----------
// area code : latitude, longitude. Detailed for New York, roughly one or two per state elsewhere.
const AREAS = '315:43.05,-76.15 518:42.65,-73.75 607:42.1,-75.91 585:43.16,-77.61 716:42.89,-78.88 845:41.7,-73.92 914:41.03,-73.77 212:40.78,-73.97 718:40.65,-73.95 516:40.72,-73.6 631:40.8,-73.1 201:40.85,-74.1 609:40.22,-74.76 215:39.95,-75.17 412:40.44,-80 203:41.3,-72.92 617:42.36,-71.06 401:41.82,-71.41 603:43,-71.45 802:44.3,-72.8 207:44.3,-69.8 302:39.5,-75.6 410:39.29,-76.61 202:38.9,-77.04 804:37.54,-77.44 304:38.35,-81.63 704:35.23,-80.84 803:34,-81.03 404:33.75,-84.39 305:25.77,-80.2 407:28.54,-81.38 904:30.33,-81.66 205:33.52,-86.8 601:32.3,-90.18 615:36.16,-86.78 502:38.25,-85.76 614:39.96,-83 216:41.5,-81.69 313:42.33,-83.05 317:39.77,-86.16 312:41.88,-87.63 414:43.04,-87.91 612:44.98,-93.27 515:41.59,-93.62 314:38.63,-90.2 816:39.1,-94.58 501:34.75,-92.29 504:29.95,-90.07 405:35.47,-97.52 214:32.78,-96.8 713:29.76,-95.37 512:30.27,-97.74 915:31.76,-106.49 316:37.69,-97.34 402:41.26,-95.93 605:43.55,-96.73 701:46.88,-96.79 303:39.74,-104.99 307:41.14,-104.82 406:46.6,-112 208:43.62,-116.2 801:40.76,-111.89 505:35.08,-106.65 602:33.45,-112.07 702:36.17,-115.14 213:34.05,-118.24 415:37.77,-122.42 916:38.58,-121.49 503:45.52,-122.68 206:47.61,-122.33 907:61.22,-149.9 808:21.31,-157.86'
  .split(' ').map(s => s.split(/[:,]/));
const fmtNum = n => '(' + n.slice(0, 3) + ') ' + n.slice(3, 6) + '-' + n.slice(6);
const okLocal = s => /^\d{7}$/.test(s);
const EMERGENCY = /^(112|999|988|[2-9]11)$/;
const NOT_REAL = 'This isn\u2019t a real phone service, so real numbers and emergency calls won\u2019t work. In an emergency, use your phone\u2019s own dialer.';
function pickNumber(canCancel) {
  return new Promise(done => {
    const o = el('div', 'dialbox'), sel = el('select', 'field'), show = el('h2'), own = el('input', 'field hidden'), msg = el('div', 'err');
    o.style.cssText = 'position:fixed;inset:0;z-index:60;overflow:auto;padding:48px 24px;text-align:center;background:' + getComputedStyle(document.body).backgroundColor;
    AREAS.map(a => a[0]).sort().forEach(c => sel.append(new Option('Area code ' + c, c))); sel.value = '315';
    own.placeholder = 'Your 7 digits'; own.inputMode = 'numeric'; own.maxLength = 8;
    let local = '';
    const local7 = () => own.classList.contains('hidden') ? local : own.value.replace(/\D/g, '');
    const draw = () => { const l = (local7() + '_______').slice(0, 7); show.textContent = fmtNum(sel.value + l); msg.textContent = ''; };
    const roll = () => { local = String(Math.floor(Math.random() * 1e7)).padStart(7, '0'); own.classList.add('hidden'); draw(); };
    const btn = (cls, text, fn) => { const b = el('button', cls, text); b.onclick = fn; return b; };
    const close = v => { o.remove(); done(v); };
    const loc = btn('link', 'Use my location', () => {
      const no = () => { msg.textContent = 'Location unavailable. Pick your area code from the list.'; };
      if (!navigator.geolocation) return no();
      navigator.geolocation.getCurrentPosition(p => {
        const { latitude: la, longitude: lo } = p.coords, k = Math.cos(la * Math.PI / 180);
        const d = a => (a[1] - la) ** 2 + ((a[2] - lo) * k) ** 2;
        sel.value = AREAS.reduce((x, y) => d(y) < d(x) ? y : x)[0]; draw();
      }, no, { timeout: 10000 });
    });
    const ok = btn('bigbtn', 'Confirm', async () => {
      if (!okLocal(local7())) { msg.textContent = 'Enter all 7 digits.'; return; }
      const n = sel.value + local7();
      const r = await sb.rpc('username_for_number', { n });
      if (r.error) msg.textContent = r.error.message; else if (r.data) msg.textContent = 'That number is taken.'; else close(n);
    });
    sel.onchange = own.oninput = draw;
    o.append(el('b', '', 'Choose your number'), el('div', 'empty', 'Don\u2019t come back within 8 days and your number is freed (unused accounts are deleted). After that, 90 days away frees your number.'), sel, loc, show, own, msg, btn('link', 'New random number', roll),
      btn('link', 'Use custom number', () => { own.classList.remove('hidden'); own.focus(); draw(); }), ok);
    if (canCancel) o.append(btn('link', 'Cancel', () => close(null)));
    document.body.append(o); roll();
  });
}

