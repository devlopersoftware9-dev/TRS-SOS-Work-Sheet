import * as S from "./store.js";
import { renderSheet, fitSheet } from "./print.js";

// ------------------------------------------------------------------ state
const st = {
  user: null,
  settings: null,
  settingsExists: false,
  view: "home",
  batchId: null,
  batch: null,
  unsubBatch: null,
  unsubList: null,
  unsubRoles: null,
  dirty: {},          // path -> value (abhi save nahi hua)
  saving: false,
  saveTimer: null,
  lastSel: JSON.parse(localStorage.getItem("sos_last_sel") || "{}"),
  listFilter: JSON.parse(localStorage.getItem("sos_list_filter") || "{}")
};
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const isStaff = () => ["admin", "coordinator"].includes(st.user?.role);
const isAdmin = () => st.user?.role === "admin";
const visible = list => (list || []).filter(x => !x.hidden).map(x => x.name);
const pad = n => String(n).padStart(2, "0");
const weekLabel = w => "Week " + pad(w);
const rk = (w, u) => `w${w}u${u}`;

function toast(msg, type = "") {
  const t = $("#toast");
  t.textContent = msg; t.className = "toast show " + type;
  clearTimeout(t._t); t._t = setTimeout(() => t.className = "toast", 2600);
}
function modal(html, onMount) {
  $("#modalCard").innerHTML = html;
  $("#modal").hidden = false;
  document.body.classList.add("no-scroll");
  onMount && onMount($("#modalCard"));
}
function closeModal() {
  $("#modal").hidden = true; $("#modalCard").innerHTML = "";
  document.body.classList.remove("no-scroll");
}
$("#modal").addEventListener("click", e => { if (e.target.id === "modal") closeModal(); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("#modal").hidden) closeModal(); });

function confirmBox(title, text, okLabel = "Yes", danger = false) {
  return new Promise(res => {
    modal(`<h3>${esc(title)}</h3><p class="muted">${text}</p>
      <div class="modal-actions"><button class="btn ghost" data-x>Cancel</button>
      <button class="btn ${danger ? "danger" : "primary"}" data-ok>${esc(okLabel)}</button></div>`, c => {
      c.querySelector("[data-x]").onclick = () => { closeModal(); res(false); };
      c.querySelector("[data-ok]").onclick = () => { closeModal(); res(true); };
    });
  });
}

// ------------------------------------------------------------------ boot
(async function boot() {
  const mode = await S.init();
  $("#demoBanner").hidden = mode !== "local";
  S.onAuth((u, reason) => {
    st.user = u;
    if (!u) { cleanupWatchers(); renderLogin(); if (reason === "no-role") toast("Is account ko abhi access nahi diya gaya — Admin se rabta karein", "err"); return; }
    startApp();
  });
})();

let unsubSettings = null;
function startApp() {
  $("#topbar").hidden = false;
  $("#roleChip").textContent = st.user.role === "admin" ? "Admin" : st.user.role === "coordinator" ? "Coordinator" : "Teacher";
  $("#roleChip").className = "role-chip " + st.user.role;
  $$(".staff-admin").forEach(b => b.hidden = !isAdmin());
  if (unsubSettings) unsubSettings();
  let first = true;
  unsubSettings = S.watchSettings(async (s, exists) => {
    st.settings = s; st.settingsExists = exists;
    $("#brandSchool").textContent = s.schoolName;
    if (!exists && isAdmin()) { try { await S.saveSettings(s); } catch (e) { console.warn(e); } }
    if (first) {
      first = false;
      const h = location.hash.replace("#", "");
      if (h.startsWith("sos/")) openBatch(decodeURIComponent(h.slice(4)));
      else go(h === "list" || (h === "settings" && isAdmin()) ? h : "home");
    } else if (st.view === "editor" && st.batch) {
      renderEditor(true);
    } else if (st.view === "home") renderHome();
  });
}
function cleanupWatchers() {
  [st.unsubBatch, st.unsubList, st.unsubRoles, unsubSettings].forEach(f => f && f());
  st.unsubBatch = st.unsubList = st.unsubRoles = unsubSettings = null;
  $("#topbar").hidden = true;
}

$("#logoutBtn").onclick = async () => {
  if (Object.keys(st.dirty).length) await flushSave();
  await S.signOut();
};
$("#nav").addEventListener("click", async e => {
  const b = e.target.closest("[data-view]"); if (!b) return;
  if (Object.keys(st.dirty).length) await flushSave();
  go(b.dataset.view);
});
window.addEventListener("beforeunload", e => {
  if (Object.keys(st.dirty).length || st.saving) { e.preventDefault(); e.returnValue = ""; }
});

