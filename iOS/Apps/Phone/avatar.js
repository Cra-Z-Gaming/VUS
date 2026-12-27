// VUS Phone, part "avatar": profile pictures (cache, download, upload) and the little picture editor.
// This file is glued to its sisters (the order is listed in Phone.html) and run as ONE script, so they share every name. No build step.
// The cache block between the two AVLIB lines is the same text as in Messages.html (build/apply.py copies it).

(() => {
  const st = document.createElement('style');
  st.textContent = `.av{overflow:hidden}
.av img.avi,.cbtn img.avi{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;-webkit-user-drag:none}
.cbtn{overflow:hidden}
.pe{display:flex;flex-direction:column;gap:12px}
.pe .stage{position:relative;width:min(100%,320px,40vh);aspect-ratio:1;margin:0 auto;border-radius:14px;overflow:hidden;background:#000;touch-action:none;cursor:grab;flex:none}
.pe .stage canvas{position:absolute;inset:0;width:100%;height:100%;touch-action:none}
.pe .seg2{display:flex;background:var(--card2);border-radius:9px;padding:2px}
.pe .seg2 button{flex:1;padding:7px 0;border-radius:7px;font-size:14px;font-weight:600;color:var(--dim)}
.pe .seg2 button.on{background:#636366;color:#fff}
.pe .panel{display:flex;flex-direction:column;gap:12px}
.pe .sl{display:flex;align-items:center;gap:10px;font-size:14px}
.pe .sl span{width:86px;color:var(--dim);flex:none}
.pe .sl input{flex:1;min-width:0;accent-color:#fff}
.pe .sl b{width:42px;text-align:right;font-variant-numeric:tabular-nums;font-weight:500;flex:none}
.pe .tl{display:flex;gap:8px}
.pe .tl button{flex:1;background:var(--card2);border-radius:10px;padding:10px 0;font-size:14px;font-weight:600}
.pe .chips{display:flex;gap:8px;justify-content:space-between;overflow-x:auto;scrollbar-width:none;padding:2px 0}
.pe .chip{flex:none;display:flex;flex-direction:column;align-items:center;gap:5px;font-size:12px;color:var(--dim)}
.pe .chip canvas{width:50px;height:50px;border-radius:50%;border:2px solid transparent;display:block}
.pe .chip.on{color:#fff}.pe .chip.on canvas{border-color:var(--blue)}
.pe .row2{display:flex;justify-content:space-between;align-items:center}
.pk{display:flex;flex-direction:column;gap:10px;align-items:stretch}
.pk .big{align-self:center;margin:4px 0 8px}`;
  document.head.append(st);
})();

