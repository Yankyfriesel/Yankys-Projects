/* Date engine. Days are whole numbers (days since 1970-01-01). A Hebrew day n is the
   evening of civil day n-1 followed by the daytime of civil day n. No colors are judged here. */
(function (root) {
  const num = s => Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5);
  const iso = n => new Date(n * 864e5).toISOString().slice(0, 10);
  const dow = n => (((n + 4) % 7) + 7) % 7; // 0 = Sunday
  const today = (d = new Date()) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);

  /* ---- Hebrew calendar ---- */
  const leap = y => (7 * y + 1) % 19 < 7;
  const elapsed = y => {
    const m = Math.floor((235 * y - 234) / 19), parts = 12084 + 13753 * m;
    const d = 29 * m + Math.floor(parts / 25920);
    return (3 * (d + 1)) % 7 < 3 ? d + 1 : d;
  };
  const newYear = y => {
    const a = elapsed(y - 1), b = elapsed(y), c = elapsed(y + 1);
    return -1373427 - 719163 + b + (c - b === 356 ? 2 : b - a === 382 ? 1 : 0);
  };
  const months = y => {
    const len = newYear(y + 1) - newYear(y), r = len % 10;
    return [['Tishrei', 'תשרי', 30], ['Cheshvan', 'חשון', r === 5 ? 30 : 29], ['Kislev', 'כסלו', r === 3 ? 29 : 30],
      ['Teves', 'טבת', 29], ['Shevat', 'שבט', 30],
      ...(leap(y) ? [['Adar I', 'אדר א׳', 30], ['Adar II', 'אדר ב׳', 29]] : [['Adar', 'אדר', 29]]),
      ['Nisan', 'ניסן', 30], ['Iyar', 'אייר', 29], ['Sivan', 'סיון', 30], ['Tammuz', 'תמוז', 29], ['Av', 'אב', 30], ['Elul', 'אלול', 29]];
  };
  const heb = n => {
    let y = new Date(n * 864e5).getUTCFullYear() + 3761;
    while (newYear(y) > n) y--;
    let d = n - newYear(y), m = 0;
    const ms = months(y);
    while (d >= ms[m][2]) d -= ms[m++][2];
    return { y, m, d: d + 1, name: ms[m][0], he: ms[m][1], len: ms[m][2] };
  };
  const letters = d => {
    const s = d === 15 ? 'טו' : d === 16 ? 'טז' : ['', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ'][Math.floor(d / 10)] + ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט'][d % 10];
    return s.length > 1 ? s[0] + '״' + s[1] : s + '׳';
  };

  /* ---- Period, hefsek, clean days ---- */
  // tod: 'day' sunrise–sunset, 'eve' sunset–midnight, 'late' midnight–sunrise
  const start = p => ({ n: num(p.date) + (p.tod === 'eve' ? 1 : 0), night: p.tod !== 'day' });
  const earliestHefsek = (p, wait) => start(p).n + wait - 1;
  const cleanDay = (hefsek, k) => num(hefsek) + k;      // daytime of clean day k
  const mikvahEve = hefsek => num(hefsek) + 7;          // civil day whose evening is mikvah night

  function nightNote(eve) { // what is special about the Hebrew day beginning on this evening
    const n = eve + 1, h = heb(n), out = [], w = dow(n);
    const av = x => { const k = heb(x); return k.name === 'Av' ? k.d : 0; };
    if (h.name === 'Tishrei' && h.d === 10) out.push('kippur');
    if ((av(n) === 9 && w !== 6) || (av(n) === 10 && w === 0)) out.push('av');
    if (w === 6) out.push('shabbos');
    else if (w === 0) out.push('motzaei');
    const yt = x => { const k = heb(x), s = k.name; return (s === 'Tishrei' && [1, 2, 15, 16, 22, 23].includes(k.d)) || (s === 'Nisan' && [15, 16, 21, 22].includes(k.d)) || (s === 'Sivan' && [6, 7].includes(k.d)); };
    if (yt(n)) out.push('yomtov');
    else if (yt(n - 1)) out.push('motzaeiyt');
    return out;
  }

  /* ---- Onos ---- */
  function vesetHachodesh(n) {
    const h = heb(n), ms = months(h.y), last = h.m === ms.length - 1;
    const nextLen = last ? 30 : ms[h.m + 1][2], first = n - h.d + 1 + h.len;
    // 30th into a 29-day month: poskim differ; we land on the 1st of the month after and flag it
    return { n: first + h.d - 1, flag: h.d > nextLen };
  }
  function onos(periods, set) {
    // a stain (kesem) does not set these times, only a flow
    const ps = periods.filter(p => p.kind !== 'stain').sort((a, b) => start(a).n - start(b).n || start(b).night - start(a).night);
    if (!ps.length) return [];
    const s = start(ps[ps.length - 1]), map = new Map();
    const add = (n, night, why, flag) => {
      const k = n * 2 + (night ? 0 : 1), o = map.get(k) || { n, night, why: [], notes: [] };
      if (!o.why.includes(why)) o.why.push(why);
      if (flag) o.notes.push(flag);
      map.set(k, o);
    };
    const put = (n, why, full, flag) => {
      if (full) { add(n, true, why, flag); add(n, false, why); } else add(n, s.night, why, flag);
      if (set.orzarua) (full || s.night) ? add(n - 1, false, 'oz') : add(n, true, 'oz');
    };
    if (set.beinonit !== '31') put(s.n + 29, 'b30', set.full24);
    if (set.beinonit !== '30') put(s.n + 30, 'b31', set.full24);
    const v = vesetHachodesh(s.n);
    put(v.n, 'chodesh', false, v.flag ? 'day30' : '');
    if (ps.length > 1) {
      const gap = s.n - start(ps[ps.length - 2]).n;
      if (gap > 0) put(s.n + gap, 'haflagah:' + (gap + 1), false,
        gap > 60 ? 'gap' : '');
    }
    for (const x of set.extra || []) if (num(x.date) >= s.n) add(num(x.date) + (x.tod === 'eve' ? 1 : 0), x.tod === 'eve', 'rav');
    return [...map.values()].sort((a, b) => a.n - b.n || b.night - a.night);
  }

  const year = y => { // 5787 -> תשפ״ז
    let n = y % 1000, s = '';
    for (const [v, c] of [[400, 'ת'], [300, 'ש'], [200, 'ר'], [100, 'ק']]) while (n >= v) { s += c; n -= v; }
    if (n) s += letters(n).replace(/[״׳]/, '');
    return s.length > 1 ? s.slice(0, -1) + '״' + s.slice(-1) : s + '׳';
  };

  const api = { num, iso, dow, today, heb, months, letters, year, start, earliestHefsek, cleanDay, mikvahEve, nightNote, vesetHachodesh, onos };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Calc = api;
})(typeof self !== 'undefined' ? self : this);
