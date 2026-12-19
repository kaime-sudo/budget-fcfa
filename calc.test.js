import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, toAmount } from './calc.js';

const v = (s) => evaluate(s).value;
test('priorités et opérations de base', () => {
  assert.equal(v('2+3×4'), 14);
  assert.equal(v('(2+3)×4'), 20);
  assert.equal(v('10÷4'), 2.5);
  assert.equal(v('1 500 + 2 500'), 4000);
  assert.equal(v('3×2 500'), 7500);
  assert.equal(v('2,5×2'), 5);
  assert.equal(v('−5+8'), 3);
});
test('pourcentages comme sur un téléphone', () => {
  assert.equal(v('50000+10%'), 55000);
  assert.equal(v('50000−10%'), 45000);
  assert.equal(v('200×10%'), 20);
  assert.equal(v('50%'), 0.5);
});
test('un opérateur final ne bloque pas l\'aperçu', () => {
  assert.equal(v('5+3+'), 8);
  assert.equal(v('7×'), 7);
});
test('erreurs : jamais d\'exception, jamais d\'exécution de code', () => {
  for (const bad of ['', '÷', '5÷0', '2+*3', '(2+3', '2+3)', 'abc', 'alert(1)', '1;2', '2**3', 'constructor', '1'.repeat(90)]) {
    const r = evaluate(bad);
    assert.equal(r.ok, false, bad);
  }
  assert.equal(evaluate('9'.repeat(20) + '×' + '9'.repeat(20)).ok, false);
});
test('montant utilisable : entier positif', () => {
  assert.equal(toAmount(7499.6), 7500);
  assert.equal(toAmount(0.2), null);
  assert.equal(toAmount(-5), null);
  assert.equal(toAmount(NaN), null);
});