function go(view) {
  if (view !== "editor") {
    if (st.unsubBatch) { st.unsubBatch(); st.unsubBatch = null; }
    st.batch = null; st.batchId = null;
  }
  if (view !== "list" && st.unsubList) { st.unsubList(); st.unsubList = null; }
  if (view !== "settings" && st.unsubRoles) { st.unsubRoles(); st.unsubRoles = null; }
  st.view = view;
  $$(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  if (view !== "editor") history.replaceState(null, "", "#" + view);
  document.body.dataset.view = view;
  window.scrollTo(0, 0);
  ({ home: renderHome, list: renderList, settings: renderSettings })[view]?.();
}

// ------------------------------------------------------------------ login
function renderLogin() {
  $("#topbar").hidden = true;
  document.body.dataset.view = "login";
  $("#view").innerHTML = `
  <section class="login">
    <div class="login-hero">
      <div class="logo big">SOS</div>
      <h1>${esc(st.settings?.schoolName || "The Royal School Gojra")}</h1>
      <p>Scheme of Studies — Monthly Work Sheet</p>
    </div>
    <div class="card login-card">
      <h2>Login</h2>
      <p class="muted">Teachers, Coordinators aur Admin — apna username aur password likhein.</p>
      <form id="loginForm" class="stack">
        <label>Username<input name="user" required autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="e.g. sana"></label>
        <label>Password<input type="password" name="password" required autocomplete="current-password" placeholder="••••••••"></label>
        <button class="btn primary block lg" type="submit">Login →</button>
        ${S.getMode() === "local" ? `<p class="hint">Demo mode: username <b>admin</b> likhein to Admin, koi aur naam to Teacher. Password kuch bhi.</p>` : `<p class="hint">Username/password nahi hai? School Admin se lein.</p>`}
      </form>
    </div>
  </section>`;
  $("#loginForm").onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const btn = e.target.querySelector("button"); btn.disabled = true; btn.textContent = "Logging in…";
    try { await S.signIn(f.get("user"), f.get("password")); }
    catch (err) { toast(authError(err), "err"); btn.disabled = false; btn.textContent = "Login →"; }
  };
}
function authError(e) {
  const c = e?.code || "";
  if (c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found")) return "Email ya password ghalat hai";
  if (c.includes("operation-not-allowed")) return "Firebase mein Email/Password login enable nahi hai (README dekhein)";
  if (c.includes("too-many-requests")) return "Bohat dafa ghalat koshish — thori der baad try karein";
  if (c.includes("network")) return "Internet connection check karein";
  return e?.message || "Login failed";
}

// ------------------------------------------------------------------ home (select)
function renderHome() {
  const s = st.settings; if (!s) return;
  const sel = st.lastSel;
  const sessions = visible(s.sessions);
  const opt = (list, val, ph) => `<option value="">${ph}</option>` +
    list.map(v => `<option ${v === val ? "selected" : ""}>${esc(v)}</option>`).join("");
  $("#view").innerHTML = `
  <section class="container narrow">
    <div class="page-head">
      <h1>New / Open SOS</h1>
      <p class="muted">Session, Class, Subject aur Month select karein. Agar is combination ki SOS pehle se bani hui hai to wohi khul jayegi — duplicate nahi banegi.</p>
    </div>
    <form class="card stack" id="selForm">
      <div class="grid-2">
        <label>Session<select name="session" required>${opt(sessions, sel.session || sessions[0], "Select session")}</select></label>
        <label>Month<select name="month" required>${opt(visible(s.months), sel.month, "Select month")}</select></label>
        <label>Class<select name="cls" required>${opt(visible(s.classes), sel.cls, "Select class")}</select></label>
        <label>Subject<select name="subject" required>${opt(visible(s.subjects), sel.subject, "Select subject")}</select></label>
      </div>
      <button class="btn primary block lg" type="submit">Open SOS Sheet →</button>
    </form>
    <div class="tips card soft">
      <b>Kaise kaam karta hai:</b>
      <ol>
        <li>Upar se Class, Subject aur Month select karein.</li>
        <li>Har week ke units mein Class Work aur Home Work likhein — sab kuch khud-ba-khud save hota rehta hai.</li>
        <li>Aakhir mein apna naam likh kar <b>Submit</b> karein.</li>
        <li>Baad mein changes ke liye <b>Saved SOS</b> se wahi batch khol lein, aur <b>Print</b> se A4 par nikal lein.</li>
      </ol>
    </div>
  </section>`;
  $("#selForm").onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    st.lastSel = f; localStorage.setItem("sos_last_sel", JSON.stringify(f));
    const id = S.batchId(f);
    const btn = e.target.querySelector("button[type=submit]");
    btn.disabled = true; btn.textContent = "Opening…";
    try {
      await S.ensureBatch(id, { session: f.session, month: f.month, cls: f.cls, subject: f.subject });
      openBatch(id);
    } catch (err) {
      console.error(err); toast("Open nahi ho saka: " + (err.message || err), "err");
      btn.disabled = false; btn.textContent = "Open SOS Sheet →";
    }
  };
}

// ------------------------------------------------------------------ editor
function openBatch(id) {
  go("editor");
  st.batchId = id; st.batch = null; st.dirty = {};
  history.replaceState(null, "", "#sos/" + encodeURIComponent(id));
  $("#view").innerHTML = `<div class="container"><div class="loading">Loading SOS…</div></div>`;
  if (st.unsubBatch) st.unsubBatch();
  let first = true;
  st.unsubBatch = S.watchBatch(id, (b, pending, err) => {
    if (err) { $("#view").innerHTML = `<div class="container"><div class="card">Load error: ${esc(err.message)}</div></div>`; return; }
    if (!b) {
      if (first) $("#view").innerHTML = `<div class="container narrow"><div class="card"><h3>SOS nahi mili</h3><p class="muted">Ho sakta hai ye delete ho chuki ho.</p><button class="btn primary" onclick="location.hash='home';location.reload()">Back</button></div></div>`;
      else { toast("Ye SOS delete kar di gayi", "err"); go("list"); }
      return;
    }
    st.batch = b;
    if (first) { first = false; renderEditor(); }
    else applyRemote(b);
  });
}

function canEdit(b = st.batch) {
  if (!b) return false;
  if (isStaff()) return true;
  if (b.status === "locked") return false;
  if (b.status === "submitted" && !st.settings.teacherCanEditSubmitted) return false;
  return true;
}
function getVal(path) {
  if (path in st.dirty) return st.dirty[path];
  return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), st.batch) ?? "";
}
function textCols() { return st.settings.columns.filter(c => c.show && !["date", "week", "unit"].includes(c.key)); }

function statusBadge(s) {
  const m = { draft: ["Draft", "draft"], submitted: ["Submitted", "submitted"], locked: ["Approved / Locked", "locked"] };
  const [l, c] = m[s] || m.draft;
  return `<span class="badge ${c}">${l}</span>`;
}

