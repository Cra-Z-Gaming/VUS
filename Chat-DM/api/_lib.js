// Shared helpers for the VUS API (Vercel serverless functions). Files starting with "_" are not routes.
const admin = require("firebase-admin");
const crypto = require("crypto");

const MAIN_ROOM = "vus-hub-main";

// One admin app per Firebase project. The service-account JSON lives in Vercel environment variables.
function app(name, envVar, databaseURL) {
  const existing = admin.apps.find((a) => a && a.name === name);
  if (existing) return existing;
  if (!process.env[envVar]) throw Object.assign(new Error("The server is missing the " + envVar + " environment variable (add it in Vercel, then redeploy)."), { config: true });
  let key;
  try { key = JSON.parse(process.env[envVar]); } catch (e) { throw Object.assign(new Error(envVar + " is not valid JSON (paste the whole service-account file)."), { config: true }); }
  try { return admin.initializeApp({ credential: admin.credential.cert(key), databaseURL }, name); }
  catch (e) { throw Object.assign(new Error(envVar + " is not a valid service-account key."), { config: true }); }
}
// Database split: kept data is in vus-dc (chatDb); room messages are in vus-chatz (msgDb).
const chatDb = () => app("chat", "FIREBASE_CHAT_SA", "https://vus-dc-default-rtdb.firebaseio.com").database();
const msgDb = () => app("chatz", "FIREBASE_CHATZ_SA", "https://vus-chatz-default-rtdb.firebaseio.com").database();
const dmDb = () => app("dm", "FIREBASE_DM_SA", "https://vus-dm-default-rtdb.firebaseio.com").database();

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function cors(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") { res.status(204).end(); return true; }
  return false;
}
function readBody(req) {
  let b = req.body;
  if (Buffer.isBuffer(b)) b = b.toString("utf8");
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { return { __badJson: true }; } }
  return b && typeof b === "object" ? b : {};
}

// One shape for every error: { ok:false, code, error, hint?, ... }. "code" is stable, so scripts can switch on it.
function fail(res, status, code, error, extra) {
  if (extra && extra.retryAfterMs) res.setHeader("Retry-After", String(Math.ceil(extra.retryAfterMs / 1000)));
  return res.status(status).json(Object.assign({ ok: false, code, error }, extra || {}));
}

// Looks the account up by its 6-digit ID: { key, account } or null.
async function accountById(id) {
  const db = dmDb();
  const key = (await db.ref("idIndex/" + id).get()).val();
  if (!key) return null;
  const account = (await db.ref("users/" + key).get()).val();
  return account ? { key, account } : null;
}

// Same scheme as dm.js: "pbkdf2$<iterations>$<salt b64>$<hash b64>" (older plain-text passwords still compare).
function verifyPassword(password, stored) {
  if (typeof stored !== "string") return false;
  const p = stored.split("$");
  if (p[0] !== "pbkdf2" || p.length !== 4) return safeEq(stored, password);
  const bits = crypto.pbkdf2Sync(password, Buffer.from(p[2], "base64"), parseInt(p[1], 10), 32, "sha256");
  return safeEq(bits.toString("base64"), p[3]);
}

// Checks a 6-digit ID + password, with a lockout after 5 wrong tries (10 minutes). Used by token creation.
// Returns { ok:true } or { ok:false, status, error }.
async function passwordGate(db, id, password) {
  if (!/^\d{6}$/.test(id) || !password) return { ok: false, status: 400, code: "BAD_REQUEST", error: "Send your 6-digit ID and your password." };
  const now = Date.now(), triesRef = db.ref("botAttempts/" + id), tries = (await triesRef.get()).val() || {};
  if (tries.until && tries.until > now) return { ok: false, status: 429, code: "LOCKED_OUT", error: "Too many wrong passwords. Try again in a few minutes.", retryAfterMs: tries.until - now };
  const found = await accountById(id);
  if (!found || !verifyPassword(password, found.account.password)) {
    const fails = (tries.fails || 0) + 1;
    await triesRef.set(fails >= 5 ? { fails: 0, until: now + 10 * 60 * 1000 } : { fails, until: 0 });
    return { ok: false, status: 401, code: "WRONG_CREDENTIALS", error: "Incorrect ID or password.", attemptsLeft: Math.max(0, 5 - fails) };
  }
  await triesRef.remove();
  return { ok: true, found };
}

// Checks a login token (vss_...) from the Authorization header. Returns { id } or { fail: [status, code, error, extra] }.
async function verifyLogin(req, db) {
  const auth = String(req.headers.authorization || "").trim();
  if (!auth) return { fail: [401, "MISSING_TOKEN", "No login token was sent.", { hint: "Confirm your password when asked; the chat then sends a token for you." }] };
  const m = /^Bearer\s+(vss_(\d{6})_([0-9a-f]{8})_[A-Za-z0-9_-]{43})$/.exec(auth);
  if (!m) return { fail: [401, "BAD_TOKEN_FORMAT", "That is not a login token."] };
  const rec = (await db.ref("sessTokens/" + m[2] + "/" + m[3]).get()).val();
  if (!rec || !rec.salt || !safeEq(sha256(rec.salt + m[1]), rec.hash)) return { fail: [401, "INVALID_TOKEN", "This login token is not valid any more.", { hint: "Confirm your password again." }] };
  return { id: m[2] };
}

module.exports = { admin, crypto, MAIN_ROOM, chatDb, msgDb, dmDb, sha256, safeEq, cors, readBody, fail, accountById, verifyPassword, passwordGate, verifyLogin };
