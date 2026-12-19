// Calculatrice : évaluateur arithmétique sans eval(), testable sous Node.
// Priorités habituelles ; « 50000 + 10% » donne 55000 comme sur un téléphone.
const TOKEN = /\d+(?:\.\d*)?|\.\d+|[+\-*/()%]/y;

function tokenize(src) {
  const out = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < src.length) {
    const start = TOKEN.lastIndex;
    const m = TOKEN.exec(src);
    if (!m || m.index !== start) throw new Error('Caractère non reconnu');
    out.push(m[0]);
  }
  return out;
}

export function evaluate(input) {
  try {
    let src = String(input).replace(/[\s\u00A0\u202F]/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/,/g, '.');
    if (!src) return { ok: false, error: 'vide' };
    if (src.length > 80) return { ok: false, error: 'trop long' };
    src = src.replace(/[+\-*/.]+$/, ''); // un opérateur laissé à la fin n'empêche pas l'aperçu
    if (!src) return { ok: false, error: 'vide' };
    const tk = tokenize(src);
    let i = 0;
    const peek = () => tk[i];
    function atom() {
      const t = tk[i++];
      if (t === undefined) throw new Error('Expression incomplète');
      if (t === '(') {
        const v = expr();
        if (tk[i++] !== ')') throw new Error('Parenthèse manquante');
        return { v, pct: false };
      }
      if (!/^[\d.]/.test(t)) throw new Error('Expression invalide');
      return { v: Number(t), pct: false };
    }
    function factor() {
      if (peek() === '-') { i++; const f = factor(); return { v: -f.v, pct: false }; }
      if (peek() === '+') { i++; return factor(); }
      let a = atom();
      while (peek() === '%') { i++; a = { v: a.v / 100, pct: true }; }
      return a;
    }
    function term() {
      let l = factor();
      while (peek() === '*' || peek() === '/') {
        const op = tk[i++];
        const r = factor();
        if (op === '/' && r.v === 0) throw new Error('Division par zéro');
        l = { v: op === '*' ? l.v * r.v : l.v / r.v, pct: false };
      }
      return l;
    }
    function expr() {
      let l = term();
      while (peek() === '+' || peek() === '-') {
        const op = tk[i++];
        const r = term();
        const rv = r.pct ? l.v * r.v : r.v; // « a + b% » = a + (b % de a)
        l = { v: op === '+' ? l.v + rv : l.v - rv, pct: false };
      }
      return l.v;
    }
    const value = expr();
    if (i < tk.length) throw new Error('Expression invalide');
    if (!Number.isFinite(value) || Math.abs(value) > 1e15) throw new Error('Résultat trop grand');
    return { ok: true, value };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}
// Montant utilisable dans l'application : entier positif en FCFA.
export function toAmount(value) {
  const n = Math.round(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
