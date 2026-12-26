// VUS Phone, part "boot": wire up the buttons and start.
// This file is glued to its sisters (the order is listed in Phone.html) and run as ONE script, so they share every name. No build step.

// ---------- wire up ----------
$('#go').onclick = doAuth;
$('#swap').onclick = () => setAuthMode(!signup);
$('#pw').onkeydown = $('#u').onkeydown = e => { if (e.key === 'Enter') doAuth(); };
$('#acct').onclick = openAccount;
$('#plus').onclick = openAdd;
document.addEventListener('visibilitychange', () => { if (!document.hidden && me && !call) refresh(); });
addEventListener('message', e => {   // the phone tells the app when it is brought to the front
  const d = e.data; if (e.source !== parent || !d || d.vusph !== 1 || d.a !== 'shown' || !me) return;
  if (!call) refresh(); markLogsSeen(); realtimeCheck(false);
});
setInterval(() => { if (me) pollLogs(); }, 75000);

(async function boot() {
  try {
    await loadLib();
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { storage: authStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT' && me) setTimeout(leave, 0); });
    const s = await sb.auth.getSession();
    if (s.data && s.data.session) await enter(s.data.session.user); else showAuth();
  } catch (e) { showAuth(); $('#aerr').textContent = e.message || String(e); }
})();
