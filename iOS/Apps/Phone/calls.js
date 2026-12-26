// VUS Phone, part "calls": ringtones, microphone, the call screen, start and answer, WebRTC, reconnecting, signals, hang up.
// This file is glued to its sisters (the order is listed in Phone.html) and run as ONE script, so they share every name. No build step.

function tone(on, incoming) {
  clearInterval(ringI); if (!on) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const beep = () => { const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = incoming ? 880 : 440; g.gain.value = .06; o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + .35); };
    beep(); ringI = setInterval(beep, 2000);
  } catch (e) {}
}
async function getMic() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('This browser cannot use the microphone here.');
  try { return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch (e) { throw new Error('Microphone blocked. Allow it in the browser, and give this app full access in the phone\u2019s settings (apps are walled off by default).'); }
}
// caller ID: the number comes from the database, so a caller can't fake it
function withNumber(cl) {
  sb.from('profiles').select('number').eq('id', cl.peer.id).single().then(r => { if (r.data && r.data.number) { cl.peer.number = r.data.number; if (call === cl) ui(); } });
}
function ui() {
  const c = call, on = !!c; $('#callui').classList.toggle('on', on); if (!on) return;
  $('#cav').textContent = ''; $('#cav').append(avatar(c.peer.name, c.peer.username, 110));
  $('#cwho').textContent = c.peer.name;
  if (c.peer.number) { const n = el('div', '', fmtNum(c.peer.number)); n.style.cssText = 'font-size:17px;opacity:.7;font-weight:400;margin-top:4px'; $('#cwho').append(n); }
  if (c.label) unwake(); else wake();
  $('#cst').textContent = c.label || ({ calling: 'calling\u2026', ringing: 'VUS Phone audio', connecting: 'connecting\u2026', live: c.recon ? 'reconnecting\u2026' : mmss(c.secs || 0) })[c.state] || '';
  const cu = $('#callui'), lv = $('#lvid');
  cu.classList.toggle('rv', !!c.rv && !c.label); cu.classList.toggle('lv', !!(c.cam || c.share));
  const pv = c.share || c.prev || c.cam || null;   // while digitally zoomed, the preview is the zoomed picture we send; while sharing, it is your screen
  $('#rvid').classList.toggle('contain', !!c.rs);
  if (lv.srcObject !== pv) { lv.srcObject = pv; if (pv) lv.play().catch(() => {}); }
  const hasL = !!(c.cam || c.share), both = hasL && !!c.rv && !c.label; if (!both) c.swap = false;   // tap the small picture to swap it with the big one (only while both cameras are on)
  const lbig = hasL && (!!c.swap || c.state !== 'live'), rvE = $('#rvid');
  lv.classList.toggle('big', lbig); lv.classList.toggle('pip', hasL && !lbig); lv.classList.toggle('back', c.facing === 'environment' || !!c.share);
  rvE.classList.toggle('pip', !!c.swap); rvE.classList.toggle('big', !c.swap);
  if (c.state === 'ringing' && !c.label && c.video) $('#cst').textContent = 'FaceTime video';
  const bt = $('#cbtns'); bt.textContent = '';
  const mk = (cls, icon, label, fn) => { const d = el('button', 'cb ' + cls), i = el('i'); i.innerHTML = icon; d.append(i, el('span', '', label)); d.onclick = fn; return d; };
  if (c.state === 'ringing') bt.append(mk('r', ICONS.end, 'Decline', () => hangUp()), mk('g', ICONS.ans, 'Accept', accept));
  else if (!c.label) {
    if (c.state === 'live' || c.state === 'connecting') {
      bt.append(mk('mute' + (c.muted ? ' on' : ''), ICONS.mic, 'mute', toggleMute), mk('cam' + (c.cam ? ' on' : ''), ICONS.cam, c.cam ? 'camera' : 'FaceTime', toggleCam));
      if (c.cam && c.multi !== false) bt.append(mk('', ICONS.flip, 'flip', flipCam));
      if (c.cam || moreAvail(c)) bt.append(mk('opt' + (c.opts ? ' on' : ''), ICONS.more, 'options', () => { c.opts = !c.opts; if (c.opts) drawOpts(); ui(); }));
    }
    bt.append(mk('r', ICONS.end, 'End', () => hangUp()));
  }
  const nb = bt.children.length; cu.classList.toggle('btn4', nb === 4); cu.classList.toggle('btn5', nb >= 5);
  $('#opts').classList.toggle('on', !!c.opts && !c.label);
  placePip();
}
function toggleMute() { if (!call || !call.stream) return; call.muted = !call.muted; call.stream.getAudioTracks().forEach(t => t.enabled = !call.muted); ui(); }

