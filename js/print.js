// A4 print sheet — Excel format jaisa:
// School name → Subject / Class / Month → table (Day & Date, Week, Unit, Class Work, Home Work) → Signatures
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nl = s => esc(s).replace(/\n/g, "<br>");
const pad = n => String(n).padStart(2, "0");
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d)) return esc(iso);
  return `${DAYS[d.getDay()]}, ${pad(d.getDate())}-${MON[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

export function renderSheet(b, s, opts = {}) {
  const printEmpty = opts.printEmptyRows ?? s.printEmptyRows;
  const cols = s.columns.filter(c => c.show);
  const textCols = cols.filter(c => !["date", "week", "unit"].includes(c.key));
  // Column widths (%) — fixed narrow columns, baqi jagah text columns mein barabar
  const fixed = { date: 14, week: 8.5, unit: 6 };
  const used = cols.reduce((a, c) => a + (fixed[c.key] || 0), 0);
  const tw = textCols.length ? (100 - used) / textCols.length : 0;
  const width = c => (fixed[c.key] ?? tw).toFixed(2) + "%";

  let body = "";
  for (let w = 1; w <= s.weeks; w++) {
    const units = [];
    for (let u = 1; u <= s.unitsPerWeek; u++) {
      const r = b.rows?.[`w${w}u${u}`] || {};
      const has = textCols.some(c => String(r[c.key] || "").trim()) || r.date;
      if (printEmpty || has) units.push({ u, r });
    }
    if (!units.length) continue;
    units.forEach(({ u, r }, i) => {
      body += `<tr class="${i === 0 ? "wk-start" : ""}">` + cols.map(c => {
        if (c.key === "week") return i === 0 ? `<td class="c-week" rowspan="${units.length}"><span>Week ${pad(w)}</span></td>` : "";
        if (c.key === "unit") return `<td class="c-unit">${u}</td>`;
        if (c.key === "date") return `<td class="c-date">${fmtDate(r.date)}</td>`;
        return `<td class="c-text">${nl(r[c.key])}</td>`;
      }).join("") + `</tr>`;
    });
  }
  if (!body) body = `<tr><td colspan="${cols.length}" class="c-empty">No entries</td></tr>`;

  const sigs = s.signatures.filter(x => x.show);
  const teacherLine = s.printTeacherName && b.teacherName
    ? `<div class="p-prepared">Prepared by: <b>${esc(b.teacherName)}</b></div>` : "";

  return `
  <div class="a4">
    <div class="sheet">
      <header class="p-head">
        <div class="p-school">${esc(s.schoolName)}</div>
        ${s.subtitle ? `<div class="p-sub">${esc(s.subtitle)}</div>` : ""}
      </header>
      <table class="p-meta">
        <tr>
          <td><span>Subject</span><b>${esc(b.subject)}</b></td>
          <td><span>Class</span><b>${esc(b.cls)}</b></td>
          <td><span>Month</span><b>${esc(b.month)}</b></td>
          <td><span>Session</span><b>${esc(b.session)}</b></td>
        </tr>
      </table>
      <table class="p-grid">
        <colgroup>${cols.map(c => `<col style="width:${width(c)}">`).join("")}</colgroup>
        <thead><tr>${cols.map(c => `<th>${esc(c.label)}</th>`).join("")}</tr></thead>
        <tbody>${body}</tbody>
      </table>
      ${teacherLine}
      <div class="p-sigs" style="grid-template-columns:repeat(${Math.min(Math.max(sigs.length, 1), 2)},1fr)">
        ${sigs.map(g => `<div class="p-sig"><div class="line"></div><div>${esc(g.label)}</div></div>`).join("")}
      </div>
    </div>
  </div>`;
}

// Content ko ek A4 page mein fit karna: pehle font chhota, phir zarurat ho to scale.
export function fitSheet(page) {
  if (!page) return;
  const sheet = page.querySelector(".sheet");
  const mm = 96 / 25.4;
  const maxH = 277 * mm;      // A4 297mm - 2 x 10mm margins
  let fs = 10.5;
  sheet.style.setProperty("--fs", fs + "pt");
  sheet.style.transform = "";
  sheet.style.width = "";
  // Agar jagah bachti hai to rows ko thora ooncha kar dein (zyada readable)
  let pad = 1.6;
  sheet.style.setProperty("--rp", pad + "mm");
  while (sheet.scrollHeight > maxH && fs > 7) {
    fs -= 0.25; sheet.style.setProperty("--fs", fs + "pt");
    if (pad > 0.6) { pad -= 0.1; sheet.style.setProperty("--rp", pad + "mm"); }
  }
  if (sheet.scrollHeight <= maxH) {
    // Khaali jagah bachi ho to row height barha kar page bhar dein
    while (pad < 4.5) {
      sheet.style.setProperty("--rp", (pad + 0.2) + "mm");
      if (sheet.scrollHeight > maxH) { sheet.style.setProperty("--rp", pad + "mm"); break; }
      pad += 0.2;
    }
  } else {
    const k = maxH / sheet.scrollHeight;
    sheet.style.transformOrigin = "top left";
    sheet.style.transform = `scale(${k})`;
    sheet.style.width = (100 / k) + "%";
  }
}
