// ===== Statik viewer (read-only + like / comment / report) =====
// Posting lives in submit.html; approval lives in admin.html. All styling lives in style.css.
const db = firebase.database();
const auth = firebase.auth();

const COOLDOWNS = { comment: 5000, reply: 5000 };
const lastAction = {};
function cooldownLeft(k) {
  const w = (lastAction[k] || 0) + COOLDOWNS[k] - Date.now();
  return w > 0 ? Math.ceil(w / 1000) : 0;
}

// ===== Safe storage =====
// localStorage / sessionStorage can throw (blocked in embeds and strict privacy modes, or full), and one uncaught
// throw used to kill the whole script or leave the feed empty. Everything goes through these helpers; if the
// browser refuses, values simply live in memory for this visit.
function safeStore(area) {
  const mem = new Map();
  const st = () => { try { return window[area]; } catch (e) { return null; } };
  return {
    get(k) { if (mem.has(k)) return mem.get(k); try { const s = st(); return s ? s.getItem(k) : null; } catch (e) { return null; } },
    set(k, v) { try { const s = st(); if (s) { s.setItem(k, v); mem.delete(k); return; } } catch (e) {} mem.set(k, v); },
    remove(k) { mem.delete(k); try { const s = st(); if (s) s.removeItem(k); } catch (e) {} }
  };
}
const ls = safeStore('localStorage'), ss = safeStore('sessionStorage');

// ===== Identity =====
const MY_NAME = (() => {
  let n = ss.get('statik_anon_id');
  if (!n) {
    n = String(Math.floor(Math.random() * 9999) + 1).padStart(4, '0');
    ss.set('statik_anon_id', n);
  }
  return `Anonymous #${n}`;
})();
let MY_UID = null;

// ===== Viewed tracking =====
const VIEWED_KEY = 'statik_viewed_posts';
const RESET_GEN_KEY = 'statik_last_reset_gen';
const getViewedSet = () => { try { return JSON.parse(ls.get(VIEWED_KEY) || '{}'); } catch (e) { return {}; } };
function markViewed(id) {
  const v = getViewedSet();
  if (v[id]) return;
  v[id] = true;
  ls.set(VIEWED_KEY, JSON.stringify(v));
}
db.ref('meta/resetGen').on('value', (s) => {
  const gen = s.val();
  if (gen == null) return;
  if (gen > parseInt(ls.get(RESET_GEN_KEY) || '0', 10)) {
    ls.remove(VIEWED_KEY);
    ls.set(RESET_GEN_KEY, String(gen));
  }
});

// ===== DOM =====
const $ = (id) => document.getElementById(id);
const appEl = $('app'), searchInput = $('search-input'), postStage = $('post-stage'), loadingState = $('loading-state');
const emptyState = $('empty-state'), endPage = $('end-page'), refreshBtn = $('refresh-btn');
const sortGroup = $('sort-group'), skipViewedCheckbox = $('skip-viewed-checkbox');
const sortSelect = { get value() { const c = sortGroup.querySelector('input:checked'); return c ? c.value : 'shuffle'; } };
const filterVideoEl = $('filter-video'), filterImageEl = $('filter-image');
const prevBtn = $('prev-btn'), nextBtn = $('next-btn'), postCounter = $('post-counter');
const resetTimerEl = $('reset-timer'), totalCountEl = $('total-count'), toastEl = $('toast');
const commentsList = $('comments-list'), commentsCount = $('comments-count');
const commentForm = $('comment-form'), commentInput = $('comment-input'), commentCounter = $('comment-counter');
const fullscreenOverlay = $('fullscreen-overlay'), fullscreenImg = $('fullscreen-img');
const filtersBtn = $('filters-btn'), filtersPanel = $('filters-panel'), filtersDot = $('filters-dot');