// AVLIB begin (same text as in Messages.html)
// ---------- profile pictures: one cache for Phone and Messages (same code in both, same IndexedDB) ----------
// A picture is downloaded once, the first time you see that person, and kept on this device. After that it is only checked again
// when you open that person's contact (avRefresh), and then only downloaded if it changed.
const AVDB = 'vus-avatars', AVMAX = 400;
const AVC = new Map();   // id -> { id, v (version), img (a data URL, or null when that person has no picture), t (when it was fetched) }
let avMode = 'on', avDbP = null, avReadyP = null, avBC = null, avT = 0; const avAsked = new Set(), avPend = new Set();
function avOpen() {
  if (avDbP) return avDbP;
  return avDbP = new Promise(res => {
    try {
      const r = indexedDB.open(AVDB, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('p', { keyPath: 'id' }); };
      r.onsuccess = () => res(r.result); r.onerror = () => res(null); r.onblocked = () => res(null);
    } catch (e) { res(null); }
  });
}
function avLoad() {   // read the saved pictures into memory (once); the lists are drawn after this, so nothing flashes
  return avReadyP || (avReadyP = (async () => {
    const db = await avOpen();
    if (db) await new Promise(res => {
      try { const q = db.transaction('p').objectStore('p').getAll(); q.onsuccess = () => { (q.result || []).forEach(r => { if (r && r.id) AVC.set(r.id, r); }); res(); }; q.onerror = () => res(); } catch (e) { res(); }
    });
    try { avBC = new BroadcastChannel(AVDB); avBC.onmessage = e => { const r = e.data; if (r && r.id) { AVC.set(r.id, r); avPaint(r.id); } }; } catch (e) {}
    if (AVC.size > AVMAX && db) {   // keep the newest ones
      const old = [...AVC.values()].sort((a, b) => (a.t || 0) - (b.t || 0)).slice(0, AVC.size - AVMAX + 50);
      try { const os = db.transaction('p', 'readwrite').objectStore('p'); old.forEach(r => { AVC.delete(r.id); os.delete(r.id); }); } catch (e) {}
    }
  })());
}
const avOk = s => typeof s === 'string' && s.length < 200000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(s) ? s : null;   // only real pictures are ever shown
const avPic = id => { const r = AVC.get(id); return (r && r.img) || null; };
function avMissing(err) { return /PGRST205|42P01|schema cache|does not exist|Could not find the table/i.test(((err && err.message) || '') + ' ' + ((err && err.code) || '')); }
function avPut(rec) {   // remember a picture (or "none"), show it everywhere, tell the other app
  AVC.set(rec.id, rec); avPaint(rec.id);
  avOpen().then(db => { if (db) try { db.transaction('p', 'readwrite').objectStore('p').put(rec); } catch (e) {} });
  if (avBC) try { avBC.postMessage(rec); } catch (e) {}
}
function avFill(a, img) {   // put the picture in a circle (or bring the letter back)
  if (img) {
    let im = a.firstElementChild && a.firstElementChild.tagName === 'IMG' ? a.firstElementChild : null;
    if (!im) { a.textContent = ''; im = document.createElement('img'); im.className = 'avi'; im.alt = ''; im.draggable = false; a.append(im); }
    if (im.getAttribute('src') !== img) im.src = img;
  } else if (a.firstElementChild && a.firstElementChild.tagName === 'IMG') a.textContent = a.dataset.l || '';
}
function avPaint(id) { document.querySelectorAll('[data-pic]').forEach(a => { if (a.dataset.pic === id) avFill(a, avPic(id)); }); }
function avDecorate(a, id) {   // a circle made by avatar(): shows the picture when there is one, asks for it the first time
  if (!id) return a;
  a.dataset.pic = id; if (a.dataset.l == null) a.dataset.l = a.textContent;
  const r = AVC.get(id); if (r) { if (r.img) avFill(a, r.img); } else avWant(id);
  return a;
}
function avWant(id) {   // never seen this person: fetch them (with the others asked at the same moment)
  if (avMode === 'off' || !id || !sb || AVC.has(id) || avAsked.has(id)) return;
  avAsked.add(id); avPend.add(id); clearTimeout(avT); avT = setTimeout(avFlush, 120);
}
async function avFlush() {
  await avLoad();
  const ids = [...avPend].filter(i => !AVC.has(i)).slice(0, 20); ids.forEach(i => avPend.delete(i));
  if (avPend.size) avT = setTimeout(avFlush, 60);
  if (!ids.length || avMode === 'off' || !sb) return;
  let r; try { r = await sb.from('avatars').select('user_id,v,img').in('user_id', ids); } catch (e) { r = { error: e }; }
  if (r.error) {
    if (avMissing(r.error)) { avMode = 'off'; return; }
    ids.forEach(i => setTimeout(() => avAsked.delete(i), 60000)); return;   // no connection: try again in a minute, when it is drawn again
  }
  const got = new Map((r.data || []).map(x => [x.user_id, x]));
  ids.forEach(id => { const x = got.get(id); avPut({ id, v: x ? +x.v : 0, img: x ? avOk(x.img) : null, t: Date.now() }); });
}
async function avRefresh(id) {   // opening a contact: has their picture changed? (a tiny question first, the picture only if it did)
  if (avMode === 'off' || !sb || !id) return false;
  await avLoad();
  let r; try { r = await sb.from('avatars').select('user_id,v').eq('user_id', id); } catch (e) { return false; }
  if (r.error) { if (avMissing(r.error)) avMode = 'off'; return false; }
  const row = (r.data || [])[0], old = AVC.get(id);
  if (!row) { if (!old || old.img) avPut({ id, v: 0, img: null, t: Date.now() }); return !!(old && old.img); }
  if (old && old.img && +old.v === +row.v) return false;
  let q; try { q = await sb.from('avatars').select('user_id,v,img').eq('user_id', id); } catch (e) { return false; }
  const x = !q.error && (q.data || [])[0]; if (!x) return false;
  avPut({ id, v: +x.v, img: avOk(x.img), t: Date.now() }); return true;
}
async function avProbe() {   // is the avatars table there? (false: the SQL step has not been done)
  if (avMode === 'off') return false;
  try { const r = await sb.from('avatars').select('user_id').limit(1); if (r.error && avMissing(r.error)) { avMode = 'off'; return false; } } catch (e) {}
  return true;
}
// AVLIB end

