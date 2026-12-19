// Génération de fichiers sans bibliothèque : Excel (.xlsx), PDF et agenda (.ics).
// Entièrement pur : le rapport est un objet (voir buildReport dans core.js), rien n'est lu dans le DOM.

const enc = new TextEncoder();
const utf8 = (s) => enc.encode(s);
const pad2 = (n) => String(n).padStart(2, '0');
const frDate = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
const groupDigits = (n) => String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const fcfa = (n) => `${n < 0 ? '-' : ''}${groupDigits(n)}`;
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export const monthFr = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/* ===================== ZIP (sans compression) ===================== */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
const concat = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
export function zipStore(files, now = new Date()) {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((Math.max(now.getFullYear(), 1980) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const chunks = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = utf8(f.name), len = f.data.length, crc = crc32(f.data);
    const local = new Uint8Array(30 + name.length), v = new DataView(local.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true);
    v.setUint16(10, time, true); v.setUint16(12, date, true); v.setUint32(14, crc, true);
    v.setUint32(18, len, true); v.setUint32(22, len, true); v.setUint16(26, name.length, true);
    local.set(name, 30);
    chunks.push(local, f.data);
    const cen = new Uint8Array(46 + name.length), c = new DataView(cen.buffer);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true);
    c.setUint32(20, len, true); c.setUint32(24, len, true); c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    cen.set(name, 46);
    central.push(cen);
    offset += local.length + len;
  }
  const cenSize = central.reduce((n, p) => n + p.length, 0);
  const end = new Uint8Array(22), e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, cenSize, true); e.setUint32(16, offset, true);
  return concat([...chunks, ...central, end]);
}

/* ===================== Excel (.xlsx) ===================== */
const xml = (s) => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colName = (i) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const serial = (d) => { const [y, m, dd] = d.split('-').map(Number); return Date.UTC(y, m - 1, dd) / 864e5 + 25569; };
// Styles : 0 normal, 1 en-tête, 2 entier, 3 date, 4 titre, 5 gras, 6 pourcentage, 7 entier gras
const S = { head: 1, int: 2, date: 3, title: 4, bold: 5, pct: 6, intBold: 7 };
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="0.0&quot;%&quot;"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="15"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1E2A5E"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="8">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="3" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

// Une cellule est une valeur simple, ou { v, s } avec un style, ou { d: 'AAAA-MM-JJ' } pour une date.
function sheetXml(rows, { widths = [], freeze = false, filter = false } = {}) {
  const cellXml = (c, r, i) => {
    if (c === null || c === undefined || c === '') return '';
    const ref = `${colName(i)}${r + 1}`;
    const o = typeof c === 'object' ? c : { v: c };
    if (o.d) return `<c r="${ref}" s="${S.date}"><v>${serial(o.d)}</v></c>`;
    const st = o.s ? ` s="${o.s}"` : '';
    if (typeof o.v === 'number') return `<c r="${ref}"${st || ` s="${S.int}"`}><v>${Number.isFinite(o.v) ? o.v : 0}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${xml(o.v)}</t></is></c>`;
  };
  const maxCols = Math.max(1, ...rows.map((r) => r.length));
  const body = rows.map((row, r) => `<row r="${r + 1}">${row.map((c, i) => cellXml(c, r, i)).join('')}</row>`).join('');
  const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  const pane = freeze ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : '';
  const auto = filter && rows.length > 1 ? `<autoFilter ref="A1:${colName(maxCols - 1)}${rows.length}"/>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>${cols}<sheetData>${body}</sheetData>${auto}</worksheet>`;
}

