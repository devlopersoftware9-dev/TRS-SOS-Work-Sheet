// Data layer: Firebase (Firestore + Auth) ya Demo mode (localStorage).
import { firebaseConfig, DEFAULT_SETTINGS, USERNAME_DOMAIN } from "./config.js?v=1.7.0";

const FB = "https://www.gstatic.com/firebasejs/10.12.2/";
let mode = "local";
let fb = {};          // firebase modules + instances
let authCb = () => {};
let currentUser = null;

const clone = o => JSON.parse(JSON.stringify(o));

export function slug(s) {
  return String(s || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
export function batchId(m) {
  return [m.session, m.month, m.cls, m.subject].map(slug).join("__");
}

// ---------------------------------------------------------------- init
export async function init() {
  if (firebaseConfig.apiKey && firebaseConfig.projectId) {
    try {
      const [app, auth, fs] = await Promise.all([
        import(FB + "firebase-app.js"),
        import(FB + "firebase-auth.js"),
        import(FB + "firebase-firestore.js")
      ]);
      const a = app.initializeApp(firebaseConfig);
      let db;
      try {
        db = fs.initializeFirestore(a, {
          localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() })
        });
      } catch { db = fs.getFirestore(a); }
      fb = { auth: auth.getAuth(a), db, A: auth, F: fs };
      mode = "firebase";
      fb.A.onAuthStateChanged(fb.auth, async u => {
        if (!u) { currentUser = null; return authCb(null); }
        let role = null, name = "";
        if (u.email) {
          try {
            const r = await fs.getDoc(fs.doc(db, "roles", u.email.toLowerCase()));
            if (r.exists()) { role = r.data().role || null; name = r.data().name || ""; }
          } catch (e) { console.warn(e); }
        }
        if (!role) {
          // No role assigned: deny access
          await fb.A.signOut(fb.auth);
          currentUser = null;
          return authCb(null, "no-role");
        }
        currentUser = { uid: u.uid, email: u.email || "", role, name };
        authCb(currentUser);
      });
      return mode;
    } catch (e) {
      console.error("Firebase load failed, using demo mode", e);
    }
  }
  mode = "local";
  setTimeout(() => {
    const saved = JSON.parse(localStorage.getItem("sos_user") || "null");
    currentUser = saved;
    authCb(saved);
  }, 0);
  return mode;
}
export const getMode = () => mode;
export const getUser = () => currentUser;
export const onAuth = cb => { authCb = cb; };

// ---------------------------------------------------------------- auth
export function toEmail(user) {
  user = String(user || "").trim().toLowerCase();
  return user.includes("@") ? user : `${user.replace(/[^a-z0-9._-]/g, "")}@${USERNAME_DOMAIN}`;
}
export function toUsername(email) {
  return email.endsWith("@" + USERNAME_DOMAIN) ? email.split("@")[0] : email;
}
export async function signIn(user, password) {
  const email = toEmail(user);
  if (mode === "firebase") return fb.A.signInWithEmailAndPassword(fb.auth, email, password);
  // Demo mode: "admin" is Admin, everyone else is Teacher
  const roles = ldb().roles;
  const role = roles[email]?.role || (email.startsWith("admin") ? "admin" : "teacher");
  currentUser = { uid: "local-" + email, email, role, name: roles[email]?.name || "" };
  localStorage.setItem("sos_user", JSON.stringify(currentUser));
  authCb(currentUser);
}
export async function signOut() {
  if (mode === "firebase") return fb.A.signOut(fb.auth);
  localStorage.removeItem("sos_user");
  currentUser = null;
  authCb(null);
}

// ---------------------------------------------------------------- local db helpers
const LKEY = "sos_db_v1";
const ldb = () => JSON.parse(localStorage.getItem(LKEY) || '{"settings":null,"sos":{},"roles":{}}');
const lsave = d => { localStorage.setItem(LKEY, JSON.stringify(d)); localListeners.forEach(f => f()); };
const localListeners = new Set();
window.addEventListener("storage", e => { if (e.key === LKEY) localListeners.forEach(f => f()); });
function setPath(obj, path, val) {
  const p = path.split(".");
  let o = obj;
  for (let i = 0; i < p.length - 1; i++) { o[p[i]] = o[p[i]] && typeof o[p[i]] === "object" ? o[p[i]] : {}; o = o[p[i]]; }
  o[p[p.length - 1]] = val;
}

// ---------------------------------------------------------------- settings
function mergeDefaults(s) {
  const out = Object.assign(clone(DEFAULT_SETTINGS), s || {});
  return out;
}
export function watchSettings(cb) {
  if (mode === "firebase") {
    const { F, db } = fb;
    return F.onSnapshot(F.doc(db, "config", "settings"), snap => {
      cb(mergeDefaults(snap.exists() ? snap.data() : null), snap.exists());
    }, err => { console.error(err); cb(mergeDefaults(null), false); });
  }
  const fire = () => cb(mergeDefaults(ldb().settings), !!ldb().settings);
  localListeners.add(fire); fire();
  return () => localListeners.delete(fire);
}
export async function saveSettings(s) {
  if (mode === "firebase") {
    const { F, db } = fb;
    return F.setDoc(F.doc(db, "config", "settings"), { ...s, updatedAt: F.serverTimestamp() });
  }
  const d = ldb(); d.settings = s; lsave(d);
}

