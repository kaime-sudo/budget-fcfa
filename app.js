import {
  ACCOUNTS, EXPENSE_CATEGORIES, INCOME_CATEGORIES, TYPES, SAVINGS_CATEGORY,
  accountLabel, accountIcon, categoryLabel, categoryIcon, normalizeTx, balancesAt, groupTotals, patrimoine, netWorthSeries, recentOrder,
  openingFromReal, inMonth, monthSummary, spentByCategory, budgetRows, budgetState, isoDate, parseDate, monthOf,
  shiftMonth, lastDayOfMonth, sevenDays, accountFlows, formatNumber as rawNumber, money as rawMoney, toCsv, parseBackup, weakPin,
} from './core.js';
import * as db from './db.js';
import {
  ACCOUNT_KINDS, GROUPS, REPEATS, isValidDate, setAccounts, cleanAccounts, newAccountId, accountUsage, accountKind,
  setCategories, cleanCategories, categoriesConfig, newCategoryId, categoryUsage, isBuiltinCategory,
  CATEGORY_ICON_CHOICES, summarizeTx, calendarMonth, normalizeReminder, reminderDates,
  reminderStatus, settleReminder, upcomingReminders, buildReport, reportPeriod, addDays,
} from './core.js';
import { evaluate, toAmount } from './calc.js';
import { toXlsx, toPdf, remindersToIcs } from './export.js';

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const today = () => isoDate(new Date());
const catBubble = (c, type = TYPES.EXPENSE, sm = false) => { const ic = categoryIcon(c, type); return `<span class="cat-ic ${sm ? 'sm' : ''} ${ic}">${icon(ic)}</span>`; };
const accBubble = (id) => `<span class="acc-ic ${id} k-${accountKind(id)}">${icon(accountIcon(id))}</span>`;

const VIEWS = { accueil: 'Mon argent', operations: 'Opérations', budgets: 'Budgets', analyse: 'Analyse', reglages: 'Réglages' };
const state = {
  txs: [], opening: {}, openingDone: false, budgets: {}, lastBackup: null, lastAccount: 'especes', quarantine: [], hide: false, hideOnStart: false, reminders: [], opsMode: 'list', calDay: null, pendingReminder: null, opsLimit: 200,
  month: monthOf(new Date()), view: 'accueil', filters: { q: '', type: '', account: '', category: '', scope: 'month' }, selectedDay: null,
};
let installEvent = null;
let locked = false;
let hiddenAt = 0;

// Confidentialité : tous les montants affichés passent par ces deux fonctions.
// Les champs de saisie utilisent rawNumber, jamais le masque.
const MASK = '•••••';
const formatNumber = (n) => (state.hide ? MASK : rawNumber(n));
const money = (n) => (state.hide ? `${MASK}\u00A0FCFA` : rawMoney(n));

const monthName = (m, opts = { month: 'long', year: 'numeric' }) => new Intl.DateTimeFormat('fr-FR', opts).format(parseDate(`${m}-01`));
const dayName = (s) => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(parseDate(s));
const shortDay = (s) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' }).format(parseDate(s));
const isCurrent = () => state.month === monthOf(new Date());
const periodEnd = () => (isCurrent() ? today() : lastDayOfMonth(state.month));

function parseAmount(s) {
  const neg = String(s).trim().startsWith('-') || String(s).trim().startsWith('−');
  const digits = String(s).replace(/\D/g, '');
  if (!digits) return null;
  const n = Number(digits);
  return neg ? -n : n;
}
function bindAmount(input) {
  input.addEventListener('input', () => {
    const n = parseAmount(input.value);
    input.value = n === null ? (input.value.trim().startsWith('-') ? '-' : '') : rawNumber(n).replace('−', '-');
    input.removeAttribute('aria-invalid');
  });
}

async function load() {
  state.txs = await db.allTx();
  setAccounts(cleanAccounts(await db.getMeta('accounts')));
  setCategories(cleanCategories(await db.getMeta('categories')));
  state.reminders = ((await db.getMeta('reminders')) || []).map(normalizeReminder).filter(Boolean);
  state.opening = (await db.getMeta('opening')) || {};
  state.openingDone = !!(await db.getMeta('openingDone'));
  state.budgets = (await db.getMeta('budgets')) || {};
  state.lastBackup = (await db.getMeta('lastBackup')) || null;
  state.lastAccount = (await db.getMeta('lastAccount')) || 'especes';
  state.quarantine = (await db.getMeta('quarantine')) || [];
  state.hideOnStart = !!(await db.getMeta('hideOnStart'));
}

