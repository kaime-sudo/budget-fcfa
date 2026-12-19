import test from 'node:test';
import assert from 'node:assert/strict';
import { TYPES, normalizeTx, buildReport } from './core.js';
import { toXlsx, toPdf, remindersToIcs, zipStore, crc32 } from './export.js';

const txs = [
  normalizeTx({ type: TYPES.EXPENSE, amount: 12500, date: '2026-11-10', account: 'especes', category: 'Alimentation & Marché', note: 'Marché d\'Adjamé, œufs « frais » & riz' }),
  normalizeTx({ type: TYPES.INCOME, amount: 80000, date: '2026-12-01', account: 'wave', category: 'Apport / Salaire', note: '=1+1' }),
  normalizeTx({ type: TYPES.TRANSFER, amount: 5000, date: '2026-12-02', account: 'wave', toAccount: 'fcp' }),
];
const report = buildReport(txs, { especes: 20000 }, '2026-11-01', '2026-12-31');
const latin = (u8) => Array.from(u8, (b) => String.fromCharCode(b)).join('');

test('crc32 conforme à la valeur de référence', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
});
test('xlsx : archive ZIP bien formée, sans caractère interdit', () => {
  const z = toXlsx(report, new Date('2026-12-19T10:00:00'));
  assert.equal(z[0], 0x50); assert.equal(z[1], 0x4B);
  const s = latin(z);
  for (const n of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']) assert.ok(s.includes(n), n);
  assert.ok(s.includes('PK\x05\x06'), 'fin d\'archive');
  assert.ok(new TextDecoder().decode(z).includes('Marché d&apos;Adjamé') === false, 'l\'apostrophe n\'a pas besoin d\'échappement dans un nœud texte');
  assert.ok(new TextDecoder().decode(z).includes('&amp; riz'), 'esperluette échappée');
});
test('pdf : structure valide, table xref exacte, texte en WinAnsi', () => {
  const pdf = toPdf(report, new Date('2026-12-19T10:00:00'));
  const s = latin(pdf);
  assert.ok(s.startsWith('%PDF-1.4') && s.trimEnd().endsWith('%%EOF'));
  const start = Number(/startxref\n(\d+)/.exec(s)[1]);
  assert.equal(s.slice(start, start + 4), 'xref');
  const offs = [...s.slice(start).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
  offs.forEach((o, i) => assert.ok(s.slice(o).startsWith(`${i + 1} 0 obj`), `objet ${i + 1}`));
  assert.ok(/\/Kids \[6 0 R\]/.test(s), 'la page est référencée, pas son flux');
  assert.ok(s.includes('\xE9'), 'accent é encodé en un octet WinAnsi');
  assert.ok(!s.includes('\xC3\xA9'), 'pas d\'UTF-8 brut dans le flux');
});
test('pdf : un très grand nombre d\'opérations pagine sans erreur', () => {
  const many = Array.from({ length: 500 }, (_, i) => normalizeTx({ type: TYPES.EXPENSE, amount: 100 + i, date: '2026-11-10', account: 'especes', category: 'Divers & Imprévus', note: `ligne ${i}`, timestamp: i }));
  const big = buildReport(many, {}, '2026-11-01', '2026-11-30');
  const s = latin(toPdf(big));
  assert.ok(Number(/\/Count (\d+)/.exec(s)[1]) >= 10);
});
test('ics : retours CRLF, échappements, récurrence et alarme', () => {
  const ics = remindersToIcs([
    { id: 'r_1', label: 'Loyer, avec; virgule', amount: 150000, date: '2026-12-25', repeat: 'monthly', dom: 25 },
    { id: 'r_2', label: 'SODECI', amount: 0, date: '2026-12-30', repeat: 'none' },
  ], new Date('2026-12-19T10:00:00Z'));
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
  assert.ok(ics.includes('RRULE:FREQ=MONTHLY;BYMONTHDAY=25'));
  assert.ok(ics.includes('Loyer\\, avec\\; virgule'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261225') && ics.includes('DTEND;VALUE=DATE:20261226'));
  assert.equal((ics.match(/BEGIN:VALARM/g) || []).length, 2);
  assert.ok(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75));
  assert.ok(!ics.includes('RRULE:FREQ=MONTHLY;BYMONTHDAY=25\r\nRRULE'), 'un seul RRULE par événement');
});
test('zip : entrées lisibles', () => {
  const z = zipStore([{ name: 'a.txt', data: new TextEncoder().encode('bonjour') }]);
  assert.ok(latin(z).includes('bonjour'));
});