// ---------- my own picture on the Account button ----------
function paintAcct() {
  const a = $('#acct'); if (!a || !me) return;
  const l = nameOf(me).charAt(0).toUpperCase(); a.dataset.l = l; a.dataset.pic = me.id;
  const p = avPic(me.id); if (p) avFill(a, p); else a.textContent = l;
}

// ---------- save or remove my picture ----------
async function picSave(img) {   // img: a data URL, or null to remove it
  const v = Date.now();
  const r = img ? await sb.from('avatars').upsert({ user_id: me.id, v, img }, { onConflict: 'user_id' }) : await sb.from('avatars').delete().eq('user_id', me.id);
  if (r.error) {
    if (avMissing(r.error)) { avMode = 'off'; throw new Error('Profile pictures need a one-time setup in Supabase (run avatars.sql).'); }
    throw r.error;
  }
  avPut({ id: me.id, v: img ? v : 0, img: img || null, t: Date.now() });
  document.querySelectorAll('[data-picbtn]').forEach(x => { x.textContent = img ? 'Edit Picture' : 'Add Picture'; });
}

// ---------- the editor: geometry ----------
// Units: the crop square has half-side 1 ("R"). (ox, oy) is where the picture's centre is, seen from the middle of the crop.
const PE_OUT = 256, PE_MIN = 1, PE_MAX = 8;
const PE_PRE = { none: {}, mono: { s: 0, c: 1.1 }, warm: { add: [14, 4, -14] }, cool: { add: [-12, 2, 16] }, fade: { c: .82, lift: 22 }, vivid: { s: 1.4, c: 1.08 } };
const PE_NAMES = [['none', 'Original'], ['mono', 'Mono'], ['warm', 'Warm'], ['cool', 'Cool'], ['fade', 'Fade'], ['vivid', 'Vivid']];
function peAngle(E) { const t = (E.q * 90 + E.fine) * Math.PI / 180; return { t, c: Math.cos(t), s: Math.sin(t) }; }
function peScale(E, iw, ih) { const a = peAngle(E), k = Math.abs(a.c) + Math.abs(a.s); return 2 * k / Math.min(iw, ih) * E.zoom; }   // R units per picture pixel: the picture always covers the whole crop square
function peClamp(E, iw, ih) {
  E.zoom = Math.min(PE_MAX, Math.max(PE_MIN, E.zoom));
  const a = peAngle(E), k = Math.abs(a.c) + Math.abs(a.s), sc = peScale(E, iw, ih);
  let u = -E.ox * a.c - E.oy * a.s, v = E.ox * a.s - E.oy * a.c;   // the crop's middle, in the picture's own directions
  const mu = Math.max(0, sc * iw / 2 - k), mv = Math.max(0, sc * ih / 2 - k);
  u = Math.max(-mu, Math.min(mu, u)); v = Math.max(-mv, Math.min(mv, v));
  E.ox = -(u * a.c - v * a.s); E.oy = -(u * a.s + v * a.c);
}
function peAdj(ctx, W, bri, con, sat, pre) {   // brightness, contrast, saturation and the look, on the pixels
  const P = PE_PRE[pre] || {}, C = (1 + con / 100) * (P.c || 1), S = Math.max(0, (1 + sat / 100) * (P.s == null ? 1 : P.s)), B = bri * .6, A = P.add || [0, 0, 0], L = P.lift || 0;
  if (C === 1 && S === 1 && B === 0 && !P.add && !L) return;
  const im = ctx.getImageData(0, 0, W, W), d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    let r = (d[i] - 128) * C + 128 + B + A[0], g = (d[i + 1] - 128) * C + 128 + B + A[1], b = (d[i + 2] - 128) * C + 128 + B + A[2];
    const y = .299 * r + .587 * g + .114 * b; r = y + (r - y) * S; g = y + (g - y) * S; b = y + (b - y) * S;
    if (L) { const f = 1 - L / 255; r = r * f + L; g = g * f + L; b = b * f + L; }
    d[i] = r; d[i + 1] = g; d[i + 2] = b;
  }
  ctx.putImageData(im, 0, 0);
}
function peDraw(ctx, W, Rpx, src, E, pre) {   // the picture as the crop sees it, on a W x W canvas whose crop square has half-side Rpx
  const a = peAngle(E), sc = peScale(E, src.width, src.height) * Rpx;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, W);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.save(); ctx.translate(W / 2 + E.ox * Rpx, W / 2 + E.oy * Rpx); ctx.rotate(a.t); ctx.scale(E.flip ? -sc : sc, sc);
  ctx.drawImage(src, -src.width / 2, -src.height / 2); ctx.restore();
  peAdj(ctx, W, E.bri, E.con, E.sat, pre == null ? E.pre : pre);
}
function peExport(src, E) {   // a 256 x 256 JPEG as a data URL, small enough for the database
  const c = document.createElement('canvas'); c.width = c.height = PE_OUT; const ctx = c.getContext('2d', { willReadFrequently: true });
  peDraw(ctx, PE_OUT, PE_OUT / 2, src, E);
  let q = .9, url = c.toDataURL('image/jpeg', q);
  while (url.length > 60000 && q > .4) { q -= .1; url = c.toDataURL('image/jpeg', q); }
  return url;
}
async function picLoad(file) {   // a file or a data URL -> a canvas, no larger than 1600 px (phone cameras make huge pictures)
  let bmp = null;
  if (typeof file !== 'string') { try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { bmp = null; } }
  if (!bmp) {
    bmp = await new Promise((res, rej) => {
      const im = new Image(); const u = typeof file === 'string' ? file : URL.createObjectURL(file);
      im.onload = () => { if (typeof file !== 'string') URL.revokeObjectURL(u); res(im); }; im.onerror = () => rej(new Error('That file is not a picture this browser can open.')); im.src = u;
    });
  }
  const w = bmp.width || bmp.naturalWidth, h = bmp.height || bmp.naturalHeight; if (!w || !h) throw new Error('That picture is empty.');
  const k = Math.min(1, 1600 / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, c.width, c.height); if (bmp.close) try { bmp.close(); } catch (e) {}
  return c;
}

