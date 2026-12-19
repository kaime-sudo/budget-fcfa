// Logique pure : aucun accès au DOM ni à IndexedDB, donc testable sous Node.
// Dictionnaires sans prototype : « constructor » ou « toString » ne sont jamais pris pour une clé valide.
const dict = (o = {}) => Object.assign(Object.create(null), o);
export const TYPES = { EXPENSE: 'Dépense', INCOME: 'Entrée', TRANSFER: 'Transfert' };

/* ---------- Comptes : registre modifiable, stocké en base (meta « accounts ») ---------- */
export const GROUPS = { dispo: 'Disponible', place: 'Placé', projet: 'Projet' };
// Le type d'un compte décide de son groupe et de son pictogramme.
export const ACCOUNT_KINDS = [
  { kind: 'cash', label: 'Espèces', group: 'dispo', icon: 'a-cash' },
  { kind: 'mobile', label: 'Mobile money', group: 'dispo', icon: 'c-phone' },
  { kind: 'bank', label: 'Banque', group: 'dispo', icon: 'a-bank' },
  { kind: 'invest', label: 'Placement', group: 'place', icon: 'a-invest' },
  { kind: 'project', label: 'Projet', group: 'projet', icon: 'a-flag' },
];
const KIND_BY = dict(Object.fromEntries(ACCOUNT_KINDS.map((k) => [k.kind, k])));
export const DEFAULT_ACCOUNTS = [
  { id: 'especes', label: 'Espèces', group: 'dispo', kind: 'cash' },
  { id: 'wave', label: 'Wave', group: 'dispo', kind: 'mobile' },
  { id: 'orange', label: 'Orange Money', group: 'dispo', kind: 'mobile' },
  { id: 'mtn', label: 'MTN Money', group: 'dispo', kind: 'mobile' },
  { id: 'moov', label: 'Moov Money', group: 'dispo', kind: 'mobile' },
  { id: 'banque', label: 'Banque', group: 'dispo', kind: 'bank' },
  { id: 'placement_banque', label: 'Placement bancaire', group: 'place', kind: 'invest' },
  { id: 'fcp', label: 'FCP', group: 'place', kind: 'invest' },
  { id: 'brvm', label: 'BRVM', group: 'place', kind: 'invest' },
  { id: 'placement_autre', label: 'Autre placement', group: 'place', kind: 'invest' },
  { id: 'projet', label: 'Projet', group: 'projet', kind: 'project' },
];
// Les deux objets ci-dessous sont modifiés sur place : tous les modules voient toujours la liste à jour.
export const ACCOUNTS = [];
const ACCOUNT_BY_ID = dict();