/* ---------- Toast ---------- */
let toastTimer;
function toast(msg, action) {
  const el = $('#toast');
  if (!el) return;
  const sheet = $('#sheet');
  if (sheet.open && el.parentElement !== sheet) sheet.append(el);
  else if (!sheet.open && el.parentElement !== document.body) document.body.append(el);
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
  el.classList.add('show');
  if (action) $('button', el).onclick = () => { hideToast(); action.run(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action?.sticky ? 60000 : action ? 8000 : 4000);
}
function hideToast() { $('#toast').classList.remove('show'); }

/* ---------- Dialogue, avec le bouton Retour d'Android ---------- */
const sheet = () => $('#sheet');
function openSheet(title, bodyHtml, footHtml, onMount) {
  const d = sheet();
  const t = $('#toast');
  if (t && d.contains(t)) document.body.append(t); // sinon le message disparaît avec l'ancien contenu de la feuille
  d.innerHTML = `<form class="sheet-form" novalidate>
    <div class="sheet-head"><h2 id="sheet-title">${esc(title)}</h2>
      <button type="button" class="icon-btn" data-close aria-label="Fermer">${icon('x')}</button></div>
    <div class="sheet-body">${bodyHtml}</div>
    ${footHtml ? `<div class="sheet-foot">${footHtml}</div>` : ''}</form>`;
  $('[data-close]', d).onclick = closeSheet;
  $('form', d).addEventListener('submit', (e) => e.preventDefault());
  if (!d.open) {
    d.showModal();
    history.pushState({ sheet: true }, '');
  }
  onMount?.(d);
}
function closeSheet() {
  const d = sheet();
  if (!d.open) return;
  d.close();
  if (history.state?.sheet) history.back();
}
sheet().addEventListener('cancel', (e) => { e.preventDefault(); closeSheet(); });
window.addEventListener('popstate', () => { if (sheet().open) sheet().close(); });
window.addEventListener('hashchange', () => { route(true); });

/* ---------- Saisie ---------- */
function chips(name, items, selected) {
  return items.map((it) => `<label><input type="radio" name="${name}" value="${esc(it.value)}" ${it.value === selected ? 'checked' : ''}><span>${esc(it.label)}</span></label>`).join('');
}
function accChips(name, ids, selected) {
  return ids.map((a) => `<label><input type="radio" name="${name}" value="${esc(a.id)}" ${a.id === selected ? 'checked' : ''}><span>${icon(accountIcon(a.id))}${esc(a.label)}</span></label>`).join('');
}
function accountPicker(name, legend, selected) {
  const pick = (g) => ACCOUNTS.filter((a) => g.includes(a.group) && (!a.archived || a.id === selected));
  return `<fieldset><legend class="legend">${legend}</legend><div class="chips">${accChips(name, pick(['dispo']), selected)}</div>
    <p class="sub-legend">Placements et projet</p><div class="chips">${accChips(name, pick(['place', 'projet']), selected)}</div>
    <p class="err" data-err="${name}"></p></fieldset>`;
}
// Catégories en liste : pictogramme, nom, exemples. Les 5 plus utilisées d'abord, le reste repliable.
function catList(name, cats, selected, type) {
  const row = (c) => { const ic = categoryIcon(c.value, type); return `<label class="cat-row"><input type="radio" name="${name}" value="${esc(c.value)}" ${c.value === selected ? 'checked' : ''}><span class="cat-card"><span class="cat-ic ${ic}">${icon(ic)}</span><span class="cat-text"><b>${esc(c.label)}</b>${c.hint ? `<small>${esc(c.hint)}</small>` : ''}</span><span class="cat-check">${icon('check')}</span></span></label>`; };
  const top = cats.slice(0, 5), rest = cats.slice(5);
  return `<div class="catlist">${top.map(row).join('')}</div>${rest.length ? `<details class="more-cats" ${rest.some((c) => c.value === selected) ? 'open' : ''}><summary>Voir les ${rest.length} autres catégories</summary><div class="catlist">${rest.map(row).join('')}</div></details>` : ''}`;
}
function txFields(type, tx) {
  if (type === TYPES.TRANSFER) {
    return accountPicker('account', 'Depuis', tx.account) + accountPicker('toAccount', 'Vers', tx.toAccount);
  }
  const list = type === TYPES.INCOME ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  const order = recentOrder(state.txs, type, list.map((c) => c.value));
  const cats = order.map((v) => list.find((c) => c.value === v)).map((c) => ({ value: c.value, label: c.label, hint: c.hint }));
  if (tx.category && !cats.some((c) => c.value === tx.category)) cats.push({ value: tx.category, label: categoryLabel(tx.category), hint: '' });
  const selected = type === tx.type ? tx.category : undefined;
  return `<fieldset><legend class="legend">Catégorie</legend>${catList('category', cats, selected, type)}<p class="err" data-err="category"></p></fieldset>
    ${accountPicker('account', type === TYPES.INCOME ? 'Reçu sur' : 'Payé avec', tx.account)}`;
}
const SAVE_LABEL = { [TYPES.EXPENSE]: 'Enregistrer la dépense', [TYPES.INCOME]: "Enregistrer l'entrée", [TYPES.TRANSFER]: 'Enregistrer le transfert' };

function openTxForm(existing, presetType = TYPES.EXPENSE, prefill = null) {
  state.pendingReminder = prefill?.reminderId ?? null;
  const tx = existing ? { ...existing } : { type: presetType, date: today(), account: state.lastAccount, ...(prefill ?? {}) };
  if (!ACCOUNTS.some((a) => a.id === tx.account)) tx.account = state.lastAccount;
  const editing = !!existing;
  const yesterday = isoDate(new Date(Date.now() - 864e5));
  const body = `
    <fieldset><legend class="vh">Type d'opération</legend><div class="seg">
      ${Object.values(TYPES).map((t) => `<label><input type="radio" name="type" value="${t}" ${t === tx.type ? 'checked' : ''}><span>${t}</span></label>`).join('')}
    </div></fieldset>
    <label class="field"><span>Montant</span><div class="amount-wrap">
      <input class="amount-input" name="amount" inputmode="numeric" autocomplete="off" aria-describedby="err-amount" value="${tx.amount ? esc(rawNumber(tx.amount)) : ''}"><span class="unit">FCFA</span></div>
      <p class="err" id="err-amount" data-err="amount"></p></label>
    <div class="calc-row"><button type="button" class="btn compact" id="calc-toggle" aria-expanded="false">${icon('calc')}Calculatrice</button></div><div id="calc-box" hidden></div>
    <div id="tx-fields">${txFields(tx.type, tx)}</div>
    <fieldset><legend class="legend">Date</legend><div class="date-row">
      <button type="button" class="btn compact" data-date="${today()}">Aujourd'hui</button>
      <button type="button" class="btn compact" data-date="${yesterday}">Hier</button>
      <input type="date" name="date" aria-label="Date de l'opération" max="${today()}" value="${esc(tx.date)}"></div>
      <p class="err" data-err="date"></p></fieldset>
    <label class="field"><span>Note (facultatif)</span><input type="text" name="note" maxlength="120" placeholder="Marché d'Adjamé, gbaka…" value="${esc(tx.note)}"></label>`;
  const foot = `${editing ? '<button type="button" class="btn danger" id="tx-del">Supprimer</button>' : ''}<button type="submit" class="btn primary" id="tx-save">${SAVE_LABEL[tx.type]}</button>`;
  openSheet(editing ? "Modifier l'opération" : 'Noter une opération', body, foot, (d) => {
    const form = $('form', d);
    const amount = form.elements.amount;
    bindAmount(amount);
    if (!editing) amount.focus();
    const box = $('#calc-box', d);
    $('#calc-toggle', d).onclick = (e) => {
      box.hidden = !box.hidden;
      e.currentTarget.setAttribute('aria-expanded', String(!box.hidden));
      if (!box.hidden && !box.dataset.ready) {
        box.dataset.ready = '1';
        mountCalc(box, { initial: amount.value, onUse: (n) => { amount.value = rawNumber(n); amount.dispatchEvent(new Event('input', { bubbles: true })); box.hidden = true; $('#calc-toggle', d).setAttribute('aria-expanded', 'false'); } });
      }
    };
    form.addEventListener('change', (e) => {
      if (e.target.name !== 'type') return;
      const account = form.elements.account?.value || tx.account;
      const type = e.target.value;
      $('#tx-fields', d).innerHTML = txFields(type, { ...tx, type: type === tx.type ? type : null, account, category: type === tx.type ? tx.category : undefined });
      $('#tx-save', d).textContent = SAVE_LABEL[type];
    });
    $$('[data-date]', d).forEach((b) => { b.onclick = () => { form.elements.date.value = b.dataset.date; }; });
    if (editing) $('#tx-del', d).onclick = () => removeTx(existing);
    form.addEventListener('submit', () => saveTx(form, existing));
  });
}

async function saveTx(form, existing) {
  const f = form.elements;
  const type = f.type.value;
  const setErr = (k, m) => { const e = $(`[data-err="${k}"]`, form); if (e) e.textContent = m; };
  $$('[data-err]', form).forEach((e) => { e.textContent = ''; });
  const amount = parseAmount(f.amount.value);
  const errors = [];
  if (!amount || amount <= 0) { setErr('amount', 'Saisis un montant supérieur à 0.'); errors.push(f.amount); f.amount.setAttribute('aria-invalid', 'true'); }
  if (!f.account.value) { setErr('account', 'Choisis un compte.'); errors.push($('[name=account]', form)); }
  if (type === TYPES.TRANSFER) {
    if (!f.toAccount.value) { setErr('toAccount', 'Choisis le compte de destination.'); errors.push($('[name=toAccount]', form)); }
    else if (f.toAccount.value === f.account.value) { setErr('toAccount', 'Choisis un compte différent du compte de départ.'); errors.push($('[name=toAccount]', form)); }
  } else if (!f.category.value) { setErr('category', 'Choisis une catégorie.'); errors.push($('[name=category]', form)); }
  if (!f.date.value || f.date.value > today()) { setErr('date', "Choisis une date passée ou celle d'aujourd'hui."); errors.push(f.date); }
  if (errors.length) { errors[0].focus(); return; }

  const raw = { type, amount, date: f.date.value, account: f.account.value, note: f.note.value.trim(), timestamp: existing?.timestamp ?? Date.now() };
  if (existing) raw.id = existing.id;
  if (type === TYPES.TRANSFER) raw.toAccount = f.toAccount.value; else raw.category = f.category.value;
  const tx = normalizeTx(raw);

  const month = tx.date.slice(0, 7);
  const limit = state.budgets[tx.category];
  const before = limit ? budgetState(spentByCategory(state.txs, month)[tx.category] || 0, limit) : null;

  try {
    const id = await db.putTx(tx);
    await db.setMeta('lastAccount', tx.account);
    const rid = existing ? null : state.pendingReminder;
    const prevRem = state.reminders;
    state.pendingReminder = null;
    if (rid) await db.setMeta('reminders', settleReminder(prevRem, rid));
    closeSheet();
    await load();
    navigator.storage?.persist?.().catch(() => {});
    state.month = month;
    render();
    let msg = `${type} de ${money(amount)} ${existing ? 'modifiée' : 'enregistrée'}.`;
    if (rid) msg = `${msg} Rappel mis à jour.`;
    if (type === TYPES.TRANSFER) msg = `Transfert de ${money(amount)} ${existing ? 'modifié' : 'enregistré'}.`;
    if (type === TYPES.INCOME) msg = `Entrée de ${money(amount)} ${existing ? 'modifiée' : 'enregistrée'}.`;
    if (limit && type === TYPES.EXPENSE) {
      const spent = spentByCategory(state.txs, month)[tx.category] || 0;
      const after = budgetState(spent, limit);
      if (after !== before && after === 'over') msg += ` Budget ${categoryLabel(tx.category)} dépassé de ${money(spent - limit)}.`;
      else if (after !== before && after === 'warn') msg += ` Budget ${categoryLabel(tx.category)} : reste ${money(limit - spent)}.`;
    }
    toast(msg, existing ? null : { label: 'Annuler', run: async () => { await db.deleteTx(id); if (rid) await db.setMeta('reminders', prevRem); await load(); render(); toast('Opération annulée.'); } });
  } catch (err) {
    setErr('date', `Enregistrement impossible (${err.name}). Vérifie l'espace libre du téléphone.`);
  }
}

async function removeTx(tx) {
  await db.deleteTx(tx.id);
  closeSheet();
  await load();
  render();
  toast('Opération supprimée.', { label: 'Annuler', run: async () => { await db.putTx(tx); await load(); render(); toast('Opération restaurée.'); } });
}

/* ---------- Composants ---------- */
function txRow(t) {
  const isT = t.type === TYPES.TRANSFER;
  const title = isT ? 'Transfert' : categoryLabel(t.category);
  const sub = isT ? `${accountLabel(t.account)} vers ${accountLabel(t.toAccount)}` : accountLabel(t.account);
  const sign = isT ? '' : t.type === TYPES.INCOME ? '+' : '−';
  const cls = isT ? '' : t.type === TYPES.INCOME ? 'pos' : '';
  return `<button type="button" class="row tx" data-tx="${esc(t.id)}">
    ${catBubble(t.category, t.type)}
    <span class="tx-main"><span class="tx-title">${esc(title)}</span><span class="tx-sub">${esc(sub)}${t.note ? `, ${esc(t.note)}` : ''}</span></span>
    <span class="amt num ${cls}">${sign}${esc(formatNumber(t.amount))}</span></button>`;
}
function bindTxRows(root) {
  $$('[data-tx]', root).forEach((b) => {
    b.onclick = () => openTxForm(state.txs.find((t) => String(t.id) === b.dataset.tx));
  });
}
const sortTx = (l) => [...l].sort((a, b) => b.date.localeCompare(a.date) || (b.timestamp || 0) - (a.timestamp || 0));
function applyWidths(root) {
  $$('[data-w]', root).forEach((el) => { el.style.width = `${Math.min(100, Math.max(0, +el.dataset.w))}%`; });
  $$('[data-h]', root).forEach((el) => { el.style.height = `${Math.min(100, Math.max(0, +el.dataset.h))}%`; });
}

/* ---------- Accueil ---------- */
// L'accueil dit « maintenant » : il ignore le sélecteur de mois.
function viewHome(root) {
  const balances = balancesAt(state.txs, state.opening, today());
  const g = groupTotals(balances);
  const total = patrimoine(balances);
  const cur = monthOf(new Date());
  const s = monthSummary(state.txs, cur);
  const mName = monthName(cur, { month: 'long' });
  const recent = sortTx(state.txs).slice(0, 5);
  const due = upcomingReminders(state.reminders, today(), 14);
  const alerts = budgetRows(state.txs, cur, state.budgets).filter((r) => r.state !== 'ok');
  const over = alerts.filter((r) => r.state === 'over').length;
  const share = (v) => (total > 0 ? Math.max(0, v) / total * 100 : 0);

  // Une seule alerte à la fois, la plus importante.
  let notice = '';
  const old = !state.lastBackup || Date.now() - state.lastBackup > 30 * 864e5;
  if (!state.openingDone) {
    notice = `<div class="notice">${icon('alert')}<div><p>Indique ce que tu as déjà sur tes comptes. Sinon, les soldes ne comptent que ce qui est noté ici.</p><button type="button" class="btn compact" data-act="adjust">Renseigner mes soldes</button></div></div>`;
  } else if (alerts.length) {
    const txt = over
      ? `${over} budget${over > 1 ? 's' : ''} dépassé${over > 1 ? 's' : ''} en ${mName}.`
      : `${alerts.length} budget${alerts.length > 1 ? 's' : ''} presque atteint${alerts.length > 1 ? 's' : ''} en ${mName}.`;
    notice = `<div class="notice ${over ? 'over' : ''}">${icon('alert')}<div><p>${txt}</p><a class="btn compact" href="#budgets">Voir les budgets</a></div></div>`;
  } else if (state.txs.length >= 10 && old) {
    notice = `<div class="notice">${icon('alert')}<div><p>${state.lastBackup ? 'Ta dernière sauvegarde date de plus de 30 jours.' : "Tu n'as encore aucune sauvegarde."} Si tu perds le téléphone, tes données sont perdues avec lui.</p><button type="button" class="btn compact" data-act="backup">Sauvegarder</button></div></div>`;
  }

  const group = (key, label, sum, open) => {
    const accs = ACCOUNTS.filter((a) => a.group === key);
    const shown = accs.filter((a) => (key === 'dispo' && !a.archived) || balances[a.id] !== 0);
    const empty = accs.filter((a) => !shown.includes(a) && !a.archived);
    return `<details class="acc-group" ${open ? 'open' : ''}><summary><span class="grp">${icon(key === 'dispo' ? 'a-cash' : key === 'place' ? 'a-invest' : 'a-flag')}${label}</span><span class="num">${esc(money(sum))}</span></summary>
      ${shown.map((a) => `<div class="row"><span class="acc-line">${accBubble(a.id)}<span>${esc(a.label)}</span></span><span class="amt num ${balances[a.id] < 0 ? 'neg' : ''}">${esc(money(balances[a.id]))}</span></div>`).join('')}
      ${empty.length ? `<p class="small muted acc-empty">À 0 : ${esc(empty.map((a) => a.label).join(', '))}</p>` : ''}</details>`;
  };

  root.innerHTML = `
    <section class="hero" aria-label="Patrimoine">
      <div class="hero-body">
        <p class="hero-label">Patrimoine total</p>
        <button type="button" class="hero-amount" data-act="privacy" aria-label="Patrimoine total. Toucher pour masquer ou afficher les montants.">${esc(formatNumber(total))}<small>FCFA</small></button>
        <div class="split" aria-hidden="true"><span class="s-dispo" data-w="${share(g.dispo)}"></span><span class="s-place" data-w="${share(g.place)}"></span><span class="s-projet" data-w="${share(g.projet)}"></span></div>
        <div class="hero-sub">
          <span><i class="dot s-dispo"></i>Disponible<b class="num">${esc(formatNumber(g.dispo))}</b></span>
          <span><i class="dot s-place"></i>Placé<b class="num">${esc(formatNumber(g.place))}</b></span>
          <span><i class="dot s-projet"></i>Projet<b class="num">${esc(formatNumber(g.projet))}</b></span>
        </div>
      </div><div class="weave"></div>
    </section>
    <div class="actions">
      <button type="button" class="qa out" data-new="${TYPES.EXPENSE}"><span class="qa-ic">${icon('arrow-up-right')}</span>Dépense</button>
      <button type="button" class="qa in" data-new="${TYPES.INCOME}"><span class="qa-ic">${icon('arrow-down-left')}</span>Entrée</button>
      <button type="button" class="qa tr" data-new="${TYPES.TRANSFER}"><span class="qa-ic">${icon('swap')}</span>Transfert</button>
      <button type="button" class="qa calc" data-act="calc"><span class="qa-ic">${icon('calc')}</span>Calcul</button>
    </div>
    ${notice}
    <section class="section"><div class="section-head"><h2>À venir</h2><button type="button" class="link-btn" data-act="reminder-new">Ajouter un rappel</button></div>
      ${due.length ? `<div class="panel">${due.slice(0, 3).map(reminderRow).join('')}</div>${state.reminders.length > 3 || due.length > 3 ? `<button type="button" class="link-btn" data-act="reminders">Voir les ${state.reminders.length} rappels</button>` : ''}`
        : `<p class="empty">${state.reminders.length ? 'Rien à payer dans les 14 prochains jours.' : 'Aucun rappel de dépense. Ajoutes-en un pour ne plus oublier un loyer ou une facture.'}</p>${state.reminders.length ? '<button type="button" class="link-btn" data-act="reminders">Voir mes rappels</button>' : ''}`}</section>
    <section class="section"><div class="section-head"><h2>Mes comptes</h2><button type="button" class="link-btn" data-act="adjust">Ajuster</button></div>
      <div class="panel">${group('dispo', 'Disponible', g.dispo, true)}${group('place', 'Placé', g.place, false)}${group('projet', 'Projet', g.projet, false)}</div></section>
    <section class="section"><div class="section-head"><h2>Dernières opérations</h2>${state.txs.length > 5 ? '<a class="link-btn" href="#operations">Tout voir</a>' : ''}</div>
      ${recent.length ? `<div class="panel">${recent.map(txRow).join('')}</div>` : '<p class="empty">Aucune opération. Touche « Dépense » pour commencer.</p>'}</section>
    <section class="section"><h2>Ce mois-ci, en ${esc(mName)}</h2>
      <dl class="stats">
        <div><dt>Entrées</dt><dd class="pos">+${esc(money(s.income))}</dd></div>
        <div><dt>Dépenses</dt><dd>−${esc(money(s.expense))}</dd></div>
        <div><dt>Épargné</dt><dd>${esc(money(s.saved))}</dd></div>
        <div class="left"><dt>Évolution du disponible</dt><dd class="${s.left < 0 ? 'neg' : s.left > 0 ? 'pos' : ''}">${s.left > 0 ? '+' : ''}${esc(money(s.left))}</dd></div>
      </dl></section>`;
  $$('[data-new]', root).forEach((b) => { b.onclick = () => openTxForm(null, b.dataset.new); });
  applyWidths(root);
  bindActs(root);
  bindTxRows(root);
  bindRem(root);
}

function bindActs(root) {
  $$('[data-act=adjust]', root).forEach((b) => { b.onclick = openAdjust; });
  $$('[data-act=backup]', root).forEach((b) => { b.onclick = exportJson; });
  $$('[data-act=privacy]', root).forEach((b) => { b.onclick = togglePrivacy; });
  $$('[data-act=calc]', root).forEach((b) => { b.onclick = openCalculator; });
  $$('[data-act=reminders]', root).forEach((b) => { b.onclick = openReminders; });
  $$('[data-act=reminder-new]', root).forEach((b) => { b.onclick = () => openReminderForm(null); });
  $$('[data-act=report]', root).forEach((b) => { b.onclick = openReport; });
}

function openAdjust() {
  const balances = balancesAt(state.txs, state.opening, today());
  const rows = (group, title) => `<fieldset><legend class="legend">${title}</legend><div class="stack">${ACCOUNTS.filter((a) => a.group === group && (!a.archived || balances[a.id] !== 0)).map((a) =>
    `<label class="adj-row"><span>${esc(a.label)}</span><input name="${a.id}" inputmode="numeric" autocomplete="off" value="${esc(rawNumber(balances[a.id]).replace('−', '-'))}"></label>`).join('')}</div></fieldset>`;
  openSheet('Ajuster mes soldes', `<p>Saisis ce qu'il y a vraiment aujourd'hui sur chaque compte, en FCFA. L'écart est reporté sur le solde de départ, sans créer d'opération.</p>
    ${rows('dispo', 'Disponible')}${rows('place', 'Placé')}${rows('projet', 'Projet')}`,
  '<button type="submit" class="btn primary">Enregistrer les soldes</button>', (d) => {
    const form = $('form', d);
    $$('input', d).forEach(bindAmount);
    form.addEventListener('submit', async () => {
      const real = {};
      for (const a of ACCOUNTS) real[a.id] = form.elements[a.id] ? (parseAmount(form.elements[a.id].value) ?? 0) : balances[a.id];
      const opening = openingFromReal(real, state.txs, today());
      await db.setMeta('opening', opening);
      await db.setMeta('openingDone', true);
      closeSheet();
      await load();
      render();
      toast('Soldes enregistrés.');
    });
  });
}

/* ---------- Opérations : liste avec totaux, ou calendrier ---------- */
const TYPE_TABS = [['', 'Tout'], [TYPES.EXPENSE, 'Dépenses'], [TYPES.INCOME, 'Entrées'], [TYPES.TRANSFER, 'Transferts']];
const dayNameY = (s) => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(parseDate(s));
const compact = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')}M` : n >= 1000 ? `${(Math.round(n / 100) / 10).toString().replace('.', ',')}k` : String(n));

function viewOps(root) {
  root.innerHTML = `<div class="filters"><fieldset class="wide"><legend class="vh">Affichage</legend><div class="seg seg2" id="ops-mode">${[['list', 'Liste', 'list'], ['cal', 'Calendrier', 'calendar']].map(([v, l, ic]) => `<label><input type="radio" name="omode" value="${v}" ${v === state.opsMode ? 'checked' : ''}><span>${icon(ic)}${l}</span></label>`).join('')}</div></fieldset></div><div id="ops-body"></div>`;
  $('#ops-mode', root).addEventListener('change', (e) => { state.opsMode = e.target.value; viewOps(root); });
  (state.opsMode === 'cal' ? viewCalendar : viewOpsList)($('#ops-body', root));
}

function viewOpsList(root) {
  const f = state.filters;
  const known = [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES].map((c) => c.value);
  const extra = [...new Set(state.txs.map((t) => t.category).filter((c) => c && !known.includes(c)))];
  const option = (value, label, cur) => `<option value="${esc(value)}" ${value === cur ? 'selected' : ''}>${esc(label)}</option>`;
  const tags = [];
  if (f.account) tags.push(['account', `Compte : ${accountLabel(f.account)}`]);
  if (f.category) tags.push(['category', categoryLabel(f.category)]);
  root.innerHTML = `
    <div class="filters">
      <fieldset class="wide"><legend class="vh">Type d'opération</legend><div class="seg seg4" id="f-type">${TYPE_TABS.map(([v, l]) => `<label><input type="radio" name="ftype" value="${esc(v)}" ${v === f.type ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></fieldset>
      <label class="field wide"><span class="vh">Rechercher dans les notes et catégories</span><input type="search" id="f-q" placeholder="Rechercher une note, une catégorie…" value="${esc(f.q)}"></label>
      <label class="field"><span class="vh">Compte</span><select id="f-account">${option('', 'Compte : tous', f.account)}${ACCOUNTS.map((a) => option(a.id, a.label, f.account)).join('')}</select></label>
      <label class="field"><span class="vh">Catégorie</span><select id="f-category">${option('', 'Catégorie : toutes', f.category)}${[...known, ...extra].map((c) => option(c, categoryLabel(c), f.category)).join('')}</select></label>
      <label class="field wide"><span class="vh">Période</span><select id="f-scope">${option('month', `Période : ${monthName(state.month)}`, f.scope)}${option('all', 'Période : tous les mois', f.scope)}</select></label>
      ${tags.length ? `<div class="tags wide">${tags.map(([k, l]) => `<button type="button" class="tag" data-clear="${k}" aria-label="Retirer le filtre ${esc(l)}">${esc(l)}${icon('x')}</button>`).join('')}</div>` : ''}
    </div>
    <div id="ops-totals"></div>
    <p class="section small muted" id="ops-count" role="status"></p>
    <div id="ops-list"></div>`;
  $('#f-q', root).addEventListener('input', (e) => { f.q = e.target.value; state.opsLimit = 200; renderOpsList(); });
  $('#f-type', root).addEventListener('change', (e) => { f.type = e.target.value; state.opsLimit = 200; renderOpsList(); });
  $('#f-account', root).addEventListener('change', (e) => { f.account = e.target.value; state.opsLimit = 200; viewOpsList(root); });
  $('#f-category', root).addEventListener('change', (e) => { f.category = e.target.value; state.opsLimit = 200; viewOpsList(root); });
  $('#f-scope', root).addEventListener('change', (e) => { f.scope = e.target.value; state.opsLimit = 200; viewOpsList(root); });
  $$('[data-clear]', root).forEach((b) => { b.onclick = () => { f[b.dataset.clear] = ''; viewOpsList(root); }; });
  renderOpsList();
}

function opsFiltered() {
  const f = state.filters;
  const q = f.q.trim().toLocaleLowerCase('fr');
  const base = f.scope === 'all' ? state.txs : inMonth(state.txs, state.month);
  const list = sortTx(base).filter((t) => (!f.type || t.type === f.type)
    && (!f.account || t.account === f.account || t.toAccount === f.account)
    && (!f.category || t.category === f.category)
    && (!q || `${t.note} ${categoryLabel(t.category)} ${t.category} ${accountLabel(t.account)}`.toLocaleLowerCase('fr').includes(q)));
  return { base, list };
}

// Totaux de la sélection : global et par compte. Les transferts ne sont ni une entrée ni une dépense.
function totalsHtml(list, filtering) {
  if (!list.length) return '';
  const s = summarizeTx(list);
  const nT = list.filter((t) => t.type === TYPES.TRANSFER).length;
  const parts = (a) => [a.expense && `Dépenses ${money(a.expense)}`, a.income && `Entrées ${money(a.income)}`, a.transferIn && `Reçu ${money(a.transferIn)}`, a.transferOut && `Envoyé ${money(a.transferOut)}`].filter(Boolean).join(' · ');
  return `<section class="totals panel" aria-label="Totaux de la sélection">
    <div class="tot-grid"><div><span>Dépenses</span><b class="num">${esc(formatNumber(s.expense))}</b></div><div><span>Entrées</span><b class="num pos">${esc(formatNumber(s.income))}</b></div><div><span>Solde</span><b class="num ${s.net < 0 ? 'neg' : s.net > 0 ? 'pos' : ''}">${s.net > 0 ? '+' : ''}${esc(formatNumber(s.net))}</b></div></div>
    <p class="small muted tot-unit">Montants en FCFA.${nT ? ` ${nT} transfert${nT > 1 ? 's' : ''} (${esc(money(s.transfers))}) : ni entrée ni dépense.` : ''}</p>
    <details class="tot-acc" ${filtering ? 'open' : ''}><summary>Total par compte (${s.accounts.length})</summary>
      ${s.accounts.map((a) => `<div class="row"><span class="acc-line">${accBubble(a.id)}<span class="tot-name"><span>${esc(accountLabel(a.id))}</span><small>${esc(parts(a))}</small></span></span><span class="amt num ${a.net < 0 ? 'neg' : a.net > 0 ? 'pos' : ''}">${a.net > 0 ? '+' : ''}${esc(money(a.net))}</span></div>`).join('')}
    </details></section>`;
}

function renderOpsList() {
  const f = state.filters;
  const { base, list } = opsFiltered();
  const filtering = !!(f.q.trim() || f.type || f.account || f.category);
  $('#ops-totals').innerHTML = totalsHtml(list, filtering || f.scope === 'all');
  const where = f.scope === 'all' ? 'sur toute la période' : `en ${monthName(state.month)}`;
  $('#ops-count').textContent = `${list.length} opération${list.length > 1 ? 's' : ''} ${where}. Touche une ligne pour la modifier.`;
  const el = $('#ops-list');
  if (!list.length) {
    el.innerHTML = `<p class="empty">${base.length ? 'Aucune opération ne correspond à ces filtres.' : `Rien de noté ${where}.`}</p>`;
    return;
  }
  const shown = list.slice(0, state.opsLimit);
  const days = {};
  shown.forEach((t) => { (days[t.date] ??= []).push(t); });
  const name = f.scope === 'all' ? dayNameY : dayName;
  el.innerHTML = Object.entries(days).map(([d, items]) => `<h2 class="day-head">${esc(name(d))}</h2><div class="panel ops-panel">${items.map(txRow).join('')}</div>`).join('')
    + (list.length > shown.length ? `<div class="section"><button type="button" class="btn block" id="ops-more">Afficher les ${Math.min(200, list.length - shown.length)} suivantes (${list.length - shown.length} restantes)</button></div>` : '');
  bindTxRows(el);
  const more = $('#ops-more', el);
  if (more) more.onclick = () => { state.opsLimit += 200; renderOpsList(); };
}

function viewCalendar(root) {
  const weeks = calendarMonth(state.txs, state.reminders, state.month);
  if (!(state.calDay && state.calDay.startsWith(state.month))) state.calDay = isCurrent() ? today() : null;
  const label = (c) => {
    const bits = [shortDay(c.date)];
    if (c.expense) bits.push(`dépenses ${money(c.expense)}`);
    if (c.income) bits.push(`entrées ${money(c.income)}`);
    if (c.reminders) bits.push(`${c.reminders} rappel${c.reminders > 1 ? 's' : ''}`);
    if (bits.length === 1) bits.push('rien');
    return bits.join(', ');
  };
  root.innerHTML = `
    <div class="cal" role="group" aria-label="Calendrier de ${esc(monthName(state.month))}">
      ${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d) => `<div class="cal-h" aria-hidden="true">${d}</div>`).join('')}
      ${weeks.flat().map((c) => (c ? `<button type="button" class="cal-d ${c.date === today() ? 'today' : ''}" data-cday="${c.date}" aria-pressed="${c.date === state.calDay}" aria-label="${esc(label(c))}">
        <span class="cal-n">${c.day}</span>${c.expense && !state.hide ? `<span class="cal-a">${compact(c.expense)}</span>` : ''}
        <span class="cal-marks">${c.expense ? '<i class="mk out"></i>' : ''}${c.income ? '<i class="mk in"></i>' : ''}${c.reminders ? '<i class="mk bell"></i>' : ''}</span></button>` : '<span class="cal-d empty"></span>')).join('')}
    </div>
    <p class="cal-legend small muted"><span><i class="mk out"></i> Dépense</span><span><i class="mk in"></i> Entrée</span><span><i class="mk bell"></i> Rappel</span></p>
    <div id="cal-day"></div>`;
  $$('[data-cday]', root).forEach((b) => {
    b.onclick = () => {
      state.calDay = b.dataset.cday;
      $$('[data-cday]', root).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      renderCalDay();
    };
  });
  renderCalDay();
}
function renderCalDay() {
  const el = $('#cal-day');
  const d = state.calDay;
  if (!d) { el.innerHTML = '<p class="empty">Touche un jour pour voir ses opérations et ses rappels.</p>'; return; }
  const list = sortTx(state.txs.filter((t) => t.date === d));
  const rems = state.reminders.filter((r) => reminderDates(r, d, d).length);
  const s = summarizeTx(list);
  el.innerHTML = `<section class="section"><h2>${esc(dayName(d))}</h2>
    ${list.length ? `<p class="small muted">Dépenses ${esc(money(s.expense))}${s.income ? ` · Entrées ${esc(money(s.income))}` : ''}</p><div class="panel">${list.map(txRow).join('')}</div>` : '<p class="small muted">Aucune opération ce jour-là.</p>'}
    ${rems.length ? `<h2 class="day-head">Rappels</h2><div class="panel">${rems.map((r) => reminderRow({ ...r, date: d })).join('')}</div>` : ''}
    <div class="stack">${d <= today() ? `<button type="button" class="btn" id="cal-add">${icon('plus')}Noter une opération ce jour</button>` : ''}${d >= today() ? `<button type="button" class="btn" id="cal-rem">${icon('bell')}Ajouter un rappel ce jour</button>` : ''}</div></section>`;
  bindTxRows(el);
  bindRem(el);
  $('#cal-add', el)?.addEventListener('click', () => openTxForm(null, TYPES.EXPENSE, { date: d }));
  $('#cal-rem', el)?.addEventListener('click', () => openReminderForm(null, d));
}

/* ---------- Budgets ---------- */
function stateLine(r) {
  if (r.state === 'over') return `<span class="state over">${icon('alert')}Dépassé de ${esc(money(-r.left))}</span>`;
  if (r.state === 'warn') return `<span class="state warn">${icon('alert')}Presque atteint, reste ${esc(money(r.left))}</span>`;
  return `<span class="state ok">${icon('check')}Reste ${esc(money(r.left))}</span>`;
}
function viewBudgets(root) {
  const rows = budgetRows(state.txs, state.month, state.budgets);
  const spent = spentByCategory(state.txs, state.month);
  const none = Object.entries(spent).filter(([c]) => !state.budgets[c]).sort((a, b) => b[1] - a[1]);
  if (!rows.length) {
    root.innerHTML = `<div class="section"><div class="panel empty"><p>Fixe un plafond mensuel par catégorie. L'application te prévient à 80 % et en cas de dépassement.</p><button type="button" class="btn" id="b-edit">Fixer mes plafonds</button></div></div>`;
  } else {
    const totalL = rows.reduce((n, r) => n + r.limit, 0);
    const totalS = rows.reduce((n, r) => n + r.spent, 0);
    const left = totalL - totalS;
    const end = parseDate(lastDayOfMonth(state.month));
    const daysLeft = end.getDate() - new Date().getDate() + 1;
    const perDay = isCurrent() && left > 0 ? `Soit ${esc(money(Math.floor(left / daysLeft)))} par jour pendant ${daysLeft} jour${daysLeft > 1 ? 's' : ''}.` : '';
    root.innerHTML = `
      <section class="section"><div class="panel"><div class="budget">
        <div class="budget-top"><span>Total des plafonds</span><span class="num">${esc(money(totalL))}</span></div>
        <div class="track" aria-hidden="true"><span class="fill ${budgetState(totalS, totalL)}" data-w="${totalS / totalL * 100}"></span></div>
        <p class="small">${left >= 0 ? `Reste ${esc(money(left))}.` : `Dépassement de ${esc(money(-left))}.`} ${perDay}</p>
      </div></div></section>
      <section class="section"><div class="section-head"><h2>Par catégorie</h2><button type="button" class="link-btn" id="b-edit">Modifier</button></div>
      <div class="panel">${rows.map((r) => `<div class="budget"><div class="budget-top"><span class="b-name">${catBubble(r.category, TYPES.EXPENSE, true)}${esc(categoryLabel(r.category))}</span><span class="num">${esc(formatNumber(r.spent))} / ${esc(formatNumber(r.limit))}</span></div>
        <div class="track" aria-hidden="true"><span class="fill ${r.state}" data-w="${r.ratio * 100}"></span></div>${stateLine(r)}</div>`).join('')}</div></section>
      ${none.length ? `<section class="section"><h2>Sans plafond</h2><div class="panel"><p class="small muted tip">Touche une catégorie pour lui fixer un plafond.</p>${none.map(([c, v]) => (c === SAVINGS_CATEGORY
        ? `<div class="row"><span>${esc(categoryLabel(c))}</span><span class="amt num">${esc(money(v))}</span></div>`
        : `<button type="button" class="row tx" data-cap="${esc(c)}">${catBubble(c)}<span class="tx-main"><span class="tx-title">${esc(categoryLabel(c))}</span></span><span class="amt num">${esc(money(v))}</span></button>`)).join('')}</div></section>` : ''}`;
  }
  $('#b-edit', root).onclick = openBudgetEdit;
  $$('[data-cap]', root).forEach((b) => { b.onclick = () => openBudgetOne(b.dataset.cap); });
  applyWidths(root);
}
function openBudgetOne(c) {
  const cur = state.budgets[c];
  openSheet(`Plafond : ${categoryLabel(c)}`,
    `<label class="field"><span>Plafond mensuel (FCFA)</span><div class="amount-wrap"><input class="amount-input" name="v" inputmode="numeric" autocomplete="off" value="${cur ? esc(rawNumber(cur)) : ''}"><span class="unit">FCFA</span></div></label><p class="err" data-err="v"></p>`,
    '<button type="submit" class="btn primary">Enregistrer le plafond</button>', (d) => {
      const form = $('form', d);
      bindAmount(form.elements.v);
      form.elements.v.focus();
      form.addEventListener('submit', async () => {
        const n = parseAmount(form.elements.v.value);
        if (!n || n <= 0) { $('[data-err=v]', d).textContent = 'Saisis un montant supérieur à 0.'; return; }
        await db.setMeta('budgets', { ...state.budgets, [c]: n });
        closeSheet();
        await load();
        render();
        toast('Plafond enregistré.');
      });
    });
}
function openBudgetEdit() {
  const fields = EXPENSE_CATEGORIES.map((c) => `<label class="adj-row"><span>${esc(c.label)}</span><input name="${esc(c.value)}" inputmode="numeric" autocomplete="off" placeholder="Aucun" value="${state.budgets[c.value] ? esc(rawNumber(state.budgets[c.value])) : ''}"></label>`).join('');
  openSheet('Plafonds mensuels', `<p>Montants en FCFA, valables chaque mois. Laisse vide pour ne pas fixer de plafond.</p><div class="stack">${fields}</div>`,
    '<button type="submit" class="btn primary">Enregistrer les plafonds</button>', (d) => {
      const form = $('form', d);
      $$('input', d).forEach(bindAmount);
      form.addEventListener('submit', async () => {
        const budgets = {};
        for (const c of EXPENSE_CATEGORIES) {
          const n = parseAmount(form.elements[c.value].value);
          if (n && n > 0) budgets[c.value] = n;
        }
        await db.setMeta('budgets', budgets);
        closeSheet();
        await load();
        render();
        toast('Plafonds enregistrés.');
      });
    });
}