export function toXlsx(report, generatedAt = new Date()) {
  const head = (...labels) => labels.map((v) => ({ v, s: S.head }));
  const r = report, s = r.summary;
  const gen = `${pad2(generatedAt.getDate())}/${pad2(generatedAt.getMonth() + 1)}/${generatedAt.getFullYear()}`;
  const num = (v, bold) => ({ v, s: bold ? S.intBold : S.int });
  const summary = [
    [{ v: 'Budget FCFA : rapport', s: S.title }],
    ['Période', `du ${frDate(r.from)} au ${frDate(r.to)}`],
    ['Généré le', gen],
    [],
    [{ v: 'Bilan de la période (FCFA)', s: S.bold }],
    ['Entrées', num(s.income)],
    ['Dépenses', num(s.expense)],
    ['Mis de côté (épargne, placements)', num(s.saved)],
    ['Évolution du disponible', num(s.left, true)],
    ['Nombre d\'opérations', num(r.count)],
    [],
    [{ v: 'Patrimoine (FCFA)', s: S.bold }],
    ['Au début de la période', num(r.patrimoineStart)],
    ['À la fin de la période', num(r.patrimoineEnd, true)],
    ['dont Disponible', num(r.groupsEnd.dispo)],
    ['dont Placé', num(r.groupsEnd.place)],
    ['dont Projet', num(r.groupsEnd.projet)],
  ];
  const ops = [head('Date', 'Type', 'Catégorie', 'Compte', 'Compte destination', 'Montant (FCFA)', 'Effet sur le patrimoine (FCFA)', 'Note')];
  for (const o of r.ops) {
    const effect = o.type === 'Entrée' ? o.amount : o.type === 'Dépense' ? -o.amount : null;
    ops.push([{ d: o.date }, o.type, o.category, o.account, o.toAccount, num(o.amount), effect === null ? '' : num(effect), o.note]);
  }
  const cats = [head('Catégorie', 'Total (FCFA)', 'Part des dépenses')];
  for (const c of r.byCategory) cats.push([c.label, num(c.total), { v: Math.round(c.pct * 10) / 10, s: S.pct }]);
  cats.push([{ v: 'Total', s: S.bold }, num(r.totalSpent, true)]);
  const accts = [head('Compte', 'Groupe', 'Solde au début', 'Entrées', 'Sorties', 'Solde à la fin')];
  const gl = { dispo: 'Disponible', place: 'Placé', projet: 'Projet' };
  for (const a of r.accounts) accts.push([a.label, gl[a.group] ?? a.group, num(a.start), num(a.in), num(a.out), num(a.end)]);
  accts.push([{ v: 'Total', s: S.bold }, '', num(r.patrimoineStart, true), '', '', num(r.patrimoineEnd, true)]);
  const sheets = [
    { name: 'Résumé', xml: sheetXml(summary, { widths: [38, 30] }) },
    { name: 'Opérations', xml: sheetXml(ops, { widths: [12, 11, 26, 18, 18, 16, 26, 36], freeze: true, filter: true }) },
    { name: 'Par catégorie', xml: sheetXml(cats, { widths: [30, 16, 18], freeze: true }) },
    { name: 'Par compte', xml: sheetXml(accts, { widths: [26, 14, 16, 14, 14, 16], freeze: true }) },
  ];
  if (r.months.length > 1) {
    const mrows = [head('Mois', 'Entrées (FCFA)', 'Dépenses (FCFA)', 'Différence (FCFA)')];
    for (const m of r.months) mrows.push([monthFr(m.month), num(m.income), num(m.expense), num(m.income - m.expense)]);
    sheets.push({ name: 'Par mois', xml: sheetXml(mrows, { widths: [20, 16, 16, 18], freeze: true }) });
  }
  const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const files = [
    { name: '[Content_Types].xml', xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', xml: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sh, i) => `<sheet name="${xml(sh.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', xml: STYLES },
    ...sheets.map((sh, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, xml: sh.xml })),
  ];
  return zipStore(files.map((f) => ({ name: f.name, data: utf8(f.xml) })), generatedAt);
}

