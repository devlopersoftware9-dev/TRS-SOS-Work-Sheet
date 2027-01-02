// Data layer: Firebase (Firestore + Auth) ya Demo mode (localStorage).
import { firebaseConfig, DEFAULT_SETTINGS, USERNAME_DOMAIN, SUPER_EMAIL } from "./config.js?v=1.27.4";

const FB = "https://www.gstatic.com/firebasejs/10.12.2/";
let mode = "local";
let fb = {};          // firebase modules + instances
let authCb = () => {};
let currentUser = null;

const clone = o => JSON.parse(JSON.stringify(o));

export function slug(s) {
  return String(s || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
export function newId(prefix = "w") {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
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
        // Speed: use the role remembered on this device right away, then
        // confirm it with the database in the background. (Security is
        // enforced by the database rules either way.)
        const key = "sos_role_" + u.uid;
        let cached = null;
        try { cached = JSON.parse(localStorage.getItem(key) || "null"); } catch {}
        if (cached && cached.role) {
          currentUser = { uid: u.uid, email: u.email || "", role: cached.role, name: cached.name || "", perms: cached.perms || {} };
          authCb(currentUser);
        }
        let role = null, name = "", perms = {}, failed = false, rd = null;
        if (u.email) {
          try {
            const r = await fs.getDoc(fs.doc(db, "roles", u.email.toLowerCase()));
            if (r.exists()) { rd = r.data(); role = rd.role || null; name = rd.name || ""; perms = rd.perms || {}; }
          } catch (e) { console.warn(e); failed = true; }
          if ((u.email || "").toLowerCase() === SUPER_EMAIL) role = "superadmin";
        }
        if (failed && cached) return;                  // offline: keep the remembered role
        if (!role) {
          // No role assigned: deny access
          localStorage.removeItem(key);
          await fb.A.signOut(fb.auth);
          currentUser = null;
          return authCb(null, "no-role");
        }
        localStorage.setItem(key, JSON.stringify({ role, name, perms }));
        if (rd && (rd.uid !== u.uid || rd.pendingClaim)) claimMyWork(u).catch(e => console.warn("claim", e));
        if (cached && cached.role === role && (cached.name || "") === name && JSON.stringify(cached.perms || {}) === JSON.stringify(perms)) return;  // nothing changed
        currentUser = { uid: u.uid, email: u.email || "", role, name, perms };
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

// ---------------------------------------------------------------- sync status
// pending = changes kept on this device that the server has not confirmed yet
let pending = 0;
const syncListeners = new Set();
let lastError = null;
const emitSync = () => syncListeners.forEach(f => { try { f({ pending, error: lastError }); } catch {} });
export function onSync(f) { syncListeners.add(f); f({ pending, error: lastError }); return () => syncListeners.delete(f); }
export function noteError(e) {
  if (e && (e.code === "resource-exhausted" || /quota/i.test(e.message || ""))) { lastError = "quota"; emitSync(); }
}
function track(p) {
  pending++; emitSync();
  p.then(() => { lastError = null; }, e => { noteError(e); })
    .finally(() => { pending = Math.max(0, pending - 1); emitSync(); });
  return p;
}

// On sign-in: work that was assigned to this login (by the Super Admin) becomes
// fully theirs, and the login's id is remembered for future assignments.
async function claimMyWork(u) {
  const { F, db } = fb, email = u.email.toLowerCase();
  for (const c of ["sos", "modules", "worksheets", "breakdowns"]) {
    const snap = await F.getDocs(F.query(F.collection(db, c), F.where("ownerEmail", "==", email)));
    const todo = snap.docs.filter(d => d.data().createdBy !== u.uid);
    for (let i = 0; i < todo.length; i += 400) {
      const b = F.writeBatch(db);
      todo.slice(i, i + 400).forEach(d => b.update(d.ref, { createdBy: u.uid }));
      await b.commit();
    }
  }
  await F.updateDoc(F.doc(db, "roles", email), { uid: u.uid, pendingClaim: false });
}

// Permission check used everywhere in the app (the database rules check the same)
export function can(u, perm) {
  if (!u) return false;
  if (u.role === "superadmin") return true;
  if (u.role === "admin") return !!(u.perms && u.perms[perm]);
  if (u.role === "coordinator") return perm === "viewAll";
  return false;
}
export const isSuper = u => u?.role === "superadmin";
export const seesAll = u => can(u, "viewAll") || can(u, "editAll") || can(u, "deleteWork");
export const onAuth = cb => { authCb = cb; };

// ---------------------------------------------------------------- auth
export function toEmail(user) {
  user = String(user || "").trim().toLowerCase();
  return user.includes("@") ? user : `${user.replace(/[^a-z0-9._-]/g, "")}@${USERNAME_DOMAIN}`;
}
export function toUsername(email) {
  return email.endsWith("@" + USERNAME_DOMAIN) ? email.split("@")[0] : email;
}
// After an admin resets a password the user gets a new login email
// (e.g. sana.r1ab2c@trs-sos.app). logins/{username} points to it, so the
// teacher keeps typing the same username.
// logins/{username}: {email} points a username to its login; {disabled:true}
// means the username was renamed and no longer signs in.
async function loginLookup(u) {
  if (mode === "firebase") {
    try {
      const { F, db } = fb;
      const snap = await F.getDoc(F.doc(db, "logins", u));
      if (snap.exists()) return snap.data().disabled ? { disabled: true } : snap.data().email ? { email: snap.data().email } : {};
    } catch (e) { console.warn(e); }
    return {};
  }
  const v = (ldb().logins || {})[u];
  return v === "disabled" ? { disabled: true } : v ? { email: v } : {};
}
export async function loginEmailFor(user) {
  const u = String(user || "").trim().toLowerCase();
  if (!u || u.includes("@")) return toEmail(u);
  const l = await loginLookup(u);
  if (l.disabled) return `${u}.renamed@${USERNAME_DOMAIN}`;   // old username after a rename: can't sign in
  return l.email || toEmail(u);
}
export const usernameOf = r => r.username || toUsername(r.email || "");

export async function signIn(user, password) {
  const email = await loginEmailFor(user);
  if (mode === "firebase") return fb.A.signInWithEmailAndPassword(fb.auth, email, password);
  // Demo mode: "admin" is the Super Admin, others use their saved role (default Teacher)
  const roles = ldb().roles;
  const role = email === SUPER_EMAIL ? "superadmin" : (roles[email]?.role || "teacher");
  currentUser = { uid: "local-" + email, email, role, name: roles[email]?.name || "", perms: roles[email]?.perms || {} };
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
const ldb = () => JSON.parse(localStorage.getItem(LKEY) || '{"settings":null,"sos":{},"modules":{},"worksheets":{},"roles":{}}');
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
    // Show the settings remembered on this device immediately; live ones follow.
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem("sos_settings_cache") || "null"); } catch {}
    let gotLive = false;
    if (cached) setTimeout(() => { if (!gotLive) cb(mergeDefaults(cached), true); }, 0);
    return F.onSnapshot(F.doc(db, "config", "settings"), snap => {
      gotLive = true;
      const data = snap.exists() ? snap.data() : null;
      if (data) { const { updatedAt, ...rest } = data; try { localStorage.setItem("sos_settings_cache", JSON.stringify(rest)); } catch {} }
      cb(mergeDefaults(data), snap.exists());
    }, err => { console.error(err); if (!cached) cb(mergeDefaults(null), false); });
  }
  const fire = () => cb(mergeDefaults(ldb().settings), !!ldb().settings);
  localListeners.add(fire); fire();
  return () => localListeners.delete(fire);
}
// Admins change only the settings they are allowed to (top-level keys)
export async function updateSettings(changes) {
  if (mode === "firebase") {
    const { F, db } = fb;
    return F.updateDoc(F.doc(db, "config", "settings"), { ...changes, updatedAt: F.serverTimestamp() });
  }
  const d = ldb(); d.settings = { ...(d.settings || {}), ...changes }; lsave(d);
}