/* ---------- Analyse ---------- */
function viewAnalysis(root) {
  const spent = Object.entries(spentByCategory(state.txs, state.month)).filter(([c]) => c !== SAVINGS_CATEGORY).sort((a, b) => b[1] - a[1]);
  const saved = monthSummary(state.txs, state.month).saved;
  const series = state.txs.length ? netWorthSeries(state.txs, state.opening, state.month, 6) : [];
  const serieMax = Math.max(1, ...series.map((x) => x.value));
  const monthShort = (m) => monthName(m, { month: 'short' }).replace('.', '');
  const total = spent.reduce((n, [, v]) => n + v, 0);
  const max = spent[0]?.[1] || 1;
  const endDate = periodEnd();
  const days = sevenDays(state.txs, endDate);
  const weekMax = Math.max(...days.map((d) => d.amount), 1);
  const weekTotal = days.reduce((n, d) => n + d.amount, 0);
  const flows = accountFlows(state.txs, state.month);
  const flowMax = Math.max(1, ...flows.flatMap((f) => [f.in, f.out]));
  const dayLetter = (d) => new Intl.DateTimeFormat('fr-FR', { weekday: 'short' }).format(parseDate(d)).replace('.', '');
  const name = monthName(state.month, { month: 'long' });

  root.innerHTML = `
    <section class="section"><h2>Où part l'argent en ${esc(name)}</h2>
      ${spent.length ? `<p class="small muted">${esc(money(total))} dépensés${saved > 0 ? `, et ${esc(money(saved))} mis de côté (non compté ici)` : ''}.</p>
      <div class="panel">${spent.map(([c, v]) => `<div class="hbar"><div class="hbar-top"><span class="b-name">${catBubble(c, TYPES.EXPENSE, true)}${esc(categoryLabel(c))}</span><span class="num"><b>${esc(formatNumber(v))}</b> <span class="muted small">${Math.round(v / total * 100)} %</span></span></div>
        <div class="track" aria-hidden="true"><span class="fill" data-w="${v / max * 100}"></span></div></div>`).join('')}</div>`
    : `<p class="empty">Aucune dépense en ${esc(name)}.</p>`}</section>
    <section class="section"><h2>7 jours jusqu'au ${esc(shortDay(endDate))}</h2>
      <p class="readout num" id="week-read" role="status">${esc(money(weekTotal))} de dépenses</p>
      <div class="week" aria-label="Touche une barre pour voir le montant du jour">${days.map((d) => `<button type="button" data-day="${d.date}" data-amt="${d.amount}" aria-pressed="false" aria-label="${esc(dayLetter(d.date))}, ${esc(dayName(d.date))} : ${esc(money(d.amount))}"><span class="col" data-h="${d.amount / weekMax * 80}"></span>${esc(dayLetter(d.date))}</button>`).join('')}</div>
      <details class="more"><summary>Voir en tableau</summary><table><thead><tr><th scope="col">Jour</th><th scope="col">Dépenses</th></tr></thead><tbody>${days.map((d) => `<tr><td>${esc(dayName(d.date))}</td><td class="num">${esc(money(d.amount))}</td></tr>`).join('')}</tbody></table></details>
    </section>
    ${series.length ? `<section class="section"><h2>Mon patrimoine, mois par mois</h2>
      <p class="small muted">Tout ce que tu possèdes à la fin de chaque mois.</p>
      <div class="week six">${series.map((x) => `<div class="mcol"><span class="col" data-h="${Math.max(0, x.value) / serieMax * 80}"></span><span>${esc(monthShort(x.month))}</span></div>`).join('')}</div>
      <details class="more" open><summary>Voir les montants</summary><table><thead><tr><th scope="col">Fin de</th><th scope="col">Patrimoine</th></tr></thead><tbody>${series.map((x) => `<tr><td>${esc(monthName(x.month))}</td><td class="num">${esc(money(x.value))}</td></tr>`).join('')}</tbody></table></details>
    </section>` : ''}
    <section class="section"><h2>Flux par compte en ${esc(name)}</h2>
      ${flows.length ? `<p class="small muted">Transferts compris.</p><div class="panel">${flows.map((f) => `<div class="hbar"><div class="hbar-top"><b>${esc(accountLabel(f.id))}</b><span class="num ${f.in - f.out < 0 ? 'neg' : ''}">Net ${esc(formatNumber(f.in - f.out))}</span></div>
        <div class="flow-line"><span>Entré</span><div class="track" aria-hidden="true"><span class="fill in" data-w="${f.in / flowMax * 100}"></span></div><span class="num">${esc(formatNumber(f.in))}</span></div>
        <div class="flow-line"><span>Sorti</span><div class="track" aria-hidden="true"><span class="fill out" data-w="${f.out / flowMax * 100}"></span></div><span class="num">${esc(formatNumber(f.out))}</span></div></div>`).join('')}</div>`
    : `<p class="empty">Aucun mouvement en ${esc(name)}.</p>`}</section>
    <section class="section"><button type="button" class="btn block" data-act="report">${icon('file')}Rapport PDF ou Excel</button></section>`;
  applyWidths(root);
  bindActs(root);
  $$('[data-day]', root).forEach((b) => {
    b.onclick = () => {
      const was = b.getAttribute('aria-pressed') === 'true';
      $$('[data-day]', root).forEach((x) => x.setAttribute('aria-pressed', 'false'));
      if (was) { $('#week-read', root).textContent = `${money(weekTotal)} de dépenses`; return; }
      b.setAttribute('aria-pressed', 'true');
      $('#week-read', root).textContent = `${shortDay(b.dataset.day)} : ${money(+b.dataset.amt)}`;
    };
  });
}