/* ===================== PDF ===================== */
// Polices standard Helvetica (aucune police embarquée). Largeurs en 1/1000 d'em, ASCII 32 à 126.
const W_REG = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const W_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
const WIN1252 = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };
function toWin(s) {
  let out = '';
  for (const ch of String(s ?? '').normalize('NFC')) {
    let c = ch.codePointAt(0);
    if (c === 0x2212) c = 0x2D;
    else if (c === 0x202F || c === 0xA0) c = 0x20;
    if (c < 0x20) c = 0x20;
    if (c < 256 && !(c >= 0x80 && c <= 0x9F)) out += String.fromCharCode(c);
    else if (WIN1252[c]) out += String.fromCharCode(WIN1252[c]);
    else out += '?';
  }
  return out;
}
const widthOf = (win, size, bold) => {
  let w = 0;
  for (let i = 0; i < win.length; i++) {
    const c = win.charCodeAt(i);
    w += c >= 32 && c <= 126 ? (bold ? W_BOLD : W_REG)[c - 32] : 556;
  }
  return w * size / 1000;
};
function fit(win, size, bold, maxW) {
  if (widthOf(win, size, bold) <= maxW) return win;
  let s = win;
  while (s.length > 1 && widthOf(`${s}...`, size, bold) > maxW) s = s.slice(0, -1);
  return `${s}...`;
}
const esc = (win) => win.replace(/[\\()]/g, (c) => `\\${c}`);
const rgb = (hex) => [0, 2, 4].map((i) => (parseInt(hex.slice(1 + i, 3 + i), 16) / 255).toFixed(3)).join(' ');