async function startCall(user, video) {
  if (call) { toast('Already on a call'); return; }
  let stream; try { stream = await getMic(); } catch (e) { fail(e); return; }
  let cam = null;
  if (video) { try { cam = await getCam('user'); } catch (e) { stream.getTracks().forEach(t => t.stop()); fail(e); return; } }
  if (call) { stream.getTracks().forEach(t => t.stop()); if (cam) cam.getTracks().forEach(t => t.stop()); return; }
  call = { id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()), peer: { id: user.id, username: user.username, name: contactName(user) }, dir: 'out', state: 'calling', stream, cam, facing: 'user', video: !!cam, usedVideo: !!cam, pending: [], at: Date.now() };
  ui(); tone(true, false);
  sb.rpc('start_dm', { other_username: user.username }).then(() => {});   // the call also creates a chat in Messages
  withNumber(call);
  sig(user.id, 'call-invite', { callId: call.id, name: nameOf(me), video: !!cam });
  const cl = call; cl.timeout = setTimeout(() => { if (call === cl && cl.state === 'calling') { sig(cl.peer.id, 'call-cancel', { callId: cl.id }); cl.outcome = 'missed'; finish(cl, 'No answer'); } }, RING_TIMEOUT);
}
async function accept() {
  const cl = call; if (!cl || cl.state !== 'ringing') return;
  try { cl.stream = await getMic(); } catch (e) { fail(e); hangUp(); return; }
  if (cl.video) { try { cl.cam = await getCam('user'); cl.facing = 'user'; cl.usedVideo = true; } catch (e) { toast('Camera unavailable', 'Joining with audio only'); } }
  if (call !== cl) { cl.stream.getTracks().forEach(t => t.stop()); stopCam(cl); return; }
  tone(false); clearTimeout(cl.timeout); cl.state = 'connecting'; ui();
  makePC(cl); sig(cl.peer.id, 'call-accept', { callId: cl.id });
}
function makePC(cl) {
  const pc = new RTCPeerConnection({ iceServers: ICE }); cl.pc = pc;
  cl.stream.getTracks().forEach(t => pc.addTrack(t, cl.stream));
  // the video slot is set up now, so turning the camera on or off later needs no new negotiation
  if (cl.dir === 'out') { const vt = pc.addTransceiver('video', { direction: 'sendrecv' }); cl.vs = vt.sender; const ct = cl.cam && cl.cam.getVideoTracks()[0]; if (ct) vt.sender.replaceTrack(ct).catch(() => {}); }   // the callee picks up this slot from the offer
  if (cl.dir === 'out') bindDC(cl, pc.createDataChannel('ctl')); else pc.ondatachannel = e => bindDC(cl, e.channel);
  pc.onicecandidate = e => { if (e.candidate) sig(cl.peer.id, 'ice', { callId: cl.id, c: e.candidate.toJSON() }); };
  pc.ontrack = e => {
    if (e.track.kind === 'video') { const v = $('#rvid'); v.srcObject = new MediaStream([e.track]); v.play().catch(() => {}); return; }
    const a = $('#remote'); a.srcObject = e.streams[0] || new MediaStream([e.track]); a.play().catch(() => {});
  };
  pc.onconnectionstatechange = () => {
    if (call !== cl) return; const s = pc.connectionState;
    if (s === 'connected') { clearTimeout(cl.dcT); reconDone(cl); if (cl.cam) tuneSender(cl); if (cl.state === 'live') ui(); if (cl.state !== 'live') { cl.state = 'live'; cl.liveAt = Date.now(); cl.secs = 0; startStats(cl); refreshOuts(cl); cl.tick = setInterval(() => { cl.secs = Math.floor((Date.now() - cl.liveAt) / 1000); ui(); }, 1000); ui(); } }
    else if (cl.state === 'live' && (s === 'failed' || s === 'disconnected')) reconStart(cl);   // a call that was working: try to get it back
    else if (s === 'failed') { sig(cl.peer.id, 'call-end', { callId: cl.id }); finish(cl, 'Connection failed. A TURN server may be needed on this network.'); }
    else if (s === 'disconnected') { clearTimeout(cl.dcT); cl.dcT = setTimeout(() => { if (call === cl && pc.connectionState === 'disconnected') { sig(cl.peer.id, 'call-end', { callId: cl.id }); finish(cl, 'Connection lost'); } }, 8000); }
  };
}
// ----- keeping a call alive when the network changes (Wi-Fi to mobile data, a dropped signal): restart the connection path, same call
function reconStart(cl) {
  if (cl.recon || call !== cl) return; cl.recon = true; cl.reconAt = Date.now(); ui();
  const step = () => {
    if (call !== cl || !cl.recon) return;
    if (cl.pc && cl.pc.connectionState === 'connected' && Date.now() - cl.reconAt > 6000) { reconDone(cl); ui(); return; }   // it has been fine for a while
    if (Date.now() - cl.reconAt > 25000) { sig(cl.peer.id, 'call-end', { callId: cl.id }); finish(cl, 'Connection lost'); return; }
    restartIce(cl); cl.reconT = setTimeout(step, 4000);
  };
  cl.reconT = setTimeout(step, 1200);
}
function reconDone(cl) { clearTimeout(cl.reconT); if (cl.recon) { cl.recon = false; cl.reconAt = 0; } }
async function restartIce(cl) {
  const pc = cl.pc; if (call !== cl || !pc || !pc.remoteDescription || cl.restarting || pc.connectionState === 'closed') return;
  cl.restarting = true;
  try {
    if (pc.signalingState === 'have-local-offer' && cl.restartAt && Date.now() - cl.restartAt > 6000) await pc.setLocalDescription({ type: 'rollback' });   // our last offer never got an answer
    if (pc.signalingState !== 'stable') return;
    const off = await pc.createOffer({ iceRestart: true });
    if (call !== cl || pc.signalingState !== 'stable') return;
    await pc.setLocalDescription(off); cl.restartAt = Date.now();
    sig(cl.peer.id, 'offer', { callId: cl.id, sdp: { type: off.type, sdp: off.sdp } });
  } catch (e) { console.warn(e); }
  finally { cl.restarting = false; }
}
let netT = 0;
function netChanged(off) {
  const cl = call; if (!cl || !cl.pc || cl.state !== 'live') return;
  if (off) { reconStart(cl); return; }
  clearTimeout(netT); netT = setTimeout(() => { if (call === cl) restartIce(cl); }, 800);
}
addEventListener('online', () => netChanged(false)); addEventListener('offline', () => netChanged(true));
try { if (navigator.connection && navigator.connection.addEventListener) navigator.connection.addEventListener('change', () => netChanged(false)); } catch (e) {}
async function flush(cl) { while (cl.pending.length) { try { await cl.pc.addIceCandidate(cl.pending.shift()); } catch (e) {} } }