/* ---------- Calculatrice ---------- */
const CALC_KEYS = [['C', '⌫', '%', '÷'], ['7', '8', '9', '×'], ['4', '5', '6', '−'], ['1', '2', '3', '+'], ['0', '000', ',', '=']];
const CALC_LABEL = { C: 'Tout effacer', '⌫': 'Effacer le dernier caractère', '÷': 'Divisé par', '×': 'Fois', '−': 'Moins', '+': 'Plus', '%': 'Pourcentage', '=': 'Égal', ',': 'Virgule', '000': 'Trois zéros' };
const CALC_OPS = '+−×÷';
const calcFmt = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 });
function mountCalc(box, { initial = '', onUse, useLabel = 'Utiliser ce montant' } = {}) {
  let expr = initial ? String(parseAmount(initial) ?? '') : '';
  box.innerHTML = `<div class="calc"><div class="calc-screen"><div class="calc-expr" id="c-expr" aria-hidden="true"></div><div class="calc-res" id="c-res" role="status" aria-live="polite"></div></div>
    <div class="calc-keys">${CALC_KEYS.flat().map((k) => `<button type="button" class="ck ${CALC_OPS.includes(k) ? 'op' : k === '=' ? 'eq' : k === 'C' || k === '⌫' ? 'fn' : ''}" data-k="${k}" aria-label="${CALC_LABEL[k] ?? k}">${k === '⌫' ? icon('backspace') : k}</button>`).join('')}</div>
    ${onUse ? `<button type="button" class="btn primary block" id="c-use">${esc(useLabel)}</button>` : ''}</div>`;
  const refresh = () => {
    $('#c-expr', box).textContent = expr.replace(/\./g, ',') || '0';
    const r = expr ? evaluate(expr) : { ok: false };
    $('#c-res', box).textContent = r.ok ? `= ${calcFmt.format(r.value)}` : '';
    const use = $('#c-use', box);
    if (use) use.disabled = !(r.ok && toAmount(r.value));
  };
  const press = (k) => {
    if (k === 'C') expr = '';
    else if (k === '⌫') expr = expr.slice(0, -1);
    else if (k === '=') { const r = evaluate(expr); if (r.ok) expr = String(Math.round(r.value * 1e6) / 1e6); }
    else if (CALC_OPS.includes(k)) {
      if (!expr) { if (k === '−') expr = '−'; } else if (CALC_OPS.includes(expr.slice(-1))) expr = expr.slice(0, -1) + k; else expr += k;
    } else if (k === '%') { if (/\d$/.test(expr)) expr += '%'; }
    else if (k === ',') { const last = expr.split(/[+−×÷%]/).pop(); if (!last.includes('.')) expr += last === '' ? '0.' : '.'; }
    else expr += k;
    if (expr.length > 60) expr = expr.slice(0, 60);
    refresh();
  };
  box.onclick = (e) => { const b = e.target.closest('[data-k]'); if (b) press(b.dataset.k); };
  const use = $('#c-use', box);
  if (use) use.onclick = () => { const r = evaluate(expr); const n = r.ok ? toAmount(r.value) : null; if (n) onUse(n); };
  refresh();
}
function openCalculator() {
  openSheet('Calculatrice', '<div id="calc-box"></div>', '', (d) => mountCalc($('#calc-box', d), {
    useLabel: 'Noter une dépense avec ce montant', onUse: (n) => openTxForm(null, TYPES.EXPENSE, { amount: n }),
  }));
}

