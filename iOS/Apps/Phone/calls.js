// VUS Phone, part "calls": ringtones, microphone, the call screen, start and answer, WebRTC, reconnecting, signals, hang up.
// This file is glued to its sisters (the order is listed in Phone.html) and run as ONE script, so they share every name. No build step.

function tone(on, incoming) {
  clearInterval(ringI); if (!on) return;
  if (incoming && ringMode() !== 'own') return;   // the phone around this app rings (or, with Do Not Disturb, stays quiet)
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume().catch(() => {});
    const beep = () => { const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = incoming ? 880 : 440; g.gain.value = .06; o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + .35); if (incoming) try { navigator.vibrate && navigator.vibrate([300, 150, 300]); } catch (e) {} };
    beep(); ringI = setInterval(beep, 2000);
  } catch (e) {}
}
async function getMic() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('This browser cannot use the microphone here.');
  try { return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch (e) { throw new Error('Microphone blocked. Allow it in the browser, and give this app full access in the phone\u2019s settings (apps are walled off by default).'); }
}
// ----- what the phone around this app needs to know about the call (Lock Screen card), and what it can tell us to do
let shellKey = '';
function shellCall(c) {
  const sh = shell(); if (!sh || !sh.callUI) return;
  const s = !c || c.state === 'done' ? null : { id: c.id, name: c.peer.name, video: !!c.video, dir: c.dir, st: c.state, secs: c.secs | 0, recon: !!c.recon, acked: !!c.acked };
  const k = JSON.stringify(s); if (k === shellKey) return; shellKey = k;
  try { sh.callUI(s); } catch (e) {}
}
// calls that are over: a late repeat of their invite must not ring again
const ended = new Map();
function markEnded(id, how) { if (!id) return; ended.set(id, how); if (ended.size > 40) for (const k of [...ended.keys()].slice(0, 20)) ended.delete(k); }
const ctStr = ct => Object.keys(ct || {}).map(k => k + ' ' + ct[k]).join(', ') || 'none';
const iceDump = cl => 'candidates mine: ' + ctStr(cl.ct) + ' · theirs: ' + ctStr(cl.rct) + ' · ice ' + (cl.pc ? cl.pc.iceConnectionState : '-') + (cl.terr && cl.terr.length ? ' · relay errors: ' + cl.terr.join('; ') : '');
// the small grey line under the status: why a call is slow, in words
function hintOf(c) {
  if (c.label) return '';
  if (c.state === 'live') {
    if (c.recon) return (navigator.onLine === false ? 'No internet. ' : '') + 'Trying to keep the call. It ends in ' + Math.max(0, Math.ceil((RECON_MAX - (Date.now() - c.reconAt)) / 1000)) + ' s if the connection does not come back.';
    if (c.peerRecon && Date.now() - c.peerRecon < 9000) return c.peer.name + '\u2019s connection dropped. Waiting for them to come back\u2026';
    return '';
  }
  const age = Date.now() - (c.at || Date.now());
  if (c.state === 'calling' && !c.acked) {
    if (c.refused) return 'Their phone is not set to ring for you yet. Ask them to save you as a contact or accept your message.';
    if (c.sigErr) return 'Could not send the call: ' + c.sigErr;
    if (age > 7000) return 'Still trying\u2026 they may be offline, or they have not saved you as a contact or accepted your message (then calls do not ring for them).';
  }
  if (c.state === 'connecting') {
    const t = Date.now() - (c.connAt || Date.now());
    if (t > 8000) return c.gathered && !(c.ct && c.ct.relay) ? 'No relay found. This network may block calls.' : 'Still connecting\u2026';
  }
  return '';
}
// caller ID: the number comes from the database, so a caller can't fake it
function withNumber(cl) {
  sb.from('profiles').select('number').eq('id', cl.peer.id).single().then(r => { if (r.data && r.data.number) { cl.peer.number = r.data.number; if (call === cl) ui(); } });
}
function ui() {
  const c = call, on = !!c; $('#callui').classList.toggle('on', on); shellCall(c); if (!on) return;
  $('#cav').textContent = ''; $('#cav').append(avatar(c.peer.name, c.peer.username, 110, c.peer.id));
  $('#cwho').textContent = c.peer.name;
  if (c.peer.number) { const n = el('div', '', fmtNum(c.peer.number)); n.style.cssText = 'font-size:17px;opacity:.7;font-weight:400;margin-top:4px'; $('#cwho').append(n); }
  if (c.label) unwake(); else wake();
  $('#cst').textContent = c.label || ({ calling: c.acked ? 'ringing\u2026' : 'calling\u2026', ringing: 'VUS Phone audio', connecting: 'connecting\u2026', live: c.recon ? 'reconnecting\u2026' : mmss(c.secs || 0) })[c.state] || '';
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
  $('#chint').textContent = hintOf(c);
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
  call = { id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()), peer: { id: user.id, username: user.username, name: contactName(user) }, dir: 'out', state: 'calling', stream, cam, facing: 'user', video: !!cam, usedVideo: !!cam, pending: [], at: Date.now(), ct: {}, rct: {} };
  plog('call out to @' + user.username + (cam ? ' (video)' : '') + ' · calls channel ' + (callsReady() ? 'joined' : 'NOT joined (' + chStatus + ')'));
  if (!callsReady()) realtimeCheck(false);
  ui(); tone(true, false);
  sb.rpc('start_dm', { other_username: user.username }).then(() => {});   // the call also creates a chat in Messages
  withNumber(call);
  const cl = call; sendInvite(cl); inviteLoop(cl, 0); pulse(cl); rnWatch(cl);
  cl.timeout = setTimeout(() => {
    if (call === cl && cl.state === 'calling') {
      sig(cl.peer.id, 'call-cancel', { callId: cl.id }); cl.outcome = 'missed';
      if (!cl.acked) toast('Could not reach ' + cl.peer.name, 'They may be offline, or they have not saved you as a contact or accepted your message, so calls do not ring for them.');
      finish(cl, cl.acked ? 'No answer' : 'Not reachable');
    }
  }, RING_TIMEOUT);
}
// the invite is sent again a few times until their phone says it is ringing (a signal sent while their phone was not listening is lost)
function sendInvite(cl) {
  const plain = () => sig(cl.peer.id, 'call-invite', { callId: cl.id, name: nameOf(me), video: !!cl.video, v: 2 }, (e, data) => {
    if (call !== cl) return;
    if (e) { cl.sigErr = e.message || 'try again'; if (cl.sigErr && /not allowed|blocked|denied/i.test(cl.sigErr)) cl.refused = true; }
    else { cl.sigErr = ''; if (data === false) cl.refused = true; }
    ui();
  });
  if (rnMode === 'off') { plain(); return; }
  // through the ringing table: the same live invite (the database sends it), plus a row the other phone can find if the live signal never reaches it
  plog('send call-invite (ringing table)');
  Promise.resolve(sb.rpc('ring_start', { p_call: cl.id, p_callee: cl.peer.id, p_video: !!cl.video, p_name: nameOf(me) })).then(r => {
    if (call !== cl) return;
    const d = r && r.data;
    if (r && r.error && rnMissing(r.error)) { rnMode = 'off'; plog('ringing table not installed: plain invites'); }
    if (r && !r.error && d && typeof d === 'object' && 'ok' in d) { cl.sigErr = ''; if (d.ok === false) cl.refused = true; ui(); return; }
    plain();   // anything unexpected (no connection, an error): the plain signal, which retries and explains errors
  }, () => { if (call === cl) plain(); });
}
const INVITE_AT = [2500, 5000, 8000, 12000, 17000, 23000, 30000, 38000];
function inviteLoop(cl, i) {
  if (i >= INVITE_AT.length) return;
  cl.inviteT = setTimeout(() => {
    if (call !== cl || cl.state !== 'calling' || cl.acked) return;
    plog('invite sent again (' + (i + 2) + ')'); sendInvite(cl); ui(); inviteLoop(cl, i + 1);
  }, INVITE_AT[i] - (i ? INVITE_AT[i - 1] : 0));
}
// once a second while a call is not live yet: the hints under the status change with time
function pulse(cl) { cl.pulse = setInterval(() => { if (call !== cl) clearInterval(cl.pulse); else if (cl.state !== 'live') ui(); }, 1000); }
async function accept() {
  const cl = call; if (!cl || cl.state !== 'ringing' || cl.accepting) return;
  cl.accepting = true; plog('accepting');
  try { cl.stream = await getMic(); } catch (e) { cl.accepting = false; plog('microphone: ' + (e && e.message)); fail(e); hangUp(); return; }
  if (cl.video) { try { cl.cam = await getCam('user'); cl.facing = 'user'; cl.usedVideo = true; } catch (e) { toast('Camera unavailable', 'Joining with audio only'); } }
  if (call !== cl) { cl.stream.getTracks().forEach(t => t.stop()); stopCam(cl); return; }
  tone(false); clearTimeout(cl.timeout); clearInterval(cl.rnT); cl.state = 'connecting'; cl.at = cl.at || Date.now(); ui(); rnEnd(cl.id, 'answered');
  makePC(cl); sendAccept(cl); watchConnect(cl); pulse(cl);
}
// "I answered" is sent again until the caller's offer arrives (a lost signal would leave both phones on "connecting" for ever)
function sendAccept(cl) {
  clearTimeout(cl.acceptT); cl.acceptN = (cl.acceptN || 0) + 1;
  sig(cl.peer.id, 'call-accept', { callId: cl.id, v: 2 });
  if (cl.acceptN < 8) cl.acceptT = setTimeout(() => { if (call === cl && !cl.gotOffer && cl.state === 'connecting') { plog('accept sent again (' + (cl.acceptN + 1) + ')'); sendAccept(cl); } }, 2500 + cl.acceptN * 500);
}
// connecting takes too long: once try again, then give up with a clear message instead of "connecting" for ever
function watchConnect(cl) {
  clearTimeout(cl.connT); cl.connAt = Date.now();
  cl.connT = setTimeout(() => {
    if (call !== cl || cl.state !== 'connecting') return;
    plog('still connecting after 14 s · ' + iceDump(cl));
    if (cl.dir === 'out' && cl.pc && cl.pc.remoteDescription) restartIce(cl);
    else if (cl.dir === 'out' && cl.offerMsg && !(cl.pc && cl.pc.remoteDescription)) sig(cl.peer.id, 'offer', cl.offerMsg);
    ui();
    cl.connT = setTimeout(() => {
      if (call !== cl || cl.state !== 'connecting') return;
      plog('gave up connecting · ' + iceDump(cl));
      sig(cl.peer.id, 'call-end', { callId: cl.id });
      toast('Could not connect the call', 'Open Phone > Account > Test call connection to see if the relay works.');
      finish(cl, 'Could not connect');
    }, 18000);
  }, 14000);
}
function makePC(cl) {
  const pc = new RTCPeerConnection({ iceServers: ICE }); cl.pc = pc;
  cl.stream.getTracks().forEach(t => pc.addTrack(t, cl.stream));
  // the video slot is set up now, so turning the camera on or off later needs no new negotiation
  if (cl.dir === 'out') { const vt = pc.addTransceiver('video', { direction: 'sendrecv' }); cl.vs = vt.sender; const ct = cl.cam && cl.cam.getVideoTracks()[0]; if (ct) vt.sender.replaceTrack(ct).catch(() => {}); }   // the callee picks up this slot from the offer
  if (cl.dir === 'out') bindDC(cl, pc.createDataChannel('ctl')); else pc.ondatachannel = e => bindDC(cl, e.channel);
  cl.ct = cl.ct || {}; cl.rct = cl.rct || {};
  pc.onicecandidate = e => {
    if (!e.candidate) { cl.gathered = true; plog('gathering done: ' + ctStr(cl.ct)); return; }
    const m = / typ (\w+)/.exec(e.candidate.candidate || ''), t = m ? m[1] : '?'; cl.ct[t] = (cl.ct[t] || 0) + 1;
    sig(cl.peer.id, 'ice', { callId: cl.id, c: e.candidate.toJSON() });
  };
  pc.onicecandidateerror = e => { if (/^turns?:/.test(e.url || '')) { (cl.terr = cl.terr || []).push((e.errorCode || '?') + ' ' + String(e.url).replace(/^turns?:/, '')); plog('relay error ' + e.errorCode + ' ' + (e.errorText || '') + ' ' + e.url); } };
  pc.oniceconnectionstatechange = () => plog('ice: ' + pc.iceConnectionState);
  pc.ontrack = e => {
    if (e.track.kind === 'video') { const v = $('#rvid'); v.srcObject = new MediaStream([e.track]); v.play().catch(() => {}); return; }
    const a = $('#remote'); a.srcObject = e.streams[0] || new MediaStream([e.track]); a.play().catch(() => {});
  };
  pc.onconnectionstatechange = () => {
    if (call !== cl) return; const s = pc.connectionState; plog('connection: ' + s);
    if (s === 'connected') { clearTimeout(cl.dcT); clearTimeout(cl.connT); reconDone(cl); if (cl.cam) tuneSender(cl); if (cl.state === 'live') ui(); if (cl.state !== 'live') { cl.state = 'live'; cl.liveAt = Date.now(); cl.secs = 0; startStats(cl); refreshOuts(cl); cl.tick = setInterval(() => { cl.secs = Math.floor((Date.now() - cl.liveAt) / 1000); ui(); }, 1000); ui(); } }
    else if (cl.state === 'live' && (s === 'failed' || s === 'disconnected')) reconStart(cl);   // a call that was working: try to get it back
    else if (s === 'failed') { sig(cl.peer.id, 'call-end', { callId: cl.id }); plog(iceDump(cl)); toast('Could not connect the call', 'Open Phone > Account > Test call connection to see if the relay works.'); finish(cl, 'Could not connect'); }
    else if (s === 'disconnected') { clearTimeout(cl.dcT); cl.dcT = setTimeout(() => { if (call === cl && pc.connectionState === 'disconnected') { sig(cl.peer.id, 'call-end', { callId: cl.id }); finish(cl, 'Connection lost'); } }, 8000); }
  };
}
// ----- keeping a call alive when the network changes (Wi-Fi to mobile data, a dropped signal): restart the connection path, same call
// The call is NOT dropped when the connection looks gone: for up to RECON_MAX (30 s) it keeps trying, the screen says so, and the other phone is told
// ("call-recon", and the restart offers carry recon:true) so they see "their connection dropped, waiting" instead of a dead call. After 30 s it ends.
function reconStart(cl) {
  if (cl.recon || call !== cl) return; cl.recon = true; cl.reconAt = Date.now(); plog('connection trouble: keeping the call for up to ' + RECON_MAX / 1000 + ' s'); reconTell(cl, true); ui();
  const step = () => {
    if (call !== cl || !cl.recon) return;
    const left = cl.reconAt + RECON_MAX - Date.now();
    if (cl.pc && cl.pc.connectionState === 'connected' && Date.now() - cl.reconAt > 6000) { reconDone(cl); ui(); return; }   // it has been fine for a while
    if (left <= 0) { endNet(cl); return; }
    reconTell(cl, true); restartIce(cl); cl.reconT = setTimeout(step, Math.max(250, Math.min(4000, left + 20)));
  };
  cl.reconT = setTimeout(step, 1200);
}
function reconDone(cl) { clearTimeout(cl.reconT); if (cl.recon) { cl.recon = false; cl.reconAt = 0; plog('the call is back'); reconTell(cl, false); } }
function reconTell(cl, on) { if (call === cl) sig(cl.peer.id, 'call-recon', { callId: cl.id, on: !!on, v: 2 }); }
function endNet(cl) {   // the connection did not come back within RECON_MAX
  if (call !== cl) return; const off = navigator.onLine === false;
  plog('connection lost for ' + Math.round((Date.now() - (cl.reconAt || Date.now())) / 1000) + ' s' + (off ? ' (this phone is offline)' : ''));
  sig(cl.peer.id, 'call-end', { callId: cl.id, why: 'net' });
  toast('Call ended', off ? 'This phone had no internet for ' + RECON_MAX / 1000 + ' seconds.' : 'The connection was lost for ' + RECON_MAX / 1000 + ' seconds.');
  finish(cl, off ? 'No internet' : 'Connection lost');
}
async function restartIce(cl) {
  const pc = cl.pc; if (call !== cl || !pc || !pc.remoteDescription || cl.restarting || pc.connectionState === 'closed') return;
  cl.restarting = true;
  try {
    if (pc.signalingState === 'have-local-offer' && cl.restartAt && Date.now() - cl.restartAt > 6000) await pc.setLocalDescription({ type: 'rollback' });   // our last offer never got an answer
    if (pc.signalingState !== 'stable') return;
    const off = await pc.createOffer({ iceRestart: true });
    if (call !== cl || pc.signalingState !== 'stable') return;
    await pc.setLocalDescription(off); cl.restartAt = Date.now();
    sig(cl.peer.id, 'offer', { callId: cl.id, sdp: { type: off.type, sdp: off.sdp }, recon: !!cl.recon });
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
  if (kind !== 'ice') plog('got ' + kind + ' from @' + (p.from_username || '?'));
  if (kind === 'call-invite') {
    const id = d.callId; if (!id) return;
    if (ended.has(id)) { if (ended.get(id) === 'declined') sig(p.from, 'call-decline', { callId: id }); return; }   // a repeat of an invite for a call that is already over
    if (call && call.state === 'done') call = null;   // the last call is only showing its final label
    if (call && call.id === id) { sig(p.from, 'call-ringing', { callId: id, v: 2 }); return; }   // a repeat of the invite we are already ringing for
    if (waiting && waiting.id === id) { sig(p.from, 'call-ringing', { callId: id, v: 2 }); return; }
    if (call) {
      const cur = call;
      if (waiting || cur.state === 'ringing' || p.from === cur.peer.id) { sig(p.from, 'call-decline', { callId: id, busy: true }); rnEnd(id, 'declined'); return; }
      const wk = contacts.find(c => c.id === p.from);
      waiting = { id, video: !!d.video, peer: { id: p.from, username: p.from_username, name: (wk && wk.nickname) || d.name || p.from_username } };
      waiting.t = setTimeout(() => clearWaiting(true, true), 30000);
      sig(p.from, 'call-ringing', { callId: id, v: 2 });
      notify('Call waiting', waiting.peer.name); blip(); drawWaiting(); return;
    }
    const known = contacts.find(c => c.id === p.from);
    const peer = { id: p.from, username: p.from_username, name: (known && known.nickname) || d.name || p.from_username };
    const cl = call = { id, peer, dir: 'in', state: 'ringing', video: !!d.video, facing: 'user', pending: [], at: Date.now(), ct: {}, rct: {} };
    sig(p.from, 'call-ringing', { callId: id, v: 2 }); rnAck(id); rnWatch(cl);   // tells the caller their phone is ringing (also in the ringing table)
    const quiet = ringMode() === 'quiet';
    ui(); tone(true, true); notify(d.video ? 'Incoming FaceTime' : 'Incoming call', peer.name, 'call'); withNumber(cl);
    if (!quiet) { try { if (window.parent !== window && parent.vusPhone && parent.vusPhone.open) parent.vusPhone.open('b:phone'); } catch (e) {} }   // bring Phone to the front (the Lock Screen shows the call when the phone is locked)
    cl.timeout = setTimeout(() => { if (call === cl && cl.state === 'ringing') finish(cl, 'Missed call'); }, RING_TIMEOUT + 8000);
    return;
  }
  if (waiting && d.callId === waiting.id && p.from === waiting.peer.id && kind === 'call-cancel') { const w = waiting; clearWaiting(false); markEnded(w.id, 'ended'); notify('Missed call', w.peer.name, 'miss'); return; }
  const cl = call; if (!cl || d.callId !== cl.id || p.from !== cl.peer.id) return;
  try {
    if (kind === 'call-ringing' && cl.dir === 'out') { if (!cl.acked) { cl.acked = true; cl.sigErr = ''; plog('their phone is ringing'); } cl.peerV = d.v || 1; ui(); return; }
    if (kind === 'call-accept' && cl.dir === 'out') {
      cl.acked = true; cl.peerV = d.v || 1;
      if (!cl.pc) {
        clearTimeout(cl.timeout); clearTimeout(cl.inviteT); tone(false); cl.state = 'connecting'; ui(); makePC(cl); watchConnect(cl);
        const off = await cl.pc.createOffer(); await cl.pc.setLocalDescription(off);
        cl.offerMsg = { callId: cl.id, sdp: { type: off.type, sdp: off.sdp } }; sig(cl.peer.id, 'offer', cl.offerMsg);
      } else if (cl.offerMsg && !cl.pc.remoteDescription) { plog('offer sent again'); sig(cl.peer.id, 'offer', cl.offerMsg); }   // they said "answered" again: they never got it
    } else if (kind === 'offer' && cl.pc && (cl.dir === 'in' || cl.pc.remoteDescription)) {   // the first offer, or a restart from either side
      cl.gotOffer = true; clearTimeout(cl.acceptT); if (d.recon) { cl.peerRecon = Date.now(); ui(); }
      const key = d.sdp && d.sdp.sdp;
      if (key && key === cl.lastOffer) { if (cl.answerMsg) sig(cl.peer.id, 'answer', cl.answerMsg); return; }   // a repeat of an offer we already answered
      if (cl.pc.signalingState === 'have-local-offer') { if (cl.dir === 'out') return; await cl.pc.setLocalDescription({ type: 'rollback' }); }   // both restarted at once: the caller wins
      cl.lastOffer = key;
      await cl.pc.setRemoteDescription(d.sdp); await flush(cl);
      const vt = cl.vs ? null : cl.pc.getTransceivers().find(x => x.receiver.track && x.receiver.track.kind === 'video');   // use the slot the offer created, so our camera can send through it
      if (vt) { vt.direction = 'sendrecv'; cl.vs = vt.sender; const ct = cl.cam && cl.cam.getVideoTracks()[0]; if (ct) await vt.sender.replaceTrack(ct).catch(() => {}); }
      const ans = await cl.pc.createAnswer(); await cl.pc.setLocalDescription(ans);
      cl.answerMsg = { callId: cl.id, sdp: { type: ans.type, sdp: ans.sdp } }; sig(cl.peer.id, 'answer', cl.answerMsg);
    } else if (kind === 'answer' && cl.pc) {
      const key = d.sdp && d.sdp.sdp; if (key && key === cl.lastAnswer) return;   // a repeat
      if (cl.pc.signalingState !== 'have-local-offer') return;
      cl.lastAnswer = key;
      await cl.pc.setRemoteDescription(d.sdp); await flush(cl); if (cl.recon && cl.pc.connectionState === 'connected') { reconDone(cl); ui(); }
    }
    else if (kind === 'ice') {
      const c = d.c; if (!c) return;
      const m = / typ (\w+)/.exec(c.candidate || ''); if (m) { cl.rct = cl.rct || {}; cl.rct[m[1]] = (cl.rct[m[1]] || 0) + 1; }
      if (cl.pc && cl.pc.remoteDescription) { try { await cl.pc.addIceCandidate(c); } catch (e) {} } else cl.pending.push(c);
    }
    else if (kind === 'call-recon') { cl.peerRecon = d.on ? Date.now() : 0; ui(); }
    else if (kind === 'call-decline') { cl.outcome = 'declined'; finish(cl, d.busy ? 'Busy' : 'Declined'); }
    else if (kind === 'call-cancel') { finish(cl, 'Missed call'); }
    else if (kind === 'call-end') { finish(cl, d.why === 'net' ? 'Connection lost' : 'Call ended'); }
  } catch (e) { plog('call error on ' + kind + ': ' + (e && e.message)); sig(cl.peer.id, 'call-end', { callId: cl.id }); finish(cl, 'Call failed'); console.warn(e); }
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
  clearTimeout(cl.inviteT); clearTimeout(cl.acceptT); clearTimeout(cl.connT); clearInterval(cl.pulse); clearInterval(cl.rnT);
  if (cl.state === 'calling') rnEnd(cl.id, 'cancelled'); else if (cl.state === 'ringing') rnEnd(cl.id, label === 'Declined' ? 'declined' : 'cancelled');
  markEnded(cl.id, label === 'Declined' && cl.dir === 'in' ? 'declined' : 'ended');
  plog('call over: ' + label + ' · ' + (cl.dir === 'out' ? 'to' : 'from') + ' @' + cl.peer.username + ' · ' + (cl.liveAt ? 'talked ' + Math.floor((Date.now() - cl.liveAt) / 1000) + ' s' : 'never live') + ' · ' + iceDump(cl));
  try { ls.set('phone_last', JSON.stringify({ t: Date.now(), dir: cl.dir, who: cl.peer.name, how: label, live: cl.liveAt ? Math.floor((Date.now() - cl.liveAt) / 1000) : 0, acked: !!cl.acked, relay: !!cl.relay, ice: iceDump(cl) })); } catch (e) {}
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
  ui(); setTimeout(() => { if (call === show) { call = null; ui(); } }, label === 'Not reachable' || label === 'Could not connect' ? 2600 : 1400);
  if (cl.dir === 'in' && !cl.liveAt && label === 'Missed call') missNote(cl.peer);   // after ui(): the Lock Screen has dropped the ringing entry by now
}
const missAt = {};
function missNote(peer) { missAt[peer.id] = Date.now(); notify('Missed call', peer.name, 'miss'); }
// the phone around this app can answer, decline or end the call from its Lock Screen
try { const sh = shell(); if (sh && sh.phoneReg) sh.phoneReg({ accept: () => accept(), decline: () => hangUp(), end: () => hangUp() }); } catch (e) {}