async function onSignal(p) {
  if (!me || !p) return; const kind = p.kind, d = p.data || {};
  if (kind === 'call-invite') {
    if (call && call.state === 'done') call = null;   // the last call is only showing its final label
    if (call) {
      const cur = call;
      if (waiting || cur.state === 'ringing' || p.from === cur.peer.id) { sig(p.from, 'call-decline', { callId: d.callId, busy: true }); return; }
      const wk = contacts.find(c => c.id === p.from);
      waiting = { id: d.callId, video: !!d.video, peer: { id: p.from, username: p.from_username, name: (wk && wk.nickname) || d.name || p.from_username } };
      waiting.t = setTimeout(() => clearWaiting(true, true), 30000);
      notify('Call waiting', waiting.peer.name); blip(); drawWaiting(); return;
    }
    const known = contacts.find(c => c.id === p.from);
    const peer = { id: p.from, username: p.from_username, name: (known && known.nickname) || d.name || p.from_username };
    const cl = call = { id: d.callId, peer, dir: 'in', state: 'ringing', video: !!d.video, facing: 'user', pending: [], at: Date.now() };
    ui(); tone(true, true); notify(d.video ? 'Incoming FaceTime' : 'Incoming call', peer.name); withNumber(cl);
    try { if (window.parent !== window && parent.vusPhone && parent.vusPhone.open) parent.vusPhone.open('b:phone'); } catch (e) {}   // bring Phone to the front
    cl.timeout = setTimeout(() => { if (call === cl && cl.state === 'ringing') finish(cl, 'Missed call'); }, RING_TIMEOUT + 8000);
    return;
  }
  if (waiting && d.callId === waiting.id && p.from === waiting.peer.id && kind === 'call-cancel') { const w = waiting; clearWaiting(false); notify('Missed call', w.peer.name); return; }
  const cl = call; if (!cl || d.callId !== cl.id || p.from !== cl.peer.id) return;
  try {
    if (kind === 'call-accept' && cl.dir === 'out') {
      clearTimeout(cl.timeout); tone(false); cl.state = 'connecting'; ui(); makePC(cl);
      const off = await cl.pc.createOffer(); await cl.pc.setLocalDescription(off);
      sig(cl.peer.id, 'offer', { callId: cl.id, sdp: { type: off.type, sdp: off.sdp } });
    } else if (kind === 'offer' && cl.pc && (cl.dir === 'in' || cl.pc.remoteDescription)) {   // the first offer, or a restart from either side
      if (cl.pc.signalingState === 'have-local-offer') { if (cl.dir === 'out') return; await cl.pc.setLocalDescription({ type: 'rollback' }); }   // both restarted at once: the caller wins
      await cl.pc.setRemoteDescription(d.sdp); await flush(cl);
      const vt = cl.vs ? null : cl.pc.getTransceivers().find(x => x.receiver.track && x.receiver.track.kind === 'video');   // use the slot the offer created, so our camera can send through it
      if (vt) { vt.direction = 'sendrecv'; cl.vs = vt.sender; const ct = cl.cam && cl.cam.getVideoTracks()[0]; if (ct) await vt.sender.replaceTrack(ct).catch(() => {}); }
      const ans = await cl.pc.createAnswer(); await cl.pc.setLocalDescription(ans);
      sig(cl.peer.id, 'answer', { callId: cl.id, sdp: { type: ans.type, sdp: ans.sdp } });
    } else if (kind === 'answer' && cl.pc) { await cl.pc.setRemoteDescription(d.sdp); await flush(cl); if (cl.recon && cl.pc.connectionState === 'connected') { reconDone(cl); ui(); } }
    else if (kind === 'ice') { if (cl.pc && cl.pc.remoteDescription) { try { await cl.pc.addIceCandidate(d.c); } catch (e) {} } else cl.pending.push(d.c); }
    else if (kind === 'call-decline') { cl.outcome = 'declined'; finish(cl, d.busy ? 'Busy' : 'Declined'); }
    else if (kind === 'call-cancel') { finish(cl, 'Missed call'); }
    else if (kind === 'call-end') { finish(cl, 'Call ended'); }
  } catch (e) { sig(cl.peer.id, 'call-end', { callId: cl.id }); finish(cl, 'Call failed'); console.warn(e); }
}
function hangUp() {
  const cl = call; if (!cl) return;
  if (cl.state === 'live' || cl.state === 'connecting') sig(cl.peer.id, 'call-end', { callId: cl.id });
  else if (cl.dir === 'out') { sig(cl.peer.id, 'call-cancel', { callId: cl.id }); cl.outcome = 'cancelled'; }
  else sig(cl.peer.id, 'call-decline', { callId: cl.id });
  finish(cl, cl.state === 'live' ? 'Call ended' : cl.dir === 'in' ? 'Declined' : 'Cancelled');
}
function endLocal(label) { if (call) finish(call, label); }
function finish(cl, label) {
  if (call !== cl) return; call = null;
  tone(false); clearTimeout(cl.timeout); clearTimeout(cl.dcT); clearTimeout(cl.reconT); clearInterval(cl.tick); clearInterval(cl.qt); unwake(); drawQ(null); shareClear(cl);
  if (cl.stream) cl.stream.getTracks().forEach(t => t.stop());
  if (cl.pc) { try { cl.pc.close(); } catch (e) {} }
  $('#remote').srcObject = null; stopCam(cl); cl.rv = false; $('#rvid').srcObject = null; $('#lvid').srcObject = null; try { if (cl.dc) cl.dc.close(); } catch (e) {}
  if (cl.dir === 'out' && me) {   // the caller writes the history entry for both people
    const status = cl.liveAt ? 'answered' : (cl.outcome || 'missed');
    sb.from('call_logs').insert({ caller_id: me.id, callee_id: cl.peer.id, status, video: !!cl.usedVideo, duration_seconds: cl.liveAt ? Math.floor((Date.now() - cl.liveAt) / 1000) : 0 }).then(() => refresh());
  } else if (me) setTimeout(refresh, 1500);
  // show the final status for a moment
  if (waiting) { promoteWaiting(); return; }
  const show = Object.assign({}, cl, { label, state: 'done' }); call = show;
  ui(); setTimeout(() => { if (call === show) { call = null; ui(); } }, 1400);
}