/* ---------- Rappels de dépenses ---------- */
const REPEAT_LABEL = { none: 'Une seule fois', weekly: 'Chaque semaine', monthly: 'Chaque mois' };
function reminderWhen(r) {
  const st = reminderStatus(r, today());
  if (st.kind === 'overdue') return `En retard de ${-st.days} jour${-st.days > 1 ? 's' : ''}`;
  if (st.kind === 'today') return "Aujourd'hui";
  if (st.days === 1) return 'Demain';
  return st.days <= 7 ? `Dans ${st.days} jours` : shortDay(r.date);
}
function reminderRow(r) {
  const st = reminderStatus(r, today());
  const ic = r.category ? catBubble(r.category) : `<span class="cat-ic c-star">${icon('bell')}</span>`;
  return `<button type="button" class="row tx rem ${st.kind}" data-rem="${esc(r.id)}">${ic}<span class="tx-main"><span class="tx-title">${esc(r.label)}</span><span class="tx-sub ${st.kind === 'overdue' ? 'neg' : ''}">${esc(reminderWhen(r))}${r.repeat !== 'none' ? ` · ${esc(REPEAT_LABEL[r.repeat].toLowerCase())}` : ''}</span></span><span class="amt num">${r.amount ? esc(money(r.amount)) : ''}</span></button>`;
}
const bindRem = (root) => $$('[data-rem]', root).forEach((b) => { b.onclick = () => openReminder(b.dataset.rem); });
async function saveReminders(list) { await db.setMeta('reminders', list); await load(); render(); }
async function deliverIcs(list, filename) {
  await deliver(new Blob([remindersToIcs(list)], { type: 'text/calendar;charset=utf-8' }), filename, 'Rappels Budget FCFA');
  toast("Ouvre le fichier avec l'application Agenda du téléphone pour être alerté, même application fermée.");
}
function openReminders() {
  const list = [...state.reminders].sort((a, b) => a.date.localeCompare(b.date));
  openSheet('Rappels de dépenses', list.length
    ? `<div class="panel">${list.map(reminderRow).join('')}</div><p class="small muted">Ces rappels s'affichent dans l'application. Pour être alerté téléphone verrouillé, ajoute-les à l'agenda du téléphone.</p>`
    : '<p class="empty">Aucun rappel pour le moment.</p>',
  `${list.length ? '<button type="button" class="btn" id="rem-ics">Tout ajouter à l\'agenda</button>' : ''}<button type="button" class="btn primary" id="rem-new">Nouveau rappel</button>`, (d) => {
    bindRem(d);
    $('#rem-new', d).onclick = () => openReminderForm(null);
    const ics = $('#rem-ics', d);
    if (ics) ics.onclick = () => deliverIcs(list, 'rappels-budget-fcfa.ics');
  });
}
function openReminder(id) {
  const r = state.reminders.find((x) => x.id === id);
  if (!r) return;
  const st = reminderStatus(r, today());
  openSheet(r.label, `<div class="panel">
      <div class="row"><span>Échéance</span><b>${esc(dayName(r.date))}</b></div>
      <div class="row"><span>Montant prévu</span><b class="num">${r.amount ? esc(money(r.amount)) : 'Non précisé'}</b></div>
      <div class="row"><span>Répétition</span><b>${esc(REPEAT_LABEL[r.repeat])}</b></div>
      ${r.category ? `<div class="row"><span>Catégorie</span><b>${esc(categoryLabel(r.category))}</b></div>` : ''}
      ${r.account ? `<div class="row"><span>Compte</span><b>${esc(accountLabel(r.account))}</b></div>` : ''}</div>
    ${st.kind === 'overdue' ? `<p class="small neg">${esc(reminderWhen(r))}.</p>` : ''}
    <div class="stack">
      <button type="button" class="btn primary" id="rem-pay">${icon('check')}J'ai payé : noter la dépense</button>
      <div class="chips-row"><button type="button" class="btn compact" data-snooze="1">Reporter à demain</button><button type="button" class="btn compact" data-snooze="7">Dans 7 jours</button></div>
      <button type="button" class="btn" id="rem-edit">${icon('pencil')}Modifier</button>
      <button type="button" class="btn" id="rem-ics">${icon('calendar')}Ajouter à l'agenda du téléphone</button>
      <button type="button" class="btn danger" id="rem-del">Supprimer ce rappel</button></div>`, '', (d) => {
    $('#rem-pay', d).onclick = () => openTxForm(null, TYPES.EXPENSE, { amount: r.amount || undefined, account: r.account, category: r.category || undefined, note: r.label, reminderId: r.id });
    $('#rem-edit', d).onclick = () => openReminderForm(r);
    $('#rem-ics', d).onclick = () => deliverIcs([r], `rappel-${r.label.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'depense'}.ics`);
    $$('[data-snooze]', d).forEach((b) => {
      b.onclick = async () => {
        const next = addDays(today(), +b.dataset.snooze);
        await saveReminders(state.reminders.map((x) => (x.id === r.id ? { ...x, date: next } : x)));
        closeSheet();
        toast(`Rappel reporté au ${shortDay(next)}.`);
      };
    });
    $('#rem-del', d).onclick = async () => {
      const prev = state.reminders;
      await saveReminders(prev.filter((x) => x.id !== r.id));
      closeSheet();
      toast('Rappel supprimé.', { label: 'Annuler', run: async () => { await saveReminders(prev); toast('Rappel restauré.'); } });
    };
  });
}
function openReminderForm(r, presetDate) {
  const cur = r ?? { label: '', amount: 0, date: presetDate || addDays(today(), 1), repeat: 'none', account: '', category: '' };
  const cats = !cur.category || EXPENSE_CATEGORIES.some((c) => c.value === cur.category) ? EXPENSE_CATEGORIES : [...EXPENSE_CATEGORIES, { value: cur.category, label: categoryLabel(cur.category) }];
  const accs = ACCOUNTS.filter((a) => !a.archived || a.id === cur.account);
  const opt = (v, l, sel) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(l)}</option>`;
  openSheet(r ? 'Modifier le rappel' : 'Nouveau rappel', `
    <label class="field"><span>Quoi payer ?</span><input type="text" name="label" maxlength="60" autocomplete="off" placeholder="Loyer, SODECI, cotisation…" value="${esc(cur.label)}"><p class="err" data-err="label"></p></label>
    <label class="field"><span>Montant prévu (facultatif)</span><div class="amount-wrap"><input class="amount-input" name="amount" inputmode="numeric" autocomplete="off" value="${cur.amount ? esc(rawNumber(cur.amount)) : ''}"><span class="unit">FCFA</span></div></label>
    <label class="field"><span>Date</span><input type="date" name="date" value="${esc(cur.date)}"><p class="err" data-err="date"></p></label>
    <fieldset><legend class="legend">Répétition</legend><div class="seg">${REPEATS.map((k) => `<label><input type="radio" name="repeat" value="${k}" ${k === cur.repeat ? 'checked' : ''}><span>${k === 'none' ? 'Une fois' : k === 'weekly' ? 'Semaine' : 'Mois'}</span></label>`).join('')}</div></fieldset>
    <label class="field"><span>Catégorie (facultatif)</span><select name="category">${opt('', 'Aucune', cur.category)}${cats.map((c) => opt(c.value, c.label, cur.category)).join('')}</select></label>
    <label class="field"><span>Compte habituel (facultatif)</span><select name="account">${opt('', 'À choisir au paiement', cur.account)}${accs.map((a) => opt(a.id, a.label, cur.account)).join('')}</select></label>`,
  '<button type="submit" class="btn primary">Enregistrer le rappel</button>', (d) => {
    const form = $('form', d);
    bindAmount(form.elements.amount);
    form.elements.label.focus();
    form.addEventListener('submit', async () => {
      const f = form.elements;
      $$('[data-err]', d).forEach((e) => { e.textContent = ''; });
      if (!f.label.value.trim()) { $('[data-err=label]', d).textContent = 'Écris ce qu\'il faut payer.'; return; }
      if (!isValidDate(f.date.value) || (!r && f.date.value < today())) { $('[data-err=date]', d).textContent = 'Choisis une date à partir d\'aujourd\'hui.'; return; }
      const rem = normalizeReminder({ id: r?.id, label: f.label.value, amount: parseAmount(f.amount.value) || 0, date: f.date.value, repeat: f.repeat.value, category: f.category.value, account: f.account.value });
      if (!rem) { $('[data-err=label]', d).textContent = 'Rappel invalide.'; return; }
      await saveReminders(r ? state.reminders.map((x) => (x.id === r.id ? rem : x)) : [...state.reminders, rem]);
      closeSheet();
      toast(r ? 'Rappel modifié.' : `Rappel enregistré pour le ${shortDay(rem.date)}.`);
    });
  });
}

/* ---------- Comptes modifiables ---------- */
const KIND_LABEL = Object.fromEntries(ACCOUNT_KINDS.map((k) => [k.kind, k.label]));
function openAccounts() {
  const balances = balancesAt(state.txs, state.opening, today());
  const grp = (g) => {
    const list = ACCOUNTS.filter((a) => a.group === g);
    return list.length ? `<fieldset><legend class="legend">${GROUPS[g]}</legend><div class="panel">${list.map((a) => `<button type="button" class="row tx" data-acc="${esc(a.id)}">${accBubble(a.id)}<span class="tx-main"><span class="tx-title">${esc(a.label)}</span><span class="tx-sub">${a.archived ? 'Archivé' : esc(KIND_LABEL[a.kind])}</span></span><span class="amt num">${esc(money(balances[a.id]))}</span></button>`).join('')}</div></fieldset>` : '';
  };
  openSheet('Mes comptes', `<p class="small muted">Touche un compte pour le renommer, l'archiver ou le supprimer.</p>${grp('dispo')}${grp('place')}${grp('projet')}`,
    '<button type="button" class="btn primary" id="acc-add">Ajouter un compte</button>', (d) => {
      $$('[data-acc]', d).forEach((b) => { b.onclick = () => openAccountEdit(b.dataset.acc); });
      $('#acc-add', d).onclick = () => openAccountEdit(null);
    });
}
function openAccountEdit(id) {
  const cur = id ? ACCOUNTS.find((x) => x.id === id) : { label: '', kind: 'cash', group: 'dispo' };
  const used = id ? accountUsage(state.txs, id) : 0;
  const bal = id ? balancesAt(state.txs, state.opening, today())[id] : 0;
  const deletable = !!id && used === 0 && bal === 0 && !state.opening[id];
  const lastDispo = !!id && cur.group === 'dispo' && !cur.archived && !ACCOUNTS.some((a) => a.id !== id && a.group === 'dispo' && !a.archived);
  const note = !id ? '' : used ? `${used} opération${used > 1 ? 's' : ''} utilisent ce compte : il ne peut pas être supprimé, seulement archivé. Son solde reste compté dans ton patrimoine.`
    : bal !== 0 ? "Son solde n'est pas à 0 : ajuste-le d'abord pour pouvoir le supprimer." : '';
  openSheet(id ? 'Modifier le compte' : 'Nouveau compte', `
    <label class="field"><span>Nom du compte</span><input type="text" name="label" maxlength="30" autocomplete="off" placeholder="Ex. : Compte Ecobank, Épargne Awa" value="${esc(cur.label)}"><p class="err" data-err="label"></p></label>
    <fieldset><legend class="legend">Type</legend><div class="chips">${ACCOUNT_KINDS.map((k) => `<label><input type="radio" name="kind" value="${k.kind}" ${k.kind === cur.kind ? 'checked' : ''}><span>${icon(k.icon)}${esc(k.label)}</span></label>`).join('')}</div>
      <p class="small muted">Espèces, mobile money et banque forment le Disponible. Placement : l'argent placé. Projet : l'argent réservé à un projet.${used ? " Changer le type change aussi le groupe dans l'historique." : ''}</p></fieldset>
    ${note ? `<p class="small">${esc(note)}</p>` : ''}${cur.archived ? '<p class="small muted">Compte archivé : il n\'apparaît plus dans les listes de saisie.</p>' : ''}`,
  `${deletable ? '<button type="button" class="btn danger" id="acc-del">Supprimer</button>' : ''}${id && !lastDispo ? `<button type="button" class="btn" id="acc-arch">${cur.archived ? 'Réactiver' : 'Archiver'}</button>` : ''}<button type="submit" class="btn primary">Enregistrer</button>`, (d) => {
    const form = $('form', d);
    const all = () => ACCOUNTS.map((a) => ({ ...a }));
    const persist = async (next) => { await db.setMeta('accounts', next); await load(); render(); openAccounts(); };
    form.elements.label.focus();
    form.addEventListener('submit', async () => {
      const label = form.elements.label.value.trim();
      const k = ACCOUNT_KINDS.find((x) => x.kind === form.elements.kind.value) ?? ACCOUNT_KINDS[0];
      const err = $('[data-err=label]', d);
      if (!label) { err.textContent = 'Donne un nom au compte.'; return; }
      if (ACCOUNTS.some((a) => a.id !== id && a.label.toLocaleLowerCase('fr') === label.toLocaleLowerCase('fr'))) { err.textContent = 'Un compte porte déjà ce nom.'; return; }
      await persist(id ? all().map((a) => (a.id === id ? { ...a, label, kind: k.kind, group: k.group } : a)) : [...all(), { id: newAccountId(), label, kind: k.kind, group: k.group }]);
    });
    $('#acc-arch', d)?.addEventListener('click', () => persist(all().map((a) => {
      if (a.id !== id) return a;
      const { archived, ...rest } = a;
      return archived ? rest : { ...a, archived: true };
    })));
    $('#acc-del', d)?.addEventListener('click', () => persist(all().filter((a) => a.id !== id)));
  });
}