const icon = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const hueOf = (s) => { let h = 0; for (const c of String(s || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; };
const avatar = (name) => `<span class="avatar" style="--h:${hueOf(name)}">${icon('user')}</span>`;
const setShape = (reel, w, h) => { if (w > 0 && h > 0) reel.style.setProperty('--ar', Math.max(0.5625, Math.min(1.35, w / h)).toFixed(4)); };

emptyState.querySelector('p').textContent = 'No posts yet. Share one with New Post.';

// ===== Filters (one popover holds order, type, and skip viewed) =====
function setFilters(open) {
  filtersPanel.classList.toggle('hidden', !open);
  filtersBtn.setAttribute('aria-expanded', String(open));
}
filtersBtn.addEventListener('click', (e) => { e.stopPropagation(); setFilters(filtersPanel.classList.contains('hidden')); });
document.addEventListener('click', (e) => {
  if (!filtersPanel.classList.contains('hidden') && !filtersPanel.contains(e.target)) setFilters(false);
});
// A small dot on the Filters button shows when anything differs from the defaults.
function markFilters() {
  const changed = sortSelect.value !== 'shuffle' || !filterVideoEl.checked || filterImageEl.checked || skipViewedCheckbox.checked;
  filtersDot.classList.toggle('hidden', !changed);
}

// Video is on by default, Image is off. Both off = show everything (including text-only posts).
const typeOk = (p) => {
  const wv = filterVideoEl.checked, wi = filterImageEl.checked;
  if (!wv && !wi) return true;
  return (wv && !!p.hasVideo) || (wi && !!(p.hasImage || p.imageData));
};
// Auto-fallback: if there are no videos at all, also show images. It waits until posts have loaded
// plus a grace period (re-checked on every update), and never fires once the visitor has touched a filter.
const GRACE_MS = 3000;
let postsLoaded = false, fallbackPending = false, fallbackTimer = null, filtersTouched = false;
const noVideosYet = () => postsLoaded && allPosts.length > 0 && !allPosts.some((p) => p.hasVideo);
function cancelFallback() { clearTimeout(fallbackTimer); fallbackPending = false; }
function checkFallback() {
  clearTimeout(fallbackTimer);
  const armed = !filtersTouched && filterVideoEl.checked && !filterImageEl.checked;
  if (!armed || !noVideosYet()) { fallbackPending = false; return; }
  fallbackPending = true;
  fallbackTimer = setTimeout(() => {
    fallbackPending = false;
    if (filtersTouched || !noVideosYet() || filterImageEl.checked) { renderCurrentPost(); return; }
    filterImageEl.checked = true;
    markFilters();
    showToast('No videos yet, so images are showing too.');
    rebuildVisiblePosts({ resetIndex: true, forceReshuffle: true });
  }, GRACE_MS);
}
const onTypeFilter = () => { filtersTouched = true; cancelFallback(); markFilters(); rebuildVisiblePosts({ resetIndex: true, forceReshuffle: true }); };
filterVideoEl.addEventListener('change', onTypeFilter);
filterImageEl.addEventListener('change', onTypeFilter);

const typeState = document.createElement('div');
typeState.className = 'state hidden';
typeState.innerHTML = `<div class="state-icon">${icon('image')}</div><p></p>`;
emptyState.after(typeState);

// Mute: every visit starts muted, nothing is remembered.
let isMuted = true;
function paintMute() {
  const b = postStage.querySelector('.mute-btn');
  if (!b) return;
  b.innerHTML = icon(isMuted ? 'mute' : 'volume');
  b.title = isMuted ? 'Unmute' : 'Mute';
  b.setAttribute('aria-label', b.title);
  b.setAttribute('aria-pressed', String(isMuted));
}
function setMuted(m, apply = true) {
  isMuted = m;
  paintMute();
  if (apply) { const v = postStage.querySelector('video'); if (v) v.muted = m; }
}

// ===== Comments: a side panel on desktop, a bottom sheet on phones =====
// Hide them once and they stay hidden for the next posts (and the next visit). On phones the sheet starts
// closed for every post, like Instagram.
const COMMENTS_KEY = 'statik_comments_hidden';
const mobileMq = window.matchMedia('(max-width: 800px)');
let commentsHidden = ls.get(COMMENTS_KEY) === '1';
let sheetOpen = false;
const commentsOpen = () => (mobileMq.matches ? sheetOpen : !commentsHidden);
function applyComments() {
  appEl.classList.toggle('comments-hidden', !mobileMq.matches && commentsHidden);
  appEl.classList.toggle('sheet-open', mobileMq.matches && sheetOpen);
  const b = $('post-comment-btn');
  if (b) b.setAttribute('aria-pressed', String(commentsOpen()));
}
function setComments(open) {
  const opening = open && !commentsOpen();
  if (mobileMq.matches) sheetOpen = open;
  else { commentsHidden = !open; ls.set(COMMENTS_KEY, commentsHidden ? '1' : '0'); }
  applyComments();
  if (opening) resortComments(); else if (!open) setSortMenu(false);
}
$('comments-close').addEventListener('click', () => setComments(false));
$('sheet-backdrop').addEventListener('click', () => setComments(false));
if (mobileMq.addEventListener) mobileMq.addEventListener('change', applyComments); else mobileMq.addListener(applyComments);
applyComments();

// Phones: drag the top of the comments sheet down to close it.
(function dragToClose() {
  const panel = $('comments-panel'), backdrop = $('sheet-backdrop');
  let from = null, dy = 0, lastY = 0, lastT = 0, speed = 0;
  const reset = () => { from = null; panel.style.transition = panel.style.transform = backdrop.style.transition = backdrop.style.opacity = ''; };
  panel.addEventListener('pointerdown', (e) => {
    if (!mobileMq.matches || !sheetOpen || !e.isPrimary || e.target.closest('button') || !e.target.closest('.sheet-handle, .comments-header')) return;
    from = lastY = e.clientY; lastT = e.timeStamp; dy = speed = 0;
    panel.setPointerCapture(e.pointerId);
  });
  panel.addEventListener('pointermove', (e) => {
    if (from === null) return;
    speed = (e.clientY - lastY) / Math.max(1, e.timeStamp - lastT); lastY = e.clientY; lastT = e.timeStamp;
    dy = Math.max(0, e.clientY - from);
    panel.style.transition = backdrop.style.transition = 'none';
    panel.style.transform = `translateY(${dy}px)`;
    backdrop.style.opacity = String(1 - dy / panel.offsetHeight);
  });
  panel.addEventListener('pointerup', (e) => {
    if (from === null) return;
    // far enough, or a quick flick
    const shut = dy > Math.min(120, panel.offsetHeight / 4) || (dy > 24 && speed > 0.5 && e.timeStamp - lastT < 100);
    reset();
    if (shut) setComments(false);
  });
  panel.addEventListener('pointercancel', reset);
})();

// Videos live in the database as base64 chunks (videos/<postId>); player.js turns them into a playable video.
let player = null;

// ===== Preloading: fetch the next few posts quietly so they open instantly =====
const PRELOAD_VIDEOS = 2, PRELOAD_IMAGES = 4, PRELOAD_WINDOW = 5; // the shuffle keeps at least this many posts dealt ahead
const imageInflight = new Map();
let preloadToken = 0;
const warmImage = (d) => { if (d) { const im = new Image(); im.src = d; } };
const saveDataOn = () => !!(navigator.connection && navigator.connection.saveData);
// Drop the oldest cached items, but never the current post or the ones about to be shown.
function trimCache(cache, max, onDrop) {
  const keep = new Set(visiblePosts.slice(currentIndex, currentIndex + PRELOAD_WINDOW + 1).map((p) => p.id));
  for (const k of cache.keys()) {
    if (cache.size <= max) break;
    if (keep.has(k)) continue;
    if (onDrop) onDrop(cache.get(k));
    cache.delete(k);
  }
}
// Runs only after the current post has finished loading, one download at a time, and stops if you move on.
async function preloadAhead() {
  const token = preloadToken;
  if (saveDataOn() || bgPosting) return;
  const jobs = [];
  let v = 0, i = 0;
  visiblePosts.slice(currentIndex + 1, currentIndex + 1 + PRELOAD_WINDOW).forEach((p) => {
    if (p.hasVideo) { if (v++ < PRELOAD_VIDEOS) jobs.push(() => StatikVideo.preload(db, p.id, Infinity, () => token === preloadToken && !bgPosting)); }
    else if (p.hasImage || p.imageData) { if (i++ < PRELOAD_IMAGES) jobs.push(() => getImage(p).then(warmImage)); }
  });
  for (const job of jobs) {
    if (token !== preloadToken || bgPosting) return;
    try { await job(); } catch (e) {}
  }
}
// Tap the video to pause, mute button in the corner. The seek bar and time come from player.js.
function showVideo(post, reel) {
  const media = reel.querySelector('.media');
  player = StatikVideo.create({
    db, id: post.id, reel, media, muted: isMuted,
    delay: 400, // flicking quickly past a post doesn't download its video
    onSettled: () => { if (currentId === post.id) preloadAhead(); },
    onError: () => { if (currentId === post.id) media.innerHTML = '<div class="media-msg"><span>Could not load this video.</span></div>'; }
  });
  const v = player.video;
  v.addEventListener('volumechange', () => { if (v.muted !== isMuted) setMuted(v.muted, false); });
  v.addEventListener('play', () => reel.classList.remove('paused'));
  v.addEventListener('pause', () => reel.classList.add('paused'));
  media.onclick = () => (v.paused ? v.play().catch(() => {}) : v.pause());
}
function expandVideo(v) {
  const f = v.requestFullscreen || v.webkitRequestFullscreen || v.webkitEnterFullscreen;
  if (f) { try { f.call(v); } catch (e) {} }
}
// The custom controls hide in fullscreen, so give the video its own while it's there.
document.addEventListener('fullscreenchange', () => {
  const v = postStage.querySelector('video');
  if (v) v.controls = document.fullscreenElement === v;
});

// ===== Background posting: the form keeps working while hidden, a small pill shows progress =====
// Browsers can't split bandwidth 50/50, so instead we pause our own preloading while a post is uploading.
let bgPosting = false, pillEl = null, pillCancel = null;
function showPill(label, frac, done) {
  if (!pillEl) {
    pillEl = document.createElement('div');
    pillEl.className = 'pill';
    pillEl.innerHTML = '<div class="pill-row"><span></span><button type="button">Cancel</button></div><div class="pill-track"><i></i></div>';
    pillEl.querySelector('button').onclick = (e) => { e.stopPropagation(); if (pillCancel) pillCancel(); };
    document.body.appendChild(pillEl);
  }
  clearTimeout(pillEl._t);
  pillEl.classList.toggle('done', !!done);
  pillEl.onclick = done ? hidePill : null;
  pillEl.querySelector('span').textContent = label || 'Posting…';
  pillEl.querySelector('i').style.width = Math.round(Math.max(0, Math.min(1, frac || 0)) * 100) + '%';
  if (done) pillEl._t = setTimeout(hidePill, 12000);
}
function hidePill() { if (pillEl) { clearTimeout(pillEl._t); pillEl.remove(); pillEl = null; } }
window.addEventListener('beforeunload', (e) => { if (bgPosting) { e.preventDefault(); e.returnValue = ''; } });

// A popup drawn by the page itself, because the browser's own don't always show (on some phones, for one).
let closeDialog = null;
function ask(title, text, ok, cancel) {
  if (closeDialog) return Promise.resolve(false);
  return new Promise((resolve) => {
    const box = document.createElement('div');
    box.className = 'dialog';
    box.innerHTML = '<div class="dialog-box" role="alertdialog" aria-modal="true"><h2></h2><p></p><div class="dialog-row"><button type="button" class="ghost-btn"></button><button type="button" class="primary-btn danger"></button></div></div>';
    const [no, yes] = box.querySelectorAll('button');
    box.querySelector('h2').textContent = title;
    box.querySelector('p').textContent = text;
    no.textContent = cancel;
    yes.textContent = ok;
    closeDialog = (answer) => { closeDialog = null; box.remove(); resolve(answer); };
    no.onclick = () => closeDialog(false);
    yes.onclick = () => closeDialog(true);
    box.onclick = (e) => { if (e.target === box) closeDialog(false); };
    document.body.appendChild(box);
    no.focus();
  });
}

const newPostEl = $('new-post-btn');
// New Post opens the submit form in an overlay on this same page: submit.html is fetched
// from GitHub (same trick as the loader) and shown in an iframe, so no new tab or hosting needed.
const SUBMIT_SRC = 'https://raw.githubusercontent.com/Cra-Z-Gaming/VUS/refs/heads/main/Statik/submit.html';
// A weak connection can stall a download without ever failing it, so when one is quiet for a while
// another is started beside it (GitHub and the backup in turn), five at most. The first to arrive wins.
const SUBMIT_BACKUP = SUBMIT_SRC.replace('https://raw.githubusercontent.com/Cra-Z-Gaming/VUS/refs/heads/main/', 'https://cdn.jsdelivr.net/gh/Cra-Z-Gaming/VUS@main/');
const SUBMIT_TRIES = 5;
function fetchForm(onTry, wanted) {
  return new Promise((resolve, reject) => {
    let started = 0, failed = 0, done = false, timer = 0, error = null;
    const finish = (fn, value) => { if (done) return; done = true; clearTimeout(timer); fn(value); };
    const later = (ms) => { clearTimeout(timer); timer = setTimeout(next, ms); };
    const next = () => {
      if (done || !wanted()) return;
      if (started === SUBMIT_TRIES) return finish(reject, error || new Error('no answer'));
      const url = started++ % 2 ? SUBMIT_BACKUP : SUBMIT_SRC;
      onTry(started);
      later(started === SUBMIT_TRIES ? 20000 : 6000);
      fetch(url, { cache: 'no-store' })
        .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
        .then((html) => finish(resolve, html))
        .catch((err) => {
          error = err;
          if (done) return;
          if (++failed === SUBMIT_TRIES) finish(reject, err);
          else if (failed === started) later(1000); // nothing else is still trying, so don't wait long
        });
    };
    next();
  });
}
function openSubmitWindow(e) {
  if (e) e.preventDefault();
  if (bgPosting) { showToast('Still posting your last video, one moment.'); return; }
  if (document.getElementById('submit-overlay')) return;
  const ov = document.createElement('div');
  ov.id = 'submit-overlay';
  ov.className = 'submit-overlay';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'submit-close';
  close.setAttribute('aria-label', 'Close');
  close.innerHTML = icon('x');
  const frame = document.createElement('iframe');
  frame.className = 'submit-frame';
  frame.title = 'New post';
  const wrap = document.createElement('div');
  wrap.className = 'submit-box';
  // Shown until the form is ready (an empty frame is a plain white box).
  const wait = document.createElement('div');
  wait.className = 'submit-frame';
  wait.style.cssText = 'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:20px;text-align:center;color:var(--muted)';
  wait.innerHTML = '<p></p><button type="button" class="primary-btn">Try again</button>';
  const [waitText, again] = wait.children;
  frame.style.display = 'none';
  wrap.append(wait, frame);
  ov.append(wrap, close);
  document.body.appendChild(ov);
  let formBusy = false, formReady = false, dropped = null, hintTimer = 0;
  // Drag and drop: a file can be let go anywhere on the screen. The form handles drops on itself,
  // and tells us a drag is over it; drops everywhere else are caught here and passed to it.
  const hint = document.createElement('div');
  hint.textContent = 'Drop your file to attach it';
  hint.style.cssText = 'position:fixed;inset:10px;z-index:200;display:none;align-items:center;justify-content:center;text-align:center;padding:20px;border:3px dashed #fff;border-radius:18px;background:rgba(0,0,0,.88);color:#fff;font-size:20px;font-weight:700;pointer-events:none';
  ov.append(hint);
  const showHint = (on) => {
    clearTimeout(hintTimer);
    hint.style.display = on && !bgPosting ? 'flex' : 'none';
    if (on) hintTimer = setTimeout(() => showHint(false), 500); // dragover keeps coming while the file is still there
  };
  const passFiles = () => { if (formReady && dropped) { frame.contentWindow.postMessage({ type: 'statik-file', files: dropped }, '*'); dropped = null; } };
  const onDrag = (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault(); // otherwise the browser opens the file and leaves the page
    if (e.type === 'dragover') { e.dataTransfer.dropEffect = bgPosting || closeDialog ? 'none' : 'copy'; if (!closeDialog) showHint(true); return; }
    showHint(false);
    if (bgPosting || closeDialog) return;
    dropped = Array.from(e.dataTransfer.files); // kept until the form has loaded
    passFiles();
  };
  document.addEventListener('dragover', onDrag);
  document.addEventListener('drop', onDrag);
  const forceShut = () => {
    window.removeEventListener('message', onMsg);
    document.removeEventListener('dragover', onDrag); document.removeEventListener('drop', onDrag);
    clearTimeout(hintTimer); hidePill(); bgPosting = false; ov.remove();
  };
  const shut = async () => {
    if (formBusy && !bgPosting && !(await ask('Close without posting?', 'Your video has not been posted yet. Closing will lose it.', 'Close', 'Keep editing'))) return;
    forceShut();
  };
  const onMsg = (ev) => {
    const d = ev.data;
    if (ev.source !== frame.contentWindow || !d || typeof d !== 'object') return;
    if (d.type === 'statik-busy') formBusy = !!d.busy;
    else if (d.type === 'statik-ready') { formReady = true; show(); passFiles(); } // usable now, even if a font is still on its way
    else if (d.type === 'statik-drag') showHint(!!d.on);
    else if (d.type === 'statik-background') {
      bgPosting = true; ov.id = 'submit-overlay-bg'; ov.classList.add('bg');
      close.style.display = 'none';
      pillCancel = () => { try { frame.contentWindow.postMessage({ type: 'statik-cancel' }, '*'); } catch (e) {} setTimeout(() => { forceShut(); showToast('Posting cancelled.'); }, 700); };
      showPill('Posting your video…', 0);
    } else if (d.type === 'statik-progress' && bgPosting) showPill(d.label, d.frac);
    else if (d.type === 'statik-done') { forceShut(); showPill('Submitted! Your post is waiting for admin review. This can take up to 3 days, no need to do anything else. (tap to close)', 1, true); }
    else if (d.type === 'statik-error') {
      bgPosting = false; hidePill(); ov.id = 'submit-overlay'; ov.classList.remove('bg'); close.style.display = '';
      showToast(d.message || 'Posting failed. Your video is still in the form, try again.');
    }
  };
  window.addEventListener('message', onMsg);
  close.onclick = shut;
  ov.addEventListener('click', (ev) => { if (ev.target === ov) shut(); });
  const show = () => { wait.remove(); frame.style.display = ''; };
  const load = () => {
    again.style.display = 'none';
    fetchForm((n) => { waitText.textContent = n === 1 ? 'Loading the form…' : `Still loading, try ${n} of ${SUBMIT_TRIES}…`; }, () => ov.isConnected)
      .then((html) => { frame.onload = show; frame.srcdoc = html; setTimeout(show, 8000); })
      .catch((err) => { waitText.textContent = `Could not load the post form (${err.message}).`; again.style.display = ''; });
  };
  again.onclick = load;
  load();
}
newPostEl.addEventListener('click', openSubmitWindow);

// "Review" opens the admin page in a new tab. Anyone can click it, but only
// Google accounts listed under /admins in the database can do anything there.
const ADMIN_URL = 'https://cra-z-gaming.github.io/VUS/Statik/admin.html'; // swap for your Vercel link if you prefer
$('review-btn').href = ADMIN_URL;
document.querySelectorAll('.review-link').forEach((a) => { a.href = ADMIN_URL; });
// On a computer it hides in the bottom-left corner and fades in as the mouse gets near.
document.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  const b = $('review-btn'), r = b.getBoundingClientRect();
  const far = Math.hypot(Math.max(r.left - e.clientX, 0, e.clientX - r.right), Math.max(r.top - e.clientY, 0, e.clientY - r.bottom));
  b.style.opacity = far < 180 ? String(1 - 0.9 * far / 180) : '';
}, { passive: true });
document.documentElement.addEventListener('pointerleave', () => { $('review-btn').style.opacity = ''; });