function renderEditor(keepScroll) {
  const b = st.batch, s = st.settings; if (!b) return;
  st.renderedStatus = b.status;
  const y = window.scrollY;
  const editable = canEdit();
  const cols = textCols();
  const open = JSON.parse(sessionStorage.getItem("open_" + st.batchId) || "null") || [1];

  let weeksHtml = "";
  for (let w = 1; w <= s.weeks; w++) {
    let filled = 0, units = "";
    for (let u = 1; u <= s.unitsPerWeek; u++) {
      const key = rk(w, u);
      const any = cols.some(c => String(getVal(`rows.${key}.${c.key}`)).trim());
      if (any) filled++;
      units += `
        <div class="unit ${any ? "filled" : ""}" data-unit="${key}">
          <div class="unit-head">
            <span class="unit-no">Unit ${u}</span>
          </div>
          <div class="unit-fields cols-${Math.min(cols.length, 3)}">
            ${cols.map(c => `
              <label class="fld"><span>${esc(c.label)}</span>
                <textarea rows="2" data-path="rows.${key}.${c.key}" placeholder="${esc(c.label)}…" ${editable ? "" : "disabled"}>${esc(getVal(`rows.${key}.${c.key}`))}</textarea>
              </label>`).join("")}
          </div>
        </div>`;
    }
    const isOpen = open.includes(w);
    weeksHtml += `
      <section class="week ${isOpen ? "open" : ""}" data-week="${w}">
        <button class="week-head" type="button">
          <span class="week-title">${weekLabel(w)}</span>
          <span class="week-meta"><span class="prog" data-prog="${w}">${filled}/${s.unitsPerWeek} units</span><span class="chev">▾</span></span>
        </button>
        <div class="week-body">${units}</div>
      </section>`;
  }

  $("#view").innerHTML = `
  <section class="container editor">
    <div class="ed-head card">
      <div class="ed-title">
        <div>
          <div class="crumbs"><a href="#list" data-go="list">Saved SOS</a> / ${esc(b.session)}</div>
          <h1>${esc(b.cls)} · ${esc(b.subject)} · ${esc(b.month)}</h1>
        </div>
        <div class="ed-status">${statusBadge(b.status)}<span class="save-state" id="saveState">${S.getMode() === "local" ? "Saved locally" : "All changes saved"}</span></div>
      </div>
      <div class="chips">
        <span class="chip"><b>Session</b> ${esc(b.session)}</span>
        <span class="chip"><b>Class</b> ${esc(b.cls)}</span>
        <span class="chip"><b>Subject</b> ${esc(b.subject)}</span>
        <span class="chip"><b>Month</b> ${esc(b.month)}</span>
        ${b.teacherName ? `<span class="chip"><b>Teacher</b> ${esc(b.teacherName)}</span>` : ""}
      </div>
      ${!editable ? `<div class="notice">${b.status === "locked" ? "Ye SOS approve/lock ho chuki hai. Changes ke liye Coordinator ya Admin se unlock karwayein." : "Submit hone ke baad changes ki ijazat nahi hai."}</div>` : ""}
      <p class="hint">Day &amp; Date print nikalne ke baad haath se likhein.</p>
      <div class="ed-tools">
        <button class="btn ghost sm" id="expandAll">Expand all</button>
        <button class="btn ghost sm" id="collapseAll">Collapse all</button>
      </div>
    </div>

    <div class="weeks">${weeksHtml}</div>

    <div class="card submit-card">
      <div class="grid-2">
        <label>Teacher Name <span class="req">*</span>
          <input id="teacherName" placeholder="Apna poora naam likhein" value="${esc(getVal("teacherName") || st.user.name || "")}" ${editable ? "" : "disabled"}>
        </label>
        <div class="submit-info muted">${b.submittedAt || b.status !== "draft" ? `Last submitted by <b>${esc(b.teacherName || "—")}</b>${b.submittedAt ? " on " + new Date(S.tsToMs(b.submittedAt)).toLocaleString() : ""}` : "Kaam mukammal hone par apna naam likh kar Submit karein."}</div>
      </div>
    </div>
  </section>

  <div class="actionbar">
    <div class="ab-inner">
      <button class="btn ghost" id="backBtn">← Back</button>
      <div class="ab-right">
        <button class="btn ghost" id="previewBtn">🖨 Print</button>
        ${isStaff() ? (b.status === "locked"
          ? `<button class="btn warn" id="unlockBtn">Unlock</button>`
          : `<button class="btn dark" id="lockBtn">Approve & Lock</button>`) : ""}
        ${editable ? `<button class="btn primary" id="submitBtn">${b.status === "draft" ? "Submit" : "Re-submit"}</button>` : ""}
      </div>
    </div>
  </div>`;

  if (keepScroll) window.scrollTo(0, y);
  bindEditor();
}