// ---------------------------------------------------------------- batches
export function watchBatch(id, cb) {
  if (mode === "firebase") {
    const { F, db } = fb;
    return F.onSnapshot(F.doc(db, "sos", id), { includeMetadataChanges: false }, snap => {
      cb(snap.exists() ? snap.data() : null, snap.metadata.hasPendingWrites);
    }, err => { console.error(err); cb(null, false, err); });
  }
  const fire = () => cb(ldb().sos[id] || null, false);
  localListeners.add(fire); fire();
  return () => localListeners.delete(fire);
}

// Creates the SOS if it doesn't exist. Returns "ok", or "taken" when the
// SOS already belongs to another teacher (teachers can't open it).
export async function ensureBatch(id, meta) {
  const owner = {
    createdBy: currentUser?.uid || "", ownerEmail: currentUser?.email || "",
    teacherName: currentUser?.role === "teacher" ? (currentUser?.name || "") : ""
  };
  if (mode === "firebase") {
    const { F, db } = fb;
    const ref = F.doc(db, "sos", id);
    try {
      await F.runTransaction(db, async tx => {
        const s = await tx.get(ref);
        if (!s.exists()) {
          tx.set(ref, {
            ...meta, ...owner, rows: {}, status: "draft",
            createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp(), updatedBy: owner.createdBy
          });
        }
      });
    } catch (e) {
      if (e.code === "permission-denied") return "taken";
      throw e;
    }
    return "ok";
  }
  const d = ldb();
  const b = d.sos[id];
  if (!b) {
    d.sos[id] = { ...meta, ...owner, rows: {}, status: "draft", createdAt: Date.now(), updatedAt: Date.now() };
    lsave(d);
  } else if (currentUser?.role === "teacher" && b.createdBy && b.createdBy !== currentUser.uid) return "taken";
  return "ok";
}

// changes: { "rows.w1u2.cw": "text", teacherName: "...", status: "submitted" }
// Only changed cells are written, so teachers editing different cells at
// the same time never overwrite each other's work.
export async function updateBatch(id, changes) {
  if (mode === "firebase") {
    const { F, db } = fb;
    return F.updateDoc(F.doc(db, "sos", id), {
      ...changes, updatedAt: F.serverTimestamp(), updatedBy: currentUser?.uid || ""
    });
  }
  const d = ldb();
  const b = d.sos[id]; if (!b) throw new Error("Batch not found");
  for (const [k, v] of Object.entries(changes)) setPath(b, k, v);
  b.updatedAt = Date.now();
  lsave(d);
}

export async function deleteBatch(id) {
  if (mode === "firebase") { const { F, db } = fb; return F.deleteDoc(F.doc(db, "sos", id)); }
  const d = ldb(); delete d.sos[id]; lsave(d);
}

// ownerUid: when set, only that user's SOS (teachers see only their own).
export function watchBatches(session, cb, ownerUid) {
  if (mode === "firebase") {
    const { F, db } = fb;
    const where = [];
    if (session) where.push(F.where("session", "==", session));
    if (ownerUid) where.push(F.where("createdBy", "==", ownerUid));
    const q = where.length ? F.query(F.collection(db, "sos"), ...where) : F.collection(db, "sos");
    return F.onSnapshot(q, snap => cb(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      err => { console.error(err); cb([], err); });
  }
  const fire = () => cb(Object.entries(ldb().sos).map(([id, v]) => ({ id, ...v }))
    .filter(b => (!session || b.session === session) && (!ownerUid || b.createdBy === ownerUid)));
  localListeners.add(fire); fire();
  return () => localListeners.delete(fire);
}

export function tsToMs(t) {
  if (!t) return 0;
  if (typeof t === "number") return t;
  if (t.toMillis) return t.toMillis();
  if (t.seconds) return t.seconds * 1000;
  return 0;
}

// ---------------------------------------------------------------- roles
export function watchRoles(cb) {
  if (mode === "firebase") {
    const { F, db } = fb;
    return F.onSnapshot(F.collection(db, "roles"), s => cb(s.docs.map(d => ({ email: d.id, ...d.data() }))),
      err => { console.error(err); cb([]); });
  }
  const fire = () => cb(Object.entries(ldb().roles).map(([email, v]) => ({ email, ...v })));
  localListeners.add(fire); fire();
  return () => localListeners.delete(fire);
}
export async function setRole(email, role, name) {
  email = toEmail(email);
  if (mode === "firebase") { const { F, db } = fb; return F.setDoc(F.doc(db, "roles", email), { role, name: name || "" }); }
  const d = ldb(); d.roles[email] = { role, name: name || "" }; lsave(d);
}
export async function removeRole(email) {
  if (mode === "firebase") { const { F, db } = fb; return F.deleteDoc(F.doc(db, "roles", email)); }
  const d = ldb(); delete d.roles[email]; lsave(d);
}
export async function createStaffAccount(email, password) {
  // Lets the admin create logins; uses a secondary app instance so the
  // admin stays signed in.
  if (mode !== "firebase") return;
  const app = await import(FB + "firebase-app.js");
  const name = "secondary";
  const sec = app.getApps().find(a => a.name === name) || app.initializeApp(firebaseConfig, name);
  const a2 = fb.A.getAuth(sec);
  await fb.A.createUserWithEmailAndPassword(a2, toEmail(email), password);
  await fb.A.signOut(a2);
}

// ---------------------------------------------------------------- export / import (backup)
export async function exportAll(batches, settings) {
  return JSON.stringify({ exportedAt: new Date().toISOString(), settings, batches }, null, 2);
}