// ---------- the editor: screen ----------
function peOpen(S, src, onUse, onBack) {
  const b = S.body; b.textContent = ''; const iw = src.width, ih = src.height;
  const E = { q: 0, fine: 0, flip: false, zoom: 1, ox: 0, oy: 0, bri: 0, con: 0, sat: 0, pre: 'none' };
  const root = el('div', 'pe'), stage = el('div', 'stage'), cv = el('canvas'); stage.append(cv); root.append(stage);
  const seg = el('div', 'seg2'), panels = {}, tabs = {};
  [['crop', 'Crop'], ['adj', 'Adjust'], ['look', 'Filters']].forEach(([k, t]) => { const x = el('button', k === 'crop' ? 'on' : '', t); x.dataset.tab = k; tabs[k] = x; seg.append(x); panels[k] = el('div', 'panel'); });
  const ctl = {};   // every slider, so a change from the picture itself (pinch, wheel) can move them
  const slider = (panel, key, label, min, max, step, get, set, show) => {
    const row = el('div', 'sl'), inp = el('input'), val = el('b'); inp.type = 'range'; inp.min = min; inp.max = max; inp.step = step; inp.dataset.k = key;
    const sync = () => { inp.value = get(); val.textContent = show(+inp.value); };
    inp.oninput = () => { set(+inp.value); peClamp(E, iw, ih); sync(); syncAll(); redraw(); }; ctl[key] = sync;
    row.append(el('span', '', label), inp, val); panel.append(row); sync(); return inp;
  };
  const syncAll = () => Object.values(ctl).forEach(f => f());
  // zoom: 0..100 on the slider = 1x..8x, evenly in "how much bigger"
  slider(panels.crop, 'zoom', 'Zoom', 0, 100, 1, () => Math.round(Math.log(E.zoom) / Math.log(PE_MAX) * 100), v => { E.zoom = Math.pow(PE_MAX, v / 100); }, v => (Math.pow(PE_MAX, v / 100)).toFixed(1) + '\u00d7');
  slider(panels.crop, 'fine', 'Straighten', -45, 45, .5, () => E.fine, v => { turn(v - E.fine); }, v => v.toFixed(1) + '\u00b0');
  const tl = el('div', 'tl'), bl = el('button', '', '\u21ba Left'), br = el('button', '', '\u21bb Right'), bf = el('button', '', '\u21c6 Flip');
  bl.dataset.a = 'left'; br.dataset.a = 'right'; bf.dataset.a = 'flip'; tl.append(bl, br, bf); panels.crop.append(tl);
  slider(panels.adj, 'bri', 'Brightness', -100, 100, 1, () => E.bri, v => { E.bri = v; }, v => String(v));
  slider(panels.adj, 'con', 'Contrast', -100, 100, 1, () => E.con, v => { E.con = v; }, v => String(v));
  slider(panels.adj, 'sat', 'Saturation', -100, 100, 1, () => E.sat, v => { E.sat = v; }, v => String(v));
  const chips = el('div', 'chips'), thumbs = {};
  PE_NAMES.forEach(([k, t]) => {
    const c = el('button', 'chip' + (k === 'none' ? ' on' : '')), cc = el('canvas'); cc.width = cc.height = 116; thumbs[k] = cc; c.dataset.pre = k; c.append(cc, el('span', '', t));
    c.onclick = () => { E.pre = k; chips.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === c)); redraw(); }; chips.append(c);
  });
  panels.look.append(chips);
  const show = k => { Object.keys(panels).forEach(p => { panels[p].classList.toggle('hidden', p !== k); tabs[p].classList.toggle('on', p === k); }); };
  Object.keys(tabs).forEach(k => { tabs[k].onclick = () => show(k); }); show('crop');
  // turning (a quarter, or the Straighten slider) swings the picture about the middle of the crop, so what you were looking at stays put
  function turn(deg) { const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), x = E.ox, y = E.oy; E.ox = x * c - y * s; E.oy = x * s + y * c; E.fine += deg; peClamp(E, iw, ih); }
  bl.onclick = () => { E.q = ((E.q - 1) % 4 + 4) % 4; const x = E.ox; E.ox = E.oy; E.oy = -x; peClamp(E, iw, ih); syncAll(); redraw(); };   // a quarter turn to the left
  br.onclick = () => { E.q = (E.q + 1) % 4; const x = E.ox; E.ox = -E.oy; E.oy = x; peClamp(E, iw, ih); syncAll(); redraw(); };
  bf.onclick = () => { E.flip = !E.flip; E.q = ((-E.q) % 4 + 4) % 4; E.fine = -E.fine; E.ox = -E.ox; peClamp(E, iw, ih); syncAll(); redraw(); };   // a mirror: what was on the left is now on the right
  const rs = el('button', 'link', 'Reset'), rr = el('div', 'row2'), hint = el('span', 'dim', 'Drag to move, pinch or scroll to zoom'); hint.style.fontSize = '12.5px';
  rr.append(hint, rs); root.append(rr, seg, panels.crop, panels.adj, panels.look);
  rs.onclick = () => { Object.assign(E, { q: 0, fine: 0, flip: false, zoom: 1, ox: 0, oy: 0, bri: 0, con: 0, sat: 0, pre: 'none' }); chips.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x.dataset.pre === 'none')); syncAll(); redraw(); };
  const use = el('button', 'bigbtn', 'Use Photo'), again = el('button', 'link', 'Choose Another Photo'); use.dataset.a = 'use'; again.dataset.a = 'again';
  root.append(use, again); b.append(root);
  // drawing
  const ctx = cv.getContext('2d', { willReadFrequently: true }); let W = 0, raf = 0, tth = 0;
  function size() { const css = stage.clientWidth || 300, w = Math.min(520, Math.round(css * Math.min(2, window.devicePixelRatio || 1))); if (w !== W) { W = cv.width = cv.height = w; } return css; }
  function render() {
    size(); const Rpx = W * .46; peDraw(ctx, W, Rpx, src, E);
    ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.58)'; ctx.beginPath(); ctx.rect(0, 0, W, W); ctx.arc(W / 2, W / 2, Rpx, 0, Math.PI * 2); ctx.fill('evenodd');
    ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = Math.max(1.5, W / 220); ctx.beginPath(); ctx.arc(W / 2, W / 2, Rpx, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    clearTimeout(tth); tth = setTimeout(thumbsDraw, 120);
  }
  function thumbsDraw() {
    if (!b.isConnected) return;
    PE_NAMES.forEach(([k]) => { const c = thumbs[k], x = c.getContext('2d', { willReadFrequently: true }); peDraw(x, 116, 58, src, E, k); });
  }
  const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (b.isConnected) render(); }); };
  // fingers, mouse and wheel
  const ptr = new Map(); let pinch = 0;
  const rpx = () => (stage.clientWidth || 300) * .46;
  cv.addEventListener('pointerdown', e => { ptr.set(e.pointerId, [e.clientX, e.clientY]); try { cv.setPointerCapture(e.pointerId); } catch (x) {} pinch = 0; stage.style.cursor = 'grabbing'; });
  cv.addEventListener('pointermove', e => {
    if (!ptr.has(e.pointerId)) return; const p = ptr.get(e.pointerId), nx = [e.clientX, e.clientY];
    if (ptr.size === 1) { E.ox += (nx[0] - p[0]) / rpx(); E.oy += (nx[1] - p[1]) / rpx(); }
    ptr.set(e.pointerId, nx);
    if (ptr.size === 2) { const [a, c] = [...ptr.values()], d = Math.hypot(a[0] - c[0], a[1] - c[1]); if (pinch) E.zoom *= d / pinch; pinch = d; }
    peClamp(E, iw, ih); syncAll(); redraw();
  });
  const up = e => { ptr.delete(e.pointerId); pinch = 0; if (!ptr.size) stage.style.cursor = 'grab'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); E.zoom *= Math.exp(-e.deltaY * .002); peClamp(E, iw, ih); syncAll(); redraw(); }, { passive: false });
  use.onclick = async () => { use.disabled = true; use.textContent = 'Saving\u2026'; try { await onUse(peExport(src, E)); } catch (e) { fail(e); use.disabled = false; use.textContent = 'Use Photo'; } };
  again.onclick = () => onBack();
  window.__pe = { E, src, redraw, render, exp: () => peExport(src, E) };   // handles for the tests
  render();
}

