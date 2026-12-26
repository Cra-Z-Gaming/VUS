// VUS Phone, part "callfx": wake lock, connection quality, call waiting, screen share, sound output, small picture.
// This file is glued to its sisters (the order is listed in Phone.html) and run as ONE script, so they share every name. No build step.

// ----- keep the screen awake, connection quality, call waiting, screen sharing, sound output
(() => {
  const st = document.createElement('style');
  st.textContent = `#callui>#cq{position:absolute;top:16px;left:16px;z-index:6;display:none;align-items:flex-end;gap:2px;font-size:11px;color:#d1d1d6;text-shadow:0 1px 4px rgba(0,0,0,.6)}
#callui>#cq i{display:block;width:4px;border-radius:1px}
#callui>#cq span{margin-left:6px;align-self:center}
#callui>#cw{position:absolute;top:10px;left:10px;right:10px;z-index:7;display:none;background:rgba(44,44,46,.97);border-radius:16px;padding:12px 14px;font-size:15px;box-shadow:0 8px 24px rgba(0,0,0,.5)}
#callui>#cw .cwb{display:flex;gap:10px;margin-top:10px}
#callui>#cw button{flex:1;border-radius:10px;padding:10px 4px;font-weight:600;font-size:14px;color:#fff}
#callui>#cw .cwd{background:#ff453a}#callui>#cw .cwa{background:#30d158}
#rvid.contain{object-fit:contain}`;
  document.head.append(st);
})();
let waiting = null, wl = null, wakeBad = false;
const VQ_ORDER = ['360', '480', '720', '1080'];
// screen stays on during a call
async function wake() { if (wl || wakeBad || !navigator.wakeLock) return; try { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); } catch (e) { wakeBad = document.visibilityState === 'visible'; } }
function unwake() { try { if (wl) wl.release(); } catch (e) {} wl = null; }
function blip() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); [0, .22].forEach(t => { const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 660; g.gain.value = .05; o.connect(g); g.connect(actx.destination); o.start(actx.currentTime + t); o.stop(actx.currentTime + t + .15); }); } catch (e) {} }
// connection quality: bars in the corner, and an automatic step down in video quality when the connection is poor
function drawQ(cl) {
  let q = $('#cq'); if (!q) { q = el('div'); q.id = 'cq'; $('#callui').append(q); }
  q.textContent = ''; q.style.display = cl && !cl.label && cl.q != null ? 'flex' : 'none'; if (!cl || cl.q == null) return;
  const col = cl.q >= 3 ? '#30d158' : cl.q === 2 ? '#ffd60a' : '#ff453a';
  for (let k = 0; k < 4; k++) { const b = el('i'); b.style.height = (5 + k * 3) + 'px'; b.style.background = k <= cl.q ? col : 'rgba(255,255,255,.25)'; q.append(b); }
  const t = [cl.q <= 1 ? 'poor connection' : '', cl.relay ? 'via relay' : ''].filter(Boolean).join(' \u00b7 '); if (t) q.append(el('span', '', t));
}
function startStats(cl) {
  clearInterval(cl.qt); cl.qp = null; cl.qbad = 0; cl.qgood = 0;
  const tick = async () => {
    if (call !== cl || !cl.pc) return;
    let st; try { st = await cl.pc.getStats(); } catch (e) { return; }
    let rtt = null, lost = 0, recv = 0, relay = false, pairId = null; const byId = {};
    st.forEach(r => { byId[r.id] = r; if (r.type === 'transport' && r.selectedCandidatePairId) pairId = r.selectedCandidatePairId; });
    st.forEach(r => {
      if (r.type === 'candidate-pair' && (r.id === pairId || (!pairId && r.nominated && r.state === 'succeeded'))) {
        if (typeof r.currentRoundTripTime === 'number') rtt = r.currentRoundTripTime * 1000;
        const lc = byId[r.localCandidateId], rc = byId[r.remoteCandidateId]; relay = !!((lc && lc.candidateType === 'relay') || (rc && rc.candidateType === 'relay'));
      }
      if (r.type === 'inbound-rtp' && !r.isRemote) { lost += r.packetsLost || 0; recv += r.packetsReceived || 0; }
    });
    const p = cl.qp; cl.qp = { lost, recv }; let loss = 0;
    if (p) { const dl = Math.max(0, lost - p.lost), dr = Math.max(0, recv - p.recv); loss = dl + dr > 20 ? dl / (dl + dr) : 0; }
    let lvl = 3; if ((rtt != null && rtt > 150) || loss > .02) lvl = 2; if ((rtt != null && rtt > 300) || loss > .06) lvl = 1; if ((rtt != null && rtt > 600) || loss > .15) lvl = 0;
    cl.q = lvl; cl.relay = relay; drawQ(cl); autoQuality(cl, lvl);
  };
  cl.qt = setInterval(tick, 2000); tick();
}
function autoQuality(cl, lvl) {
  if (ls.get('phone_auto') === 'off' || !cl.cam || cl.sharing) { cl.qbad = cl.qgood = 0; return; }
  const cur = vqOf(cl), i = VQ_ORDER.indexOf(cur);
  if (lvl <= 1) { cl.qbad++; cl.qgood = 0; } else if (lvl === 3) { cl.qgood++; cl.qbad = 0; } else { cl.qbad = 0; cl.qgood = 0; }
  if (cl.qbad >= 3 && i > 0) { cl.qbad = 0; if (!cl.vqBase) cl.vqBase = cur; setQuality(VQ_ORDER[i - 1]); toast('Poor connection', 'Video lowered to ' + VQ_ORDER[i - 1] + 'p'); }
  else if (cl.qgood >= 10 && cl.vqBase && i < VQ_ORDER.indexOf(cl.vqBase)) { cl.qgood = 0; setQuality(VQ_ORDER[i + 1]); if (VQ_ORDER[i + 1] === cl.vqBase) cl.vqBase = null; }
}
// call waiting: a second person rings while you are on a call
function drawWaiting() {
  let w = $('#cw'); if (!w) { w = el('div'); w.id = 'cw'; $('#callui').append(w); }
  w.textContent = ''; w.style.display = waiting && call ? 'block' : 'none'; if (!waiting || !call) return;
  w.append(el('b', '', waiting.peer.name), el('span', '', waiting.video ? ' wants to FaceTime' : ' is calling'));
  const r = el('div', 'cwb'), d = el('button', 'cwd', 'Decline'), a = el('button', 'cwa', 'End & Accept'); d.onclick = () => clearWaiting(true); a.onclick = waitAccept; r.append(d, a); w.append(r);
}
function clearWaiting(decline, missed) {
  const w = waiting; if (!w) return; clearTimeout(w.t); waiting = null; markEnded(w.id, decline ? 'declined' : 'ended');
  if (decline) sig(w.peer.id, 'call-decline', { callId: w.id, busy: true });
  if (missed) missNote(w.peer);
  drawWaiting();
}
function waitAccept() {
  const w = waiting; if (!w) return; clearTimeout(w.t); waiting = null; drawWaiting();
  if (call) { hangUp(); call = null; }   // end this call and take the new one straight away
  const cl = call = { id: w.id, peer: w.peer, dir: 'in', state: 'ringing', video: w.video, facing: 'user', pending: [], at: Date.now() };
  ui(); accept();
}
function promoteWaiting() {   // the call you were on ended while someone was waiting: it now rings normally
  const w = waiting; if (!w) return; clearTimeout(w.t); waiting = null; drawWaiting();
  const cl = call = { id: w.id, peer: w.peer, dir: 'in', state: 'ringing', video: w.video, facing: 'user', pending: [], at: Date.now() };
  ui(); tone(true, true); notify(w.video ? 'Incoming FaceTime' : 'Incoming call', w.peer.name);
  cl.timeout = setTimeout(() => { if (call === cl && cl.state === 'ringing') finish(cl, 'Missed call'); }, RING_TIMEOUT);
}
// screen sharing (computers only; phones do not offer it)
const canShare = () => !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) && !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const moreAvail = c => !!((c.outs && c.outs.length > 1) || canShare());
async function shareStart() {
  const cl = call; if (!cl || cl.sharing) return;
  if (!cl.vs) { toast('Not ready yet', 'Try again in a moment'); return; }
  let s; try { s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 15 } }, audio: false }); } catch (e) { return; }   // cancelled
  if (call !== cl) { s.getTracks().forEach(t => t.stop()); return; }
  const t = s.getVideoTracks()[0]; try { t.contentHint = 'detail'; } catch (e) {}
  dzClear(cl); cl.zoom = 1; cl.share = s; cl.sharing = true; cl.usedVideo = true; t.onended = () => shareEnd(cl);
  try { await cl.vs.replaceTrack(t); } catch (e) { console.warn(e); }
  tuneSender(cl); ctl(cl, { v: true, s: true }); toast('Sharing your screen', 'This uses more data than camera video'); ui(); if (cl.opts) drawOpts();
}
function shareClear(cl) { if (cl.share) cl.share.getTracks().forEach(t => { t.onended = null; try { t.stop(); } catch (e) {} }); cl.share = null; cl.sharing = false; }
async function shareEnd(cl) {
  cl = cl || call; if (!cl || !cl.sharing) return; shareClear(cl);
  const ct = cl.cam && cl.cam.getVideoTracks()[0];
  if (cl.vs) { try { await cl.vs.replaceTrack(ct || null); } catch (e) {} }
  tuneSender(cl); ctl(cl, { v: !!ct, s: false });
  if (call === cl) { ui(); if (cl.opts) drawOpts(); }
}
// sound output (computers and some Android browsers; iPhones do not allow choosing)
function refreshOuts(cl) {
  const a = $('#remote'); if (!a || !a.setSinkId || !navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
  navigator.mediaDevices.enumerateDevices().then(d => {
    cl.outs = d.filter(x => x.kind === 'audiooutput'); const want = ls.get('phone_out'), hit = cl.outs.find(x => x.deviceId === want);
    if (hit) a.setSinkId(want).catch(() => {}); cl.out = hit ? want : 'default';
    if (call === cl) { ui(); if (cl.opts) drawOpts(); }
  }).catch(() => {});
}
async function setOut(id) {
  try { await $('#remote').setSinkId(id); ls.set('phone_out', id); if (call) call.out = id; } catch (e) { fail(e); }
  if (call && call.opts) drawOpts();
}
function drawMore(cl, o) {
  if (cl.outs && cl.outs.length > 1) {
    o.append(el('div', 'ol', 'Sound output'));
    const s = el('select'); s.style.cssText = 'background:#2c2c2e;color:#fff;border:0;border-radius:9px;padding:9px;font:inherit;width:100%';
    cl.outs.forEach((x, n) => { const op = new Option(x.label || ('Speaker ' + (n + 1)), x.deviceId); s.append(op); }); s.value = cl.out || 'default';
    s.onchange = () => setOut(s.value); o.append(s);
  }
  if (canShare()) {
    o.append(el('div', 'ol', 'Screen'));
    const b = el('button', 'bigbtn', cl.sharing ? 'Stop sharing' : 'Share your screen'); if (cl.sharing) b.style.background = '#ff453a';
    b.onclick = () => { if (cl.sharing) shareEnd(cl); else shareStart(); }; o.append(b);
  }
}
// the small picture: tap it to swap with the big one, drag it to any corner (it snaps to the nearest one and remembers)
const PIPW = 92, PIPH = 124, PIPM = 12;
function pipPos(k, W, H) {   // top-left corner of the small picture for a corner key like 'tr' or 'bl'
  const top = 58, bottom = 150;   // stay clear of the name above and the buttons below
  return [k[1] === 'l' ? PIPM : W - PIPW - PIPM, k[0] === 't' ? top : Math.max(top, H - PIPH - bottom)];
}
function placePip() {
  const cu = $('#callui'), W = cu.clientWidth, H = cu.clientHeight, k = ls.get('phone_pip') || 'tr';
  [$('#rvid'), $('#lvid')].forEach(v => {
    if (!v.classList.contains('pip')) { v.style.left = v.style.top = ''; return; }
    if (v.classList.contains('drag')) return;
    const p = pipPos(k, W, H); v.style.left = p[0] + 'px'; v.style.top = p[1] + 'px';
  });
}
(() => {
  const cu = $('#callui'); let drag = null;
  cu.addEventListener('pointerdown', e => {
    const v = e.target; if (!(v === $('#rvid') || v === $('#lvid')) || !v.classList.contains('pip')) return;
    const r = v.getBoundingClientRect(), cr = cu.getBoundingClientRect();
    drag = { v, id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, x0: e.clientX, y0: e.clientY, moved: false, cr };
    try { v.setPointerCapture(e.pointerId); } catch (x) {}
  });
  cu.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 6) { drag.moved = true; drag.v.classList.add('drag'); }
    if (drag.moved) { drag.v.style.left = (e.clientX - drag.cr.left - drag.dx) + 'px'; drag.v.style.top = (e.clientY - drag.cr.top - drag.dy) + 'px'; }
  });
  const end = e => {
    if (!drag || e.pointerId !== drag.id) return; const d = drag; drag = null; d.v.classList.remove('drag');
    if (!d.moved) { if (call) { call.swap = !call.swap; ui(); } return; }
    const cx = parseFloat(d.v.style.left) + PIPW / 2, cy = parseFloat(d.v.style.top) + PIPH / 2, W = cu.clientWidth, H = cu.clientHeight;
    ls.set('phone_pip', (cy < H / 2 ? 't' : 'b') + (cx < W / 2 ? 'l' : 'r')); placePip();
  };
  cu.addEventListener('pointerup', end); cu.addEventListener('pointercancel', end);
})();