// ===== State =====
let allPosts = [], visiblePosts = [], currentIndex = 0, currentId = null;
let shuffleOrder = []; // the shuffle "deck": posts you have already passed (so Previous works), then the ones coming up
let listeners = [];
let cData = { comments: {}, replies: {}, clikes: {}, likes: {} };
const imageCache = new Map();

// ===== Helpers =====
function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function timeAgo(ms) {
  const s = Math.floor((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toastEl.classList.add('hidden'), 2500);
}
function shuffleArray(a) {
  const c = a.slice();
  for (let i = c.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [c[i], c[j]] = [c[j], c[i]]; }
  return c;
}

// ===== Auth (silent anonymous — no user-facing sign-in) =====
let started = false;
auth.onAuthStateChanged((u) => {
  if (!u) {
    auth.signInAnonymously().catch((e) => {
      console.error(e);
      loadingState.querySelector('p').textContent = 'Could not connect.';
    });
    return;
  }
  const changed = MY_UID && MY_UID !== u.uid;
  MY_UID = u.uid;
  if (!started) { started = true; startPosts(); } else if (changed) { renderedKey = ''; renderCurrentPost(); }
});

// ===== Posts (metadata only; images load one at a time) =====
function startPosts() {
  db.ref('posts').orderByChild('createdAt').on('value', (snap) => {
    const val = snap.val() || {};
    allPosts = Object.keys(val).map(id => ({ id, ...val[id] })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    loadingState.classList.add('hidden');
    totalCountEl.textContent = allPosts.length === 1 ? '1 post' : `${allPosts.length} posts`;
    postsLoaded = true;
    checkFallback();
    rebuildVisiblePosts();
  }, (err) => {
    console.error(err);
    loadingState.classList.add('hidden');
    emptyState.classList.remove('hidden');
    emptyState.querySelector('p').textContent = 'Could not load posts.';
  });
}

// Search text + the Videos/Images switches. These don't depend on what you've watched.
// A search looks through every title and description, whatever the Videos/Images and Skip viewed settings say.
function passesStatic(p, q) {
  return q ? `${p.title || ''}\n${p.description || ''}`.toLowerCase().includes(q) : typeOk(p);
}
const skippingViewed = () => skipViewedCheckbox.checked && !searchInput.value.trim();

// Shuffle keeps one running "deck": the posts you've already passed (so Previous always works) followed by the
// ones coming up. It's only rebuilt when you ask for it (Refresh, sort, the Videos/Images switches), never behind your back.
function buildShuffle(base, resetIndex, forceReshuffle, q, skip) {
  const byId = {};
  allPosts.forEach((p) => { byId[p.id] = p; });
  const at = shuffleOrder[currentIndex] === currentId ? currentIndex : -1; // where you are in the deck right now
  if (forceReshuffle || shuffleOrder.length === 0) {
    shuffleOrder = shuffleArray(base.map((p) => p.id));
    const i = shuffleOrder.indexOf(currentId);
    if (!resetIndex && i > 0) { shuffleOrder.splice(i, 1); shuffleOrder.unshift(currentId); }
    return { list: shuffleOrder.map((id) => byId[id]), at: -1 };
  }
  const staticOk = new Set(allPosts.filter((p) => passesStatic(p, q)).map((p) => p.id));
  const baseOk = new Set(base.map((p) => p.id));
  const from = resetIndex && at > 0 ? at : 0; // a fresh start (search, Skip viewed) begins at the post you're on
  const deck = [], upcoming = new Set();
  let newAt = -1;
  shuffleOrder.forEach((id, i) => {
    if (i < from) return;
    // Posts you've already passed stay (so Previous works even under Skip viewed); the ones coming up follow the filters.
    const passed = at >= 0 && i <= at;
    const keep = passed ? staticOk.has(id)
      : baseOk.has(id) && !(skip && ((at >= 0 && id === currentId) || upcoming.has(id)));
    if (keep) {
      if (!passed) upcoming.add(id);
      if (deck[deck.length - 1] !== id) deck.push(id); // filtering must not leave the same post twice in a row
    }
    if (i === at) newAt = keep ? deck.length - 1 : deck.length;
  });
  const known = new Set(deck);
  base.forEach((p) => { // new posts slot in at a random spot after the one you're on
    if (known.has(p.id)) return;
    deck.splice(newAt + 1 + Math.floor(Math.random() * (deck.length - newAt)), 0, p.id);
  });
  shuffleOrder = deck;
  return { list: deck.map((id) => byId[id]), at: newAt };
}

// Shuffle never runs dry: when the deck is nearly used up, another shuffled pass is dealt behind it.
// (Not under Skip viewed: there the deck already holds every unwatched post, so when it's done, it's done.)
function topUpShuffle() {
  if (sortSelect.value !== 'shuffle' || skippingViewed() || !visiblePosts.length) return;
  const q = searchInput.value.trim().toLowerCase();
  const pool = allPosts.filter((p) => passesStatic(p, q));
  if (pool.length < 2) return; // a single post would just repeat forever
  const byId = {};
  pool.forEach((p) => { byId[p.id] = p; });
  let guard = PRELOAD_WINDOW + 2;
  while (visiblePosts.length - 1 - currentIndex < PRELOAD_WINDOW && guard-- > 0) {
    const fresh = shuffleArray(pool.map((p) => p.id));
    if (fresh[0] === shuffleOrder[shuffleOrder.length - 1]) fresh.push(fresh.shift()); // no instant repeat
    shuffleOrder = shuffleOrder.concat(fresh);
    visiblePosts = visiblePosts.concat(fresh.map((id) => byId[id]));
  }
}

function rebuildVisiblePosts({ resetIndex = false, forceReshuffle = false } = {}) {
  const q = searchInput.value.trim().toLowerCase();
  const viewed = getViewedSet();
  const skip = skippingViewed();
  // The post you're looking at is never filtered out from under you.
  let base = allPosts.filter(p => passesStatic(p, q) && (!skip || !viewed[p.id] || (!forceReshuffle && p.id === currentId)));

  const mode = sortSelect.value;
  let keepAt = -1;
  if (mode === 'newest') base.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  else if (mode === 'oldest') base.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  else {
    const r = buildShuffle(base, resetIndex, forceReshuffle, q, skip);
    base = r.list;
    keepAt = r.at;
  }
  visiblePosts = base;

  if (resetIndex) currentIndex = 0;
  else if (keepAt >= 0) currentIndex = Math.max(0, Math.min(keepAt, visiblePosts.length - 1));
  else {
    const i = visiblePosts.findIndex(p => p.id === currentId);
    currentIndex = i >= 0 ? i : Math.min(currentIndex, Math.max(visiblePosts.length - 1, 0));
  }
  currentId = visiblePosts[currentIndex] ? visiblePosts[currentIndex].id : null;
  topUpShuffle();
  renderCurrentPost();
}

let searchTimer = null; // wait for a pause in typing before jumping to a result
searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => rebuildVisiblePosts({ resetIndex: true }), 300);
});
sortGroup.addEventListener('change', () => { markFilters(); rebuildVisiblePosts({ resetIndex: true, forceReshuffle: true }); });
skipViewedCheckbox.addEventListener('change', () => { markFilters(); rebuildVisiblePosts({ resetIndex: true }); });
function doRefresh() {
  refreshBtn.classList.add('spinning');
  setTimeout(() => refreshBtn.classList.remove('spinning'), 600);
  rebuildVisiblePosts({ resetIndex: true, forceReshuffle: true });
}
refreshBtn.addEventListener('click', doRefresh);
$('end-page-refresh-btn').addEventListener('click', doRefresh);

