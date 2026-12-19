import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TYPES, ACCOUNTS, DEFAULT_ACCOUNTS, EXPENSE_CATEGORIES, INCOME_CATEGORIES, DEFAULT_CATEGORIES,
  setAccounts, cleanAccounts, mergeAccounts, newAccountId, accountUsage, accountLabel, accountIcon, accountGroup,
  setCategories, categoriesConfig, categoryLabel, categoryIcon, categoryUsage, isBuiltinCategory, newCategoryId,
  normalizeTx, parseBackup, balancesAt, patrimoine, summarizeTx, calendarMonth, normalizeReminder, nextDue,
  reminderDates, reminderStatus, settleReminder, upcomingReminders, addDays, diffDays, addMonthsClamped,
  buildReport, reportPeriod,
} from './core.js';

const tx = (o) => normalizeTx({ type: TYPES.EXPENSE, amount: 1000, date: '2026-11-10', account: 'especes', category: 'Divers & Imprévus', ...o });
const reset = () => { setAccounts(null); setCategories(null); };

test('comptes : renommer ne casse pas l\'historique (l\'identifiant ne change pas)', () => {
  reset();
  const list = ACCOUNTS.map((a) => (a.id === 'wave' ? { ...a, label: 'Wave Pro' } : a));
  setAccounts(list);
  assert.equal(accountLabel('wave'), 'Wave Pro');
  assert.equal(patrimoine(balancesAt([tx({ account: 'wave', amount: 300 })], { wave: 1000 })), 700);
  reset();
});
test('comptes : ajout, type, groupe et pictogramme', () => {
  reset();
  const id = newAccountId();
  setAccounts([...ACCOUNTS, { id, label: 'Tontine Awa', group: 'place', kind: 'invest' }]);
  assert.equal(accountGroup(id), 'place');
  assert.equal(accountIcon(id), 'a-invest');
  const t = tx({ type: TYPES.TRANSFER, account: 'especes', toAccount: id, amount: 5000, category: undefined });
  assert.ok(t, 'un transfert vers le nouveau compte est accepté');
  assert.equal(patrimoine(balancesAt([t], { especes: 8000 })), 8000);
  reset();
});
test('comptes : un compte supprimé n\'est plus accepté, un compte utilisé est détecté', () => {
  reset();
  const t = tx({ account: 'brvm' });
  assert.equal(accountUsage([t], 'brvm'), 1);
  assert.equal(accountUsage([t], 'fcp'), 0);
  setAccounts(ACCOUNTS.filter((a) => a.id !== 'fcp'));
  assert.equal(tx({ account: 'fcp' }), null);
  assert.equal(normalizeTx({ type: 'Dépense', amount: 5, date: '2026-01-01', account: 'Investissement', subDetail: 'FCP', category: 'x' }), null, 'un ancien format ne ressuscite pas un compte supprimé');
  reset();
});
test('comptes : validation des données stockées', () => {
  assert.equal(cleanAccounts('x'), null);
  assert.equal(cleanAccounts([{ id: 'Bad Id', label: 'x' }]), null);
  assert.equal(cleanAccounts([{ id: 'ok_1', label: '   ' }]), null);
  const c = cleanAccounts([{ id: 'a1', label: ' Épargne  ', group: 'constructor', kind: 'nope' }, { id: 'a1', label: 'doublon' }]);
  assert.equal(c.length, 1); assert.equal(c[0].label, 'Épargne'); assert.ok(['dispo', 'place', 'projet'].includes(c[0].group));
  setAccounts(null); assert.equal(ACCOUNTS.length, DEFAULT_ACCOUNTS.length);
});
test('catégories : renommer, ajouter, masquer — l\'historique garde son libellé', () => {
  reset();
  const cfg = categoriesConfig();
  cfg.expense.find((c) => c.value === 'Transport & Carburant').label = 'Déplacements';
  const id = newCategoryId();
  cfg.expense.push({ value: id, label: 'Coiffure', hint: 'Salon', icon: 'c-star' });
  cfg.expense.find((c) => c.value === 'Loisirs & Sorties').archived = true;
  setCategories(cfg);
  assert.equal(categoryLabel('Transport & Carburant'), 'Déplacements');
  assert.equal(categoryLabel(id), 'Coiffure');
  assert.equal(categoryIcon(id, TYPES.EXPENSE), 'c-star');
  assert.ok(!EXPENSE_CATEGORIES.some((c) => c.value === 'Loisirs & Sorties'), 'masquée de la saisie');
  assert.equal(categoryLabel('Loisirs & Sorties'), 'Loisirs', 'mais lisible dans l\'historique');
  assert.ok(EXPENSE_CATEGORIES.some((c) => c.value === id));
  reset();
});
test('catégories : une catégorie d\'origine ne peut pas disparaître', () => {
  setCategories({ expense: [{ value: 'u_1', label: 'Seule' }], income: [] });
  assert.equal(categoryLabel('Alimentation & Marché'), 'Alimentation');
  assert.ok(!EXPENSE_CATEGORIES.some((c) => c.value === 'Alimentation & Marché'), 'réapparaît archivée, donc masquée');
  assert.ok(isBuiltinCategory('Alimentation & Marché') && !isBuiltinCategory('u_1'));
  assert.equal(categoryUsage([tx({ category: 'u_1' })], { u_1: 500 }, 'u_1'), 2);
  setCategories('n\'importe quoi'); assert.equal(EXPENSE_CATEGORIES.length, DEFAULT_CATEGORIES.expense.length);
  reset();
});
test('restauration : le fichier gagne pour un même compte ; les comptes du téléphone ne sont jamais perdus', () => {
  reset();
  const file = JSON.stringify({
    transactions: [{ type: 'Dépense', amount: 900, date: '2026-11-01', account: 'c_xyz', category: 'u_abc', timestamp: 1 }],
    accounts: [...DEFAULT_ACCOUNTS, { id: 'c_xyz', label: 'Compte du fichier', group: 'dispo', kind: 'cash' }],
    categories: { expense: [{ value: 'u_abc', label: 'Cat du fichier', icon: 'c-bag' }], income: [] },
    reminders: [{ id: 'r1', label: 'Loyer', amount: 5000, date: '2026-12-25', repeat: 'monthly' }],
    opening: { c_xyz: 700, inconnu: 5 },
  });
  const r = parseBackup(file, [], []);
  assert.equal(r.add.length, 1, 'l\'opération sur un compte du fichier est acceptée');
  assert.equal(r.rejected, 0);
  assert.ok(r.accounts.some((a) => a.id === 'c_xyz'));
  assert.ok(r.categories.expense.some((c) => c.value === 'u_abc'));
  assert.deepEqual(r.opening, { c_xyz: 700 });
  assert.equal(r.reminders.length, 1);
  assert.equal(ACCOUNTS.some((a) => a.id === 'c_xyz'), false, 'parseBackup ne modifie rien tant qu\'on ne confirme pas');
  // un compte renommé dans le fichier garde son nom après restauration ; un compte propre au téléphone reste
  setAccounts([...ACCOUNTS, { id: 'c_local', label: 'Local', group: 'dispo', kind: 'cash' }]);
  const renamed = JSON.stringify({ transactions: [], accounts: DEFAULT_ACCOUNTS.map((a) => (a.id === 'wave' ? { ...a, label: 'Wave Pro' } : a)) });
  const m = parseBackup(renamed, [], []).accounts;
  assert.equal(m.find((a) => a.id === 'wave').label, 'Wave Pro');
  assert.ok(m.some((a) => a.id === 'c_local'), 'le compte local est conservé');
  assert.equal(parseBackup(JSON.stringify({ transactions: [], accounts: ACCOUNTS }), [], []).accounts, null, 'rien à changer : pas de réécriture');
  reset();
  assert.equal(parseBackup(file, [], r.reminders).reminders, null, 'un rappel déjà présent n\'est pas dupliqué');
});
test('totaux d\'une recherche : global et par compte, transferts à part', () => {
  reset();
  const list = [
    tx({ amount: 1000, account: 'especes' }), tx({ amount: 2500, account: 'especes' }), tx({ amount: 4000, account: 'wave' }),
    tx({ type: TYPES.INCOME, amount: 9000, account: 'wave', category: 'Apport / Salaire' }),
    tx({ type: TYPES.TRANSFER, amount: 3000, account: 'wave', toAccount: 'especes', category: undefined }),
  ];
  const s = summarizeTx(list);
  assert.equal(s.expense, 7500); assert.equal(s.income, 9000); assert.equal(s.transfers, 3000); assert.equal(s.net, 1500);
  const w = s.accounts.find((a) => a.id === 'wave'), e = s.accounts.find((a) => a.id === 'especes');
  assert.deepEqual([w.expense, w.income, w.transferOut, w.net], [4000, 9000, 3000, 2000]);
  assert.deepEqual([e.expense, e.transferIn, e.net], [3500, 3000, -500]);
  assert.equal(s.accounts.reduce((n, a) => n + a.net, 0), s.net, 'la somme des comptes égale le total global');
});
test('rappels : échéance suivante, fin de mois, rappel unique', () => {
  assert.equal(addMonthsClamped('2026-01-31', 1, 31), '2026-02-28');
  assert.equal(addMonthsClamped('2026-02-28', 1, 31), '2026-03-31', 'le jour d\'origine est retrouvé');
  assert.equal(addMonthsClamped('2026-12-15', 1, 15), '2027-01-15');
  const monthly = normalizeReminder({ label: 'Loyer', amount: 150000, date: '2026-01-31', repeat: 'monthly' });
  assert.equal(nextDue(monthly), '2026-02-28');
  assert.equal(nextDue({ ...monthly, repeat: 'weekly' }), '2026-02-07');
  assert.equal(nextDue({ ...monthly, repeat: 'none' }), null);
  const once = normalizeReminder({ id: 'a1', label: 'SODECI', date: '2026-12-30' });
  assert.deepEqual(settleReminder([once, { ...monthly, id: 'm1' }], 'a1').map((r) => r.id), ['m1'], 'un rappel unique disparaît une fois payé');
  assert.equal(settleReminder([{ ...monthly, id: 'm1' }], 'm1')[0].date, '2026-02-28');
});
test('rappels : validation et statut', () => {
  for (const bad of [null, {}, { label: '', date: '2026-12-01' }, { label: 'x', date: '2026-13-40' }, { label: 'x', date: '2026-12-01', amount: -5 }, { label: 'x', date: '2026-12-01', amount: true }]) assert.equal(normalizeReminder(bad), null);
  const r = normalizeReminder({ label: 'x', date: '2026-12-20' });
  assert.equal(r.amount, 0); assert.equal(r.repeat, 'none');
  assert.deepEqual(reminderStatus(r, '2026-12-19'), { days: 1, kind: 'soon' });
  assert.equal(reminderStatus(r, '2026-12-20').kind, 'today');
  assert.equal(reminderStatus(r, '2026-12-25').kind, 'overdue');
  assert.equal(reminderStatus({ ...r, date: '2027-02-01' }, '2026-12-19').kind, 'later');
  assert.deepEqual(upcomingReminders([{ ...r, date: '2027-03-01', id: 'z' }, { ...r, id: 'a' }], '2026-12-19', 14).map((x) => x.id), ['a']);
  assert.equal(diffDays('2026-03-29', '2026-03-28'), 1, 'insensible au changement d\'heure');
});
test('calendrier : semaines du lundi au dimanche, totaux par jour, rappels récurrents projetés', () => {
  reset();
  const weeks = calendarMonth([tx({ amount: 700, date: '2026-12-03' }), tx({ amount: 300, date: '2026-12-03' }), tx({ type: TYPES.INCOME, amount: 5000, date: '2026-12-10', category: 'Apport / Salaire' })],
    [normalizeReminder({ id: 'r1', label: 'Loyer', date: '2026-11-25', repeat: 'monthly' }), normalizeReminder({ id: 'r2', label: 'x', date: '2026-12-08', repeat: 'weekly' })], '2026-12');
  assert.ok(weeks.every((w) => w.length === 7));
  assert.equal(weeks[0][1].date, '2026-12-01', '1er décembre 2026 est un mardi');
  assert.equal(weeks[0][0], null);
  const cells = weeks.flat().filter(Boolean);
  assert.equal(cells.length, 31);
  const d3 = cells.find((c) => c.day === 3);
  assert.deepEqual([d3.expense, d3.count], [1000, 2]);
  assert.equal(cells.find((c) => c.day === 10).income, 5000);
  assert.deepEqual(cells.filter((c) => c.reminders).map((c) => c.day), [8, 15, 22, 25, 29], 'le loyer du 25 et le rappel hebdomadaire du mardi');
});
test('rapport : cohérence des totaux avec les soldes', () => {
  reset();
  const txs = [tx({ amount: 400, date: '2026-11-05' }), tx({ type: TYPES.INCOME, amount: 1000, date: '2026-11-06', category: 'Apport / Salaire' }), tx({ amount: 100, date: '2026-10-30' })];
  const r = buildReport(txs, { especes: 500 }, '2026-11-01', '2026-11-30');
  assert.equal(r.count, 2);
  assert.equal(r.patrimoineEnd - r.patrimoineStart, r.summary.income - r.summary.expense);
  assert.equal(r.patrimoineStart, 400, '500 moins la dépense du 30 octobre');
  assert.equal(r.byCategory[0].total, 400);
  assert.deepEqual(r.accounts.map((a) => a.id), ['especes'], 'les comptes vides sont omis');
  assert.deepEqual(reportPeriod('prev', '2026-12-19', txs, '2026-12'), { from: '2026-11-01', to: '2026-11-30' });
  assert.equal(reportPeriod('month', '2026-12-19', txs, '2026-12').to, '2026-12-19', 'la période ne dépasse pas aujourd\'hui');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});