export function cleanAccounts(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  const seen = new Set();
  for (const a of list) {
    if (!a || typeof a !== 'object') continue;
    const id = typeof a.id === 'string' && /^[a-z0-9_]{1,40}$/.test(a.id) ? a.id : null;
    const label = typeof a.label === 'string' ? a.label.trim().slice(0, 30) : '';
    if (!id || !label || seen.has(id)) continue;
    const k = KIND_BY[a.kind] ?? ACCOUNT_KINDS.find((x) => x.group === a.group) ?? ACCOUNT_KINDS[0];
    const group = Object.hasOwn(GROUPS, a.group) ? a.group : k.group;
    seen.add(id);
    out.push({ id, label, group, kind: k.kind, ...(a.archived ? { archived: true } : {}) });
  }
  return out.length ? out : null;
}
export function setAccounts(list) {
  const clean = cleanAccounts(list) ?? DEFAULT_ACCOUNTS.map((a) => ({ ...a }));
  ACCOUNTS.length = 0;
  ACCOUNTS.push(...clean);
  for (const k of Object.keys(ACCOUNT_BY_ID)) delete ACCOUNT_BY_ID[k];
  for (const a of clean) ACCOUNT_BY_ID[a.id] = a;
}
// Restauration : pour un même compte, le fichier gagne (noms, type, archivage), comme pour les soldes et plafonds.
// Les comptes présents seulement sur le téléphone sont conservés : ils peuvent porter des opérations.
export function mergeAccounts(current, incoming) {
  const inc = new Map((incoming ?? []).map((a) => [a.id, a]));
  const out = current.map((a) => ({ ...(inc.get(a.id) ?? a) }));
  for (const a of incoming ?? []) if (!out.some((x) => x.id === a.id)) out.push({ ...a });
  return out;
}
export const newAccountId = () => `c_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
export const accountUsage = (txs, id) => txs.filter((t) => t.account === id || t.toAccount === id).length;
export const accountLabel = (id) => ACCOUNT_BY_ID[id]?.label ?? String(id);
export const accountGroup = (id) => ACCOUNT_BY_ID[id]?.group;
export const accountKind = (id) => ACCOUNT_BY_ID[id]?.kind ?? 'cash';
export const accountIcon = (id) => KIND_BY[accountKind(id)]?.icon ?? 'a-cash';
export const accountArchived = (id) => !!ACCOUNT_BY_ID[id]?.archived;

/* ---------- Catégories : registre modifiable (meta « categories ») ---------- */
export const SAVINGS_CATEGORY = 'Tontine & Épargne';
export const CATEGORY_ICON_CHOICES = ['c-food', 'c-transport', 'c-home', 'c-phone', 'c-health', 'c-school', 'c-fun', 'c-clean', 'c-family', 'c-give', 'c-bag', 'c-gift', 'c-tool', 'c-plane', 'c-star', 'c-misc'];
const ICON_OK = new Set([...CATEGORY_ICON_CHOICES, 'c-income', 'c-save']);
export const DEFAULT_CATEGORIES = {
  expense: [
    { value: 'Alimentation & Marché', label: 'Alimentation', hint: 'Marché, courses, restaurant', icon: 'c-food' },
    { value: 'Transport & Carburant', label: 'Transport', hint: 'Gbaka, taxi, carburant', icon: 'c-transport' },
    { value: 'Logement & Factures (CIE/SODECI)', label: 'Logement, CIE, SODECI', hint: 'Loyer, CIE, SODECI', icon: 'c-home' },
    { value: 'Communication & Data', label: 'Crédit et data', hint: 'Crédit, Internet, forfaits', icon: 'c-phone' },
    { value: 'Santé & Pharmacie', label: 'Santé', hint: 'Pharmacie, consultations', icon: 'c-health' },
    { value: 'Scolarité & Formation', label: 'Scolarité', hint: 'Formation, fournitures', icon: 'c-school' },
    { value: 'Loisirs & Sorties', label: 'Loisirs', hint: 'Sorties, divertissement', icon: 'c-fun' },
    { value: 'Maison & Hygiène', label: 'Maison et hygiène', hint: 'Savon, papier, entretien', icon: 'c-clean' },
    { value: 'Famille & Solidarité', label: 'Famille, solidarité', hint: 'Aide familiale, dons aux proches', icon: 'c-family' },
    { value: 'Dîme & Offrande', label: 'Dîme et offrande', hint: 'Dîme, offrandes', icon: 'c-give' },
    { value: 'Divers & Imprévus', label: 'Divers', hint: 'Imprévus, autres dépenses', icon: 'c-misc' },
  ],
  income: [
    { value: 'Apport / Salaire', label: 'Salaire, apport', hint: 'Salaire, apport', icon: 'c-income' },
    { value: 'Vente & Activité', label: 'Vente, activité', hint: 'Vente, activité', icon: 'c-income' },
    { value: 'Remboursement', label: 'Remboursement', hint: 'Remboursement, dette reçue', icon: 'c-income' },
    { value: 'Autre entrée', label: 'Autre', hint: 'Cadeau, autre entrée', icon: 'c-income' },
  ],
};
export const EXPENSE_CATEGORIES = []; // actives seulement : ce que proposent la saisie et les plafonds
export const INCOME_CATEGORIES = [];
const CATEGORY_META = dict(); // toutes, archivées comprises : l'historique garde son libellé
let ALL_CATS = { expense: [], income: [] };

export function cleanCategories(cfg) {
  if (!cfg || typeof cfg !== 'object' || !Array.isArray(cfg.expense) || !Array.isArray(cfg.income)) return null;
  const out = { expense: [], income: [] };
  const seen = new Set();
  for (const t of ['expense', 'income']) {
    for (const c of cfg[t]) {
      if (!c || typeof c !== 'object') continue;
      const value = typeof c.value === 'string' ? c.value.slice(0, 60) : '';
      const label = typeof c.label === 'string' ? c.label.trim().slice(0, 30) : '';
      if (!value || !label || seen.has(value)) continue;
      seen.add(value);
      out[t].push({
        value, label, hint: typeof c.hint === 'string' ? c.hint.trim().slice(0, 40) : '',
        icon: ICON_OK.has(c.icon) ? c.icon : t === 'income' ? 'c-income' : 'c-misc', ...(c.archived ? { archived: true } : {}),
      });
    }
  }
  // Une catégorie d'origine ne disparaît jamais : sinon l'historique perdrait son libellé.
  for (const t of ['expense', 'income']) {
    for (const d of DEFAULT_CATEGORIES[t]) if (!seen.has(d.value)) out[t].push({ ...d, archived: true });
  }
  return out;
}
export function setCategories(cfg) {
  const clean = cleanCategories(cfg) ?? cleanCategories(DEFAULT_CATEGORIES);
  ALL_CATS = clean;
  EXPENSE_CATEGORIES.length = 0;
  INCOME_CATEGORIES.length = 0;
  for (const k of Object.keys(CATEGORY_META)) delete CATEGORY_META[k];
  for (const t of ['expense', 'income']) {
    for (const c of clean[t]) {
      CATEGORY_META[c.value] = { ...c, type: t };
      if (!c.archived) (t === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES).push(c);
    }
  }
  if (!CATEGORY_META[SAVINGS_CATEGORY]) CATEGORY_META[SAVINGS_CATEGORY] = { value: SAVINGS_CATEGORY, label: 'Épargne (ancien)', hint: '', icon: 'c-save', type: 'expense', archived: true };
}
export const categoriesConfig = () => JSON.parse(JSON.stringify(ALL_CATS));
export function mergeCategories(current, incoming) {
  const out = { expense: [], income: [] };
  const all = [...(incoming?.expense ?? []), ...(incoming?.income ?? [])];
  for (const t of ['expense', 'income']) {
    out[t] = current[t].map((c) => ({ ...(all.find((x) => x.value === c.value) ?? c) }));
    for (const c of incoming?.[t] ?? []) if (![...current.expense, ...current.income].some((x) => x.value === c.value)) out[t].push({ ...c });
  }
  return out;
}
export const newCategoryId = () => `u_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 4)}`;
export const categoryUsage = (txs, budgets, value) => txs.filter((t) => t.category === value).length + (budgets && value in budgets ? 1 : 0);
export const isBuiltinCategory = (value) => [...DEFAULT_CATEGORIES.expense, ...DEFAULT_CATEGORIES.income].some((c) => c.value === value);
export const categoryHint = (v) => CATEGORY_META[v]?.hint ?? '';
export const categoryLabel = (v) => CATEGORY_META[v]?.label ?? String(v ?? 'Sans catégorie');
export function categoryIcon(category, type) {
  if (type === TYPES.TRANSFER) return 'swap';
  return CATEGORY_META[category]?.icon ?? (type === TYPES.INCOME ? 'c-income' : 'c-misc');
}
setAccounts(null);
setCategories(null);

const LEGACY_MOBILE = dict({ Wave: 'wave', 'Orange Money': 'orange', 'MTN Money': 'mtn', 'Moov Money': 'moov' });
const LEGACY_INVEST = dict({ Banque: 'placement_banque', FCP: 'fcp', BRVM: 'brvm', Autre: 'placement_autre' });

function resolveAccount(account, sub, byId = ACCOUNT_BY_ID) {
  if (byId[account]) return account;
  let id = null;
  if (account === 'Espèces') id = 'especes';
  else if (account === 'Banque') id = 'banque';
  else if (account === 'Projet') id = 'projet';
  else if (account === 'Mobile Money') id = LEGACY_MOBILE[sub] ?? null;
  else if (account === 'Investissement') id = LEGACY_INVEST[sub] ?? null;
  return id && byId[id] ? id : null;
}

export function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

// Accepte l'ancien format (account + subDetail) et le nouveau. Renvoie null si inexploitable.
export function normalizeTx(raw, byId = ACCOUNT_BY_ID) {
  if (!raw || typeof raw !== 'object') return null;
  if (!Object.values(TYPES).includes(raw.type)) return null;
  if (typeof raw.amount !== 'number' && typeof raw.amount !== 'string') return null;
  const amount = Math.round(Number(raw.amount));
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  if (!isValidDate(raw.date)) return null;
  const account = resolveAccount(raw.account, raw.subDetail, byId);
  if (!account) return null;
  const tx = {
    type: raw.type, amount, date: raw.date, account,
    note: typeof raw.note === 'string' ? raw.note.slice(0, 200) : '',
    timestamp: Number.isFinite(raw.timestamp) ? raw.timestamp : new Date(`${raw.date}T12:00:00`).getTime(),
  };
  if (raw.id !== undefined) tx.id = raw.id;
  if (raw.type === TYPES.TRANSFER) {
    const to = resolveAccount(raw.toAccount, undefined, byId);
    if (!to || to === account) return null;
    tx.toAccount = to;
  } else {
    tx.category = typeof raw.category === 'string' && raw.category
      ? raw.category
      : raw.type === TYPES.INCOME ? 'Apport / Salaire' : 'Divers & Imprévus';
  }
  return tx;
}

export function fingerprint(t) {
  return [t.type, t.amount, t.date, t.account, t.toAccount ?? '', t.category ?? '', t.note ?? '', t.timestamp].join('|');
}

const emptyBalances = () => dict(Object.fromEntries(ACCOUNTS.map((a) => [a.id, 0])));

// Solde = solde de départ + toutes les opérations jusqu'à la date incluse, pas seulement celles du mois.
export function balancesAt(txs, opening = {}, date = '9999-12-31') {
  const b = emptyBalances();
  for (const [id, v] of Object.entries(opening)) if (id in b) b[id] = v;
  for (const t of txs) {
    if (t.date > date || !(t.account in b)) continue;
    if (t.type === TYPES.INCOME) b[t.account] += t.amount;
    else b[t.account] -= t.amount;
    if (t.type === TYPES.TRANSFER) b[t.toAccount] += t.amount;
  }
  return b;
}

export function groupTotals(balances) {
  const totals = { dispo: 0, place: 0, projet: 0 };
  for (const a of ACCOUNTS) totals[a.group] += balances[a.id];
  return totals;
}

// Fonction unique du patrimoine : tout ce que tu possèdes, tous groupes confondus.
// Un transfert déplace de l'argent d'un compte à l'autre : il ne change jamais ce total.
export function patrimoine(balances) {
  const g = groupTotals(balances);
  return g.dispo + g.place + g.projet;
}

// Patrimoine à la fin de chacun des n derniers mois, mois courant inclus.
export function netWorthSeries(txs, opening, endMonth, n = 6) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const month = shiftMonth(endMonth, -i);
    out.push({ month, value: patrimoine(balancesAt(txs, opening, lastDayOfMonth(month))) });
  }
  return out;
}

// Catégories triées par fréquence d'usage récente, pour la saisie. L'ordre initial départage les égalités.
export function recentOrder(txs, type, values, window = 80) {
  const counts = dict();
  let seen = 0;
  const recent = [...txs].sort((a, b) => b.date.localeCompare(a.date) || (b.timestamp || 0) - (a.timestamp || 0));
  for (const t of recent) {
    if (t.type !== type || !t.category) continue;
    if (++seen > window) break;
    counts[t.category] = (counts[t.category] || 0) + 1;
  }
  return [...values].sort((a, b) => (counts[b] || 0) - (counts[a] || 0) || values.indexOf(a) - values.indexOf(b));
}

// Le solde saisi devient le point de référence, sans créer de fausse opération.
export function openingFromReal(realBalances, txs, date) {
  const moved = balancesAt(txs, {}, date);
  const opening = {};
  for (const a of ACCOUNTS) opening[a.id] = (realBalances[a.id] ?? 0) - moved[a.id];
  return opening;
}

export const inMonth = (txs, month) => txs.filter((t) => t.date.startsWith(month));

// Les transferts internes ne sont ni une entrée ni une dépense.
// Reste = entrées - dépenses - mis de côté.
export function summaryOf(list) {
  let income = 0, expense = 0, saved = 0;
  for (const t of list) {
    if (t.type === TYPES.INCOME) income += t.amount;
    else if (t.type === TYPES.EXPENSE) {
      if (t.category === SAVINGS_CATEGORY) saved += t.amount; else expense += t.amount;
    } else {
      const fromDispo = accountGroup(t.account) === 'dispo';
      const toDispo = accountGroup(t.toAccount) === 'dispo';
      if (fromDispo && !toDispo) saved += t.amount;
      if (!fromDispo && toDispo) saved -= t.amount;
    }
  }
  return { income, expense, saved, left: income - expense - saved };
}
export function monthSummary(txs, month) { return summaryOf(inMonth(txs, month)); }

export function spentByCategory(txs, month) {
  const out = dict();
  for (const t of inMonth(txs, month)) {
    if (t.type === TYPES.EXPENSE) out[t.category] = (out[t.category] || 0) + t.amount;
  }
  return out;
}

export function budgetState(spent, limit) {
  if (spent > limit) return 'over';
  if (spent >= limit * 0.8) return 'warn';
  return 'ok';
}

export function budgetRows(txs, month, budgets = {}) {
  const spent = spentByCategory(txs, month);
  const rows = Object.entries(budgets)
    .filter(([, limit]) => limit > 0)
    .map(([category, limit]) => {
      const s = spent[category] || 0;
      return { category, limit, spent: s, left: limit - s, ratio: s / limit, state: budgetState(s, limit) };
    });
  return rows.sort((a, b) => b.ratio - a.ratio);
}

export const pad = (n) => String(n).padStart(2, '0');
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const monthOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  return monthOf(new Date(y, m - 1 + delta, 1));
}
export function lastDayOfMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return isoDate(new Date(y, m, 0));
}

// Fenêtre glissante indépendante du mois : elle peut chevaucher deux mois.
export function sevenDays(txs, endDate) {
  const end = parseDate(endDate);
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(end.getFullYear(), end.getMonth(), end.getDate() - i);
    days.push({ date: isoDate(d), amount: 0 });
  }
  const map = Object.fromEntries(days.map((d) => [d.date, d]));
  for (const t of txs) {
    if (t.type === TYPES.EXPENSE && map[t.date]) map[t.date].amount += t.amount;
  }
  return days;
}

export function accountFlows(txs, month) {
  const f = dict();
  const add = (id, k, v) => { (f[id] ??= { id, in: 0, out: 0 })[k] += v; };
  for (const t of inMonth(txs, month)) {
    if (t.type === TYPES.INCOME) add(t.account, 'in', t.amount);
    else add(t.account, 'out', t.amount);
    if (t.type === TYPES.TRANSFER) add(t.toAccount, 'in', t.amount);
  }
  return Object.values(f).sort((a, b) => b.in + b.out - a.in - a.out);
}

const NB = ' ';
export function formatNumber(n) {
  const s = Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, NB);
  return n < 0 ? `−${s}` : s;
}
export const money = (n) => `${formatNumber(n)}${NB}FCFA`;

// Séparateur « ; » pour Excel français. Le préfixe ' neutralise les formules dans les notes.
function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
export function toCsv(txs) {
  const head = 'ID;Type;Date;Montant_FCFA;Compte;Compte_destination;Categorie;Note';
  const rows = [...txs].sort((a, b) => a.date.localeCompare(b.date)).map((t) => [
    t.id, t.type, t.date, t.amount,
    csvCell(accountLabel(t.account)),
    csvCell(t.toAccount ? accountLabel(t.toAccount) : ''),
    csvCell(t.category ? categoryLabel(t.category) : ''),
    csvCell(t.note ?? ''),
  ].join(';'));
  return `${head}\r\n${rows.join('\r\n')}`;
}

function cleanMap(o, keep) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const out = {};
  for (const [k, v] of Object.entries(o)) if (keep(k, v)) out[k] = v;
  return out;
}

// Analyse un fichier de sauvegarde sans rien écrire. Lève une erreur si le format est inconnu.
export function parseBackup(text, existing = [], existingReminders = []) {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : data?.transactions;
  if (!Array.isArray(list)) throw new Error('format');
  const obj = Array.isArray(data) ? {} : data;
  // Les comptes et catégories du fichier s'ajoutent à ceux du téléphone, jamais l'inverse.
  const mergedAccounts = mergeAccounts(ACCOUNTS, cleanAccounts(obj.accounts));
  const byId = dict(Object.fromEntries(mergedAccounts.map((a) => [a.id, a])));
  const seen = new Set(existing.map(fingerprint));
  const add = [];
  let duplicates = 0, rejected = 0;
  for (const raw of list) {
    const t = normalizeTx(raw, byId);
    if (!t) { rejected++; continue; }
    delete t.id;
    const fp = fingerprint(t);
    if (seen.has(fp)) { duplicates++; continue; }
    seen.add(fp);
    add.push(t);
  }
  const opening = Array.isArray(data) ? null
    : cleanMap(data.opening, (k, v) => k in byId && Number.isSafeInteger(v));
  const budgets = Array.isArray(data) ? null
    : cleanMap(data.budgets, (k, v) => Number.isSafeInteger(v) && v > 0);
  const inCats = cleanCategories(obj.categories);
  const mergedCats = inCats ? mergeCategories(ALL_CATS, inCats) : null;
  const known = new Set(existingReminders.map((r) => r.id));
  const newReminders = (Array.isArray(obj.reminders) ? obj.reminders : []).map(normalizeReminder).filter((r) => r && !known.has(r.id));
  return {
    add, duplicates, rejected, opening, budgets,
    accounts: JSON.stringify(mergedAccounts) !== JSON.stringify(ACCOUNTS) ? mergedAccounts : null,
    categories: mergedCats && JSON.stringify(mergedCats) !== JSON.stringify(ALL_CATS) ? mergedCats : null,
    reminders: newReminders.length ? [...existingReminders, ...newReminders] : null,
    addedReminders: newReminders.length,
  };
}

export function weakPin(pin) {
  if (/^(\d)\1+$/.test(pin)) return true;
  return '01234567890'.includes(pin) || '09876543210'.includes(pin);
}

/* ---------- Dates ---------- */
export const addDays = (s, n) => { const d = parseDate(s); return isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };
export const diffDays = (a, b) => { // a - b, en jours entiers, sans effet de l'heure d'été
  const [ay, am, ad] = a.split('-').map(Number); const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / 864e5);
};
export function addMonthsClamped(s, n, dom) {
  const [y, m] = s.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12), nm = total % 12;
  const last = new Date(ny, nm + 1, 0).getDate();
  return `${ny}-${pad(nm + 1)}-${pad(Math.min(dom ?? Number(s.slice(8)), last))}`;
}

/* ---------- Totaux d'une sélection d'opérations ---------- */
// Les transferts ne sont ni une entrée ni une dépense : ils n'entrent pas dans les totaux globaux,
// mais ils comptent dans le détail par compte.
export function summarizeTx(list) {
  const acc = dict();
  let expense = 0, income = 0, transfers = 0;
  const row = (id) => (acc[id] ??= { id, expense: 0, income: 0, transferIn: 0, transferOut: 0 });
  for (const t of list) {
    if (t.type === TYPES.EXPENSE) { expense += t.amount; row(t.account).expense += t.amount; }
    else if (t.type === TYPES.INCOME) { income += t.amount; row(t.account).income += t.amount; }
    else { transfers += t.amount; row(t.account).transferOut += t.amount; row(t.toAccount).transferIn += t.amount; }
  }
  const activity = (r) => r.expense + r.income + r.transferIn + r.transferOut;
  const accounts = Object.values(acc)
    .map((r) => ({ ...r, net: r.income + r.transferIn - r.expense - r.transferOut }))
    .sort((a, b) => activity(b) - activity(a));
  return { count: list.length, expense, income, transfers, net: income - expense, accounts };
}

/* ---------- Rappels de dépenses ---------- */
export const REPEATS = ['none', 'weekly', 'monthly'];
export const newReminderId = () => `r_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
export function normalizeReminder(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const label = typeof raw.label === 'string' ? raw.label.trim().slice(0, 60) : '';
  if (!label || !isValidDate(raw.date)) return null;
  if (raw.amount != null && raw.amount !== '' && typeof raw.amount !== 'number' && typeof raw.amount !== 'string') return null;
  const amount = raw.amount == null || raw.amount === '' ? 0 : Math.round(Number(raw.amount));
  if (!Number.isSafeInteger(amount) || amount < 0) return null;
  return {
    id: typeof raw.id === 'string' && /^[a-z0-9_]{1,40}$/i.test(raw.id) ? raw.id : newReminderId(),
    label, amount, date: raw.date,
    repeat: REPEATS.includes(raw.repeat) ? raw.repeat : 'none',
    account: typeof raw.account === 'string' ? raw.account.slice(0, 40) : '',
    category: typeof raw.category === 'string' ? raw.category.slice(0, 60) : '',
    dom: Number.isInteger(raw.dom) && raw.dom >= 1 && raw.dom <= 31 ? raw.dom : Number(raw.date.slice(8)),
  };
}
export const nextDue = (r) => (r.repeat === 'weekly' ? addDays(r.date, 7) : r.repeat === 'monthly' ? addMonthsClamped(r.date, 1, r.dom) : null);
// Toutes les échéances d'un rappel entre deux dates, pour le calendrier.
export function reminderDates(r, from, to) {
  const out = [];
  let cur = r;
  for (let i = 0; i < 400 && cur && cur.date <= to; i++) {
    if (cur.date >= from) out.push(cur.date);
    const n = nextDue(cur);
    cur = n ? { ...cur, date: n } : null;
  }
  return out;
}
export function reminderStatus(r, todayStr) {
  const days = diffDays(r.date, todayStr);
  return { days, kind: days < 0 ? 'overdue' : days === 0 ? 'today' : days <= 7 ? 'soon' : 'later' };
}
export const upcomingReminders = (list, todayStr, horizon = 14) => list
  .filter((r) => diffDays(r.date, todayStr) <= horizon)
  .sort((a, b) => a.date.localeCompare(b.date));