// Phones: search lives behind the magnifier and takes over the top bar while it's open.
function closeSearch() {
  appEl.classList.remove('searching');
  if (searchInput.value) { searchInput.value = ''; rebuildVisiblePosts({ resetIndex: true }); }
}
$('search-open').addEventListener('click', () => { appEl.classList.add('searching'); searchInput.focus(); });
$('search-close').addEventListener('click', closeSearch);
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') searchInput.blur();
  if (e.key === 'Escape') { if (mobileMq.matches) closeSearch(); else if (searchInput.value) { searchInput.value = ''; rebuildVisiblePosts({ resetIndex: true }); } searchInput.blur(); }
});

// ===== Reset timer =====
let nextResetTime = null;
db.ref('meta/nextReset').on('value', (s) => { nextResetTime = s.val(); updateResetTimer(); });
function updateResetTimer() {
  if (!nextResetTime) { resetTimerEl.textContent = ''; return; }
  const rem = nextResetTime - Date.now();
  if (rem <= 0) { resetTimerEl.textContent = 'Reset due'; resetTimerEl.classList.add('due'); return; }
  resetTimerEl.classList.remove('due');
  const th = Math.floor(rem / 3600000);
  resetTimerEl.textContent = `Next reset: ${Math.floor(th / 24)}d ${th % 24}h`;
}
setInterval(updateResetTimer, 60000);