// ---------- the sheet: choose, edit, save ----------
async function openPicture() {
  const S = openSheet('Profile Picture', 'Cancel'), b = S.body; b.append(el('div', 'empty', 'One moment\u2026'));
  if (!(await avProbe())) {
    b.textContent = ''; b.append(el('div', 'empty', 'Profile pictures need a one-time setup in Supabase.\nRun the file avatars.sql in the SQL Editor, then open Phone again.')); return;
  }
  const choose = () => {
    b.textContent = ''; const box = el('div', 'pk'), cur = avPic(me.id);
    const big = avatar(nameOf(me), me.username, 140, me.id); big.classList.add('big');
    const mk = (cap, cls, fn) => { const x = el('button', cls, cap); x.onclick = fn; box.append(x); return x; };
    const f1 = el('input'), f2 = el('input'); [f1, f2].forEach(i => { i.type = 'file'; i.accept = 'image/*'; i.style.display = 'none'; }); f2.setAttribute('capture', 'user');
    box.append(big);
    mk('Choose Photo', 'bigbtn', () => f1.click()); mk('Take Photo', 'link', () => f2.click());
    if (cur) { mk('Edit Current Photo', 'link', () => load(cur)); mk('Remove Photo', 'it red', async () => { if (!confirm('Remove your profile picture?')) return; try { await picSave(null); S.close(); toast('Picture removed'); } catch (e) { fail(e); } }).style.cssText = 'padding:12px;text-align:center;color:var(--red)'; }
    box.append(f1, f2); b.append(box);
    [f1, f2].forEach(i => { i.onchange = () => { const f = i.files && i.files[0]; i.value = ''; if (f) load(f); }; });
  };
  const load = async f => {
    if (typeof f !== 'string' && !/^image\//.test(f.type || '')) { toast('That is not a picture'); return; }
    if (typeof f !== 'string' && f.size > 40e6) { toast('That picture is too large', 'Pick one under 40 MB'); return; }
    let c; try { c = await picLoad(f); } catch (e) { fail(e); return; }
    peOpen(S, c, async url => { await picSave(url); S.close(); toast('Profile picture updated'); }, choose);
  };
  b.addEventListener('dragover', e => e.preventDefault());
  b.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) load(f); });
  const onPaste = e => { if (!b.isConnected) { document.removeEventListener('paste', onPaste); return; } const f = e.clipboardData && e.clipboardData.files && e.clipboardData.files[0]; if (f) load(f); };
  document.addEventListener('paste', onPaste);
  choose();
}
