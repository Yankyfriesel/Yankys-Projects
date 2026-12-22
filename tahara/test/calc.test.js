const test = require('node:test'), eq = require('node:assert').strict.equal, C = require('../www/calc.js');
const S = { wait: 5, beinonit: '30', full24: false, orzarua: false, extra: [] };
const find = (y, name, d) => { for (let n = C.num(`${y - 3761}-08-20`); ; n++) { const h = C.heb(n); if (h.y === y && h.name === name && h.d === d) return n; } };
const has = (o, w) => o.filter(x => x.why.some(y => y.startsWith(w)));

test('Hebrew dates agree with the ICU calendar, 1950-2100', () => {
  const f = new Intl.DateTimeFormat('en-u-ca-hebrew', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
  const same = { Tishri: 'Tishrei', Tevet: 'Teves', Heshvan: 'Cheshvan', Tamuz: 'Tammuz' };
  for (let n = C.num('1950-01-01'); n < C.num('2100-01-01'); n++) {
    const p = Object.fromEntries(f.formatToParts(n * 864e5).map(x => [x.type, x.value])), h = C.heb(n);
    eq(`${h.d} ${h.name} ${h.y}`, `${p.day} ${same[p.month] || p.month} ${p.year}`);
  }
});
test('published example: 29 Elul by day gives onah beinonis 29 Tishrei by day', () => {
  const o = has(C.onos([{ date: C.iso(find(5784, 'Elul', 29)), tod: 'day' }], S), 'b30')[0], h = C.heb(o.n);
  eq(`${h.d} ${h.name} ${o.night}`, '29 Tishrei false');
});
test('published example: 30 Nisan gives beinonis 29 Iyar and veset 1 Sivan, flagged', () => {
  const o = C.onos([{ date: C.iso(find(5784, 'Nisan', 30)), tod: 'day' }], S);
  const b = C.heb(has(o, 'b30')[0].n), v = has(o, 'chodesh')[0], h = C.heb(v.n);
  eq(`${b.d} ${b.name}`, '29 Iyar'); eq(`${h.d} ${h.name}`, '1 Sivan'); eq(v.notes.length, 1);
});
test('veset hachodesh across Adar and new year', () => {
  for (const [y, a, b] of [[5784, 'Adar I', 'Adar II'], [5784, 'Shevat', 'Adar I'], [5785, 'Shevat', 'Adar'], [5785, 'Elul', 'Tishrei']]) {
    const h = C.heb(C.vesetHachodesh(find(y, a, 12)).n); eq(`${h.d} ${h.name}`, `12 ${b}`);
  }
});
test('evening counts as the next Hebrew day, after midnight does not', () => {
  eq(C.start({ date: '2026-12-20', tod: 'eve' }).n, C.num('2026-12-21'));
  eq(C.start({ date: '2026-12-21', tod: 'late' }).n, C.num('2026-12-21'));
});
test('Sunday start: hefsek Thursday, mikvah the next Thursday night', () => {
  const h = C.earliestHefsek({ date: '2026-12-20', tod: 'day' }, 5);
  eq(C.iso(h), '2026-12-24'); eq(C.iso(C.mikvahEve(C.iso(h))), '2026-12-31'); eq(C.dow(h), 4);
});
test('haflagah repeats the interval', () => {
  const o = has(C.onos([{ date: '2026-11-01', tod: 'day' }, { date: '2026-11-28', tod: 'day' }], S), 'haflagah')[0];
  eq(C.iso(o.n), '2026-12-25');
});
test('24 hours and Or Zarua', () => {
  const p = [{ date: '2026-11-01', tod: 'day' }], n = C.num('2026-11-30');
  eq(has(C.onos(p, { ...S, full24: true }), 'b30').length, 2);
  eq(has(C.onos(p, { ...S, orzarua: true }), 'oz').some(o => o.n === n && o.night), true);
  eq(has(C.onos(p, { ...S, orzarua: true, full24: true }), 'oz').some(o => o.n === n - 1 && !o.night), true);
});
test('no immersion on Yom Kippur or Tisha B’Av night, including a postponed fast', () => {
  const on = n => C.nightNote(n - 1).some(x => x === 'kippur' || x === 'av');
  eq(on(find(5786, 'Tishrei', 10)), true);
  for (let y = 5780; y < 5800; y++) { const n = find(y, 'Av', 9), late = C.dow(n) === 6; eq(on(n), !late); eq(on(n + 1), late); }
});
test('a stain does not set onos; Hebrew letters', () => {
  eq(C.onos([{ date: '2026-11-01', tod: 'day', kind: 'stain' }], S).length, 0);
  eq(C.year(5787), 'תשפ״ז'); eq(C.year(5790), 'תש״צ'); eq(C.letters(15), 'ט״ו'); eq(C.letters(20), 'כ׳');
});