// ===== Navigation =====
let navLock = false;
function goTo(index) {
  if (index < 0 || index >= visiblePosts.length) return;
  currentIndex = index;
  currentId = visiblePosts[index].id;
  if (sheetOpen) { sheetOpen = false; applyComments(); } // phones: the sheet closes when you move on
  topUpShuffle(); // shuffle: keep a few posts dealt ahead. Nothing ever reshuffles under you.
  renderCurrentPost();
}
prevBtn.addEventListener('click', () => goTo(currentIndex - 1));
nextBtn.addEventListener('click', () => goTo(currentIndex + 1));
document.addEventListener('keydown', (e) => {
  if (closeDialog) { if (e.key === 'Escape') closeDialog(false); return; }
  if (!fullscreenOverlay.classList.contains('hidden')) { if (e.key === 'Escape') closeFullscreen(); return; }
  if (e.key === 'Escape') {
    if (!sortMenu.classList.contains('hidden')) setSortMenu(false);
    else if (!filtersPanel.classList.contains('hidden')) setFilters(false);
    else if (mobileMq.matches && sheetOpen) setComments(false);
    return;
  }
  const tag = document.activeElement.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (e.key === 'ArrowUp') { e.preventDefault(); goTo(currentIndex - 1); }
  if (e.key === 'ArrowDown') { e.preventDefault(); goTo(currentIndex + 1); }
  if (e.key === ' ' && tag !== 'BUTTON' && tag !== 'A') {
    const v = postStage.querySelector('video');
    if (v) { e.preventDefault(); if (v.paused) v.play().catch(() => {}); else v.pause(); }
  }
});
$('stage-col').addEventListener('wheel', (e) => {
  if (e.ctrlKey) return; // browser zoom
  const d = e.target.closest && e.target.closest('.desc.open, .reel.text .desc');
  if (d && d.scrollHeight > d.clientHeight) return; // long description scrolls instead of navigating
  e.preventDefault();
  if (navLock || Math.abs(e.deltaY) < 20) return;
  navLock = true;
  setTimeout(() => { navLock = false; }, 400);
  goTo(currentIndex + (e.deltaY > 0 ? 1 : -1));
}, { passive: false });