function bindEditor() {
  const v = $("#view");
  v.querySelector("[data-go=list]").onclick = async e => { e.preventDefault(); await flushSave(); go("list"); };
  $$(".week-head", v).forEach(h => h.onclick = () => {
    h.parentElement.classList.toggle("open"); rememberOpen();
  });
  $("#expandAll").onclick = () => { $$(".week", v).forEach(w => w.classList.add("open")); rememberOpen(); };
  $("#collapseAll").onclick = () => { $$(".week", v).forEach(w => w.classList.remove("open")); rememberOpen(); };

  v.addEventListener("input", e => {
    const el = e.target;
    if (el.id === "teacherName") return markDirty("teacherName", el.value);
    if (el.dataset.path) {
      markDirty(el.dataset.path, el.value);
      if (el.tagName === "TEXTAREA") autoGrow(el);
      refreshUnitState(el.closest(".unit"));
    }
  });
  v.addEventListener("focusout", e => { if (e.target.matches("textarea,input")) scheduleSave(150); });
  $$("textarea", v).forEach(autoGrow);

  $("#backBtn").onclick = async () => { await flushSave(); go("list"); };
  $("#previewBtn").onclick = async () => { await flushSave(); openPreview(st.batch); };
  $("#submitBtn") && ($("#submitBtn").onclick = submitFlow);
  $("#lockBtn") && ($("#lockBtn").onclick = async () => {
    await flushSave();
    if (!(await confirmBox("Approve & Lock?", "Lock hone ke baad teacher is SOS mein changes nahi kar sakegi.", "Lock"))) return;
    await S.updateBatch(st.batchId, { status: "locked", lockedBy: st.user.email || "" });
    toast("SOS locked ✓", "ok");
  });
  $("#unlockBtn") && ($("#unlockBtn").onclick = async () => {
    await S.updateBatch(st.batchId, { status: "submitted" });
    toast("SOS unlocked", "ok");
  });
}
function rememberOpen() {
  const open = $$(".week.open").map(w => +w.dataset.week);
  sessionStorage.setItem("open_" + st.batchId, JSON.stringify(open));
}
function autoGrow(t) { t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight + 2, 260) + "px"; }
function refreshUnitState(unitEl) {
  if (!unitEl) return;
  const any = $$("textarea", unitEl).some(t => t.value.trim());
  unitEl.classList.toggle("filled", any);
  const wEl = unitEl.closest(".week");
  const n = $$(".unit.filled", wEl).length;
  wEl.querySelector(".prog").textContent = `${n}/${st.settings.unitsPerWeek} units`;
}

function setSaveState(txt, cls = "") {
  const e = $("#saveState"); if (e) { e.textContent = txt; e.className = "save-state " + cls; }
}
function markDirty(path, val) {
  st.dirty[path] = val;
  setSaveState("Saving…", "busy");
  scheduleSave(900);
}
function scheduleSave(ms) {
  clearTimeout(st.saveTimer);
  st.saveTimer = setTimeout(flushSave, ms);
}
async function flushSave() {
  clearTimeout(st.saveTimer);
  if (!st.batchId || !Object.keys(st.dirty).length) return;
  if (st.saving) { await new Promise(r => setTimeout(r, 200)); return flushSave(); }
  const changes = { ...st.dirty };
  st.saving = true;
  try {
    await S.updateBatch(st.batchId, changes);
    for (const [k, v] of Object.entries(changes)) if (st.dirty[k] === v) delete st.dirty[k];
    if (!Object.keys(st.dirty).length) setSaveState(navigator.onLine ? "All changes saved ✓" : "Saved offline — will sync", "ok");
  } catch (e) {
    console.error(e);
    setSaveState("Save failed — retrying", "err");
    toast(e.code === "permission-denied" ? "Permission nahi hai (SOS lock ho sakti hai)" : "Save nahi hua, dobara koshish…", "err");
    if (e.code !== "permission-denied") setTimeout(flushSave, 3000);
    else st.dirty = {};
  } finally { st.saving = false; }
}

// Dosre teacher/device ki changes live dikhana — jo field aap likh rahe hain usko nahi chherta
function applyRemote(b) {
  if (st.renderedStatus !== b.status) return renderEditor(true);
  const active = document.activeElement;
  $$("[data-path]").forEach(el => {
    const p = el.dataset.path;
    if (p in st.dirty || el === active) return;
    const val = p.split(".").reduce((o, k) => (o == null ? undefined : o[k]), b) ?? "";
    if (el.value !== val) {
      el.value = val;
      if (el.tagName === "TEXTAREA") { autoGrow(el); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1200); }
      refreshUnitState(el.closest(".unit"));
    }
  });
  const tn = $("#teacherName");
  if (tn && tn !== active && !("teacherName" in st.dirty) && tn.value !== (b.teacherName || "")) tn.value = b.teacherName || "";
}