export async function saveSettings(s) {
  if (mode === "firebase") {
    const { F, db } = fb;
    return F.setDoc(F.doc(db, "config", "settings"), { ...s, updatedAt: F.serverTimestamp() });
  }
  const d = ldb(); d.settings = s; lsave(d);
}

// ---------------------------------------------------------------- documents
// Shared by "sos" (SOS sheets) and "modules" (class modules / lesson plans).
export const DELETE = { __delete: true };
const coll0 = c => c || "sos";
const lcoll = (d, c) => (d[c] = d[c] || {});

// ---------------------------------------------------------------- local drafts
// While a teacher types, her changes are kept on this device at once (no database
// cost). They go to the database when she leaves the form, switches away, prints,
// submits, or at most once a minute. If the page closes first, the draft is sent
// the next time the form is opened on this device.
const DKEY = (c, id) => `sos_draft_${c}__${id}`;
export function draftSave(coll, id, changes) {
  if (!id || !changes || !Object.keys(changes).length) return;
  try {
    const k = DKEY(coll0(coll), id), old = JSON.parse(localStorage.getItem(k) || "{}");
    localStorage.setItem(k, JSON.stringify({ ...old, ...changes }));
  } catch (e) { console.warn("draft", e); }
}
export function draftClear(coll, id, keys) {
  if (!id) return;
  try {
    const k = DKEY(coll0(coll), id);
    if (!keys) return localStorage.removeItem(k);
    const old = JSON.parse(localStorage.getItem(k) || "{}");
    keys.forEach(x => delete old[x]);
    Object.keys(old).length ? localStorage.setItem(k, JSON.stringify(old)) : localStorage.removeItem(k);
  } catch {}
}
// Unsent typing from last time (read now, sent a moment later)
function draftRestore(coll, id) {
  let dr = null;
  try { dr = JSON.parse(localStorage.getItem(DKEY(coll, id)) || "null"); } catch {}
  if (!dr || !Object.keys(dr).length) return;
  setTimeout(() => {
    // clear only what is still the same (newer typing keeps its own draft)
    const done = () => {
      try {
        const k = DKEY(coll, id), now = JSON.parse(localStorage.getItem(k) || "{}");
        for (const [x, v] of Object.entries(dr)) if (JSON.stringify(now[x]) === JSON.stringify(v)) delete now[x];
        Object.keys(now).length ? localStorage.setItem(k, JSON.stringify(now)) : localStorage.removeItem(k);
      } catch {}
    };
    if (mode === "firebase") {
      const { F, db } = fb;
      track(F.updateDoc(F.doc(db, coll, id), { ...dr, updatedAt: F.serverTimestamp(), updatedBy: currentUser?.uid || "" }))
        .then(done, e => { if (e.code === "permission-denied") done(); });
    } else { updateBatch(id, dr, coll).then(done, () => {}); }
  }, 1500);
}