// Swipe up or down to move between posts.
let touchY = null;
postStage.addEventListener('touchstart', (e) => { touchY = e.target.closest('.desc.open, .reel.text .desc, .sv-bar') ? null : e.touches[0].clientY; }, { passive: true });
postStage.addEventListener('touchend', (e) => {
  if (touchY == null) return;
  const d = touchY - e.changedTouches[0].clientY;
  touchY = null;
  if (Math.abs(d) > 60) goTo(currentIndex + (d > 0 ? 1 : -1));
}, { passive: true });

// ===== Render post =====
function getImage(post) {
  if (post.imageData) return Promise.resolve(post.imageData); // old-style posts keep the image inline
  const id = post.id;
  if (imageCache.has(id)) return Promise.resolve(imageCache.get(id));
  if (imageInflight.has(id)) return imageInflight.get(id);
  const pr = db.ref(`images/${id}`).once('value').then((s) => {
    imageCache.set(id, s.val());
    trimCache(imageCache, 12); // keep memory bounded
    return s.val();
  }).catch((err) => { console.warn('Could not load image for', id, err); return null; });
  imageInflight.set(id, pr);
  const done = () => imageInflight.delete(id);
  pr.then(done, done);
  return pr;
}

function updateNav() {
  // Shuffle is an endless deck, so it shows how far you've come; the sorted views show position / total.
  postCounter.textContent = sortSelect.value === 'shuffle' ? `#${currentIndex + 1}` : `${currentIndex + 1} / ${visiblePosts.length}`;
  prevBtn.disabled = currentIndex === 0;
  nextBtn.disabled = currentIndex === visiblePosts.length - 1;
}

let renderedKey = '', viewTimer = null;
function renderCurrentPost() {
  // If the post on screen hasn't changed (another one was approved, say), leave it alone so its video keeps playing.
  const shown = visiblePosts[currentIndex];
  const key = shown ? JSON.stringify([shown.id, shown.title, shown.description, shown.authorName, !!shown.hasVideo, !!shown.hasImage]) : '';
  if (key && key === renderedKey && postStage.querySelector('.post-card')) { updateNav(); return; }
  renderedKey = key;
  clearTimeout(viewTimer);
  detachLive();
  if (player) { player.destroy(); player = null; }
  preloadToken++;
  const old = postStage.querySelector('.post-card');
  if (old) old.remove();
  endPage.classList.add('hidden');
  emptyState.classList.add('hidden');
  typeState.classList.add('hidden');
  if (postsLoaded && !fallbackPending) loadingState.classList.add('hidden');

  if (visiblePosts.length === 0) {
    const q = searchInput.value.trim();
    const typeBlocked = !q && allPosts.length > 0 && !allPosts.some(typeOk);
    if (q) typeState.querySelector('p').textContent = `No posts match "${q}".`;
    if (typeBlocked) {
      const wv = filterVideoEl.checked, wi = filterImageEl.checked;
      typeState.querySelector('p').textContent = wv && !wi ? 'No video posts yet. Turn on Images in Filters to see pictures.'
        : wi && !wv ? 'No image posts yet. Turn on Videos in Filters to see videos.'
        : 'No video or image posts yet. Turn both off in Filters to see text posts.';
    }
    if (typeBlocked && fallbackPending) {
      loadingState.querySelector('p').textContent = 'Looking for videos…';
      loadingState.classList.remove('hidden');
    } else {
      (allPosts.length === 0 ? emptyState : typeBlocked || q ? typeState : endPage).classList.remove('hidden');
    }
    postCounter.textContent = '';
    prevBtn.disabled = nextBtn.disabled = true;
    commentsList.innerHTML = '';
    commentsCount.textContent = '';
    return;
  }

  const post = visiblePosts[currentIndex];
  const hasImg = !!(post.hasImage || post.imageData);
  const hasVid = !!post.hasVideo;
  const hasMedia = hasImg || hasVid;
  // While searching, a post only counts as viewed once you've stayed on it for a moment.
  if (searchInput.value.trim()) viewTimer = setTimeout(() => markViewed(post.id), 1500);
  else markViewed(post.id);
  updateNav();

  const card = document.createElement('div');
  card.className = 'post-card';
  card.innerHTML = `
    <div class="reel${hasMedia ? '' : ' text'}" style="--h:${hueOf(post.id)}${hasMedia ? '' : ';--ar:0.8'}">
      ${hasMedia ? `<div class="media${hasVid ? '' : ' zoom'}"><div class="media-msg"><div class="loading-spinner"></div><span>Loading…</span></div></div>
      <div class="tools">
        ${hasVid ? '<button class="tool mute-btn" type="button"></button>' : ''}
        <button class="tool expand-btn" type="button" aria-label="Fullscreen" title="Fullscreen">${icon('expand')}</button>
      </div>` : ''}
      ${hasVid ? `<div class="bigplay"><span><svg class="ic fill" aria-hidden="true"><use href="#i-play"/></svg></span></div>` : ''}
      <div class="meta">
        <div class="byline">${avatar(post.authorName)}<b>${escapeHtml(post.authorName || 'Anonymous')}</b>${post.createdAt ? `<span class="when">${escapeHtml(timeAgo(post.createdAt))}</span>` : ''}</div>
        <div class="title">${escapeHtml(post.title)}</div>
        <div class="desc">${escapeHtml(post.description)}</div>
        <button class="more hidden" type="button">more</button>
      </div>
    </div>
    <div class="rail">
      <button class="rail-btn" id="post-like-btn" type="button" aria-label="Like" aria-pressed="false">${icon('heart')}<span id="post-like-count">0</span></button>
      <button class="rail-btn" id="post-comment-btn" type="button" aria-label="Comments" title="Comments">${icon('comment')}<span id="post-comment-count">0</span></button>
      <button class="rail-btn" id="post-report-btn" type="button" aria-label="Report" title="Report">${icon('flag')}</button>
    </div>`;
  postStage.appendChild(card);

  const reel = card.querySelector('.reel'), expandBtn = card.querySelector('.expand-btn');
  const desc = card.querySelector('.desc'), more = card.querySelector('.more');
  const fitMore = () => more.classList.toggle('hidden', !desc.classList.contains('open') && desc.scrollHeight <= desc.clientHeight + 1);
  more.addEventListener('click', () => { more.textContent = desc.classList.toggle('open') ? 'less' : 'more'; fitMore(); });
  if (window.ResizeObserver) new ResizeObserver(fitMore).observe(desc); else fitMore();

  card.querySelector('#post-comment-btn').addEventListener('click', () => setComments(!commentsOpen()));
  applyComments();

  if (hasVid) {
    card.querySelector('.mute-btn').addEventListener('click', () => setMuted(!isMuted));
    paintMute();
    expandBtn.addEventListener('click', () => { const v = reel.querySelector('video'); if (v) expandVideo(v); });
    showVideo(post, reel);
  }
  if (hasImg && !hasVid) {
    const media = reel.querySelector('.media');
    getImage(post).then((data) => {
      if (currentId !== post.id || !card.isConnected) return;
      if (!data) { media.remove(); expandBtn.remove(); reel.classList.add('text'); reel.style.setProperty('--ar', '0.8'); preloadAhead(); return; }
      // Built via DOM properties (never innerHTML) so image data can't inject markup.
      const bg = new Image(), fg = new Image();
      bg.className = 'bg'; fg.className = 'fg'; bg.alt = fg.alt = '';
      fg.onload = () => setShape(reel, fg.naturalWidth, fg.naturalHeight);
      bg.src = fg.src = data;
      media.textContent = '';
      media.append(bg, fg);
      media.onclick = expandBtn.onclick = () => openFullscreen(data);
      preloadAhead();
    });
  }

  card.querySelector('#post-like-btn').addEventListener('click', () => {
    const ref = db.ref(`likes/${post.id}/${MY_UID}`);
    (cData.likes[MY_UID] ? ref.remove() : ref.set(true)).catch(() => showToast('Could not like.'));
  });

  const reportBtn = card.querySelector('#post-report-btn');
  const markReported = () => { reportBtn.disabled = true; reportBtn.classList.add('reported'); reportBtn.title = 'Reported'; reportBtn.setAttribute('aria-label', 'Reported'); };
  db.ref(`reports/${post.id}/${MY_UID}`).once('value').then(s => { if (s.val() && currentId === post.id) markReported(); }).catch(() => {});
  reportBtn.addEventListener('click', () => {
    db.ref(`reports/${post.id}/${MY_UID}`).set(true)
      .then(() => { markReported(); showToast('Reported. Thanks for flagging it.'); })
      .catch(() => showToast('Could not report.'));
  });

  attachLive(post.id);
  if (!hasImg && !hasVid) preloadAhead();
}

