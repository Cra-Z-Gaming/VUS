// ===== Statik video player (used by the viewer and the admin page) =====
// Videos are stored as numbered chunks in videos/<id>. This plays them as they arrive and, when you drag the
// seek bar, downloads from that spot instead of everything before it.
(function () {
  const MARGIN = 4; // seconds to back up on a jump: recordings have a seekable frame about every 3.4s
  const cache = new Map(); // id -> downloaded chunks, most recently used last

  const style = document.createElement('style');
  style.textContent = `
    .sv-bar { position: absolute; left: 0; right: 0; bottom: 0; height: 40px; z-index: 5; cursor: pointer; touch-action: none; user-select: none; -webkit-user-select: none; }
    .sv-time { position: absolute; left: 14px; bottom: 19px; font-size: 12px; font-weight: 600; line-height: 1.4; color: #fff; text-shadow: 0 1px 3px #000; font-variant-numeric: tabular-nums; pointer-events: none; }
    .sv-track { position: absolute; left: 14px; right: 14px; bottom: 9px; height: 4px; border-radius: 4px; background: rgba(255, 255, 255, 0.25); }
    .sv-track span, .sv-track i { position: absolute; top: 0; bottom: 0; border-radius: 4px; }
    .sv-track span { background: rgba(255, 255, 255, 0.3); }
    .sv-track i { left: 0; width: 0; background: #fff; }
    .sv-track b { position: absolute; top: 50%; left: 0; width: 12px; height: 12px; margin: -6px 0 0 -6px; border-radius: 50%; background: #fff; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.6); }
    .sv-bar.drag b { width: 18px; height: 18px; margin: -9px 0 0 -9px; }
    .reel.has-seek .meta { padding-bottom: 46px; }
    @media (max-width: 800px) {
      .sv-bar { bottom: env(safe-area-inset-bottom); }
      .reel.has-seek .meta { padding-bottom: calc(46px + env(safe-area-inset-bottom)); }
    }`;
  document.head.appendChild(style);

  // ----- Downloading -----
  function entry(db, id) {
    let e = cache.get(id);
    if (e) { cache.delete(id); cache.set(id, e); return e; }
    const base = db.ref('videos/' + id);
    const read = async (path) => (await base.child(path).once('value')).val();
    e = { parts: [], points: [] };
    e.meta = Promise.all([read('n'), read('mime'), read('dur')]).then(([n, mime, dur]) => {
      if (!n) throw new Error('Video not found');
      return { n, mime: mime || 'video/webm', dur: dur || 0 };
    });
    e.meta.catch(() => cache.delete(id));
    e.chunk = (k) => {
      if (!e.parts[k]) {
        e.parts[k] = read('chunks/' + k).then((c) => {
          if (typeof c !== 'string') throw new Error('Video is incomplete');
          const bin = atob(c), a = new Uint8Array(bin.length);
          for (let j = 0; j < bin.length; j++) a[j] = bin.charCodeAt(j);
          return a;
        });
        e.parts[k].catch(() => { e.parts[k] = null; });
      }
      return e.parts[k];
    };
    cache.set(id, e);
    while (cache.size > 8) cache.delete(cache.keys().next().value);
    return e;
  }
  async function fetchAll(e, count, wanted) {
    const parts = new Array(count);
    let next = 0;
    const worker = async () => {
      while (next < count && wanted()) { const k = next++; parts[k] = await e.chunk(k); }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    return parts;
  }
  // Quietly download the first `seconds` of a video (Infinity = all of it) before it's needed.
  async function preload(db, id, seconds, wanted, limit) {
    const e = entry(db, id), meta = await e.meta;
    let count = limit === undefined ? meta.n : limit;
    if (meta.dur > seconds) count = Math.min(count, Math.ceil(meta.n * seconds / meta.dur) + 1);
    await fetchAll(e, count, wanted);
  }

  // ----- Reading just enough of the file format to start playing from the middle -----
  const ascii = (s) => Array.from(s, (c) => c.charCodeAt(0));
  function find(b, text, from = 0, to = b.length) {
    const t = typeof text === 'string' ? ascii(text) : text;
    for (let i = from; i <= to - t.length; i++) {
      let j = 0;
      while (j < t.length && b[i + j] === t[j]) j++;
      if (j === t.length) return i;
    }
    return -1;
  }
  const uint = (b, at, len) => { let v = 0; for (let i = 0; i < len; i++) v = v * 256 + b[at + i]; return v; };
  const hex = (n) => n.toString(16).padStart(2, '0');

  // WebM is cut into "clusters", each stamped with its time.
  function webmPoints(b, scale) {
    const out = [];
    for (let i = find(b, [0x1F, 0x43, 0xB6, 0x75]); i >= 0; i = find(b, [0x1F, 0x43, 0xB6, 0x75], i + 4)) {
      let p = i + 4, mask = 0x80, len = 1;
      while (len < 8 && !(b[p] & mask)) { mask >>= 1; len++; }
      p += len;
      const size = b[p + 1] & 0x7F;
      if (b[p] !== 0xE7 || size < 1 || size > 8 || p + 2 + size > b.length) continue;
      out.push({ off: i, t: uint(b, p + 2, size) * scale });
    }
    return out;
  }
  // MP4 from phone recorders is cut into "moof" fragments.
  function mp4Points(b, scales) {
    const out = [];
    for (let i = find(b, 'moof', 4); i >= 0; i = find(b, 'moof', i + 4)) {
      const start = i - 4, end = Math.min(b.length, start + uint(b, start, 4));
      if (find(b, 'mfhd', i + 4, i + 12) < 0) continue;
      const tfhd = find(b, 'tfhd', i, end), tfdt = find(b, 'tfdt', i, end);
      if (tfhd < 0 || tfdt < 0 || tfdt + 16 > b.length) continue;
      const scale = scales[uint(b, tfhd + 8, 4)];
      if (scale) out.push({ off: start, t: uint(b, tfdt + 8, b[tfdt + 4] === 1 ? 8 : 4) / scale });
    }
    return out;
  }
  // From the first chunk: the setup bytes, the codec list, and how to find times. null = can't be streamed.
  function readHeader(b, mime) {
    const codecs = [];
    if (mime === 'video/webm') {
      const at = find(b, [0x2A, 0xD7, 0xB1]);
      const scale = (at >= 0 ? uint(b, at + 4, b[at + 3] & 0x7F) : 1000000) / 1e9;
      const first = webmPoints(b, scale)[0];
      if (!first) return null;
      const init = b.subarray(0, first.off);
      [['V_VP9', 'vp9'], ['V_VP8', 'vp8'], ['V_AV1', 'av01.0.04M.08'], ['A_OPUS', 'opus'], ['A_VORBIS', 'vorbis']]
        .forEach(([tag, codec]) => { if (find(init, tag) >= 0) codecs.push(codec); });
      return { init, type: `video/webm; codecs="${codecs.join(',')}"`, points: (data) => webmPoints(data, scale) };
    }
    let pos = 0, moov = null;
    while (pos + 8 <= b.length) {
      const size = uint(b, pos, 4);
      if (size < 8) break;
      if (find(b, 'moov', pos + 4, pos + 8) >= 0) { if (pos + size <= b.length) moov = [pos, pos + size]; break; }
      pos += size;
    }
    if (!moov || find(b, 'mvex', moov[0], moov[1]) < 0) return null; // an ordinary (unfragmented) MP4
    const init = b.subarray(0, moov[1]), scales = {};
    for (let t = find(init, 'trak', moov[0]); t >= 0; t = find(init, 'trak', t + 4)) {
      const tkhd = find(init, 'tkhd', t), mdhd = find(init, 'mdhd', t);
      if (tkhd < 0 || mdhd < 0) return null;
      scales[uint(init, tkhd + (init[tkhd + 4] === 1 ? 24 : 16), 4)] = uint(init, mdhd + (init[mdhd + 4] === 1 ? 24 : 16), 4);
    }
    const avcC = find(init, 'avcC', moov[0]);
    if (avcC >= 0) codecs.push(`${find(init, 'avc3', moov[0]) >= 0 ? 'avc3' : 'avc1'}.${hex(init[avcC + 5])}${hex(init[avcC + 6])}${hex(init[avcC + 7])}`);
    [['vp09', 'vp09.00.10.08'], ['av01', 'av01.0.04M.08'], ['mp4a', 'mp4a.40.2'], ['Opus', 'opus']]
      .forEach(([tag, codec]) => { if (find(init, tag, moov[0]) >= 0) codecs.push(codec); });
    return { init, type: `video/mp4; codecs="${codecs.join(',')}"`, points: (data) => mp4Points(data, scales) };
  }

  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  // ----- One player on one card -----
  // ahead: how many seconds to keep downloaded past the playhead (Infinity = the whole video).
  // limit: how many chunks exist (only for unfinished uploads). delay: wait before downloading video data.
  function create({ db, id, reel, media, muted, ahead = Infinity, limit, delay = 0, onSettled, onError }) {
    const v = document.createElement('video');
    v.loop = true; v.autoplay = true; v.playsInline = true; v.preload = 'auto'; v.muted = muted;
    v.style.visibility = 'hidden';
    media.append(v);

    const ui = document.createElement('div');
    ui.className = 'sv-bar';
    ui.innerHTML = '<div class="sv-time"></div><div class="sv-track"><div></div><i></i><b></b></div>';
    reel.classList.add('has-seek');
    reel.append(ui);
    const timeEl = ui.querySelector('.sv-time'), track = ui.querySelector('.sv-track');
    const loadedEl = track.querySelector('div'), fill = track.querySelector('i'), knob = track.querySelector('b');

    let dead = false, dur = 0, url = null, want = null, drag = null, settled = false;
    let sb = null, ms = null, jump = null, wake = null, whole = false;
    const poke = () => { if (wake) { const w = wake; wake = null; w(); } };
    const sleep = () => new Promise((r) => { wake = r; });
    const length = () => (isFinite(v.duration) && v.duration > 0 ? v.duration : dur);
    const settle = () => { if (!settled && !dead) { settled = true; if (onSettled) onSettled(); } };

    function paint() {
      const d = length();
      if (!d) { timeEl.textContent = ''; return; }
      const t = Math.min(d, drag !== null ? drag : want !== null ? want : v.currentTime);
      const pct = (x) => Math.max(0, Math.min(100, x / d * 100)) + '%';
      timeEl.textContent = `${clock(t)} / ${clock(Math.round(d))}${v.seeking && drag === null ? ' · loading…' : ''}`;
      fill.style.width = knob.style.left = pct(t);
      let html = '';
      for (let i = 0; i < v.buffered.length; i++) {
        html += `<span style="left:${pct(v.buffered.start(i))};width:${pct(v.buffered.end(i) - v.buffered.start(i))}"></span>`;
      }
      loadedEl.innerHTML = html;
    }
    function seek(t) {
      const d = length();
      if (!d) return;
      t = Math.max(0, Math.min(t, d - 0.25));
      if (v.readyState) { want = null; v.currentTime = t; } else { want = t; jump = t; poke(); }
      paint();
    }
    const at = (ev) => {
      const r = track.getBoundingClientRect();
      return Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * length();
    };
    ui.onpointerdown = (ev) => { if (!length()) return; ui.setPointerCapture(ev.pointerId); ui.classList.add('drag'); drag = at(ev); paint(); };
    ui.onpointermove = (ev) => { if (drag !== null) { drag = at(ev); paint(); } };
    ui.onpointerup = () => { if (drag === null) return; const t = drag; drag = null; ui.classList.remove('drag'); seek(t); };
    ui.onpointercancel = () => { drag = null; ui.classList.remove('drag'); paint(); };

    v.addEventListener('loadedmetadata', () => {
      if (v.videoWidth) reel.style.setProperty('--ar', Math.max(0.5625, Math.min(1.35, v.videoWidth / v.videoHeight)).toFixed(4));
      if (want !== null) { v.currentTime = want; want = null; }
    });
    v.addEventListener('loadeddata', () => {
      v.style.visibility = '';
      const msg = media.querySelector('.media-msg');
      if (msg) msg.remove();
    });
    v.addEventListener('seeking', () => { jump = v.currentTime; poke(); paint(); });
    // If the browser dropped data we had already loaded, fetch it again.
    v.addEventListener('waiting', () => { if (wake && rangeAt(v.currentTime) < 0) { jump = v.currentTime; poke(); } });
    ['timeupdate', 'seeked', 'progress', 'durationchange'].forEach((name) => v.addEventListener(name, () => { paint(); if (name === 'timeupdate') poke(); }));

    function rangeAt(t) {
      for (let i = 0; i < v.buffered.length; i++) if (t >= v.buffered.start(i) - 0.25 && t < v.buffered.end(i) + 0.05) return i;
      return -1;
    }
    const append = (data) => new Promise((resolve, reject) => {
      const done = () => { sb.removeEventListener('updateend', done); sb.removeEventListener('error', bad); resolve(); };
      const bad = () => reject(new Error('Could not play this video'));
      sb.addEventListener('updateend', done);
      sb.addEventListener('error', bad);
      try { sb.appendBuffer(data); } catch (err) { reject(err); }
    });
    const play = () => v.play().catch((err) => {
      if (!dead && err.name === 'NotAllowedError') { v.muted = true; v.play().catch(() => {}); }
    });

    async function stream(e, meta, count, head, MS) {
      ms = new MS();
      if (!window.MediaSource) v.disableRemotePlayback = true; // iPhones require this
      url = URL.createObjectURL(ms);
      const opened = new Promise((r) => ms.addEventListener('sourceopen', r, { once: true }));
      v.src = url;
      play();
      await opened;
      if (dead || whole) return;
      sb = ms.addSourceBuffer(head.type);
      ms.duration = meta.dur * count / meta.n;
      await append(head.init);

      // Safety net: if it stops moving although the data ahead is already here, load the whole file instead.
      let last = -1, still = 0;
      const watch = setInterval(() => {
        if (dead || whole) return clearInterval(watch);
        still = !v.paused && !document.hidden && v.currentTime === last ? still + 1 : 0;
        last = v.currentTime;
        if (still >= 4 && run && (run.k >= count || run.head > last + 1.5)) { e.whole = true; wholeFile(e, meta, count).catch(fail); }
      }, 500);

      const points = (k, data) => e.points[k] || (e.points[k] = head.points(data));
      const start = { k: 0, off: head.init.length, t: 0 };
      // The closest cluster at or before time t.
      async function pointBefore(t) {
        if (t <= 0) return start;
        for (let k = Math.min(count - 1, Math.floor(t / meta.dur * meta.n)); k > 0; k--) {
          const before = points(k, await e.chunk(k)).filter((p) => p.t <= t);
          if (before.length) return { k, ...before[before.length - 1] };
        }
        return start;
      }
      let run = null, target = null, margin = MARGIN;
      jump = want !== null ? want : 0;
      while (!dead && !whole) {
        if (jump !== null) {
          const t = jump;
          jump = null;
          const r = rangeAt(t);
          if (run && r >= 0 && r === rangeAt(run.head)) continue; // already downloading from here
          const p = await pointBefore(t - margin);
          if (ms.readyState === 'ended') await append(new Uint8Array(0)); // reopens the stream
          sb.abort(); // forget any half-read cluster before starting somewhere else
          run = { k: p.k, off: p.off, start: p.t, head: p.t };
          target = t;
          continue;
        }
        if (run.k >= count) {
          // An unusual file can lose most of its frames when streamed; download it whole instead.
          let have = 0;
          for (let i = 0; i < v.buffered.length; i++) have += v.buffered.end(i) - v.buffered.start(i);
          if (dur - run.start > 2 && have < (dur - run.start) / 2) throw new Error('This file does not stream well');
          if (ms.readyState === 'open') ms.endOfStream();
          settle();
          await sleep();
          continue;
        }
        const now = want !== null ? want : v.currentTime, r = rangeAt(now);
        if (r >= 0 && v.buffered.end(r) - now >= ahead) { settle(); await sleep(); continue; }
        for (let k = run.k + 1; k < Math.min(count, run.k + (ahead === Infinity ? 4 : 2)); k++) e.chunk(k).catch(() => {});
        const data = await e.chunk(run.k);
        if (dead || whole || jump !== null) continue;
        await append(data.subarray(run.off));
        const found = points(run.k, data);
        if (found.length) run.head = Math.max(run.head, found[found.length - 1].t);
        run.k++;
        run.off = 0;
        const b = v.buffered;
        if (b.length && v.currentTime < b.start(0) && b.start(0) - v.currentTime < 0.5) v.currentTime = b.start(0);
        if (target !== null) {
          if (rangeAt(target) >= 0) { target = null; margin = MARGIN; }
          else if (run.k >= count && b.length && target >= b.end(b.length - 1)) { v.currentTime = Math.max(0, b.end(b.length - 1) - 0.25); target = null; }
          else if ((run.head > target + 1 || run.k >= count) && run.start > 0) { jump = target; margin *= 3; run = null; target = null; } // back up further
        }
        // A recording can have holes (frames missed while it was being prepared). Streaming freezes on them;
        // playing the whole file doesn't. Everything from run.start to run.head has been added by now.
        const added = run.k >= count ? Infinity : run.head;
        for (let i = 0; i + 1 < b.length; i++) {
          if (b.end(i) > run.start + (run.start ? MARGIN : 0) && b.start(i + 1) <= added) throw new Error('The recording has a gap');
        }
        paint();
      }
    }

    // Older browsers, and ordinary MP4 files, have to download the whole video first.
    async function wholeFile(e, meta, count) {
      const stayPaused = v.paused && v.currentTime > 0;
      whole = true;
      poke();
      if (v.currentTime) want = v.currentTime;
      const parts = await fetchAll(e, count, () => !dead);
      if (dead) return;
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(new Blob(parts, { type: meta.mime }));
      v.autoplay = !stayPaused;
      v.src = url;
      if (!stayPaused) play();
      settle();
    }

    (async () => {
      const e = entry(db, id), meta = await e.meta;
      if (dead) return;
      const count = limit === undefined ? meta.n : Math.min(limit, meta.n);
      if (!count) throw new Error('Nothing was uploaded');
      dur = meta.dur * count / meta.n;
      paint(); // the time shows before any video has downloaded
      if (delay && !e.parts[0]) await new Promise((r) => setTimeout(r, delay));
      if (dead) return;
      const MS = window.MediaSource || window.ManagedMediaSource;
      const head = MS && meta.dur ? readHeader(await e.chunk(0), meta.mime) : null;
      if (dead) return;
      if (e.whole || !head || !MS.isTypeSupported(head.type)) return wholeFile(e, meta, count);
      // If streaming fails for any reason, fall back to downloading the whole file.
      const fallback = () => { if (!whole && !dead) { e.whole = true; wholeFile(e, meta, count).catch(fail); } };
      v.addEventListener('error', fallback);
      await stream(e, meta, count, head, MS).catch((err) => { console.warn('Streaming failed, loading the whole video', err); fallback(); });
    })().catch(fail);

    function fail(err) {
      if (dead) return;
      console.warn('Video failed', err);
      ui.remove();
      reel.classList.remove('has-seek');
      if (onError) onError(err);
    }

    return {
      video: v,
      seek,
      destroy() {
        dead = true;
        poke();
        v.pause();
        v.removeAttribute('src');
        v.load();
        if (url) URL.revokeObjectURL(url);
        ui.remove();
        reel.classList.remove('has-seek');
      }
    };
  }

  window.StatikVideo = { create, preload, forget: (id) => cache.delete(id) };
})();