export function watchBatch(id, cb, coll) {
  coll = coll0(coll);
  draftRestore(coll, id);   // unsent typing from last time
  if (mode === "firebase") {
    const { F, db } = fb;
    return F.onSnapshot(F.doc(db, coll, id), { includeMetadataChanges: false }, snap => {
      cb(snap.exists() ? snap.data() : null, snap.metadata.hasPendingWrites);
    }, err => { console.error(err); cb(null, false, err); });
  }
  const fire = () => cb(lcoll(ldb(), coll)[id] || null, false);
  localListeners.add(fire); fire();
  return () => localListeners.delete(fire);
}

// Creates the document if it doesn't exist. Returns "ok", or "taken" when it
// already belongs to another teacher (teachers can't open it).
const QUOTA_MSG = "The database's free daily limit has been used up. New forms can be made again after 1 PM (Pakistan time). Work already open keeps saving on this device and is sent automatically later.";
export async function ensureBatch(id, meta, coll) {
  try { return await ensureBatch0(id, meta, coll); }
  catch (e) { noteError(e); if (lastError === "quota") throw new Error(QUOTA_MSG); throw e; }
}
async function ensureBatch0(id, meta, coll) {
  coll = coll0(coll);
  const owner = {
    createdBy: currentUser?.uid || "", ownerEmail: currentUser?.email || "",
    teacherName: currentUser?.role === "teacher" ? (currentUser?.name || "") : ""
  };
  const init = coll === "sos" ? { rows: {} } : coll === "worksheets" ? { questions: {} } : coll === "breakdowns" ? { book: "", project: "" } : { lessons: {} };
  if (mode === "firebase") {
    const { F, db } = fb;
    const ref = F.doc(db, coll, id);
    try {
      await F.runTransaction(db, async tx => {
        const s = await tx.get(ref);
        if (!s.exists()) {
          tx.set(ref, {
            ...meta, ...owner, ...init, status: "draft",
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
  const c = lcoll(d, coll);
  const b = c[id];
  if (!b) {
    c[id] = { ...meta, ...owner, ...init, status: "draft", createdAt: Date.now(), updatedAt: Date.now() };
    lsave(d);
  } else if (currentUser?.role === "teacher" && b.createdBy && b.createdBy !== currentUser.uid) return "taken";
  return "ok";
}

// changes: { "rows.w1u2.cw": "text", teacherName: "...", status: "submitted" }
// Only changed fields are written, so edits to different fields at the same
// time never overwrite each other. Use DELETE as a value to remove a field.
export async function updateBatch(id, changes, coll) {
  coll = coll0(coll);
  if (mode === "firebase") {
    const { F, db } = fb;
    const ch = {};
    for (const [k, v] of Object.entries(changes)) ch[k] = v === DELETE ? F.deleteField() : v;
    const p = track(F.updateDoc(F.doc(db, coll, id), {
      ...ch, updatedAt: F.serverTimestamp(), updatedBy: currentUser?.uid || ""
    }));
    // The change is kept on this device straight away (offline cache) and sent to
    // the server in the background. Don't keep the editor waiting for the server:
    // when the internet is slow or the daily limit is reached it would wait forever.
    return Promise.race([p, new Promise(r => setTimeout(r, 1500))]);
  }
  const d = ldb();
  const b = lcoll(d, coll)[id]; if (!b) throw new Error("Document not found");
  for (const [k, v] of Object.entries(changes)) {
    if (v === DELETE) {
      const p = k.split("."); let o = b;
      for (let i = 0; i < p.length - 1 && o; i++) o = o[p[i]];
      if (o) delete o[p[p.length - 1]];
    } else setPath(b, k, v);
  }
  b.updatedAt = Date.now();
  lsave(d);
}

// ---------------------------------------------------------------- delete log
// Every delete writes a log entry (who, when, what) together with the delete,
// in one step. The database refuses a delete of an SOS/module/worksheet
// without its log entry. Only the Super Admin can read the log.
const KIND_LABEL = { sos: "SOS", modules: "Class Module", worksheets: "Worksheet", breakdowns: "Breakdown" };
export function docSummary(coll, d) {
  if (!d) return "";
  return [KIND_LABEL[coll] || coll, [d.cls, d.subject, d.title].filter(Boolean).join(" · "), [d.month, d.session].filter(Boolean).join(" ")].filter(Boolean).join(" — ");
}
const tsMillis = t => t ? (t.toMillis ? t.toMillis() : typeof t === "number" ? t : t.seconds ? t.seconds * 1000 : 0) : 0;
const who = () => ({ by: currentUser?.uid || "", byName: currentUser?.name || "", byEmail: currentUser?.email || "", byRole: currentUser?.role || "" });

export async function deleteBatch(id, coll, note) {
  coll = coll0(coll);
  if (mode === "firebase") {
    const { F, db } = fb;
    const ref = F.doc(db, coll, id);
    const snap = await F.getDoc(ref);
    if (!snap.exists()) return;
    const data = snap.data();
    const logId = `${coll}__${id}__${tsMillis(data.createdAt)}`;
    const batch = F.writeBatch(db);
    batch.set(F.doc(db, "logs", logId), {
      kind: coll, docId: id, summary: (note ? note + " — " : "") + docSummary(coll, data),
      ownerName: data.teacherName || "", ownerEmail: data.ownerEmail || "",
      ...who(), at: F.serverTimestamp(), data
    });
    batch.delete(ref);
    return batch.commit();
  }
  const d = ldb(); const data = lcoll(d, coll)[id];
  if (data) {
    d.logs = d.logs || {};
    d.logs[`${coll}__${id}__${tsMillis(data.createdAt)}_${Date.now()}`] = { kind: coll, docId: id, summary: (note ? note + " — " : "") + docSummary(coll, data), ownerName: data.teacherName || "", ownerEmail: data.ownerEmail || "", ...who(), at: Date.now(), data: JSON.parse(JSON.stringify(data)) };
    delete lcoll(d, coll)[id];
  }
  lsave(d);
}

// Super Admin: change the session / month / class / subject of a saved form.
// SOS, modules and breakdowns are stored under an id made from these, so the form
// is copied (with its pictures) to the new id and the old one is removed (logged).
export async function moveBatch(coll, id, meta) {
  coll = coll0(coll);
  if (coll === "worksheets") { await updateBatch(id, meta, coll); return id; }
  const newId = batchId(meta);
  if (newId === id) return id;
  if (mode === "firebase") {
    const { F, db } = fb;
    const [old, there] = await Promise.all([F.getDoc(F.doc(db, coll, id)), F.getDoc(F.doc(db, coll, newId))]);
    if (!old.exists()) throw new Error("This form was not found.");
    if (there.exists()) throw new Error(`A form for ${meta.cls} · ${meta.subject} · ${meta.month} (${meta.session}) already exists. Open that one, or delete it first.`);
    await F.setDoc(F.doc(db, coll, newId), { ...old.data(), ...meta, updatedAt: F.serverTimestamp(), updatedBy: currentUser?.uid || "" });
    if (coll === "modules") {
      const imgs = await F.getDocs(F.collection(db, coll, id, "images"));
      for (let i = 0; i < imgs.docs.length; i += 400) {
        const b = F.writeBatch(db);
        imgs.docs.slice(i, i + 400).forEach(d => b.set(F.doc(db, coll, newId, "images", d.id), d.data()));
        await b.commit();
      }
    }
    await deleteBatch(id, coll, `Moved to ${meta.cls} · ${meta.subject} · ${meta.month} ${meta.session}`);
    return newId;
  }
  const d = ldb(), c = lcoll(d, coll);
  if (!c[id]) throw new Error("This form was not found.");
  if (c[newId]) throw new Error(`A form for ${meta.cls} · ${meta.subject} · ${meta.month} (${meta.session}) already exists.`);
  c[newId] = { ...c[id], ...meta }; lsave(d);
  const all = JSON.parse(localStorage.getItem(IKEY) || "{}");
  Object.keys(all).filter(k => k.startsWith(id + "/")).forEach(k => { all[newId + k.slice(id.length)] = all[k]; });
  try { localStorage.setItem(IKEY, JSON.stringify(all)); } catch {}
  await deleteBatch(id, coll, `Moved to ${meta.cls} · ${meta.subject} · ${meta.month} ${meta.session}`);
  return newId;
}

// Duplicate an SOS or class module to another month / class (/ subject / session).
// The copy is a new draft. It is refused when a form already exists for the new
// details (err.code "exists", or "taken" when it belongs to another teacher) or when
// the details are the same as the original (err.code "same").
const COPY_FIELDS = { sos: ["rows"], modules: ["lessons"], breakdowns: ["book", "project", "fields"] };
const copyErr = (code, msg) => Object.assign(new Error(msg), { code });
export async function copyBatch(coll, id, meta, keepOwner = false) {
  coll = coll0(coll);
  const newId = batchId(meta);
  if (newId === id) throw copyErr("same", "Please choose a different month or class for the copy.");
  const fields = COPY_FIELDS[coll] || [];
  const pick = src => {
    const out = {};
    fields.forEach(k => { if (src[k] !== undefined) out[k] = JSON.parse(JSON.stringify(src[k])); });
    return out;
  };
  const owner = src => keepOwner
    ? { createdBy: src.createdBy || "", ownerEmail: src.ownerEmail || "", teacherName: src.teacherName || "" }
    : { createdBy: currentUser?.uid || "", ownerEmail: currentUser?.email || "",
        teacherName: currentUser?.role === "teacher" ? (currentUser?.name || src.teacherName || "") : (src.teacherName || "") };
  const label = `${meta.cls} · ${meta.subject} · ${meta.month} (${meta.session})`;
  if (mode === "firebase") {
    const { F, db } = fb;
    const src = await F.getDoc(F.doc(db, coll, id));
    if (!src.exists()) throw new Error("The original form was not found.");
    const data = src.data();
    const ref = F.doc(db, coll, newId);
    try {
      await F.runTransaction(db, async tx => {
        const there = await tx.get(ref);
        if (there.exists()) throw copyErr("exists", `A form for ${label} already exists.`);
        tx.set(ref, {
          ...meta, ...owner(data), ...pick(data), status: "draft", copiedFrom: id,
          createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp(), updatedBy: currentUser?.uid || ""
        });
      });
    } catch (e) {
      if (e.code === "permission-denied") throw copyErr("taken", `A form for ${label} has already been created by another teacher.`);
      noteError(e); if (lastError === "quota") throw new Error(QUOTA_MSG);
      throw e;
    }
    if (coll === "modules") {
      const imgs = await F.getDocs(F.collection(db, coll, id, "images"));
      for (let i = 0; i < imgs.docs.length; i += 400) {
        const b = F.writeBatch(db);
        imgs.docs.slice(i, i + 400).forEach(d => b.set(F.doc(db, coll, newId, "images", d.id), d.data()));
        await b.commit();
      }
    }
    return newId;
  }
  const d = ldb(), c = lcoll(d, coll);
  const src = c[id];
  if (!src) throw new Error("The original form was not found.");
  if (c[newId]) {
    if (currentUser?.role === "teacher" && c[newId].createdBy && c[newId].createdBy !== currentUser.uid)
      throw copyErr("taken", `A form for ${label} has already been created by another teacher.`);
    throw copyErr("exists", `A form for ${label} already exists.`);
  }
  c[newId] = { ...meta, ...owner(src), ...pick(src), status: "draft", copiedFrom: id, createdAt: Date.now(), updatedAt: Date.now() };
  lsave(d);
  const all = JSON.parse(localStorage.getItem(IKEY) || "{}");
  Object.keys(all).filter(k => k.startsWith(id + "/")).forEach(k => { all[newId + k.slice(id.length)] = all[k]; });
  try { localStorage.setItem(IKEY, JSON.stringify(all)); } catch {}
  return newId;
}

// Log other deletions (a lesson, a question, a user, a list item…)
export async function logEvent(e) {
  try {
    const entry = { kind: e.kind, docId: e.docId || "", parent: e.parent || "", summary: e.summary || "", ownerName: e.ownerName || "", ownerEmail: e.ownerEmail || "", ...who(), data: e.data ?? null };
    if (mode === "firebase") {
      const { F, db } = fb;
      await F.setDoc(F.doc(db, "logs", "ev_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)), { ...entry, data: entry.data === undefined ? null : JSON.parse(JSON.stringify(entry.data)), at: F.serverTimestamp() });
    } else {
      const d = ldb(); d.logs = d.logs || {}; d.logs["ev_" + Date.now() + Math.random().toString(36).slice(2, 5)] = { ...entry, at: Date.now() }; lsave(d);
    }
  } catch (err) { console.warn("log failed", err); }
}

export function watchLogs(cb) {
  if (mode === "firebase") {
    const { F, db } = fb;
    const q = F.query(F.collection(db, "logs"), F.orderBy("at", "desc"), F.limit(1000));
    return F.onSnapshot(q, s => cb(s.docs.map(d => ({ id: d.id, ...d.data() }))), err => { console.error(err); cb([], err); });
  }
  const fire = () => cb(Object.entries(ldb().logs || {}).map(([id, v]) => ({ id, ...v })).sort((a, b) => b.at - a.at));
  localListeners.add(fire); fire();
  return () => localListeners.delete(fire);
}

// Super Admin: put a deleted item back
export async function restoreFromLog(l) {
  if (["sos", "modules", "worksheets", "breakdowns"].includes(l.kind)) {
    if (mode === "firebase") {
      const { F, db } = fb;
      const ref = F.doc(db, l.kind, l.docId);
      const now = await F.getDoc(ref);
      if (now.exists()) throw new Error("Something with the same class, subject and month already exists. Delete or rename it first.");
      return F.setDoc(ref, { ...l.data, createdAt: F.serverTimestamp() });
    }
    const d = ldb(); const c = lcoll(d, l.kind);
    if (c[l.docId]) throw new Error("Something with the same class, subject and month already exists.");
    c[l.docId] = { ...l.data, createdAt: Date.now() }; lsave(d); return;
  }
  if ((l.kind === "lesson" || l.kind === "question") && l.parent && l.docId) {
    const coll = l.kind === "lesson" ? "modules" : "worksheets", field = l.kind === "lesson" ? "lessons" : "questions";
    return updateBatch(l.parent, { [`${field}.${l.docId}`]: l.data }, coll);
  }
  if (l.kind === "user" && l.data && l.docId) {
    if (mode === "firebase") { const { F, db } = fb; return F.setDoc(F.doc(db, "roles", l.docId), l.data); }
    const d = ldb(); d.roles[l.docId] = l.data; lsave(d); return;
  }
  throw new Error("This item can't be restored automatically.");
}
export async function deleteLog(id) {
  if (mode === "firebase") { const { F, db } = fb; return F.deleteDoc(F.doc(db, "logs", id)); }
  const d = ldb(); if (d.logs) delete d.logs[id]; lsave(d);
}

// ownerUid: when set, only that user's documents (teachers see only their own).
export function watchBatches(session, cb, ownerUid, coll) {
  coll = coll0(coll);
  if (mode === "firebase") {
    const { F, db } = fb;
    const myEmail = (currentUser?.email || "").toLowerCase();
    let unsub = null, stopped = false;
    const listen = useOr => {
      const where = [];
      if (session) where.push(F.where("session", "==", session));
      if (ownerUid) {
        // own work = made by me OR given to me (by the Super Admin)
        where.push(useOr ? F.or(F.where("createdBy", "==", ownerUid), F.where("ownerEmail", "==", myEmail)) : F.where("createdBy", "==", ownerUid));
      }
      const q = !where.length ? F.collection(db, coll) : where.length === 1 ? F.query(F.collection(db, coll), where[0]) : F.query(F.collection(db, coll), F.and(...where));
      unsub = F.onSnapshot(q, snap => {
        // work given to me: take it over so I can open and edit it
        if (ownerUid) snap.docs.filter(d => d.data().createdBy !== ownerUid && d.data().ownerEmail === myEmail)
          .forEach(d => F.updateDoc(d.ref, { createdBy: ownerUid }).catch(e => console.warn("claim", e)));
        cb(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      }, err => {
        console.error(err);
        if (useOr && !stopped) return listen(false);   // fall back to "made by me"
        cb([], err);
      });
    };
    listen(!!(ownerUid && myEmail));
    return () => { stopped = true; unsub && unsub(); };
  }
  const fire = () => cb(Object.entries(lcoll(ldb(), coll)).map(([id, v]) => ({ id, ...v }))
    .filter(b => (!session || b.session === session) && (!ownerUid || b.createdBy === ownerUid)));
  localListeners.add(fire); fire();
  return () => localListeners.delete(fire);
}

// ---------------------------------------------------------------- module images
// Images are stored as compressed data URLs in modules/{id}/images/{imgId}
// (works on the free Firebase plan; each image is kept well under 1 MB).
const imgCache = new Map();
const IKEY = "sos_img_v1";
// coll: "modules" (default) or "worksheets"
export async function putImage(modId, dataUrl, info = {}, coll = "modules") {
  const imgId = "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  if (mode === "firebase") {
    const { F, db } = fb;
    imgCache.set(modId + "/" + imgId, dataUrl);
    const p = track(F.setDoc(F.doc(db, coll, modId, "images", imgId), {
      data: dataUrl, w: info.w || 0, h: info.h || 0,
      createdBy: currentUser?.uid || "", createdAt: F.serverTimestamp()
    }));
    await Promise.race([p, new Promise(r => setTimeout(r, 4000))]);   // kept on this device; sent in the background
  } else {
    const all = JSON.parse(localStorage.getItem(IKEY) || "{}");
    all[modId + "/" + imgId] = dataUrl;
    try { localStorage.setItem(IKEY, JSON.stringify(all)); }
    catch { throw new Error("Demo storage is full. Images need the online (Firebase) mode."); }
  }
  imgCache.set(modId + "/" + imgId, dataUrl);
  return imgId;
}
export async function getImage(modId, imgId, coll = "modules") {
  const key = modId + "/" + imgId;
  if (imgCache.has(key)) return imgCache.get(key);
  let url = "";
  if (mode === "firebase") {
    const { F, db } = fb;
    try {
      const snap = await F.getDoc(F.doc(db, coll, modId, "images", imgId));
      url = snap.exists() ? snap.data().data : "";
    } catch (e) { console.warn(e); }
  } else {
    url = JSON.parse(localStorage.getItem(IKEY) || "{}")[key] || "";
  }
  if (url) imgCache.set(key, url);
  return url;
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
export async function setRole(user, role, name, perms) {
  const username = user.includes("@") ? toUsername(user) : String(user).trim().toLowerCase();
  if (!user.includes("@") && (await loginLookup(username)).disabled) throw new Error(`The username "${username}" was used before and was changed. Please choose another username.`);
  const email = await loginEmailFor(user);
  const data = { role, name: name || "", username };
  if (role === "admin") data.perms = perms || {};
  if (mode === "firebase") { const { F, db } = fb; return F.setDoc(F.doc(db, "roles", email), data); }
  const d = ldb(); d.roles[email] = data; lsave(d);
}
export async function removeRole(email, username) {
  let old = null;
  if (mode === "firebase") { try { const { F, db } = fb; const r = await F.getDoc(F.doc(db, "roles", email)); old = r.exists() ? r.data() : null; } catch {} }
  else old = ldb().roles[email] || null;
  await logEvent({ kind: "user", docId: email, summary: `User ${username || toUsername(email)}${old?.name ? " (" + old.name + ")" : ""} · ${old?.role || ""}`, data: old });
  if (mode === "firebase") {
    const { F, db } = fb;
    await F.deleteDoc(F.doc(db, "roles", email));
    if (username) { try { const l = await F.getDoc(F.doc(db, "logins", username)); if (l.exists() && l.data().email === email) await F.deleteDoc(l.ref); } catch {} }
    return;
  }
  const d = ldb(); delete d.roles[email]; if (username && d.logins) delete d.logins[username]; lsave(d);
}

// Admin: give a user a new password. The free Firebase plan can't change
// another user's password directly, so a new login is created for the same
// username, all their work is moved to it, and the old login stops working.
export async function resetUserPassword(r, newPassword) {
  const username = usernameOf(r);
  const oldEmail = r.email;
  const newEmail = `${username}.r${Date.now().toString(36)}@${USERNAME_DOMAIN}`;
  const COLLS = ["sos", "modules", "worksheets", "breakdowns"];
  if (mode === "firebase") {
    const { F, db } = fb;
    const uid = await createStaffAccount(newEmail, newPassword);
    // 1) new login works (role + username → new email)
    await F.setDoc(F.doc(db, "roles", newEmail), { role: r.role, name: r.name || "", username, uid, ...(r.role === "admin" ? { perms: r.perms || {} } : {}) });
    await F.setDoc(F.doc(db, "logins", username), { email: newEmail });
    // 2) move all of the user's work to the new login
    let moved = 0;
    for (const c of COLLS) {
      const snap = await F.getDocs(F.query(F.collection(db, c), F.where("ownerEmail", "==", oldEmail)));
      for (let i = 0; i < snap.docs.length; i += 400) {
        const batch = F.writeBatch(db);
        snap.docs.slice(i, i + 400).forEach(d => batch.update(d.ref, { createdBy: uid, ownerEmail: newEmail }));
        await batch.commit();
      }
      moved += snap.size;
    }
    // 3) old login loses access
    await F.deleteDoc(F.doc(db, "roles", oldEmail));
    return { moved };
  }
  const d = ldb();
  d.logins = d.logins || {};
  d.roles[newEmail] = { role: r.role, name: r.name || "", username, ...(r.role === "admin" ? { perms: r.perms || {} } : {}) };
  d.logins[username] = newEmail;
  let moved = 0;
  for (const c of COLLS) for (const doc of Object.values(d[c] || {})) {
    if (doc.ownerEmail === oldEmail) { doc.ownerEmail = newEmail; doc.createdBy = "local-" + newEmail; moved++; }
  }
  delete d.roles[oldEmail];
  lsave(d);
  return { moved };
}

// Change a user's username (their password and work stay the same)
export async function renameUser(r, newUsername) {
  const nu = String(newUsername || "").trim().toLowerCase(), old = usernameOf(r);
  if (!/^[a-z0-9._-]{3,}$/.test(nu)) throw new Error("Username must be at least 3 characters: a-z, 0-9, . _ -");
  if (nu === old) return;
  if (mode === "firebase") {
    const { F, db } = fb;
    const taken = await F.getDocs(F.query(F.collection(db, "roles"), F.where("username", "==", nu)));
    const same = await F.getDoc(F.doc(db, "roles", toEmail(nu)));
    if (taken.docs.some(d => d.id !== r.email) || (same.exists() && same.id !== r.email && usernameOf({ email: same.id, ...same.data() }) === nu))
      throw new Error(`The username "${nu}" is already in use.`);
    await F.setDoc(F.doc(db, "logins", nu), { email: r.email });
    await F.updateDoc(F.doc(db, "roles", r.email), { username: nu });
    if (toEmail(old) === r.email || (await loginLookup(old)).email === r.email) await F.setDoc(F.doc(db, "logins", old), { disabled: true });
    return;
  }
  const d = ldb(); d.logins = d.logins || {};
  if (Object.entries(d.roles).some(([e, v]) => e !== r.email && usernameOf({ email: e, ...v }) === nu)) throw new Error(`The username "${nu}" is already in use.`);
  d.logins[nu] = r.email; d.roles[r.email].username = nu; d.logins[old] = "disabled"; lsave(d);
}

// Give SOS / modules / worksheets to another user (shows in their Saved lists)
function ownerFields(to) {
  const uid = mode === "firebase" ? (to.uid || "") : "local-" + to.email;
  return { ownerEmail: to.email, teacherName: to.name || "", createdBy: uid };
}
async function markPending(to) {
  if (mode !== "firebase" || to.uid) return;
  const { F, db } = fb; await F.updateDoc(F.doc(db, "roles", to.email), { pendingClaim: true });
}
export async function assignDoc(coll, id, to) {
  coll = coll0(coll);
  await updateBatch(id, ownerFields(to), coll);
  await markPending(to);
}
// Everything owned by one login (even a removed user) → another user
export async function transferWork(fromEmail, to, colls = ["sos", "modules", "worksheets", "breakdowns"]) {
  const f = ownerFields(to); let moved = 0;
  if (mode === "firebase") {
    const { F, db } = fb;
    for (const c of colls) {
      const snap = await F.getDocs(F.query(F.collection(db, c), F.where("ownerEmail", "==", fromEmail)));
      for (let i = 0; i < snap.docs.length; i += 400) {
        const b = F.writeBatch(db);
        snap.docs.slice(i, i + 400).forEach(d => b.update(d.ref, { ...f, updatedAt: F.serverTimestamp() }));
        await b.commit();
      }
      moved += snap.size;
    }
    if (moved) await markPending(to);
    return moved;
  }
  const d = ldb();
  for (const c of colls) for (const doc of Object.values(d[c] || {})) if (doc.ownerEmail === fromEmail) { Object.assign(doc, f); moved++; }
  lsave(d); return moved;
}
// Everyone who owns work (including removed users), for the transfer list
export async function workOwners() {
  const map = new Map();
  const add = (c, x) => {
    const e = x.ownerEmail || "(unknown)"; const o = map.get(e) || { email: e, names: {}, sos: 0, modules: 0, worksheets: 0, breakdowns: 0 };
    o[c]++; if (x.teacherName) o.names[x.teacherName] = (o.names[x.teacherName] || 0) + 1; map.set(e, o);
  };
  for (const c of ["sos", "modules", "worksheets", "breakdowns"]) {
    if (mode === "firebase") { const { F, db } = fb; (await F.getDocs(F.collection(db, c))).docs.forEach(d => add(c, d.data())); }
    else Object.values(ldb()[c] || {}).forEach(x => add(c, x));
  }
  return [...map.values()].map(o => ({ ...o, name: Object.entries(o.names).sort((a, b) => b[1] - a[1])[0]?.[0] || "" }));
}

// Any signed-in user: change their own password
export async function changeOwnPassword(current, next) {
  if (mode !== "firebase") return;
  const u = fb.auth.currentUser; if (!u) throw new Error("Not signed in");
  const cred = fb.A.EmailAuthProvider.credential(u.email, current);
  await fb.A.reauthenticateWithCredential(u, cred);
  await fb.A.updatePassword(u, next);
}
export async function createStaffAccount(email, password) {
  // Lets the admin create logins; uses a secondary app instance so the
  // admin stays signed in.
  if (mode !== "firebase") return;
  const app = await import(FB + "firebase-app.js");
  const name = "secondary";
  const sec = app.getApps().find(a => a.name === name) || app.initializeApp(firebaseConfig, name);
  const a2 = fb.A.getAuth(sec);
  const cred = await fb.A.createUserWithEmailAndPassword(a2, toEmail(email), password);
  await fb.A.signOut(a2);
  return cred.user.uid;
}

// ---------------------------------------------------------------- export / import (backup)
export async function exportAll(batches, settings) {
  return JSON.stringify({ exportedAt: new Date().toISOString(), settings, batches }, null, 2);
}