// ===== Live per-post data: likes, comments, replies, comment likes =====
function detachLive() {
  listeners.forEach(([ref, h]) => ref.off('value', h));
  listeners = [];
}
function attachLive(postId) {
  cData = { comments: {}, replies: {}, clikes: {}, likes: {} };
  commentOrder = null; got.clear(); setSortMenu(false); commentsList.scrollTop = 0;
  const on = (path, key) => {
    const ref = db.ref(path);
    const h = ref.on('value', (s) => {
      cData[key] = s.val() || {};
      got.add(key);
      if (key === 'likes') updateLikeUI(); else renderComments();
    }, () => {});
    listeners.push([ref, h]);
  };
  on(`likes/${postId}`, 'likes');
  on(`comments/${postId}`, 'comments');
  on(`replies/${postId}`, 'replies');
  on(`commentLikes/${postId}`, 'clikes');
  replyTo = null;
  commentsList.innerHTML = '';
  commentsCount.textContent = '';
}
function updateLikeUI() {
  const btn = $('post-like-btn');
  if (!btn) return;
  const liked = !!cData.likes[MY_UID];
  btn.classList.toggle('liked', liked);
  btn.innerHTML = `${icon('heart')}<span id="post-like-count">${Object.keys(cData.likes).length}</span>`;
  btn.setAttribute('aria-pressed', String(liked));
}

let replyTo = null; // id of the comment whose reply box is open

// ===== Comment order =====
// "Most liked" (the default) puts liked comments first and the newest first among equals. Replies stay in
// the order they were written. The choice lasts for this visit, for every post.
const SORT_KEY = 'statik_comment_sort';
const SORTS = [['top', 'Most liked'], ['new', 'Newest'], ['old', 'Oldest']];
let commentSort = 'top';
try { const s = sessionStorage.getItem(SORT_KEY); if (SORTS.some(([k]) => k === s)) commentSort = s; } catch (e) {}
// The order is held still while you read, so liking a comment doesn't move it from under your finger.
// It is worked out again when you change posts, reopen the comments or change the sorting.
let commentOrder = null;
const got = new Set(); // which parts of the current post's data have arrived

function orderComments(list) {
  const likes = (c) => Object.keys(cData.clikes[c.id] || {}).length;
  const newest = (a, b) => (b.createdAt || 0) - (a.createdAt || 0);
  const by = commentSort === 'old' ? (a, b) => newest(b, a) : commentSort === 'new' ? newest : (a, b) => likes(b) - likes(a) || newest(a, b);
  if (!commentOrder) {
    const sorted = list.sort(by);
    if (got.has('comments') && got.has('clikes')) commentOrder = sorted.map((c) => c.id);
    return sorted;
  }
  // comments that arrive while you're reading show up at the newest end
  const fresh = list.filter((c) => !commentOrder.includes(c.id)).sort(commentSort === 'old' ? by : newest).map((c) => c.id);
  commentOrder = commentSort === 'old' ? commentOrder.concat(fresh) : fresh.concat(commentOrder);
  const byId = new Map(list.map((c) => [c.id, c]));
  return commentOrder.map((id) => byId.get(id)).filter(Boolean);
}
function resortComments() {
  commentOrder = null;
  if (got.has('comments')) renderComments();
  commentsList.scrollTop = 0;
}