async function submitFlow() {
  const tn = $("#teacherName");
  const name = tn.value.trim();
  if (!name) {
    tn.focus(); tn.classList.add("invalid"); setTimeout(() => tn.classList.remove("invalid"), 1500);
    toast("Submit se pehle apna naam likhein", "err");
    tn.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const cols = textCols();
  let filled = 0;
  for (let w = 1; w <= st.settings.weeks; w++) for (let u = 1; u <= st.settings.unitsPerWeek; u++)
    if (cols.some(c => String(getVal(`rows.${rk(w, u)}.${c.key}`)).trim())) filled++;
  const ok = await confirmBox("Submit SOS?",
    `<b>${esc(st.batch.cls)} · ${esc(st.batch.subject)} · ${esc(st.batch.month)}</b><br>Teacher: <b>${esc(name)}</b><br>${filled} units filled.<br><br>Submit ke baad bhi aap "Saved SOS" se isay khol kar changes kar sakti hain${st.settings.teacherCanEditSubmitted ? "" : " (agar admin ijazat de)"}.`, "Submit");
  if (!ok) return;
  st.dirty.teacherName = name;
  await flushSave();
  try {
    await S.updateBatch(st.batchId, {
      status: "submitted", teacherName: name,
      submittedAt: S.getMode() === "local" ? Date.now() : new Date()
    });
    toast("SOS submit ho gayi ✓", "ok");
  } catch (e) { toast("Submit failed: " + e.message, "err"); }
}

// ------------------------------------------------------------------ list
function renderList() {
  const s = st.settings; if (!s) return;
  const f = st.listFilter;
  const sessions = s.sessions.map(x => x.name);
  if (!f.session || !sessions.includes(f.session)) f.session = visible(s.sessions)[0] || sessions[0];
  const opt = (list, val, all) => `<option value="">${all}</option>` + list.map(v => `<option ${v === val ? "selected" : ""}>${esc(v)}</option>`).join("");
  $("#view").innerHTML = `
  <section class="container">
    <div class="page-head row">
      <div><h1>Saved SOS</h1><p class="muted">Sab saved batches — open, edit ya print karein.</p></div>
      <button class="btn primary" data-new>＋ New SOS</button>
    </div>
    <div class="card filters">
      <select data-f="session">${sessions.map(v => `<option ${v === f.session ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>
      <select data-f="month">${opt(s.months.map(x => x.name), f.month, "All months")}</select>
      <select data-f="cls">${opt(s.classes.map(x => x.name), f.cls, "All classes")}</select>
      <select data-f="subject">${opt(s.subjects.map(x => x.name), f.subject, "All subjects")}</select>
      <select data-f="status">${opt(["draft", "submitted", "locked"], f.status, "All status")}</select>
      <input data-f="q" type="search" placeholder="Search teacher…" value="${esc(f.q || "")}">
    </div>
    <div class="stats" id="stats"></div>
    <div id="listBody"><div class="loading">Loading…</div></div>
  </section>`;
  $("[data-new]").onclick = () => go("home");
  let all = [];
  const draw = () => {
    const ord = arr => (arr || []).map(x => x.name);
    const mo = ord(s.months), co = ord(s.classes), so = ord(s.subjects);
    const q = (f.q || "").toLowerCase();
    const rows = all.filter(b =>
      (!f.month || b.month === f.month) && (!f.cls || b.cls === f.cls) &&
      (!f.subject || b.subject === f.subject) && (!f.status || b.status === f.status) &&
      (!q || (b.teacherName || "").toLowerCase().includes(q)))
      .sort((a, b) => (mo.indexOf(a.month) - mo.indexOf(b.month)) || (co.indexOf(a.cls) - co.indexOf(b.cls)) || (so.indexOf(a.subject) - so.indexOf(b.subject)));
    const cnt = st2 => all.filter(b => (b.status || "draft") === st2).length;
    $("#stats").innerHTML = `
      <div class="stat"><b>${all.length}</b><span>Total</span></div>
      <div class="stat"><b>${cnt("draft")}</b><span>Draft</span></div>
      <div class="stat"><b>${cnt("submitted")}</b><span>Submitted</span></div>
      <div class="stat"><b>${cnt("locked")}</b><span>Locked</span></div>`;
    if (!rows.length) { $("#listBody").innerHTML = `<div class="empty card">Koi SOS nahi mili. Filters change karein ya New SOS banayein.</div>`; return; }
    $("#listBody").innerHTML = `<div class="blist">` + rows.map(b => {
      const t = S.tsToMs(b.updatedAt);
      const cols = textCols();
      let n = 0; const tot = s.weeks * s.unitsPerWeek;
      for (let w = 1; w <= s.weeks; w++) for (let u = 1; u <= s.unitsPerWeek; u++)
        if (cols.some(c => String(b.rows?.[rk(w, u)]?.[c.key] || "").trim())) n++;
      return `
      <div class="bitem card" data-id="${esc(b.id)}">
        <div class="bi-main" data-open>
          <div class="bi-title">${esc(b.cls)} · ${esc(b.subject)}</div>
          <div class="bi-sub">${esc(b.month)} · ${esc(b.session)}${b.teacherName ? " · " + esc(b.teacherName) : ""}</div>
          <div class="bi-meta">${statusBadge(b.status)}<span class="muted">${n}/${tot} units</span>${t ? `<span class="muted">· ${timeAgo(t)}</span>` : ""}</div>
          <div class="pbar"><i style="width:${Math.round(n / tot * 100)}%"></i></div>
        </div>
        <div class="bi-actions">
          <button class="btn sm primary" data-open>Open</button>
          <button class="btn sm ghost" data-print>Print</button>
          ${isStaff() ? (b.status === "locked" ? `<button class="btn sm ghost" data-unlock>Unlock</button>` : `<button class="btn sm ghost" data-lock>Lock</button>`) : ""}
          ${isAdmin() ? `<button class="btn sm ghost danger-t" data-del>Delete</button>` : ""}
        </div>
      </div>`;
    }).join("") + `</div>`;
  };
  const sub = () => {
    if (st.unsubList) st.unsubList();
    st.unsubList = S.watchBatches(f.session, (list, err) => {
      if (err) { $("#listBody").innerHTML = `<div class="card">Load error: ${esc(err.message)}</div>`; return; }
      all = list; draw();
    });
  };
  sub();
  $$("[data-f]").forEach(el => el.addEventListener(el.tagName === "INPUT" ? "input" : "change", () => {
    f[el.dataset.f] = el.value;
    localStorage.setItem("sos_list_filter", JSON.stringify(f));
    if (el.dataset.f === "session") sub(); else draw();
  }));
  $("#listBody").onclick = async e => {
    const item = e.target.closest(".bitem"); if (!item) return;
    const id = item.dataset.id;
    const b = all.find(x => x.id === id);
    if (e.target.closest("[data-print]")) return openPreview(b);
    if (e.target.closest("[data-lock]")) { await S.updateBatch(id, { status: "locked", lockedBy: st.user.email || "" }); return toast("Locked ✓", "ok"); }
    if (e.target.closest("[data-unlock]")) { await S.updateBatch(id, { status: "submitted" }); return toast("Unlocked", "ok"); }
    if (e.target.closest("[data-del]")) {
      if (await confirmBox("Delete SOS?", `<b>${esc(b.cls)} · ${esc(b.subject)} · ${esc(b.month)}</b> hamesha ke liye delete ho jayegi. Ye wapas nahi aa sakti.`, "Delete", true)) {
        await S.deleteBatch(id); toast("Deleted", "ok");
      }
      return;
    }
    if (e.target.closest("[data-open]")) openBatch(id);
  };
}
function timeAgo(ms) {
  const d = (Date.now() - ms) / 1000;
  if (d < 60) return "just now";
  if (d < 3600) return Math.floor(d / 60) + " min ago";
  if (d < 86400) return Math.floor(d / 3600) + " hr ago";
  return new Date(ms).toLocaleDateString();
}

// ------------------------------------------------------------------ print preview
function openPreview(b) {
  if (!b) return;
  const html = renderSheet(b, st.settings);
  modal(`
    <div class="pv-head">
      <h3>Print Preview <span class="muted">— A4</span></h3>
      <div class="pv-actions">
        <label class="tgl"><input type="checkbox" id="pvEmpty" ${st.settings.printEmptyRows ? "checked" : ""}> Empty rows</label>
        <button class="btn ghost" data-x>Close</button>
        <button class="btn primary" id="doPrint">🖨 Print / Save PDF</button>
      </div>
    </div>
    <div class="pv-wrap"><div class="pv-scale" id="pvScale">${html}</div></div>`, c => {
    c.classList.add("wide");
    const draw = async () => {
      const opts = { printEmptyRows: $("#pvEmpty").checked };
      try { await Promise.all([document.fonts.load('700 20px "SOS Serif"'), document.fonts.load('400 12px "SOS Sans"'), document.fonts.load('700 12px "SOS Sans"')]); await document.fonts.ready; } catch {}
      if (!$("#pvScale")) return;
      $("#pvScale").innerHTML = renderSheet(b, st.settings, opts);
      fitSheet($("#pvScale .a4"));
      scalePreview();
    };
    const scalePreview = () => {
      const wrap = c.querySelector(".pv-wrap"), sc = $("#pvScale");
      if (!wrap || !sc || !sc.firstElementChild) return;
      const pageW = sc.firstElementChild.offsetWidth;
      const k = Math.min(1, (wrap.clientWidth - 16) / pageW);
      sc.style.transform = `scale(${k})`;
      sc.style.height = sc.firstElementChild.offsetHeight * k + "px";
      sc.style.width = pageW * k + "px";
    };
    requestAnimationFrame(() => $("#pvScale") && draw());
    $("#pvEmpty").onchange = draw;
    c.querySelector("[data-x]").onclick = () => { c.classList.remove("wide"); closeModal(); };
    $("#doPrint").onclick = () => {
      const page = $("#pvScale .a4");
      $("#printRoot").innerHTML = page.outerHTML;
      document.title = `SOS - ${b.cls} - ${b.subject} - ${b.month} ${b.session}`;
      setTimeout(() => { window.print(); document.title = "SOS Work Sheet — The Royal School Gojra"; }, 50);
    };
    window.addEventListener("resize", scalePreview, { once: true });
  });
}

// ------------------------------------------------------------------ settings (admin)
function renderSettings() {
  if (!isAdmin()) return go("home");
  const s = JSON.parse(JSON.stringify(st.settings));
  const tab = sessionStorage.getItem("set_tab") || "general";
  $("#view").innerHTML = `
  <section class="container">
    <div class="page-head row">
      <div><h1>Settings</h1><p class="muted">Lists, form ke columns, signatures aur users/roles — sab yahan se control karein.</p></div>
      <button class="btn primary" id="saveSet">Save Settings</button>
    </div>
    <div class="tabs" id="tabs">
      ${[["general", "General"], ["lists", "Class / Subject / Month"], ["columns", "Form Columns"], ["sigs", "Signatures"], ["users", "Users"], ["backup", "Backup"]]
        .map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? "active" : ""}">${l}</button>`).join("")}
    </div>
    <div id="tabBody"></div>
  </section>`;
  const body = $("#tabBody");
  let unsaved = false;
  const markUnsaved = () => { unsaved = true; $("#saveSet").classList.add("pulse"); };

  const listEditor = (key, title) => `
    <div class="card">
      <div class="le-head"><h3>${title}</h3><span class="muted">${s[key].length} items</span></div>
      <div class="le" data-list="${key}">
        ${s[key].map((it, i) => `
          <div class="le-row ${it.hidden ? "is-hidden" : ""}" data-i="${i}">
            <input value="${esc(it.name)}" data-act="rename">
            <button class="icon" data-act="up" title="Move up">↑</button>
            <button class="icon" data-act="down" title="Move down">↓</button>
            <button class="icon ${it.hidden ? "off" : ""}" data-act="hide" title="${it.hidden ? "Show" : "Hide"}">${it.hidden ? "🚫" : "👁"}</button>
            <button class="icon danger-t" data-act="del" title="Delete">✕</button>
          </div>`).join("")}
      </div>
      <form class="le-add" data-add="${key}"><input placeholder="Add new…" required><button class="btn sm dark">Add</button></form>
      <p class="hint">Hidden items teachers ke dropdown mein nazar nahi aate, magar purani SOS mein mehfooz rehte hain.</p>
    </div>`;

  const draw = t => {
    sessionStorage.setItem("set_tab", t);
    $$("#tabs button").forEach(b => b.classList.toggle("active", b.dataset.tab === t));
    if (st.unsubRoles && t !== "users") { st.unsubRoles(); st.unsubRoles = null; }
    if (t === "general") body.innerHTML = `
      <div class="card stack">
        <div class="grid-2">
          <label>School Name (print par sab se upar)<input data-k="schoolName" value="${esc(s.schoolName)}"></label>
          <label>Weeks per month<input type="number" min="1" max="6" data-k="weeks" value="${s.weeks}"></label>
          <label>Units per week<input type="number" min="1" max="12" data-k="unitsPerWeek" value="${s.unitsPerWeek}"></label>
        </div>
        <label class="tgl"><input type="checkbox" data-k="printEmptyRows" ${s.printEmptyRows ? "checked" : ""}> Print mein khaali units bhi dikhayein (format jaisa)</label>
        <label class="tgl"><input type="checkbox" data-k="printTeacherName" ${s.printTeacherName ? "checked" : ""}> Print par Teacher ka naam dikhayein</label>
        <label class="tgl"><input type="checkbox" data-k="teacherCanEditSubmitted" ${s.teacherCanEditSubmitted ? "checked" : ""}> Submit ke baad bhi teacher changes kar sake (lock hone tak)</label>
      </div>`;
    if (t === "lists") body.innerHTML = `<div class="grid-2 top">${listEditor("sessions", "Sessions")}${listEditor("months", "Months")}${listEditor("classes", "Classes")}${listEditor("subjects", "Subjects")}</div>`;
    if (t === "columns") body.innerHTML = `
      <div class="card">
        <div class="le-head"><h3>Form & Print Columns</h3></div>
        <div class="le" data-cols>
          ${s.columns.map((c, i) => `
            <div class="le-row ${c.show ? "" : "is-hidden"}" data-i="${i}">
              <input value="${esc(c.label)}" data-act="rename">
              <span class="tag">${c.builtin ? "built-in" : "custom"}</span>
              <button class="icon" data-act="up">↑</button>
              <button class="icon" data-act="down">↓</button>
              <button class="icon ${c.show ? "" : "off"}" data-act="hide" title="${c.show ? "Hide" : "Show"}">${c.show ? "👁" : "🚫"}</button>
              ${c.builtin ? `<span class="icon ph"></span>` : `<button class="icon danger-t" data-act="del">✕</button>`}
            </div>`).join("")}
        </div>
        <form class="le-add" data-addcol><input placeholder="New column (e.g. Activity, Resources)" required><button class="btn sm dark">Add Column</button></form>
        <p class="hint">Naya column form aur print dono mein aa jata hai. Kisi column ko hide karne se data delete nahi hota.</p>
      </div>`;
    if (t === "sigs") body.innerHTML = `
      <div class="card">
        <div class="le-head"><h3>Print Signatures</h3></div>
        <div class="le" data-sigs>
          ${s.signatures.map((g, i) => `
            <div class="le-row ${g.show ? "" : "is-hidden"}" data-i="${i}">
              <input value="${esc(g.label)}" data-act="rename">
              <button class="icon" data-act="up">↑</button>
              <button class="icon" data-act="down">↓</button>
              <button class="icon ${g.show ? "" : "off"}" data-act="hide">${g.show ? "👁" : "🚫"}</button>
              <button class="icon danger-t" data-act="del">✕</button>
            </div>`).join("")}
        </div>
        <form class="le-add" data-addsig><input placeholder="e.g. Head of Department Signature" required><button class="btn sm dark">Add</button></form>
      </div>`;
    if (t === "users") drawUsers();
    if (t === "backup") body.innerHTML = `
      <div class="card stack">
        <h3>Backup</h3>
        <p class="muted">Is session ki tamam SOS aur settings ki JSON file download karein.</p>
        <div><button class="btn dark" id="dlBackup">Download Backup (.json)</button></div>
      </div>`;
    bindTab(t);
  };

  function drawUsers() {
    const fbMode = S.getMode() === "firebase";
    body.innerHTML = `
      <div class="grid-2 top">
        <div class="card stack">
          <h3>Naya User banayein</h3>
          <p class="muted">Sirf wohi log app use kar sakte hain jinka yahan account bana ho. Har teacher ka apna username aur password banayein.</p>
          <form id="roleForm" class="stack">
            <label>Poora Naam<input name="name" required placeholder="e.g. Ms. Sana Iqbal"></label>
            <label>Username<input name="email" required autocapitalize="none" spellcheck="false" placeholder="e.g. sana (sirf chhote huroof aur numbers)"></label>
            <label>Role<select name="role">
              <option value="teacher">Teacher: SOS banana, edit aur submit</option>
              <option value="coordinator">Coordinator: sab SOS dekhna, lock/unlock, edit</option>
              <option value="admin">Admin: sab kuch, settings aur users bhi</option></select></label>
            ${fbMode ? `<label>Password (kam az kam 6 characters)<input name="password" type="text" minlength="6" placeholder="Naye user ke liye zaroori"></label>
            <p class="hint">Pehle se bane user ka sirf role ya naam badalna ho to password khaali chhor dein.</p>` : ""}
            <button class="btn primary">Save User</button>
          </form>
        </div>
        <div class="card">
          <h3>Users</h3>
          <div id="roleList" class="le"><div class="loading">Loading…</div></div>
          <p class="hint">✕ dabane se us user ka access foran khatam ho jata hai. Password bhool jaye to user hata kar naye username se dobara banayein.</p>
          <table class="perm">
            <tr><th>Permission</th><th>Teacher</th><th>Coord.</th><th>Admin</th></tr>
            <tr><td>SOS banana / edit</td><td>✓</td><td>✓</td><td>✓</td></tr>
            <tr><td>Locked SOS edit</td><td>—</td><td>✓</td><td>✓</td></tr>
            <tr><td>Approve / Lock</td><td>—</td><td>✓</td><td>✓</td></tr>
            <tr><td>Delete SOS</td><td>—</td><td>—</td><td>✓</td></tr>
            <tr><td>Settings & Users</td><td>—</td><td>—</td><td>✓</td></tr>
          </table>
        </div>
      </div>`;
    if (st.unsubRoles) st.unsubRoles();
    st.unsubRoles = S.watchRoles(list => {
      const el = $("#roleList"); if (!el) return;
      const ord = { admin: 0, coordinator: 1, teacher: 2 };
      list.sort((a, b) => (ord[a.role] - ord[b.role]) || (a.name || a.email).localeCompare(b.name || b.email));
      el.innerHTML = list.length ? list.map(r => `
        <div class="le-row"><div class="grow"><b>${esc(r.name || S.toUsername(r.email))}</b><div class="muted sm">${esc(S.toUsername(r.email))}</div></div>
        <span class="tag ${r.role}">${r.role}</span>
        ${r.email === (st.user.email || "").toLowerCase() ? "" : `<button class="icon danger-t" data-rm="${esc(r.email)}" title="Access khatam">✕</button>`}</div>`).join("")
        : `<p class="muted">Abhi koi user nahi.</p>`;
      $$("[data-rm]", el).forEach(b => b.onclick = async () => {
        if (await confirmBox("Access khatam karein?", `<b>${esc(S.toUsername(b.dataset.rm))}</b> ab app mein login nahi kar sakega. Us ki banai hui SOS mehfooz rahengi.`, "Remove", true)) {
          await S.removeRole(b.dataset.rm); toast("Access removed", "ok");
        }
      });
    });
    $("#roleForm").onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      if (!f.email.includes("@") && !/^[a-z0-9._-]{3,}$/i.test(f.email.trim())) return toast("Username: kam az kam 3 huroof, sirf a-z, 0-9, . _ -", "err");
      const btn = e.target.querySelector("button"); btn.disabled = true;
      try {
        if (f.password) {
          try { await S.createStaffAccount(f.email, f.password); }
          catch (err) {
            if (String(err.code).includes("email-already-in-use")) toast("Ye username pehle se mojood hai — sirf role/naam update hua (password wohi purana)", "");
            else throw err;
          }
        } else if (fbMode && !(await confirmBox("Password ke baghair?", "Agar ye naya user hai to password zaroori hai. Sirf mojooda user ka role/naam update karna hai?", "Haan, update"))) { btn.disabled = false; return; }
        await S.setRole(f.email, f.role, f.name);
        e.target.reset(); toast(`User saved ✓ — username: ${S.toUsername(S.toEmail(f.email))}`, "ok");
      } catch (err) { toast(err.message, "err"); }
      btn.disabled = false;
    };
  }

  function bindTab(t) {
    $$("[data-k]", body).forEach(el => el.addEventListener("input", () => {
      const k = el.dataset.k;
      s[k] = el.type === "checkbox" ? el.checked : el.type === "number" ? Math.max(1, +el.value || 1) : el.value;
      markUnsaved();
    }));
    const rowOps = (arr, container, labelKey, hideKey, invert) => {
      container.addEventListener("input", e => {
        if (e.target.dataset.act !== "rename") return;
        const i = +e.target.closest(".le-row").dataset.i;
        arr[i][labelKey] = e.target.value; markUnsaved();
      });
      container.addEventListener("click", async e => {
        const b = e.target.closest("button[data-act]"); if (!b) return;
        const i = +b.closest(".le-row").dataset.i;
        const a = b.dataset.act;
        if (a === "up" && i > 0) [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
        else if (a === "down" && i < arr.length - 1) [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]];
        else if (a === "hide") arr[i][hideKey] = !arr[i][hideKey];
        else if (a === "del") {
          if (!(await confirmBox("Delete?", `"${esc(arr[i][labelKey])}" list se hata diya jayega.`, "Delete", true))) return;
          arr.splice(i, 1);
        } else return;
        markUnsaved(); draw(t);
      });
    };
    $$("[data-list]", body).forEach(c => rowOps(s[c.dataset.list], c, "name", "hidden"));
    $$("[data-add]", body).forEach(f => f.onsubmit = e => {
      e.preventDefault();
      const v = f.querySelector("input").value.trim(); if (!v) return;
      const arr = s[f.dataset.add];
      if (arr.some(x => x.name.toLowerCase() === v.toLowerCase())) return toast("Ye pehle se mojood hai", "err");
      arr.push({ name: v, hidden: false }); markUnsaved(); draw(t);
    });
    const cc = $("[data-cols]", body);
    if (cc) {
      rowOps(s.columns, cc, "label", "show");
      $("[data-addcol]").onsubmit = e => {
        e.preventDefault();
        const v = e.target.querySelector("input").value.trim(); if (!v) return;
        s.columns.push({ key: "c_" + Date.now().toString(36), label: v, show: true, builtin: false });
        markUnsaved(); draw(t);
      };
    }
    const sc = $("[data-sigs]", body);
    if (sc) {
      rowOps(s.signatures, sc, "label", "show");
      $("[data-addsig]").onsubmit = e => {
        e.preventDefault();
        const v = e.target.querySelector("input").value.trim(); if (!v) return;
        s.signatures.push({ label: v, show: true }); markUnsaved(); draw(t);
      };
    }
    const dl = $("#dlBackup");
    if (dl) dl.onclick = () => {
      const unsub = S.watchBatches(null, async list => {
        setTimeout(() => unsub && unsub(), 0);
        const blob = new Blob([await S.exportAll(list, st.settings)], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `sos-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
      });
    };
  }

  $("#tabs").onclick = e => { const b = e.target.closest("[data-tab]"); if (b) draw(b.dataset.tab); };
  $("#saveSet").onclick = async () => {
    const btn = $("#saveSet"); btn.disabled = true;
    try {
      if (!s.sessions.length || !s.classes.length || !s.subjects.length || !s.months.length) throw new Error("Har list mein kam az kam ek item hona zaroori hai");
      await S.saveSettings(s); unsaved = false; btn.classList.remove("pulse"); toast("Settings saved ✓", "ok");
    } catch (e) { toast(e.message, "err"); }
    btn.disabled = false;
  };
  draw(tab);
}
