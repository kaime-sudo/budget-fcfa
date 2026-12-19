// Lancer : node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TYPES, normalizeTx, balancesAt, groupTotals, patrimoine, netWorthSeries, monthSummary, recentOrder,
  EXPENSE_CATEGORIES, INCOME_CATEGORIES, ACCOUNTS, CATEGORY_ICON_CHOICES, accountIcon, categoryLabel, categoryIcon, parseBackup, toCsv, openingFromReal, budgetRows,
} from './core.js';

const tx = (o) => normalizeTx({ type: TYPES.EXPENSE, amount: 1000, date: '2026-11-10', account: 'especes', category: 'Divers & Imprévus', ...o });

test('un transfert ne change jamais le patrimoine', () => {
  const opening = { especes: 50000, wave: 10000 };
  const before = patrimoine(balancesAt([], opening));
  const t = tx({ type: TYPES.TRANSFER, account: 'especes', toAccount: 'fcp', amount: 20000, category: undefined });
  assert.equal(patrimoine(balancesAt([t], opening)), before);
  const g = groupTotals(balancesAt([t], opening));
  assert.deepEqual(g, { dispo: 40000, place: 20000, projet: 0 });
});

test('une dépense baisse le patrimoine, une entrée le monte', () => {
  assert.equal(patrimoine(balancesAt([tx({ amount: 700 })], { especes: 1000 })), 300);
  assert.equal(patrimoine(balancesAt([tx({ type: TYPES.INCOME, amount: 700, category: 'Apport / Salaire' })], { especes: 1000 })), 1700);
});

test('le transfert est neutre dans le bilan du mois, sauf vers un placement', () => {
  const t1 = tx({ type: TYPES.TRANSFER, account: 'especes', toAccount: 'wave', amount: 5000 });
  assert.deepEqual(monthSummary([t1], '2026-11'), { income: 0, expense: 0, saved: 0, left: 0 });
  const t2 = tx({ type: TYPES.TRANSFER, account: 'especes', toAccount: 'fcp', amount: 5000 });
  assert.deepEqual(monthSummary([t2], '2026-11'), { income: 0, expense: 0, saved: 5000, left: -5000 });
});

test('le solde saisi devient la référence sans créer d\'opération', () => {
  const txs = [tx({ amount: 300 })];
  const opening = openingFromReal({ especes: 1000 }, txs, '2026-12-31');
  assert.equal(balancesAt(txs, opening, '2026-12-31').especes, 1000);
});

test('série du patrimoine : une valeur par mois, dans l\'ordre', () => {
  const s = netWorthSeries([tx({ amount: 100, date: '2026-10-05' })], { especes: 1000 }, '2026-12', 3);
  assert.deepEqual(s.map((x) => x.month), ['2026-10', '2026-11', '2026-12']);
  assert.deepEqual(s.map((x) => x.value), [900, 900, 900]);
});

test('les clés dangereuses ne sont pas des comptes ni des catégories', () => {
  assert.equal(tx({ account: 'constructor' }), null);
  assert.equal(tx({ account: '__proto__' }), null);
  assert.equal(categoryLabel('toString'), 'toString');
  assert.equal(categoryLabel(undefined), 'Sans catégorie');
});

test('montant invalide rejeté', () => {
  for (const amount of [true, [5], null, 0, -5, NaN, 'abc']) assert.equal(tx({ amount }), null, String(amount));
});

test('ancien format de compte migré', () => {
  const t = normalizeTx({ type: 'Dépense', amount: 500, date: '2026-01-02', account: 'Mobile Money', subDetail: 'Wave', category: 'x' });
  assert.equal(t.account, 'wave');
});

test('l\'ancienne catégorie Tontine reste lisible et a une icône', () => {
  assert.equal(categoryLabel('Tontine & Épargne'), 'Épargne (ancien)');
  assert.equal(categoryIcon('Tontine & Épargne', TYPES.EXPENSE), 'c-save');
  assert.equal(categoryIcon(null, TYPES.TRANSFER), 'swap');
});

test('nouvelles catégories : libellé, icône, et aucune ancienne donnée touchée', () => {
  for (const [v, label, ic] of [['Maison & Hygiène', 'Maison et hygiène', 'c-clean'], ['Famille & Solidarité', 'Famille, solidarité', 'c-family'], ['Dîme & Offrande', 'Dîme et offrande', 'c-give']]) {
    assert.equal(categoryLabel(v), label);
    assert.equal(categoryIcon(v, TYPES.EXPENSE), ic);
    assert.equal(tx({ category: v }).category, v);
  }
  assert.equal(EXPENSE_CATEGORIES.length, 11);
});

test('catégories de saisie triées par usage récent', () => {
  const v = ['a', 'b', 'c'];
  const txs = [tx({ category: 'c' }), tx({ category: 'c' }), tx({ category: 'b' })];
  assert.deepEqual(recentOrder(txs, TYPES.EXPENSE, v), ['c', 'b', 'a']);
  assert.deepEqual(recentOrder([], TYPES.EXPENSE, v), v);
});

test('import : dédoublonnage et rejets comptés', () => {
  const a = { type: 'Dépense', amount: 1000, date: '2026-11-10', account: 'especes', category: 'Divers & Imprévus', timestamp: 1 };
  const existing = [normalizeTx(a)];
  const r = parseBackup(JSON.stringify({ transactions: [a, { ...a, timestamp: 2 }, { bad: 1 }], opening: { especes: 5, nope: 1 }, budgets: { x: 100, y: -1 } }), existing);
  assert.equal(r.add.length, 1); assert.equal(r.duplicates, 1); assert.equal(r.rejected, 1);
  assert.deepEqual(r.opening, { especes: 5 }); assert.deepEqual(r.budgets, { x: 100 });
});

test('export CSV : les formules sont neutralisées', () => {
  const csv = toCsv([{ ...tx({ note: '=HYPERLINK("x")' }), id: 1 }]);
  assert.ok(csv.includes('"\'=HYPERLINK'));
});

test('budgets : état selon le seuil de 80 %', () => {
  const rows = budgetRows([tx({ amount: 850 })], '2026-11', { 'Divers & Imprévus': 1000 });
  assert.equal(rows[0].state, 'warn');
});

test('chaque pictogramme utilisé existe dans la bibliothèque d\'icônes de index.html', () => {
  const html = fs.readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  const has = (id) => html.includes(`<symbol id="i-${id}"`);
  const used = new Set(['swap', 'check', 'eye', 'eye-off', 'plus', 'minus', 'x', 'arrow-up-right', 'arrow-down-left', 'alert', 'calc', 'calendar', 'bell', 'file', 'pencil', 'backspace', 'list', 'a-bank', 'a-cash', 'a-invest', 'a-flag', 'c-phone']);
  for (const ic of CATEGORY_ICON_CHOICES) used.add(ic);
  for (const c of EXPENSE_CATEGORIES) used.add(categoryIcon(c.value, TYPES.EXPENSE));
  for (const c of INCOME_CATEGORIES) used.add(categoryIcon(c.value, TYPES.INCOME));
  used.add(categoryIcon('Tontine & Épargne', TYPES.EXPENSE));
  for (const a of ACCOUNTS) used.add(accountIcon(a.id));
  used.add('a-cash'); used.add('a-invest'); used.add('a-flag');
  const missing = [...used].filter((id) => !has(id));
  assert.deepEqual(missing, [], `pictogrammes manquants : ${missing.join(', ')}`);
});

test('chaque catégorie de saisie a une description courte', () => {
  for (const c of [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES]) assert.ok(c.hint && c.hint.length > 3, c.value);
});
