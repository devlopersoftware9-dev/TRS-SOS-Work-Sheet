// A4 print sheet matching the school's Excel format:
// School name → Subject / Class / Month → table (Day & Date, Week, Unit, Class Work, Home Work) → Signatures
// Every teacher's print looks identical: same fonts, row height and column widths.
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nl = s => esc(String(s ?? "").trim()).replace(/\n/g, "<br>");
const pad = n => String(n).padStart(2, "0");

export function renderSheet(b, s, opts = {}) {
  const printEmpty = opts.printEmptyRows ?? s.printEmptyRows;
  const cols = s.columns.filter(c => c.show);
  const textCols = cols.filter(c => !["date", "week", "unit"].includes(c.key));
  // Fixed narrow columns; remaining width split equally between text columns
  const fixed = { date: 15, week: 9, unit: 5.5 };
  const used = cols.reduce((a, c) => a + (fixed[c.key] || 0), 0);
  const tw = textCols.length ? (100 - used) / textCols.length : 0;
  const width = c => (fixed[c.key] ?? tw).toFixed(2) + "%";

  let body = "", nRows = 0;
  for (let w = 1; w <= s.weeks; w++) {
    const units = [];
    for (let u = 1; u <= s.unitsPerWeek; u++) {
      const r = b.rows?.[`w${w}u${u}`] || {};
      const has = textCols.some(c => String(r[c.key] || "").trim());
      if (printEmpty || has) units.push({ u, r });
    }
    if (!units.length) continue;
    units.forEach(({ u, r }, i) => {
      nRows++;
      body += `<tr class="${i === 0 ? "wk-start" : ""}">` + cols.map(c => {
        if (c.key === "week") return i === 0 ? `<td class="c-week" rowspan="${units.length}">Week ${pad(w)}</td>` : "";
        if (c.key === "unit") return `<td class="c-unit"><div class="cell"><span>${u}</span></div></td>`;
        // Day & Date is left blank for teachers to fill in by hand
        if (c.key === "date") return `<td class="c-date"><div class="cell"></div></td>`;
        return `<td class="c-text"><div class="cell"${isRtl(r[c.key]) ? ' dir="rtl"' : ""}><span>${nl(r[c.key])}</span></div></td>`;
      }).join("") + `</tr>`;
    });
  }
  if (!body) body = `<tr><td colspan="${cols.length}" class="c-empty">No entries</td></tr>`;

  const sigs = s.signatures.filter(x => x.show);
  const teacherLine = s.printTeacherName && b.teacherName
    ? `<div class="p-prepared">Prepared by: <b>${esc(b.teacherName)}</b></div>` : "";

  return `
  <div class="a4">
    <div class="sheet" data-rows="${nRows}">
      <header class="p-head">
        <div class="p-school">${esc(s.schoolName)}</div>
      </header>
      <table class="p-meta">
        <tr>
          <td><span>Subject</span><b>${esc(b.subject)}</b></td>
          <td><span>Class</span><b>${esc(b.cls)}</b></td>
          <td><span>Month</span><b>${esc(b.month)}</b></td>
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
    <div class="p-stamp"><span>${esc(b.cls)} · ${esc(b.subject)} · ${esc(b.month)} ${esc(b.session)}</span><span class="p-time">Printed on: ${printedOn()}</span></div>
  </div>`;
}
export function printedOn(d = new Date()) {
  return d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
}

// Fit on one A4 page:
// 1) All rows get equal height; spare page space is shared between rows.
// 2) One font size for the whole table, small enough for every cell to fit its row.
// Urdu text (first letter Urdu) starts from the right side of the cell
function isRtl(t) {
  for (const ch of String(t || "")) { if (/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(ch)) return true; if (/[A-Za-z]/.test(ch)) return false; }
  return false;
}

export function fitSheet(page) {
  if (!page) return;
  const sheet = page.querySelector(".sheet");
  const n = +sheet.dataset.rows || 1;
  const mm = 96 / 25.4;
  const maxH = 277 * mm - 2;   // A4 297mm - 2 x 10mm margins
  const set = (k, v) => sheet.style.setProperty(k, v);
  sheet.style.transform = ""; sheet.style.width = "";

  // Row height: measure at 5mm per row, then share out the spare space
  set("--rh", "5mm"); set("--fs", "10pt");
  const spare = (maxH - sheet.scrollHeight) / mm;
  let rh = Math.max(5, Math.min(13, 5 + spare / n - 0.05));
  set("--rh", rh.toFixed(2) + "mm");
  while (sheet.scrollHeight > maxH && rh > 5) { rh -= 0.1; set("--rh", rh.toFixed(2) + "mm"); }

  // Font: start at 10pt and shrink while any cell overflows (minimum 7.5pt)
  const spans = [...sheet.querySelectorAll(".c-text .cell")];
  const overflow = () => spans.some(c => c.firstElementChild && c.firstElementChild.offsetHeight > c.clientHeight + 0.5);
  let fs = 10;
  while (overflow() && fs > 7.5) { fs -= 0.25; set("--fs", fs + "pt"); }
  if (overflow()) {
    // Very long text: let rows grow, then scale the page to fit
    sheet.classList.add("grow");
    if (sheet.scrollHeight > maxH) {
      const k = maxH / sheet.scrollHeight;
      sheet.style.transformOrigin = "top left";
      sheet.style.transform = `scale(${k})`;
      sheet.style.width = (100 / k) + "%";
    }
  } else sheet.classList.remove("grow");
}
