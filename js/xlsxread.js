// Read the first sheet of an .xlsx file in the browser (no library).
// Returns rows: [{ r: rowNumber, cells: [{ c: colIndex (0 = A), v: "text" }] }]
// Formula cells give the value Excel saved with the file.

async function unzip(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("This is not an Excel (.xlsx) file.");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = {};
  const dec = new TextDecoder();
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    files[name] = { method, csize, off };
    p += 46 + nlen + xlen + clen;
  }
  const raw = name => {
    const f = files[name]; if (!f) return null;
    const ln = dv.getUint16(f.off + 26, true), lx = dv.getUint16(f.off + 28, true);
    const data = u8.subarray(f.off + 30 + ln + lx, f.off + 30 + ln + lx + f.csize);
    return f.method === 0 ? new Blob([data]) : new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
  };
  const read = async name => { const b = await raw(name); return b ? await b.text() : null; };
  const readBlob = async name => await raw(name);
  return { names: Object.keys(files), read, readBlob };
}

const colIndex = ref => { const m = /^([A-Z]+)/.exec(ref); let n = 0; for (const ch of m[1]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
const unxml = s => String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&amp;/g, "&");
const texts = x => [...String(x).matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => unxml(m[1])).join("");

// path helpers for relationship targets
const dirOf = p => p.replace(/[^/]*$/, "");
const relsOf = p => dirOf(p) + "_rels/" + p.split("/").pop() + ".rels";
function resolve(base, target) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = (dirOf(base) + target).split("/"), out = [];
  for (const x of parts) { if (x === "..") out.pop(); else if (x && x !== ".") out.push(x); }
  return out.join("/");
}
const relMap = xml => { const m = {}; for (const r of String(xml || "").matchAll(/<Relationship\b([^>]*)\/?>/g)) { const id = /\bId="([^"]+)"/.exec(r[1])?.[1], t = /\bTarget="([^"]+)"/.exec(r[1])?.[1]; if (id && t) m[id] = t; } return m; };

export async function readXlsx(file) {
  const z = await unzip(await file.arrayBuffer());
  // first sheet in the workbook's order
  let sheetPath = "xl/worksheets/sheet1.xml";
  try {
    const wb = await z.read("xl/workbook.xml"), rels = await z.read("xl/_rels/workbook.xml.rels");
    const rid = /<sheet\b[^>]*r:id="([^"]+)"/.exec(wb)?.[1];
    const target = rid && new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)?.[1]
      || rid && new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${rid}"`).exec(rels)?.[1];
    if (target) sheetPath = target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
  } catch {}
  const sst = [];
  const ss = await z.read("xl/sharedStrings.xml");
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) sst.push(texts(m[1]));
  const xml = await z.read(sheetPath);
  if (!xml) throw new Error("Couldn't find a sheet in this file.");
  const rows = [];
  for (const rm of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const r = +(/\br="(\d+)"/.exec(rm[1])?.[1] || rows.length + 1);
    const cells = [];
    for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const at = cm[1], body = cm[2] || "";
      const ref = /\br="([A-Z]+\d+)"/.exec(at)?.[1]; if (!ref) continue;
      const t = /\bt="([^"]+)"/.exec(at)?.[1] || "n";
      const vRaw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let v = "";
      if (t === "s") v = sst[+vRaw] ?? "";
      else if (t === "inlineStr") v = texts(body);
      else if (vRaw != null) v = unxml(vRaw);
      v = String(v).replace(/\s+$/g, "").replace(/^\s+/g, "");
      if (v !== "") cells.push({ c: colIndex(ref), v });
    }
    if (cells.length) rows.push({ r, cells: cells.sort((a, b) => a.c - b.c) });
  }
  // pictures placed on the sheet (rows and columns are 1-based / 0-based like the cells)
  const images = [];
  try {
    const srels = relMap(await z.read(relsOf(sheetPath)));
    for (const t of Object.values(srels).filter(t => /drawings\/drawing\d+\.xml$/.test(t))) {
      const dPath = resolve(sheetPath, t);
      const dxml = await z.read(dPath); if (!dxml) continue;
      const drels = relMap(await z.read(relsOf(dPath)));
      for (const a of dxml.matchAll(/<xdr:(twoCellAnchor|oneCellAnchor)\b[\s\S]*?<\/xdr:\1>/g)) {
        const x = a[0];
        if (!/<xdr:pic\b/.test(x)) continue;
        const from = /<xdr:from>\s*<xdr:col>(\d+)<\/xdr:col>[\s\S]*?<xdr:row>(\d+)<\/xdr:row>/.exec(x);
        const to = /<xdr:to>\s*<xdr:col>(\d+)<\/xdr:col>[\s\S]*?<xdr:row>(\d+)<\/xdr:row>/.exec(x);
        const emb = /r:embed="([^"]+)"/.exec(x)?.[1];
        if (!from || !emb || !drels[emb]) continue;
        const mPath = resolve(dPath, drels[emb]);
        const blob = await z.readBlob(mPath); if (!blob) continue;
        const ext = (mPath.split(".").pop() || "").toLowerCase();
        if (!["png", "jpg", "jpeg", "gif", "bmp", "webp"].includes(ext)) continue;
        const type = ext === "jpg" ? "image/jpeg" : "image/" + ext;
        images.push({ row: +from[2] + 1, col: +from[1], toRow: (to ? +to[2] : +from[2]) + 1, toCol: to ? +to[1] : +from[1], blob: new Blob([blob], { type }), name: mPath.split("/").pop() });
      }
    }
  } catch (e) { console.warn("pictures", e); }
  rows.images = images;
  return rows;
}