const sortBtn = document.createElement('button');
sortBtn.type = 'button';
sortBtn.className = 'icon-btn';
sortBtn.setAttribute('aria-haspopup', 'menu');
sortBtn.innerHTML = '<svg class="ic" aria-hidden="true"><path d="M7 4v16M3.5 16.5L7 20l3.5-3.5M17 20V4M13.5 7.5L17 4l3.5 3.5"/></svg>';
const sortMenu = document.createElement('div');
sortMenu.className = 'sort-menu hidden';
sortMenu.setAttribute('role', 'menu');
sortMenu.innerHTML = SORTS.map(([k, name]) => `<button type="button" role="menuitemradio" data-sort="${k}">${name}</button>`).join('');
$('comments-close').before(sortBtn);
$('comments-panel').append(sortMenu);
function paintSort() {
  sortBtn.title = 'Sort comments: ' + SORTS.find(([k]) => k === commentSort)[1];
  sortBtn.setAttribute('aria-label', sortBtn.title);
  sortMenu.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.sort === commentSort)));
}
function setSortMenu(open) {
  sortMenu.classList.toggle('hidden', !open);
  sortBtn.setAttribute('aria-expanded', String(open));
}
paintSort();
setSortMenu(false);
sortBtn.addEventListener('click', () => setSortMenu(sortMenu.classList.contains('hidden')));
sortMenu.addEventListener('click', (e) => {
  const b = e.target.closest('[data-sort]');
  if (!b) return;
  commentSort = b.dataset.sort;
  try { sessionStorage.setItem(SORT_KEY, commentSort); } catch (err) {}
  paintSort(); setSortMenu(false); resortComments();
});
document.addEventListener('click', (e) => {
  if (!sortMenu.classList.contains('hidden') && !sortMenu.contains(e.target) && !sortBtn.contains(e.target)) setSortMenu(false);
});

function itemHtml(x, id, isTop) {
  const likes = cData.clikes[id] || {};
  const liked = !!likes[MY_UID];
  const sid = escapeHtml(id), n = Object.keys(likes).length;
  return `${avatar(x.authorName)}
    <div class="c-body">
      <div class="c-line"><span class="c-author">${escapeHtml(x.authorName)}</span><span class="c-text">${escapeHtml(x.text)}</span></div>
      <div class="c-meta"><span>${x.createdAt ? timeAgo(x.createdAt) : 'now'}</span>${isTop ? `<button type="button" data-reply="${sid}">Reply</button>` : ''}</div>
    </div>
    <button type="button" class="c-like${liked ? ' liked' : ''}" data-like="${sid}" aria-label="Like comment" aria-pressed="${liked}">${icon('heart')}${n ? `<span>${n}</span>` : ''}</button>`;
}

function renderComments() {
  // Keep an in-progress reply (text + focus) across live re-renders.
  const old = commentsList.querySelector('.reply-form input');
  const draft = old && old.form.dataset.cid === replyTo ? { v: old.value, focus: document.activeElement === old } : null;

  const list = orderComments(Object.entries(cData.comments).map(([id, c]) => ({ id, ...c })));
  commentsCount.textContent = list.length || '';
  const badge = $('post-comment-count');
  if (badge) badge.textContent = list.length;
  if (!list.length) { commentsList.innerHTML = '<div class="no-comments"><b>No comments yet</b>Start the conversation.</div>'; return; }
  commentsList.innerHTML = list.map((c) => {
    const reps = Object.entries(cData.replies[c.id] || {}).map(([id, r]) => ({ id, ...r })).sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));
    const form = replyTo === c.id
      ? `<form class="reply-form" data-cid="${escapeHtml(c.id)}"><input type="text" placeholder="Reply as ${MY_NAME}…" maxlength="500" required><button type="submit">Send</button></form>` : '';
    return `<div class="thread"><div class="comment">${itemHtml(c, c.id, true)}</div>
      ${reps.length ? `<div class="replies">${reps.map(r => `<div class="comment">${itemHtml(r, r.id, false)}</div>`).join('')}</div>` : ''}${form}</div>`;
  }).join('');

  const inp = commentsList.querySelector('.reply-form input');
  if (inp && draft) { inp.value = draft.v; if (draft.focus) { inp.focus(); inp.setSelectionRange(draft.v.length, draft.v.length); } }
}

commentsList.addEventListener('click', (e) => {
  const like = e.target.closest('[data-like]');
  if (like) {
    const tid = like.dataset.like;
    const ref = db.ref(`commentLikes/${currentId}/${tid}/${MY_UID}`);
    ((cData.clikes[tid] || {})[MY_UID] ? ref.remove() : ref.set(true)).catch(() => showToast('Could not like.'));
    return;
  }
  const reply = e.target.closest('[data-reply]');
  if (reply) {
    replyTo = replyTo === reply.dataset.reply ? null : reply.dataset.reply;
    renderComments();
    const inp = commentsList.querySelector('.reply-form input');
    if (inp) inp.focus();
  }
});

commentsList.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target, text = form.querySelector('input').value.trim();
  if (!text) return;
  const wait = cooldownLeft('reply');
  if (wait) { showToast(`Please wait ${wait}s before replying again.`); return; }
  try {
    await db.ref(`replies/${currentId}/${form.dataset.cid}`).push({
      authorName: MY_NAME, text, uid: MY_UID, createdAt: firebase.database.ServerValue.TIMESTAMP
    });
    lastAction.reply = Date.now();
    replyTo = null;
    renderComments();
  } catch (err) { showToast('Could not reply.'); }
});

function resetCommentBox() {
  commentInput.value = '';
  commentCounter.textContent = '0/500';
  commentCounter.classList.add('hidden');
  commentForm.classList.remove('has-text');
}
commentForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = commentInput.value.trim();
  if (!text || !currentId) return;
  const wait = cooldownLeft('comment');
  if (wait) { showToast(`Please wait ${wait}s before commenting again.`); return; }
  try {
    await db.ref(`comments/${currentId}`).push({
      authorName: MY_NAME, text, uid: MY_UID, createdAt: firebase.database.ServerValue.TIMESTAMP
    });
    lastAction.comment = Date.now();
    resetCommentBox();
    commentsList.scrollTop = commentSort === 'old' ? commentsList.scrollHeight : 0; // show what you just wrote
  } catch (err) { showToast('Could not comment.'); }
});
commentInput.addEventListener('input', () => {
  const n = commentInput.value.length;
  commentCounter.textContent = `${n}/500`;
  commentCounter.classList.toggle('hidden', n < 400);
  commentForm.classList.toggle('has-text', commentInput.value.trim().length > 0);
});

// ===== Fullscreen =====
function openFullscreen(src) { fullscreenImg.src = src; fullscreenOverlay.classList.remove('hidden'); }
function closeFullscreen() { fullscreenOverlay.classList.add('hidden'); fullscreenImg.src = ''; }
$('fullscreen-close-btn').addEventListener('click', closeFullscreen);
fullscreenOverlay.addEventListener('click', closeFullscreen);