export function toPdf(report, generatedAt = new Date()) {
  const W = 595.28, H = 841.89, M = 40, R = W - M;
  const pages = [];
  let ops = [], y = 0;
  const newPage = () => { if (ops.length) pages.push(ops.join('\n')); ops = []; y = H - M; };
  const rect = (x, yy, w, h, color) => ops.push(`${rgb(color)} rg ${x.toFixed(2)} ${yy.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  const hline = (yy, color = '#D9DCE8') => ops.push(`${rgb(color)} RG 0.5 w ${M} ${yy.toFixed(2)} m ${R} ${yy.toFixed(2)} l S`);
  const text = (x, yy, str, { size = 10, bold = false, color = '#1B1E33', align = 'left', maxW } = {}) => {
    let win = toWin(str);
    if (maxW) win = fit(win, size, bold, maxW);
    const w = widthOf(win, size, bold);
    const px = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    ops.push(`BT ${rgb(color)} rg /${bold ? 'F2' : 'F1'} ${size} Tf ${px.toFixed(2)} ${yy.toFixed(2)} Td (${esc(win)}) Tj ET`);
  };
  const need = (h) => { if (y - h < M + 24) { newPage(); return true; } return false; };
  const section = (title) => { need(60); y -= 8; text(M, y, title, { size: 13, bold: true, color: '#1E2A5E' }); y -= 6; hline(y, '#1E2A5E'); y -= 16; };
  const COLORS = { in: '#15803D', out: '#B42318', neutral: '#4B5170', muted: '#6B7090' };
  const r = report, s = r.summary;

  newPage();
  rect(0, H - 86, W, 86, '#1E2A5E');
  text(M, H - 42, 'Budget FCFA', { size: 22, bold: true, color: '#FFFFFF' });
  text(M, H - 62, `Rapport du ${frDate(r.from)} au ${frDate(r.to)}`, { size: 11, color: '#C9CEF0' });
  text(R, H - 62, `Généré le ${frDate(`${generatedAt.getFullYear()}-${pad2(generatedAt.getMonth() + 1)}-${pad2(generatedAt.getDate())}`)}`, { size: 9, color: '#C9CEF0', align: 'right' });
  y = H - 86 - 26;

  const cards = [['Entrées', `+${fcfa(s.income)}`, COLORS.in], ['Dépenses', `-${fcfa(s.expense)}`, COLORS.out], ['Mis de côté', fcfa(s.saved), COLORS.neutral], ['Évolution du disponible', `${s.left > 0 ? '+' : ''}${fcfa(s.left)}`, s.left < 0 ? COLORS.out : COLORS.in]];
  const cw = (R - M - 3 * 8) / 4;
  cards.forEach(([label, value, color], i) => {
    const x = M + i * (cw + 8);
    rect(x, y - 50, cw, 50, '#F2F3F8');
    text(x + 8, y - 16, label, { size: 8, color: COLORS.muted, maxW: cw - 16 });
    text(x + 8, y - 38, `${value}`, { size: 13, bold: true, color, maxW: cw - 16 });
  });
  y -= 50 + 16;
  text(M, y, `Patrimoine : ${fcfa(r.patrimoineStart)} FCFA au début, ${fcfa(r.patrimoineEnd)} FCFA à la fin.`, { size: 10, bold: true });
  y -= 14;
  text(M, y, `Disponible ${fcfa(r.groupsEnd.dispo)}  |  Placé ${fcfa(r.groupsEnd.place)}  |  Projet ${fcfa(r.groupsEnd.projet)}  (FCFA, à la fin)`, { size: 9, color: COLORS.muted });
  y -= 14;

  section('Comptes');
  const rx = (i) => R - 210 + i * 70; // bord droit des colonnes de montants
  rect(M, y - 5, R - M, 17, '#EEF0F8');
  text(M + 4, y, 'Compte', { size: 8, bold: true, color: COLORS.neutral });
  ['Début', 'Entrées', 'Sorties', 'Fin'].forEach((l, i) => text(rx(i), y, l, { size: 8, bold: true, color: COLORS.neutral, align: 'right' }));
  y -= 18;
  for (const a of r.accounts) {
    need(18);
    text(M + 4, y, a.label, { size: 9, maxW: 190 });
    [a.start, a.in, a.out, a.end].forEach((v, i) => text(rx(i), y, fcfa(v), { size: 9, bold: i === 3, align: 'right', color: v < 0 ? COLORS.out : '#1B1E33' }));
    y -= 15;
    hline(y + 10, '#EEF0F8');
  }

  if (r.byCategory.length) {
    section('Dépenses par catégorie');
    const maxPct = Math.max(...r.byCategory.map((c) => c.pct), 1);
    for (const c of r.byCategory) {
      need(20);
      text(M + 4, y, c.label, { size: 9, maxW: 170 });
      rect(M + 190, y - 1, Math.max(1, (c.pct / maxPct) * 170), 8, '#7C86D6');
      text(R - 60, y, fcfa(c.total), { size: 9, align: 'right', bold: true });
      text(R, y, `${c.pct.toFixed(1).replace('.', ',')} %`, { size: 9, align: 'right', color: COLORS.muted });
      y -= 16;
    }
    text(M + 4, y, 'Total des dépenses', { size: 9, bold: true });
    text(R - 60, y, fcfa(r.totalSpent), { size: 9, bold: true, align: 'right' });
    y -= 14;
  }

  if (r.months.length > 1) {
    section('Mois par mois');
    rect(M, y - 5, R - M, 17, '#EEF0F8');
    text(M + 4, y, 'Mois', { size: 8, bold: true, color: COLORS.neutral });
    ['Entrées', 'Dépenses', 'Différence'].forEach((l, i) => text(R - 140 + i * 70 + 0, y, l, { size: 8, bold: true, color: COLORS.neutral, align: 'right' }));
    y -= 18;
    for (const m of r.months) {
      need(18);
      text(M + 4, y, monthFr(m.month), { size: 9 });
      text(R - 140, y, fcfa(m.income), { size: 9, align: 'right', color: COLORS.in });
      text(R - 70, y, fcfa(m.expense), { size: 9, align: 'right', color: COLORS.out });
      text(R, y, fcfa(m.income - m.expense), { size: 9, align: 'right', bold: true });
      y -= 15;
      hline(y + 10, '#EEF0F8');
    }
  }

  section(`Détail des opérations (${r.count})`);
  const opsHeader = () => {
    rect(M, y - 5, R - M, 17, '#EEF0F8');
    text(M + 4, y, 'Date', { size: 8, bold: true, color: COLORS.neutral });
    text(M + 62, y, 'Catégorie', { size: 8, bold: true, color: COLORS.neutral });
    text(M + 190, y, 'Compte', { size: 8, bold: true, color: COLORS.neutral });
    text(M + 285, y, 'Note', { size: 8, bold: true, color: COLORS.neutral });
    text(R, y, 'Montant', { size: 8, bold: true, color: COLORS.neutral, align: 'right' });
    y -= 18;
  };
  opsHeader();
  if (!r.ops.length) text(M + 4, y, 'Aucune opération sur cette période.', { size: 9, color: COLORS.muted });
  for (const o of r.ops) {
    if (need(18)) opsHeader();
    const isT = o.type === 'Transfert';
    const sign = o.type === 'Entrée' ? '+' : o.type === 'Dépense' ? '-' : '';
    const color = o.type === 'Entrée' ? COLORS.in : o.type === 'Dépense' ? COLORS.out : COLORS.neutral;
    text(M + 4, y, frDate(o.date), { size: 8.5 });
    text(M + 62, y, isT ? 'Transfert' : o.category, { size: 8.5, maxW: 120 });
    text(M + 190, y, isT ? `${o.account} > ${o.toAccount}` : o.account, { size: 8.5, maxW: 90 });
    text(M + 285, y, o.note, { size: 8.5, color: COLORS.muted, maxW: 150 });
    text(R, y, `${sign}${fcfa(o.amount)}`, { size: 8.5, bold: true, color, align: 'right' });
    y -= 14;
    hline(y + 9, '#F0F1F7');
  }
  pages.push(ops.join('\n'));

  // Pied de page : le numéro de page exige de connaître le total, d'où ce second passage.
  const total = pages.length;
  const footers = pages.map((_, i) => `BT ${rgb('#8A8FAE')} rg /F1 8 Tf ${M} 24 Td (${esc(toWin(`Budget FCFA, rapport du ${frDate(r.from)} au ${frDate(r.to)}`))}) Tj ET\nBT ${rgb('#8A8FAE')} rg /F1 8 Tf ${(R - widthOf(`Page ${i + 1} / ${total}`, 8, false)).toFixed(2)} 24 Td (Page ${i + 1} / ${total}) Tj ET`);

  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(`<< /Type /Pages /Kids [${pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ')}] /Count ${total} >>`);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  pages.forEach((content, i) => {
    const stream = `${content}\n${footers[i]}`;
    add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${4 + i * 2 + 1} 0 R >>`);
  });
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [];
  objs.forEach((b, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${b}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xFF;
  return bytes;
}

/* ===================== Agenda (.ics) ===================== */
const icsText = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function fold(line) {
  const out = [];
  let cur = '', bytes = 0;
  for (const ch of line) {
    const b = utf8(ch).length;
    if (bytes + b > 73) { out.push(cur); cur = ' '; bytes = 1; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join('\r\n');
}
// Un fichier d'agenda : le téléphone sonnera vraiment, même application fermée.
export function remindersToIcs(reminders, now = new Date()) {
  const stamp = `${now.getUTCFullYear()}${pad2(now.getUTCMonth() + 1)}${pad2(now.getUTCDate())}T${pad2(now.getUTCHours())}${pad2(now.getUTCMinutes())}${pad2(now.getUTCSeconds())}Z`;
  const ymd = (d) => d.replace(/-/g, '');
  const nextDay = (d) => { const [y, m, dd] = d.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, dd + 1)); return `${t.getUTCFullYear()}${pad2(t.getUTCMonth() + 1)}${pad2(t.getUTCDate())}`; };
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Budget FCFA//FR', 'CALSCALE:GREGORIAN'];
  for (const r of reminders) {
    const title = `Payer : ${r.label}${r.amount ? ` (${groupDigits(r.amount)} FCFA)` : ''}`;
    lines.push('BEGIN:VEVENT', `UID:${r.id}@budget-fcfa`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${ymd(r.date)}`, `DTEND;VALUE=DATE:${nextDay(r.date)}`, `SUMMARY:${icsText(title)}`);
    lines.push(`DESCRIPTION:${icsText(`Rappel Budget FCFA. ${r.amount ? `Montant prévu : ${groupDigits(r.amount)} FCFA.` : ''}`)}`);
    if (r.repeat === 'weekly') lines.push('RRULE:FREQ=WEEKLY');
    if (r.repeat === 'monthly') lines.push(`RRULE:FREQ=MONTHLY;BYMONTHDAY=${r.dom ?? Number(r.date.slice(8))}`);
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(title)}`, 'TRIGGER;RELATED=START:PT9H', 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
