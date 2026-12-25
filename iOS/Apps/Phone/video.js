// VUS Phone, part "video": call state, FaceTime camera, quality and zoom, pinch.
// This file is glued to its sisters (the order is listed in Phone.html) and run as ONE script, so they share every name. No build step.

// ---------- calls (WebRTC audio, signaling through Supabase) ----------
let call = null, actx = null, ringI = null;

// ---------- video (FaceTime) ----------
// Quality is a cap on the video you SEND. Everyone picks their own in Account. It is applied the next time your camera turns on.
const VQ = {
  '360': { w: 640, h: 360, fps: 15, kbps: 450, label: '360p \u00b7 saves data' },
  '480': { w: 854, h: 480, fps: 24, kbps: 800, label: '480p \u00b7 default' },
  '720': { w: 1280, h: 720, fps: 30, kbps: 2000, label: '720p \u00b7 HD' },
  '1080': { w: 1920, h: 1080, fps: 30, kbps: 4000, label: '1080p \u00b7 lots of data' }
};
const vqKey = () => { const k = ls.get('phone_vq'); return VQ[k] ? k : '480'; };
const vqOf = cl => (cl && VQ[cl.vq]) ? cl.vq : vqKey();   // this call's quality (changed in the call's options), else the Account setting
async function getCam(facing, qk, devId) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('This browser cannot use the camera here.');
  const q = VQ[qk && VQ[qk] ? qk : vqKey()];
  const v = { width: { ideal: q.w }, height: { ideal: q.h }, frameRate: { ideal: q.fps, max: q.fps } };
  if (devId) v.deviceId = { exact: devId }; else v.facingMode = facing || 'user';
  try { return await navigator.mediaDevices.getUserMedia({ video: v }); }
  catch (e) { throw new Error('Camera blocked. Allow it in the browser, and close any other app that is using it.'); }
}
async function tuneSender(cl) {   // cap the bitrate and frame rate of what we send
  try {
    const s = cl.vs; if (!s) return; const q = cl.sharing ? { kbps: 2500, fps: 15 } : VQ[vqOf(cl)], p = s.getParameters();
    if (!p.encodings || !p.encodings.length) p.encodings = [{}];
    p.encodings[0].maxBitrate = q.kbps * 1000; p.encodings[0].maxFramerate = q.fps;
    await s.setParameters(p);
  } catch (e) {}
}
function dzClear(cl) { if (cl.dz) { clearInterval(cl.dz.t); try { cl.dz.v.srcObject = null; } catch (e) {} cl.dz = null; } cl.prev = null; }
function stopCam(cl) { dzClear(cl); cl.zoom = 1; cl.opts = false; if (cl.cam) { cl.cam.getTracks().forEach(t => t.stop()); cl.cam = null; } }
function ctl(cl, m) { try { if (cl.dc && cl.dc.readyState === 'open') cl.dc.send(JSON.stringify(m)); } catch (e) {} }   // tiny control channel: tells the other side our camera is on or off
function bindDC(cl, dc) {
  cl.dc = dc;
  dc.onopen = () => ctl(cl, { v: !!cl.cam });
  dc.onmessage = e => { try { const m = JSON.parse(e.data); if ('v' in m) { cl.rv = !!m.v; cl.rs = !!m.s; if (m.v) cl.usedVideo = true; if (call === cl) ui(); } } catch (x) {} };
}
async function attachCam(cl) {
  if (cl.sharing) shareClear(cl);   // turning the camera on ends a screen share
  const t = cl.cam && cl.cam.getVideoTracks()[0]; if (!t) return;
  cl.usedVideo = true;
  if (cl.vs) { try { await cl.vs.replaceTrack(t); } catch (e) { console.warn(e); } tuneSender(cl); ctl(cl, { v: true }); }
  refreshCams(cl); setTimeout(() => refreshCams(cl), 700); setTimeout(() => refreshCams(cl), 2000);   // the list is only complete once the camera has really started
  ui();
}
function refreshCams(cl) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
  navigator.mediaDevices.enumerateDevices().then(d => {
    const v = d.filter(x => x.kind === 'videoinput'); cl.devs = v;
    cl.multi = v.length > 1 ? true : (v.length === 1 && v[0].label ? false : undefined);   // unknown (undefined) still shows the flip button
    if (call === cl) ui();
  }).catch(() => {});
}
async function toggleCam() {
  const cl = call; if (!cl || cl.label) return;
  if (cl.cam) { if (cl.vs) cl.vs.replaceTrack(null).catch(() => {}); stopCam(cl); ctl(cl, { v: false }); ui(); return; }
  let s; try { s = await getCam(cl.facing, vqOf(cl)); } catch (e) { fail(e); return; }
  if (call !== cl) { s.getTracks().forEach(t => t.stop()); return; }
  cl.cam = s; attachCam(cl);
}
async function flipCam() {
  const cl = call; if (!cl || !cl.cam) return;
  const old = cl.cam.getVideoTracks()[0], st = old ? old.getSettings() : {};
  let next = cl.facing === 'environment' ? 'user' : 'environment', dev = null;
  if (!st.facingMode && cl.devs && cl.devs.length > 1) {   // a computer: go to the next camera
    const i = cl.devs.findIndex(x => x.deviceId === st.deviceId); dev = cl.devs[(i + 1) % cl.devs.length].deviceId; next = cl.facing;
  }
  dzClear(cl); cl.zoom = 1;
  cl.cam.getTracks().forEach(t => t.stop());
  try { cl.cam = await getCam(next, vqOf(cl), dev); cl.facing = next; }
  catch (e) {
    try { cl.cam = await getCam(cl.facing, vqOf(cl)); } catch (e2) { cl.cam = null; if (cl.vs) cl.vs.replaceTrack(null).catch(() => {}); ctl(cl, { v: false }); }
    fail(e);
  }
  if (call === cl && cl.cam) await attachCam(cl); else if (call === cl) ui();
  if (call === cl && cl.opts) drawOpts();
}
// ----- quality and zoom while on a call
async function setQuality(k) {
  const cl = call; if (!cl || !VQ[k]) return; cl.vq = k;
  const q = VQ[k], t = cl.cam && cl.cam.getVideoTracks()[0];
  if (t) {
    try { await t.applyConstraints({ width: { ideal: q.w }, height: { ideal: q.h }, frameRate: { ideal: q.fps, max: q.fps } }); }
    catch (e) {   // this camera will not change on the fly: restart it
      const z = cl.zoom || 1; dzClear(cl); cl.zoom = 1; cl.cam.getTracks().forEach(x => x.stop());
      try { cl.cam = await getCam(cl.facing, k); } catch (e2) { cl.cam = null; if (cl.vs) cl.vs.replaceTrack(null).catch(() => {}); ctl(cl, { v: false }); fail(e2); }
      if (call === cl && cl.cam) await attachCam(cl);
      if (call === cl && cl.cam && z > 1) setZoom(z);
    }
    if (call === cl && cl.dz) { const z = cl.zoom; dzClear(cl); digiStart(cl); cl.zoom = z; }   // the zoom picture is rebuilt at the new size
    tuneSender(cl);
  }
  if (call === cl) { ui(); drawOpts(); }
}
const zoomCap = t => { try { const c = t && t.getCapabilities && t.getCapabilities(); return c && c.zoom ? c.zoom : null; } catch (e) { return null; } };
function zoomMax(cl) { const t = cl.cam && cl.cam.getVideoTracks()[0], c = zoomCap(t); return c ? Math.min(c.max, 10) : 4; }
function digiStart(cl) {   // browsers without camera zoom: crop and scale ourselves, and send that picture
  const src = cl.cam && cl.cam.getVideoTracks()[0]; if (!src || !cl.vs) return;
  const q = VQ[vqOf(cl)], v = document.createElement('video'), cv = document.createElement('canvas'), cx = cv.getContext('2d');
  v.muted = true; v.playsInline = true; v.srcObject = new MediaStream([src]); v.play().catch(() => {});
  const draw = () => {
    const vw = v.videoWidth, vh = v.videoHeight; if (!vw || !vh) return;
    const sc = Math.min(1, q.w / Math.max(vw, vh)), ow = Math.round(vw * sc), oh = Math.round(vh * sc);
    if (cv.width !== ow || cv.height !== oh) { cv.width = ow; cv.height = oh; }
    const z = cl.zoom || 1, sw = vw / z, sh = vh / z;
    cx.drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, ow, oh);
  };
  draw();
  const out = cv.captureStream(q.fps); cl.dz = { v, cv, t: setInterval(draw, Math.round(1000 / q.fps)) }; cl.prev = out;   // a timer, not animation frames, so it keeps running when Phone is not on screen
  const nt = out.getVideoTracks()[0]; if (nt) cl.vs.replaceTrack(nt).catch(() => {});
}
function digiStop(cl) { const t = cl.cam && cl.cam.getVideoTracks()[0]; dzClear(cl); if (t && cl.vs) cl.vs.replaceTrack(t).catch(() => {}); }
function setZoom(z) {
  const cl = call; if (!cl || !cl.cam || cl.sharing) return;
  z = Math.max(1, Math.min(zoomMax(cl), z || 1)); if (Math.abs(z - 1) < .05) z = 1;
  cl.zoom = z;
  const t = cl.cam.getVideoTracks()[0];
  if (zoomCap(t)) t.applyConstraints({ advanced: [{ zoom: z }] }).catch(() => {});
  else if (z > 1) { if (!cl.dz) digiStart(cl); }
  else if (cl.dz) digiStop(cl);
  ui();
  const r = $('#zr'), l = $('#zl'); if (r && +r.value !== z) r.value = z; if (l) l.textContent = z.toFixed(1) + '\u00d7';
}
function drawOpts() {
  const cl = call, o = $('#opts'); if (!cl || !o) return; o.textContent = '';
  const h = el('div', 'oh'), x = el('button', 'link', 'Done'); x.onclick = () => { cl.opts = false; ui(); }; h.append(el('span', '', 'Options'), x); o.append(h);
  if (cl.cam && !cl.sharing) {
  o.append(el('div', 'ol', 'Quality you send (this call only)'));
  const sg = el('div', 'seg'), cur = vqOf(cl);
  Object.keys(VQ).forEach(k => { const b = el('button', k === cur ? 'on' : '', k + 'p'); b.onclick = () => { cl.vqBase = null; setQuality(k); }; sg.append(b); }); o.append(sg);
  o.append(el('div', 'ol', 'Zoom (you can also pinch the screen)'));
  const zr = el('div', 'zr'), r = el('input'), l = el('b', '', (cl.zoom || 1).toFixed(1) + '\u00d7'); l.id = 'zl';
  r.type = 'range'; r.id = 'zr'; r.min = 1; r.max = zoomMax(cl); r.step = .1; r.value = cl.zoom || 1; r.oninput = () => setZoom(+r.value);
  zr.append(r, l); o.append(zr);
  }
  drawMore(cl, o);
}
// pinch to zoom on the call screen
(() => {
  const cu = $('#callui'), pts = new Map(); let d0 = 0, z0 = 1;
  const dist = () => { const a = [...pts.values()]; return Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]); };
  cu.addEventListener('pointerdown', e => { if (!call || !call.cam) return; pts.set(e.pointerId, [e.clientX, e.clientY]); if (pts.size === 2) { d0 = dist(); z0 = call.zoom || 1; } });
  cu.addEventListener('pointermove', e => { if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, [e.clientX, e.clientY]); if (pts.size === 2 && d0 > 10 && call && call.cam) setZoom(z0 * dist() / d0); });
  const up = e => { pts.delete(e.pointerId); if (pts.size < 2) d0 = 0; };
  cu.addEventListener('pointerup', up); cu.addEventListener('pointercancel', up);
})();