/* ---------- Catégories modifiables ---------- */
function openCategories() {
  const cfg = categoriesConfig();
  const block = (type, title) => `<fieldset><legend class="legend">${title}</legend><div class="panel">${cfg[type].map((c) => `<button type="button" class="row tx" data-cat="${esc(c.value)}">${catBubble(c.value, type === 'income' ? TYPES.INCOME : TYPES.EXPENSE)}<span class="tx-main"><span class="tx-title">${esc(c.label)}</span><span class="tx-sub">${c.archived ? 'Masquée de la saisie' : esc(c.hint)}</span></span></button>`).join('')}</div><div class="stack"><button type="button" class="btn compact" data-newcat="${type}">${icon('plus')}Ajouter une catégorie</button></div></fieldset>`;
  openSheet('Mes catégories', `<p class="small muted">Renomme, change le pictogramme, masque ou ajoute des catégories. Tes anciennes opérations gardent leur catégorie.</p>${block('expense', 'Dépenses')}${block('income', 'Entrées')}`, '', (d) => {
    $$('[data-cat]', d).forEach((b) => { b.onclick = () => openCategoryEdit(b.dataset.cat); });
    $$('[data-newcat]', d).forEach((b) => { b.onclick = () => openCategoryEdit(null, b.dataset.newcat); });
  });
}
function openCategoryEdit(value, newType = 'expense') {
  const cfg = categoriesConfig();
  const type = value ? (cfg.expense.some((c) => c.value === value) ? 'expense' : 'income') : newType;
  const cur = value ? cfg[type].find((c) => c.value === value) : { label: '', hint: '', icon: type === 'income' ? 'c-income' : 'c-star' };
  const used = value ? categoryUsage(state.txs, state.budgets, value) : 0;
  const deletable = !!value && !isBuiltinCategory(value) && used === 0;
  const lastActive = !!value && !cur.archived && !cfg[type].some((c) => c.value !== value && !c.archived);
  const icons = type === 'income' ? ['c-income', ...CATEGORY_ICON_CHOICES] : CATEGORY_ICON_CHOICES;
  const note = !value ? '' : isBuiltinCategory(value) ? "Catégorie d'origine : tu peux la renommer ou la masquer, pas la supprimer."
    : used ? `${used} opération(s) ou plafond utilisent cette catégorie : elle ne peut pas être supprimée, seulement masquée.` : '';
  openSheet(value ? 'Modifier la catégorie' : `Nouvelle catégorie (${type === 'income' ? 'entrée' : 'dépense'})`, `
    <label class="field"><span>Nom</span><input type="text" name="label" maxlength="30" autocomplete="off" placeholder="Ex. : Coiffure, Cotisation" value="${esc(cur.label)}"><p class="err" data-err="label"></p></label>
    <label class="field"><span>Exemples affichés dessous (facultatif)</span><input type="text" name="hint" maxlength="40" autocomplete="off" placeholder="Ex. : Salon, soins" value="${esc(cur.hint)}"></label>
    <fieldset><legend class="legend">Pictogramme</legend><div class="icon-grid">${icons.map((ic, i) => `<label class="ig"><input type="radio" name="icon" value="${ic}" ${ic === cur.icon ? 'checked' : ''}><span class="cat-ic ${ic}" role="img" aria-label="Pictogramme ${i + 1}">${icon(ic)}</span></label>`).join('')}</div></fieldset>
    ${note ? `<p class="small">${esc(note)}</p>` : ''}${cur.archived ? '<p class="small muted">Masquée : elle n\'apparaît plus dans la saisie, mais ton historique la garde.</p>' : ''}`,
  `${deletable ? '<button type="button" class="btn danger" id="cat-del">Supprimer</button>' : ''}${value && !lastActive ? `<button type="button" class="btn" id="cat-hide">${cur.archived ? 'Réafficher' : 'Masquer'}</button>` : ''}<button type="submit" class="btn primary">Enregistrer</button>`, (d) => {
    const form = $('form', d);
    const persist = async (next) => { await db.setMeta('categories', next); await load(); render(); openCategories(); };
    form.elements.label.focus();
    form.addEventListener('submit', async () => {
      const label = form.elements.label.value.trim();
      const err = $('[data-err=label]', d);
      if (!label) { err.textContent = 'Donne un nom à la catégorie.'; return; }
      if (cfg[type].some((c) => c.value !== value && c.label.toLocaleLowerCase('fr') === label.toLocaleLowerCase('fr'))) { err.textContent = 'Une catégorie porte déjà ce nom.'; return; }
      const item = { label, hint: form.elements.hint.value.trim(), icon: form.elements.icon.value || cur.icon };
      if (value) cfg[type] = cfg[type].map((c) => (c.value === value ? { ...c, ...item } : c));
      else cfg[type].push({ value: newCategoryId(), ...item });
      await persist(cfg);
    });
    $('#cat-hide', d)?.addEventListener('click', () => {
      cfg[type] = cfg[type].map((c) => {
        if (c.value !== value) return c;
        const { archived, ...rest } = c;
        return archived ? rest : { ...c, archived: true };
      });
      persist(cfg);
    });
    $('#cat-del', d)?.addEventListener('click', () => { cfg[type] = cfg[type].filter((c) => c.value !== value); persist(cfg); });
  });
}