// Après paiement : un rappel unique disparaît, un rappel répétitif passe à l'échéance suivante.
export function settleReminder(list, id) {
  return list.flatMap((r) => (r.id !== id ? [r] : nextDue(r) ? [{ ...r, date: nextDue(r) }] : []));
}

/* ---------- Calendrier d'un mois (semaines du lundi au dimanche) ---------- */
export function calendarMonth(txs, reminders, month) {
  const [y, m] = month.split('-').map(Number);
  const days = new Date(y, m, 0).getDate();
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const by = dict();
  const cell = (d) => (by[d] ??= { expense: 0, income: 0, count: 0, reminders: 0 });
  for (const t of inMonth(txs, month)) {
    const c = cell(t.date);
    c.count++;
    if (t.type === TYPES.EXPENSE) c.expense += t.amount;
    else if (t.type === TYPES.INCOME) c.income += t.amount;
  }
  const first = `${month}-01`, last = lastDayOfMonth(month);
  for (const r of reminders ?? []) for (const d of reminderDates(r, first, last)) cell(d).reminders++;
  const cells = [...Array(lead).fill(null)];
  for (let d = 1; d <= days; d++) {
    const date = `${month}-${pad(d)}`;
    cells.push({ date, day: d, ...(by[date] ?? { expense: 0, income: 0, count: 0, reminders: 0 }) });
  }
  while (cells.length % 7) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/* ---------- Périodes et rapport ---------- */
export function reportPeriod(kind, todayStr, txs, month) {
  const cur = month ?? monthOf(parseDate(todayStr));
  const cap = (to) => (to > todayStr ? todayStr : to);
  if (kind === 'prev') { const pm = shiftMonth(cur, -1); return { from: `${pm}-01`, to: lastDayOfMonth(pm) }; }
  if (kind === '3m') return { from: `${shiftMonth(cur, -2)}-01`, to: cap(lastDayOfMonth(cur)) };
  if (kind === 'year') return { from: `${cur.slice(0, 4)}-01-01`, to: cap(`${cur.slice(0, 4)}-12-31`) };
  if (kind === 'all') return { from: txs.length ? txs.reduce((a, t) => (t.date < a ? t.date : a), todayStr) : todayStr, to: todayStr };
  return { from: `${cur}-01`, to: cap(lastDayOfMonth(cur)) };
}

export function buildReport(txs, opening, from, to) {
  const list = txs.filter((t) => t.date >= from && t.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.timestamp || 0) - (b.timestamp || 0));
  const start = balancesAt(txs, opening, addDays(from, -1));
  const end = balancesAt(txs, opening, to);
  const flows = dict();
  const flow = (id) => (flows[id] ??= { in: 0, out: 0 });
  for (const t of list) {
    if (t.type === TYPES.INCOME) flow(t.account).in += t.amount;
    else flow(t.account).out += t.amount;
    if (t.type === TYPES.TRANSFER) flow(t.toAccount).in += t.amount;
  }
  const accounts = ACCOUNTS
    .filter((a) => start[a.id] || end[a.id] || flows[a.id]) // les comptes vides n'apportent rien au rapport
    .map((a) => ({ id: a.id, label: a.label, group: a.group, start: start[a.id], end: end[a.id], in: flows[a.id]?.in ?? 0, out: flows[a.id]?.out ?? 0 }));
  const spent = spentBetween(list);
  const totalSpent = Object.values(spent).reduce((a, b) => a + b, 0);
  const byCategory = Object.entries(spent).sort((a, b) => b[1] - a[1])
    .map(([c, total]) => ({ category: c, label: categoryLabel(c), total, pct: totalSpent ? total / totalSpent * 100 : 0 }));
  const months = dict();
  for (const t of list) {
    const m = (months[t.date.slice(0, 7)] ??= { month: t.date.slice(0, 7), income: 0, expense: 0 });
    if (t.type === TYPES.INCOME) m.income += t.amount;
    else if (t.type === TYPES.EXPENSE && t.category !== SAVINGS_CATEGORY) m.expense += t.amount;
  }
  const g = (b) => groupTotals(b);
  return {
    from, to, summary: summaryOf(list), count: list.length,
    patrimoineStart: patrimoine(start), patrimoineEnd: patrimoine(end),
    groupsEnd: g(end), accounts, byCategory, totalSpent,
    months: Object.values(months).sort((a, b) => a.month.localeCompare(b.month)),
    ops: list.map((t) => ({
      date: t.date, type: t.type, amount: t.amount, note: t.note || '',
      category: t.type === TYPES.TRANSFER ? '' : categoryLabel(t.category),
      account: accountLabel(t.account), toAccount: t.toAccount ? accountLabel(t.toAccount) : '',
    })),
  };
}
function spentBetween(list) {
  const out = dict();
  for (const t of list) if (t.type === TYPES.EXPENSE && t.category !== SAVINGS_CATEGORY) out[t.category] = (out[t.category] || 0) + t.amount;
  return out;
}