/* ---------- Rapport PDF et Excel ---------- */
function openReport() {
  const kinds = [['month', monthName(state.month)], ['prev', 'Mois précédent'], ['3m', '3 derniers mois'], ['year', `Année ${state.month.slice(0, 4)}`], ['all', 'Tout'], ['custom', 'Dates précises']];
  const fr = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
  openSheet('Rapport', `
    <fieldset><legend class="legend">Période</legend><div class="chips">${kinds.map(([v, l], i) => `<label><input type="radio" name="period" value="${v}" ${i === 0 ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div></fieldset>
    <div class="date-pair" id="r-custom" hidden><label class="field"><span>Du</span><input type="date" name="from" max="${today()}" value="${state.month}-01"></label><label class="field"><span>Au</span><input type="date" name="to" max="${today()}" value="${today()}"></label></div>
    <p class="small" id="r-info" role="status"></p><p class="err" data-err="report"></p>
    <p class="small muted">Le rapport contient le bilan, les soldes des comptes, les dépenses par catégorie et toutes les opérations de la période.</p>`,
  '<button type="button" class="btn" id="r-xlsx">Excel</button><button type="button" class="btn primary" id="r-pdf">PDF</button>', (d) => {
    const form = $('form', d);
    const range = () => (form.elements.period.value === 'custom' ? { from: form.elements.from.value, to: form.elements.to.value } : reportPeriod(form.elements.period.value, today(), state.txs, state.month));
    const valid = ({ from, to }) => isValidDate(from) && isValidDate(to) && from <= to;
    const info = () => {
      $('#r-custom', d).hidden = form.elements.period.value !== 'custom';
      const r = range();
      $('#r-info', d).textContent = valid(r) ? `${state.txs.filter((t) => t.date >= r.from && t.date <= r.to).length} opération(s) du ${fr(r.from)} au ${fr(r.to)}.` : '';
      $('[data-err=report]', d).textContent = '';
    };
    form.addEventListener('change', info);
    info();
    const make = async (fmt) => {
      const r = range();
      const err = $('[data-err=report]', d);
      if (!valid(r)) { err.textContent = 'Choisis une période valide.'; return; }
      const rep = buildReport(state.txs, state.opening, r.from, r.to);
      if (!rep.count) { err.textContent = 'Aucune opération sur cette période.'; return; }
      try {
        const name = `budget-rapport-${r.from}_${r.to}`;
        if (fmt === 'pdf') await deliver(new Blob([toPdf(rep)], { type: 'application/pdf' }), `${name}.pdf`, 'Rapport Budget FCFA');
        else await deliver(new Blob([toXlsx(rep)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${name}.xlsx`, 'Rapport Budget FCFA');
      } catch (e) { err.textContent = `Impossible de créer le fichier (${e?.name || 'erreur'}).`; }
    };
    $('#r-pdf', d).onclick = () => make('pdf');
    $('#r-xlsx', d).onclick = () => make('xlsx');
  });
}

/* ---------- Réglages ---------- */
async function viewSettings(root) {
  const theme = (await db.getMeta('theme')) || 'system';
  const lock = await db.getMeta('lock');
  const persisted = await navigator.storage?.persisted?.();
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const secure = !!window.crypto?.subtle;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const lastTxt = state.lastBackup ? `Dernière sauvegarde le ${new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' }).format(state.lastBackup)}.` : 'Aucune sauvegarde pour le moment.';
  root.innerHTML = `
    <section class="section"><h2>Sauvegarde</h2><div class="panel">
      <p class="setting-text">${esc(lastTxt)} Tes données ne quittent le téléphone que si tu les envoies toi-même. Le fichier n'est pas chiffré : garde-le en lieu sûr.</p>
      <div class="stack">
        <button type="button" class="btn primary" id="s-json">Sauvegarder mes données</button>
        <button type="button" class="btn" data-act="report">${icon('file')}Rapport PDF ou Excel</button>
        <button type="button" class="btn" id="s-csv">Exporter pour Excel (CSV)</button>
        <label class="btn" for="s-import">Restaurer un fichier</label><input class="vh" type="file" id="s-import" accept=".json,application/json">
      </div>
      ${state.quarantine.length ? `<p class="setting-text small">${state.quarantine.length} ancienne(s) opération(s) illisible(s) mise(s) de côté. Elles restent dans la sauvegarde.</p>` : ''}
    </div></section>
    <section class="section"><h2>Comptes, catégories et budgets</h2><div class="panel"><div class="stack">
      <button type="button" class="btn" id="s-accounts">${icon('a-bank')}Gérer mes comptes</button>
      <button type="button" class="btn" id="s-cats">${icon('c-misc')}Gérer les catégories</button>
      <button type="button" class="btn" data-act="adjust">Ajuster mes soldes</button>
      <button type="button" class="btn" id="s-budgets">Modifier les plafonds</button>
      <button type="button" class="btn" data-act="reminders">${icon('bell')}Mes rappels de dépenses</button></div></div></section>
    <section class="section"><h2>Confidentialité</h2><div class="panel">
      <p class="setting-text">Le bouton œil en haut de l'écran masque tous les montants. Utile en public ou quand quelqu'un regarde ton écran.</p>
      <label class="check"><input type="checkbox" id="s-hide-start" ${state.hideOnStart ? 'checked' : ''}><span>Masquer les montants à chaque ouverture</span></label>
    </div></section>
    <section class="section"><h2>Verrouillage</h2><div class="panel">
      <p class="setting-text">${lock ? "Activé. L'application se verrouille après 1 minute en arrière-plan." : 'Désactivé.'} ${secure ? "Le code empêche d'ouvrir l'application, mais ne chiffre pas les données." : "Indisponible : l'application doit être ouverte en HTTPS."}</p>
      <div class="stack">${lock
    ? '<button type="button" class="btn" id="s-pin-change">Changer le code</button><button type="button" class="btn" id="s-pin-off">Désactiver le code</button>'
    : `<button type="button" class="btn" id="s-pin-on" ${secure ? '' : 'disabled'}>Activer un code</button>`}</div></div></section>
    <section class="section"><h2>Apparence</h2><div class="panel"><fieldset class="stack"><legend class="vh">Thème</legend><div class="seg" id="s-theme">
      ${[['system', 'Système'], ['light', 'Clair'], ['dark', 'Sombre']].map(([v, l]) => `<label><input type="radio" name="theme" value="${v}" ${v === theme ? 'checked' : ''}><span>${l}</span></label>`).join('')}
    </div></fieldset></div></section>
    <section class="section"><h2>Application</h2><div class="panel">
      <p class="setting-text">${standalone ? 'Installée sur ce téléphone.' : ios ? "Pour l'installer : menu Partager de Safari, puis « Sur l'écran d'accueil »." : "Pas encore installée. Dans Chrome, ouvre le menu puis « Installer l'application »."}</p>
      <p class="setting-text">${persisted ? 'Stockage protégé : le navigateur ne supprimera pas tes données pour libérer de la place.' : "Stockage non garanti : le navigateur peut supprimer les données si le téléphone manque d'espace. Une sauvegarde régulière reste nécessaire."}</p>
      <div class="stack">${installEvent && !standalone ? '<button type="button" class="btn primary" id="s-install">Installer l\'application</button>' : ''}${persisted ? '' : '<button type="button" class="btn" id="s-persist">Protéger le stockage</button>'}</div>
    </div></section>
    <section class="section"><h2>Effacement</h2><div class="panel"><div class="stack"><button type="button" class="btn danger" id="s-erase">Effacer toutes mes données</button></div></div></section>
    <p class="section small muted">Budget FCFA, version 4.0</p>`;
  bindActs(root);
  $('#s-json', root).onclick = exportJson;
  $('#s-csv', root).onclick = exportCsv;
  $('#s-import', root).onchange = importFile;
  $('#s-budgets', root).onclick = openBudgetEdit;
  $('#s-accounts', root).onclick = openAccounts;
  $('#s-cats', root).onclick = openCategories;
  $('#s-hide-start', root).onchange = async (e) => { state.hideOnStart = e.target.checked; await db.setMeta('hideOnStart', e.target.checked); };
  $('#s-erase', root).onclick = () => openErase(false);
  $('#s-theme', root).onchange = async (e) => { await db.setMeta('theme', e.target.value); applyTheme(e.target.value); };
  if ($('#s-pin-on', root)) $('#s-pin-on', root).onclick = () => openPinSetup(null);
  if ($('#s-pin-change', root)) $('#s-pin-change', root).onclick = () => openPinSetup(lock);
  if ($('#s-pin-off', root)) $('#s-pin-off', root).onclick = () => openPinOff(lock);
  if ($('#s-install', root)) $('#s-install', root).onclick = async () => { await installEvent.prompt(); installEvent = null; render(); };
  if ($('#s-persist', root)) {
    $('#s-persist', root).onclick = async () => {
      const ok = await navigator.storage?.persist?.();
      toast(ok ? 'Stockage protégé.' : "Le navigateur a refusé pour l'instant. Installe l'application puis réessaie.");
      render();
    };
  }
}

function applyTheme(t) {
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  const dark = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  $('meta[name=theme-color]').content = dark ? '#141833' : '#F2F3F8';
}

/* ---------- Exports et import ---------- */
async function deliver(blob, filename, title) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return true;
}
async function exportJson() {
  const payload = { app: 'budget-fcfa', version: 3, exportedAt: new Date().toISOString(), transactions: state.txs, opening: state.opening, budgets: state.budgets, quarantine: state.quarantine, accounts: ACCOUNTS.map((a) => ({ ...a })), categories: categoriesConfig(), reminders: state.reminders };
  const ok = await deliver(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `budget-sauvegarde-${today()}.json`, 'Sauvegarde Budget FCFA');
  if (!ok) return;
  await db.setMeta('lastBackup', Date.now());
  await load();
  render();
  toast('Sauvegarde créée. Copie-la hors du téléphone : Drive, e-mail ou ordinateur.');
}
async function exportCsv() {
  if (!state.txs.length) { toast('Aucune opération à exporter.'); return; }
  await deliver(new Blob([`﻿${toCsv(state.txs)}`], { type: 'text/csv;charset=utf-8' }), `budget-export-${today()}.csv`, 'Export Budget FCFA');
}
async function importFile(e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let r;
  try {
    if (file.size > 20e6) throw new Error('size');
    r = parseBackup(await file.text(), state.txs, state.reminders);
  } catch {
    toast("Ce fichier n'est pas une sauvegarde Budget FCFA valide. Rien n'a été modifié.");
    return;
  }
  const replaces = r.opening || r.budgets;
  openSheet('Restaurer ce fichier ?', `<p><b>${r.add.length}</b> opération(s) à ajouter.</p>
    <p>${r.duplicates} déjà présente(s), ignorée(s). ${r.rejected} illisible(s), ignorée(s).</p>
    ${replaces ? '<p>Les soldes et plafonds du fichier remplaceront ceux du téléphone.</p>' : ''}
    ${r.accounts ? `<p>Les noms et types de comptes du fichier remplaceront ceux du téléphone${r.accounts.length > ACCOUNTS.length ? ` (${r.accounts.length - ACCOUNTS.length} compte(s) ajouté(s))` : ''}.</p>` : ''}${r.categories ? '<p>Les catégories du fichier remplaceront celles du téléphone pour les mêmes noms.</p>' : ''}${r.addedReminders ? `<p>${r.addedReminders} rappel(s) seront ajoutés.</p>` : ''}`,
  '<button type="button" class="btn" data-close2>Annuler</button><button type="submit" class="btn primary">Restaurer</button>', (d) => {
    $('[data-close2]', d).onclick = closeSheet;
    $('form', d).addEventListener('submit', async () => {
      const meta = {};
      if (r.opening) { meta.opening = r.opening; meta.openingDone = true; }
      if (r.budgets) meta.budgets = r.budgets;
      if (r.accounts) meta.accounts = r.accounts;
      if (r.categories) meta.categories = r.categories;
      if (r.reminders) meta.reminders = r.reminders;
      try {
        await db.bulkImport(r.add, meta);
        closeSheet();
        await load();
        render();
        toast(`${r.add.length} opération(s) restaurée(s).`);
      } catch (err) {
        closeSheet();
        toast(`Restauration annulée (${err?.name}). Rien n'a été modifié.`);
      }
    });
  });
}
function openErase(forgotten) {
  const intro = forgotten
    ? "Sans le code, le seul moyen de rouvrir l'application est de tout effacer : opérations, soldes, plafonds et code. Seule une sauvegarde déjà faite permettra de récupérer tes données."
    : 'Opérations, soldes et plafonds seront supprimés de ce téléphone. Fais une sauvegarde avant si tu veux pouvoir les récupérer.';
  const go = () => openSheet('Tout effacer ?', `<p>${intro}</p><label class="field"><span>Écris EFFACER pour confirmer</span><input type="text" name="confirm" autocomplete="off" autocapitalize="characters"></label><p class="err" data-err="confirm"></p>`,
    '<button type="submit" class="btn danger-solid">Effacer définitivement</button>', (d) => {
      const form = $('form', d);
      form.addEventListener('submit', async () => {
        if (form.elements.confirm.value.trim().toUpperCase() !== 'EFFACER') {
          $('[data-err=confirm]', d).textContent = 'Écris exactement EFFACER.';
          form.elements.confirm.focus();
          return;
        }
        await db.eraseData(forgotten);
        closeSheet();
        await load();
        if (forgotten) { locked = false; $('#lock').hidden = true; $('#lock').innerHTML = ''; $('#app').hidden = false; }
        render();
        toast('Données effacées.');
      });
    });
  go();
}

/* ---------- Verrouillage par code ---------- */
const PBKDF2_ITER = 150000;
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function hashPin(pin, salt, iter = PBKDF2_ITER) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}
const checkPin = async (pin, lock) => (await hashPin(pin, unb64(lock.salt), lock.iter)) === lock.hash;

function openPinSetup(current) {
  const pinInput = (name, label) => `<label class="field"><span>${label}</span><input type="password" name="${name}" inputmode="numeric" maxlength="6" autocomplete="off"><p class="err" data-err="${name}"></p></label>`;
  openSheet(current ? 'Changer le code' : 'Activer un code', `
    <p>Choisis 4 à 6 chiffres. Si tu l'oublies, la seule issue sera de tout effacer : fais une sauvegarde régulièrement.</p>
    ${current ? pinInput('old', 'Code actuel') : ''}${pinInput('pin', 'Nouveau code')}${pinInput('pin2', 'Confirme le code')}`,
  '<button type="submit" class="btn primary">Enregistrer le code</button>', (d) => {
    const form = $('form', d);
    form.addEventListener('submit', async () => {
      $$('[data-err]', d).forEach((e) => { e.textContent = ''; });
      const v = (n) => form.elements[n].value;
      const fail = (n, m) => { $(`[data-err=${n}]`, d).textContent = m; form.elements[n].focus(); };
      if (current && !(await checkPin(v('old'), current))) return fail('old', 'Code actuel incorrect.');
      if (!/^\d{4,6}$/.test(v('pin'))) return fail('pin', 'Saisis 4 à 6 chiffres.');
      if (weakPin(v('pin'))) return fail('pin', 'Ce code est trop facile à deviner. Évite les suites et les répétitions.');
      if (v('pin') !== v('pin2')) return fail('pin2', 'Les deux codes sont différents.');
      const salt = crypto.getRandomValues(new Uint8Array(16));
      await db.setMeta('lock', { salt: b64(salt), hash: await hashPin(v('pin'), salt), iter: PBKDF2_ITER, len: v('pin').length });
      closeSheet();
      render();
      toast('Code enregistré.');
    });
  });
}
function openPinOff(lock) {
  openSheet('Désactiver le code', `<label class="field"><span>Code actuel</span><input type="password" name="old" inputmode="numeric" maxlength="6" autocomplete="off"></label><p class="err" data-err="old"></p>`,
    '<button type="submit" class="btn primary">Désactiver</button>', (d) => {
      const form = $('form', d);
      form.addEventListener('submit', async () => {
        if (!(await checkPin(form.elements.old.value, lock))) { $('[data-err=old]', d).textContent = 'Code incorrect.'; return; }
        await db.delMeta('lock');
        await db.delMeta('lockFails');
        closeSheet();
        render();
        toast('Code désactivé.');
      });
    });
}
async function showLock(lock) {
  locked = true;
  if (sheet().open) sheet().close();
  hideToast();
  $('#view').innerHTML = ''; // Rien de sensible ne reste dans la page derrière l'écran de code.
  $('#app').hidden = true;
  const el = $('#lock');
  el.hidden = false;
  el.innerHTML = `<div class="weave"></div><h1>Budget FCFA</h1><p>Saisis ton code</p>
    <div class="dots" aria-hidden="true"></div><p class="lock-msg" role="alert"></p>
    <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" data-k="${n}">${n}</button>`).join('')}
      <span></span><button type="button" data-k="0">0</button><button type="button" data-del aria-label="Effacer un chiffre">${icon('back')}</button></div>
    <button type="button" class="link-btn" id="lock-forgot">Code oublié</button>`;
  let pin = '';
  let busy = false;
  const dots = () => { $('.dots', el).innerHTML = Array.from({ length: lock.len }, (_, i) => `<i class="${i < pin.length ? 'on' : ''}"></i>`).join(''); };
  const msg = (m) => { $('.lock-msg', el).textContent = m; };
  const setKeys = (off) => $$('.keypad button', el).forEach((b) => { b.disabled = off; });
  dots();
  const wait = async () => {
    if (el.hidden) return;
    const f = (await db.getMeta('lockFails')) || { count: 0, until: 0 };
    const left = Math.ceil((f.until - Date.now()) / 1000);
    if (left > 0) {
      setKeys(true);
      msg(`Trop d'essais. Réessaie dans ${left} s.`);
      setTimeout(wait, 1000);
    } else { setKeys(false); if (f.until) msg(''); }
  };
  wait();
  const submit = async () => {
    busy = true;
    if (await checkPin(pin, lock)) {
      await db.delMeta('lockFails');
      locked = false;
      el.hidden = true;
      el.innerHTML = '';
      $('#app').hidden = false;
      await afterUnlock();
    } else {
      const f = (await db.getMeta('lockFails')) || { count: 0, until: 0 };
      f.count += 1;
      f.until = f.count >= 5 ? Date.now() + 30000 * (f.count - 4) : 0;
      await db.setMeta('lockFails', f);
      pin = '';
      dots();
      msg('Code incorrect.');
      wait();
    }
    busy = false;
  };
  $('.keypad', el).addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || busy) return;
    if (b.hasAttribute('data-del')) pin = pin.slice(0, -1);
    else if (pin.length < lock.len) pin += b.dataset.k;
    dots();
    if (pin.length === lock.len) submit();
  });
  $('#lock-forgot', el).onclick = () => openErase(true);
}
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (locked || !hiddenAt || Date.now() - hiddenAt < 60000) return;
  const lock = await db.getMeta('lock');
  if (lock) showLock(lock);
});

/* ---------- Rendu et navigation ---------- */
function render() {
  if (locked) return;
  const root = $('#view');
  const v = state.view;
  $('#view-title').textContent = VIEWS[v];
  document.title = `${VIEWS[v]} - Budget FCFA`;
  $('#month-nav').hidden = v === 'reglages' || v === 'accueil';
  $('#fab').hidden = !['operations', 'budgets', 'analyse'].includes(v);
  $('#month-label').textContent = monthName(state.month);
  $('#month-next').disabled = isCurrent();
  $$('.tabs a').forEach((a) => {
    if (a.dataset.tab === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  ({ accueil: viewHome, operations: viewOps, budgets: viewBudgets, analyse: viewAnalysis, reglages: viewSettings }[v])(root);
}
function route(moveFocus) {
  const h = location.hash.slice(1);
  const next = VIEWS[h] ? h : 'accueil';
  const changed = next !== state.view;
  state.view = next;
  if (locked) return;
  if (changed || !moveFocus) render();
  if (changed && moveFocus) { scrollTo(0, 0); $('#view-title').focus({ preventScroll: true }); }
}
function updateEye() {
  const b = $('#privacy-btn');
  b.setAttribute('aria-pressed', String(state.hide));
  b.setAttribute('aria-label', state.hide ? 'Afficher les montants' : 'Masquer les montants');
  $('use', b).setAttribute('href', state.hide ? '#i-eye-off' : '#i-eye');
}
async function togglePrivacy() {
  state.hide = !state.hide;
  updateEye();
  try { await db.setMeta('privacy', state.hide); } catch { /* l'affichage reste valable pour cette session */ }
  render();
}
$('#privacy-btn').onclick = togglePrivacy;
$('#fab').onclick = () => openTxForm();
// Le bouton « + » s'efface quand on fait défiler vers le bas, pour ne pas masquer les montants de la liste.
let lastScrollY = 0;
window.addEventListener('scroll', () => { const y = window.scrollY; $('#fab').classList.toggle('away', y > lastScrollY && y > 80); lastScrollY = y; }, { passive: true });
$('#month-prev').onclick = () => { state.month = shiftMonth(state.month, -1); render(); };
$('#month-next').onclick = () => { if (!isCurrent()) { state.month = shiftMonth(state.month, 1); render(); } };

async function afterUnlock() {
  if (state.hideOnStart) { state.hide = true; }
  updateEye();
  route(false);
  const q = new URLSearchParams(location.search).get('noter');
  if (q) {
    history.replaceState(null, '', location.pathname + location.hash);
    openTxForm(null, q === 'entree' ? TYPES.INCOME : TYPES.EXPENSE);
  }
}

function registerSw() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    const offer = (w) => toast('Nouvelle version prête.', { label: 'Mettre à jour', sticky: true, run: () => w.postMessage('SKIP_WAITING') });
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w);
      });
    });
  }).catch(() => {});
  let reloading = false;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  if (state.view === 'reglages' && !locked) render();
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', async () => applyTheme((await db.getMeta('theme')) || 'system'));

(async function init() {
  try {
    await db.openDb();
    applyTheme((await db.getMeta('theme')) || 'system');
    await load();
    state.hide = state.hideOnStart || !!(await db.getMeta('privacy'));
    registerSw();
    const lock = await db.getMeta('lock');
    if (lock) {
      const h = location.hash.slice(1);
      state.view = VIEWS[h] ? h : 'accueil';
      await showLock(lock);
    } else {
      $('#app').hidden = false;
      await afterUnlock();
    }
  } catch (e) {
    document.body.textContent = `Impossible d'ouvrir les données (${e?.name || e?.message}). Ferme les autres onglets de l'application, puis recharge la page. Tes données n'ont pas été modifiées.`;
  }
})();
