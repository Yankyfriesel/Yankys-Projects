{
const C = Calc, KEY = 'luach-tahara-1', $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const okDate = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(Date.parse(s)) && C.iso(C.num(s)) === s;
const pick = (v, list, d) => list.includes(v) ? v : d, str = (v, n = 200) => typeof v === 'string' ? v.slice(0, n) : '';
const SLOTS = ['h', ...[1, 2, 3, 4, 5, 6, 7].flatMap(k => [k + 'm', k + 'e'])];

/* ---- Saved data: only on this device ---- */
const clean = d => { // everything read back is checked, including restored backups
  d = d && typeof d === 'object' ? d : {};
  const s = d.set || {}, r = s.rav || {}, arr = a => Array.isArray(a) ? a : [];
  return {
    lang: pick(d.lang, ['en', 'he'], (navigator.language || '').toLowerCase().startsWith('he') ? 'he' : 'en'),
    periods: arr(d.periods).filter(p => p && okDate(p.date)).map(p => ({
      id: str(p.id, 30) || uid(), date: p.date, tod: pick(p.tod, ['day', 'eve', 'late'], 'day'), kind: pick(p.kind, ['flow', 'stain'], 'flow'),
      hefsek: okDate(p.hefsek) ? p.hefsek : null, mikvah: okDate(p.mikvah) ? p.mikvah : null,
      bed: Object.fromEntries(SLOTS.filter(k => ['ok', 'asked', 'good', 'bad'].includes(p.bed?.[k])).map(k => [k, p.bed[k]])) })),
    qs: arr(d.qs).filter(q => q && okDate(q.date)).map(q => ({ id: str(q.id, 30) || uid(), pid: str(q.pid, 30), hef: okDate(q.hef) ? q.hef : null,
      slot: pick(q.slot, [...SLOTS, 'g', 'o'], 'o'), date: q.date, note: str(q.note, 1000), ans: pick(q.ans, ['wait', 'see', 'good', 'bad'], 'wait') })),
    set: { wait: pick(+s.wait, [4, 5, 6, 7], 5), beinonit: pick(s.beinonit, ['30', '31', 'both'], '30'), full24: !!s.full24, orzarua: !!s.orzarua, checked: !!s.checked,
      rav: { name: str(r.name, 80), phone: str(r.phone, 30), email: str(r.email, 120) }, sign: str(s.sign, 80),
      extra: arr(s.extra).filter(x => x && okDate(x.date)).map(x => ({ date: x.date, tod: pick(x.tod, ['day', 'eve'], 'day') })) },
  };
};
let stored = true, S, demo = null;
try { S = clean(JSON.parse(localStorage.getItem(KEY))); } catch { S = clean(null); }
const write = () => { if (demo) return; try { localStorage.setItem(KEY, JSON.stringify(S)); stored = true; } catch { stored = false; } };
let before = null;
const commit = (fn, msg) => { before = JSON.stringify(S); fn(); write(); draw(); if (msg) toast(msg, true); };

/* ---- Language ---- */
let L = S.lang;
const T = (en, he) => L === 'he' ? he : en, P = a => T(a[0], a[1]);
const fmt = (n, o) => new Intl.DateTimeFormat(L === 'he' ? 'he-IL' : 'en-US', { timeZone: 'UTC', ...o }).format(n * 864e5);
const civ = n => fmt(n, { weekday: 'short', month: 'short', day: 'numeric' }), civL = n => fmt(n, { weekday: 'long', month: 'long', day: 'numeric' });
const hd = n => { const h = C.heb(n); return T(`${h.d} ${h.name}`, `${C.letters(h.d)} ב${h.he}`); };
const hdY = n => { const h = C.heb(n); return hd(n) + ' ' + T(h.y, C.year(h.y)); };
const onahWhen = o => o.night ? T(`${civL(o.n - 1)}, sunset to sunrise`, `${civL(o.n - 1)}, מהשקיעה עד הנץ`) : T(`${civL(o.n)}, sunrise to sunset`, `${civL(o.n)}, מהנץ עד השקיעה`);
const onahName = o => o.night ? T(`Night of ${hd(o.n)}`, `ליל ${hd(o.n)}`) : T(`Day of ${hd(o.n)}`, `יום ${hd(o.n)}`);
const why = w => w.startsWith('haflagah') ? T(`Haflagah, ${w.slice(9)} days counting both ends`, `הפלגה, ${w.slice(9)} ימים כולל שני הקצוות`)
  : ({ b30: T('Onah beinonis, day 30', 'עונה בינונית, יום ל׳'), b31: T('Onah beinonis, day 31', 'עונה בינונית, יום ל״א'), chodesh: T('Veset hachodesh', 'וסת החודש'), oz: T('Or Zarua', 'אור זרוע'), rav: T('Date from your rav', 'תאריך שקבע הרב') })[w];
const note = k => ({
  kippur: T('This is the night of Yom Kippur, when immersion is not done. Ask your rav about the next night.', 'זה ליל יום כיפור, שאין טובלים בו. יש לשאול את הרב לגבי הלילה הבא.'),
  av: T('This is the night of Tisha B’Av, when immersion is not done. Ask your rav about the next night.', 'זה ליל תשעה באב, שאין טובלים בו. יש לשאול את הרב לגבי הלילה הבא.'),
  shabbos: T('This is Friday night. Preparations are arranged before Shabbos; ask how.', 'זה ליל שבת. ההכנות נעשות לפני שבת; יש לשאול כיצד.'),
  motzaei: T('This is Motzaei Shabbos. Ask when to do the preparations.', 'זה מוצאי שבת. יש לשאול מתי לעשות את ההכנות.'),
  yomtov: T('This is a Yom Tov night. Preparations differ; ask your rav.', 'זה ליל יום טוב. סדר ההכנות שונה; יש לשאול רב.'),
  motzaeiyt: T('This is Motzaei Yom Tov. Ask when to do the preparations.', 'זה מוצאי יום טוב. יש לשאול מתי לעשות את ההכנות.'),
  day30: T('The last period began on the 30th, and the next month has 29 days. Poskim differ: none, the 29th, or the 1st, which is shown. Ask your rav.', 'הראייה האחרונה הייתה ביום ל׳, ובחודש הבא יש כ״ט ימים. נחלקו הפוסקים: אין וסת, יום כ״ט, או א׳ בחודש שאחריו כפי שמוצג. יש לשאול רב.'),
  gap: T('This gap is long. Check that no period is missing from the record.', 'ההפרש ארוך. כדאי לבדוק שלא חסרה ראייה ברישום.') })[k];
const slotName = k => k === 'h' ? T('Hefsek tahara', 'הפסק טהרה') : k === 'g' ? T('Stain on clothing or elsewhere', 'כתם על בגד או במקום אחר') : k === 'o' ? T('Another question', 'שאלה אחרת')
  : T(`Clean day ${k[0]}, ${k[1] === 'm' ? 'morning' : 'before sunset'}`, `יום ${C.letters(+k[0])} לנקיים, ${k[1] === 'm' ? 'בוקר' : 'לפני השקיעה'}`);

/* ---- Where things stand ---- */
const latest = () => S.periods.reduce((a, p) => !a || C.start(p).n >= C.start(a).n ? p : a, null);
const blocks = p => !p?.hefsek ? [] : [...Object.entries(p.bed).filter(([, v]) => v === 'asked' || v === 'bad').map(([k, v]) => [k, v]),
  ...S.qs.filter(q => q.pid === p.id && q.hef === p.hefsek && !SLOTS.includes(q.slot) && q.ans !== 'good').map(q => [q.slot, q.ans === 'bad' ? 'bad' : 'asked'])];
const futureOnos = () => C.onos(S.periods, S.set).filter(o => o.n >= C.today());

/* ---- Pieces ---- */
const scene = level => {
  const arch = (x, w, y) => `<path fill="#fff" d="M${x} 300V${y + w / 2}a${w / 2} ${w / 2} 0 0 1 ${w} 0V300z"/><path fill="url(#sky)" d="M${x + 9} 300V${y + w / 2}a${w / 2 - 9} ${w / 2 - 9} 0 0 1 ${w - 18} 0V300z"/><path fill="none" stroke="#f4bc3f" stroke-width="4" d="M${x + 9} 300V${y + w / 2}a${w / 2 - 9} ${w / 2 - 9} 0 0 1 ${w - 18} 0V300"/>`;
  const wave = (y, f) => `<path fill="${f}" d="M0 ${y}${Array.from({ length: 10 }, (_, i) => `q20 ${i % 2 ? 9 : -9} 40 0t40 0`).join('')}V420H0z"/>`;
  return `<section class="scene"><svg viewBox="0 0 800 400" preserveAspectRatio="xMidYMax slice" role="img" aria-label="${T('A sunlit mikvah hall with arches and still water', 'אולם מקווה מואר, קשתות ומים שקטים')}">
<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#7fd0d6"/><stop offset="1" stop-color="#fff0c4"/></linearGradient><linearGradient id="wall" x2="0" y2="1"><stop stop-color="#0f6f7e"/><stop offset="1" stop-color="#2a9ba5"/></linearGradient></defs>
<path fill="url(#wall)" d="M0 0h800v400H0z"/>${arch(60, 150, 62)}${arch(590, 150, 62)}${arch(265, 270, 22)}
<circle cx="400" cy="172" r="40" fill="#f4bc3f"/><path fill="#5fb3a8" d="M274 262q60-46 122-18t130-22v78H274z"/><path fill="#2f8f8b" d="M274 284q70-32 130-8t122-10v34H274z"/>
<path fill="#0b5768" d="M0 292h800v14H0z"/><path fill="#e8f6f5" d="M0 300h800v20H0z"/><path fill="#c9e6e6" d="M225 320h350v14H225zM205 334h390v14H205z"/><path fill="#f4bc3f" d="M0 296h800v5H0z"/>
<path fill="#a8245a" d="M232 226q-14-26 4-38 18 12 4 38zM560 226q-14-26 4-38 18 12 4 38z"/><path fill="#f4bc3f" d="M220 240h36l-6 60h-24zM548 240h36l-6 60h-24z"/><path fill="#1d7a58" d="M238 244q-34-6-34-34 30 4 34 34zm0 0q34-6 34-34-30 4-34 34zM566 244q-34-6-34-34 30 4 34 34zm0 0q34-6 34-34-30 4-34 34z"/>
${wave(342, '#8edadb')}${wave(360, '#45b3bd')}${wave(380, '#14808f')}<path fill="#ffe9ae" opacity=".8" d="M362 350h76l-8 7h-60zM374 367h52l-6 6h-40z"/></svg></section>`;
};
const GL = { ok: '✓', good: '✓', asked: '?', bad: '✕' }, ST = () => ({ ok: T('done, no question', 'נעשתה, אין שאלה'), good: T('rav said fine', 'הרב אמר שזה בסדר'), asked: T('waiting for the rav', 'ממתין לתשובת הרב'), bad: T('rav said there is a problem', 'הרב אמר שיש בעיה') });
const arches = p => {
  const now = C.today() - C.num(p.hefsek);
  const dot = k => `<button class="dot ${p.bed[k] || ''}" data-a="slot" data-x="${k}" aria-label="${slotName(k)}: ${p.bed[k] ? ST()[p.bed[k]] : T('not recorded', 'לא נרשמה')}">${GL[p.bed[k]] || '+'}</button>`;
  return `<div class="arches">${[1, 2, 3, 4, 5, 6, 7].map(k => { const done = !!p.bed[k + 'm'] + !!p.bed[k + 'e'];
    return `<div class="arch ${k === now ? 'now' : ''}"><b><i style="height:${done * 46}%"></i><span>${T(k, C.letters(k)[0])}</span></b><small>${fmt(C.cleanDay(p.hefsek, k), { weekday: 'short' })}</small>${dot(k + 'm')}${dot(k + 'e')}</div>`; }).join('')}</div>
<p class="small">${T('Top button: morning bedikah. Bottom button: before sunset.', 'כפתור עליון: בדיקת הבוקר. כפתור תחתון: לפני השקיעה.')}</p>`;
};
const onahList = os => `<ul class="list">${os.map(o => `<li><b>${onahName(o)}</b><span>${onahWhen(o)}</span><span class="small">${o.why.map(why).join(' · ')}</span>${o.notes.map(k => `<p class="warn">${note(k)}</p>`).join('')}</li>`).join('')}</ul>`;
const opt = (v, cur, label) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${label}</option>`;

/* ---- Screens ---- */
const screens = {
  today() {
    const p = latest(), t = C.today(), os = futureOnos();
    let out = demo ? `<section class="sun"><div class="row"><p style="flex:1 1 200px"><b>${T('This is an example.', 'זו דוגמה.')}</b> ${T('Nothing here is saved.', 'שום דבר כאן אינו נשמר.')}</p><button class="alt" data-a="endDemo">${T('Close the example', 'סגירת הדוגמה')}</button></div></section>` : '';
    if (!stored) out += `<section><p class="warn">${T('This browser is not letting the app save. Entries will be lost when you close it.', 'הדפדפן אינו מאפשר שמירה. הרישום יימחק עם סגירת האפליקציה.')}</p></section>`;
    if (!p) return out + scene() + `<section><h2>${T('A calm place to keep count', 'מקום רגוע לספירה')}</h2><p class="lead">${T('Record the first day, and your clean days, mikvah night and separation times appear here.', 'רושמים את היום הראשון, והשבעה נקיים, ליל הטבילה ועונות הפרישה יופיעו כאן.')}</p>
<div class="row"><button data-a="period">${T('Record first day', 'רישום היום הראשון')}</button><button class="alt" data-a="demo">${T('See an example', 'לראות דוגמה')}</button></div>
<p class="small">${T('Everything stays on this phone. The app counts days; your rav decides questions.', 'הכול נשאר בטלפון הזה. האפליקציה סופרת ימים; את השאלות מכריע הרב.')}</p></section>${install()}`;
    const checked = S.set.checked ? '' : `<section class="sun"><h3>${T('Check your minhagim first', 'קודם כול, המנהגים שלכם')}</h3><p>${T('Dates use a 5-day wait and day 30 until you confirm your own practice.', 'החישוב לפי המתנה של 5 ימים ויום ל׳, עד שתאשרו את מנהגכם.')}</p><div class="row"><a class="btn alt" href="#setup">${T('Open Setup', 'להגדרות')}</a></div></section>`;
    if (p.mikvah || (p.hefsek && t > C.mikvahEve(p.hefsek) + 60)) {
      out += scene() + `<section>${os[0] ? `<p class="small">${T('Next separation time', 'עונת הפרישה הבאה')}</p><h2>${onahName(os[0])}</h2><p class="lead">${onahWhen(os[0])}</p><p class="small">${os[0].why.map(why).join(' · ')}</p>` : `<h2>${T('No separation times ahead', 'אין עונות פרישה קרובות')}</h2><p>${T('If a period did not come when expected, ask your rav what continues to apply.', 'אם הווסת לא הגיעה בזמנה, יש לשאול את הרב מה ממשיך לחול.')}</p>`}
<div class="row"><button data-a="period">${T('Record first day', 'רישום היום הראשון')}</button><a class="btn alt" href="#calendar">${T('Open calendar', 'ללוח השנה')}</a></div></section>`;
    } else if (!p.hefsek) {
      const e = C.earliestHefsek(p, S.set.wait), day = Math.max(1, t - C.start(p).n + 1);
      out += scene() + `<section><p class="small">${T(`Day ${day}`, `יום ${C.letters(Math.min(day, 99))}`)} · ${T('started', 'התחלה')} ${civ(C.num(p.date))}</p><h2>${t < e ? T(`Hefsek tahara from ${civL(e)}`, `הפסק טהרה החל מ${civL(e)}`) : T('Hefsek tahara may be possible today', 'ייתכן שאפשר לעשות היום הפסק טהרה')}</h2>
<p class="lead">${T(`Before sunset, once bleeding has stopped. ${hd(e)} is day ${S.set.wait} of your count.`, `לפני השקיעה, לאחר שהדימום פסק. ${hd(e)} הוא יום ${C.letters(S.set.wait)} למניינכם.`)}</p>${p.kind === 'stain' ? `<p class="warn">${T('This began with a stain. The wait before a hefsek may be different; ask your rav.', 'התחיל מכתם. ייתכן שימי ההמתנה שונים; יש לשאול רב.')}</p>` : ''}
<div class="row"><button data-a="hefsek">${T('Record hefsek tahara', 'רישום הפסק טהרה')}</button><a class="btn alt" href="#ask">${T('Ask the rav', 'שאלת רב')}</a></div><div class="row"><button class="txt" data-a="period" data-x="${esc(p.id)}">${T('Edit first day', 'עריכת היום הראשון')}</button></div></section>${checked}`;
    } else {
      const n = t - C.num(p.hefsek), eve = C.mikvahEve(p.hefsek), bl = blocks(p), miss = SLOTS.filter(k => k !== 'h' && +k[0] < n && !p.bed[k]);
      const title = n < 1 ? T('Clean day 1 begins at sunset', 'יום א׳ לנקיים מתחיל בשקיעה') : n <= 7 ? T(`Clean day ${n} of 7`, `יום ${C.letters(n)} לשבעה נקיים`) : T('Seven days counted', 'נשלמה ספירת שבעה');
      out += `<section class="deep"><h2>${title}</h2><p>${T('Hefsek tahara', 'הפסק טהרה')}: ${civ(C.num(p.hefsek))} <button class="dot ${p.bed.h || ''}" style="min-width:52px;margin-inline-start:8px" data-a="slot" data-x="h" aria-label="${slotName('h')}: ${p.bed.h ? ST()[p.bed.h] : T('not recorded', 'לא נרשם')}">${GL[p.bed.h] || '+'}</button></p>${arches(p)}
${miss.length ? `<p class="warn">${T(`Not recorded: ${miss.map(slotName).join('; ')}. If one was missed, ask your rav.`, `לא נרשם: ${miss.map(slotName).join('; ')}. אם נשכחה בדיקה, יש לשאול רב.`)}</p>` : ''}</section>`;
      out += `<section class="${bl.length ? 'rose' : 'sun'}">` + (bl.length
        ? `<h3>${bl.some(b => b[1] === 'bad') ? T('Mikvah night is on hold', 'ליל הטבילה ממתין') : T('Waiting for the rav’s answer', 'ממתין לתשובת הרב')}</h3><p>${bl.some(b => b[1] === 'bad') ? T('Ask your rav when a new hefsek tahara can be made, then record it here to start a new count.', 'יש לשאול את הרב מתי אפשר לעשות הפסק טהרה חדש, ואז לרשום אותו כאן ולהתחיל ספירה חדשה.') : T('The mikvah date will show again once the question is settled.', 'תאריך הטבילה יופיע שוב כשהשאלה תוכרע.')}</p><p class="small">${bl.map(b => `${slotName(b[0])}: ${ST()[b[1]]}`).join('<br>')}</p><div class="row"><button data-a="hefsek">${T('Record new hefsek', 'רישום הפסק חדש')}</button><a class="btn alt" href="#ask">${T('See questions', 'לשאלות')}</a></div>`
        : `<p class="small">${T('Mikvah night, if all goes well', 'ליל הטבילה, אם הכול כשורה')}</p><h2>${civL(eve)}</h2><p class="lead">${T(`After nightfall, the night of ${hd(eve + 1)}`, `אחרי צאת הכוכבים, ליל ${hd(eve + 1)}`)}</p>${C.nightNote(eve).map(k => `<p class="warn" style="background:#fff">${note(k)}</p>`).join('')}<div class="row">${t >= eve ? `<button data-a="mikvah">${T('Record mikvah', 'רישום טבילה')}</button>` : ''}<a class="btn alt" href="#ask">${T('Ask the rav', 'שאלת רב')}</a><button class="txt" data-a="hefsek">${T('Change hefsek date', 'שינוי תאריך ההפסק')}</button></div>`) + `</section>${checked}`;
    }
    return out + install();
  },
  calendar() {
    const t = C.today(), os = C.onos(S.periods, S.set), d = new Date(view.month * 864e5), y = d.getUTCFullYear(), m = d.getUTCMonth();
    const first = Math.round(Date.UTC(y, m, 1) / 864e5), len = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(), ev = {};
    const put = (n, cls, tag, text) => (ev[n] ||= []).push([cls, tag, text]);
    S.periods.forEach(p => { const s = C.num(p.date), cur = p === latest();
      put(s, 'p', T('1st', 'א׳'), (p.kind === 'stain' ? T('Stain', 'כתם') : T('Period began', 'תחילת הראייה')) + ', ' + { day: T('daytime', 'ביום'), eve: T('evening', 'בערב'), late: T('before sunrise', 'לפני הנץ') }[p.tod]);
      if (p.hefsek) { put(C.num(p.hefsek), 'c', T('H', 'הפ׳'), slotName('h')); const open = blocks(p).length;
        if (!open) for (let k = 1; k <= 7; k++) put(C.cleanDay(p.hefsek, k), 'c', k, T(`Clean day ${k}`, `יום ${C.letters(k)} לנקיים`));
        if (p.mikvah) put(C.num(p.mikvah), 'm', T('M', 'ט׳'), T('Mikvah', 'טבילה')); else if (cur && !open) put(C.mikvahEve(p.hefsek), 'm', T('M', 'ט׳'), T('Mikvah night, if all goes well', 'ליל הטבילה, אם הכול כשורה'));
      } else if (cur) put(C.earliestHefsek(p, S.set.wait), 'c', T('H', 'הפ׳'), T('Earliest hefsek tahara', 'הפסק טהרה לכל המוקדם')); });
    os.forEach(o => put(o.night ? o.n - 1 : o.n, 'o', o.night ? '☾' : '☀', `${onahName(o)}: ${o.why.map(why).join(' · ')}`));
    const sel = view.day >= first && view.day < first + len ? view.day : t >= first && t < first + len ? t : first, rank = { m: 3, p: 2, o: 1, c: 0 };
    const cells = Array.from({ length: len }, (_, i) => { const n = first + i, e = [...(ev[n] || [])].sort((a, b) => rank[b[0]] - rank[a[0]]);
      return `<button class="${e[0]?.[0] || ''} ${n === t ? 't' : ''}" ${i ? '' : `style="grid-column:${C.dow(first) + 1}"`} data-a="day" data-x="${n}" aria-pressed="${n === sel}" aria-label="${civL(n)}, ${hd(n)}. ${e.map(x => esc(x[2])).join('. ')}">${i + 1}<small>${C.letters(C.heb(n).d)}</small>${e.length ? `<em>${[...new Set(e.map(x => x[1]))].slice(0, 2).join(' ')}</em>` : ''}</button>`; });
    const h1 = C.heb(first), h2 = C.heb(first + len - 1), hn = h => T(h.name, h.he), next = os.filter(o => o.n >= t);
    return `<section><div class="bar"><button class="alt" data-a="month" data-x="-1" aria-label="${T('Previous month', 'החודש הקודם')}">‹</button><div style="text-align:center"><h2 style="font-size:25px">${fmt(first, { month: 'long', year: 'numeric' })}</h2><p class="small">${hn(h1)}${h1.name === h2.name ? '' : '–' + hn(h2)} ${T(h2.y, C.year(h2.y))}</p></div><button class="alt" data-a="month" data-x="1" aria-label="${T('Next month', 'החודש הבא')}">›</button></div>
<div class="cal">${[0, 1, 2, 3, 4, 5, 6].map(i => `<span>${fmt(3 + i, { weekday: 'short' })}</span>`).join('')}${cells.join('')}</div></section>
<section class="aqua"><h3>${civL(sel)}</h3><p class="small">${T(`${hdY(sel)} by day. After sunset, ${hd(sel + 1)}.`, `ביום: ${hdY(sel)}. אחרי השקיעה: ${hd(sel + 1)}.`)}</p>${ev[sel] ? `<ul class="b">${ev[sel].map(e => `<li>${e[2]}</li>`).join('')}</ul>` : `<p>${T('Nothing recorded for this day.', 'אין רישום ליום זה.')}</p>`}</section>
<section><h2>${T('Separation times ahead', 'עונות הפרישה הקרובות')}</h2>${next.length ? onahList(next) : `<p>${T('These appear after you record the first day of a period.', 'יופיעו לאחר רישום היום הראשון.')}</p>`}
<p class="small">${T('Assumes no established cycle (veset kavua). An established cycle, long cycles, pregnancy, nursing or medication can change these. Ask your rav.', 'החישוב מניח שאין וסת קבוע. וסת קבוע, מחזור ארוך, היריון, הנקה או תרופות עשויים לשנות. יש לשאול רב.')}</p></section>
<section class="sun"><h3>${T('Reminders on your iPhone', 'תזכורות באייפון')}</h3><p>${T('Adds alerts to your phone’s calendar. The wording is private: each says only “Luach reminder”.', 'מוסיף התראות ללוח השנה בטלפון. הנוסח דיסקרטי: בכל אחת כתוב רק ״תזכורת לוח״.')}</p><div class="row"><button class="gold" data-a="ics">${T('Add reminders', 'הוספת תזכורות')}</button></div><p class="small">${T('If dates change, delete the old alerts and add them again.', 'אם התאריכים משתנים, יש למחוק את ההתראות הישנות ולהוסיף מחדש.')}</p></section>
<section><h2>${T('Your record', 'הרישום')}</h2>${S.periods.length ? `<ul class="list">${[...S.periods].sort((a, b) => C.start(b).n - C.start(a).n).map(p => `<li><b>${hdY(C.start(p).n)}</b><span>${civL(C.num(p.date))}${p.kind === 'stain' ? ' · ' + T('stain', 'כתם') : ''}</span><div class="row"><button class="txt" data-a="period" data-x="${esc(p.id)}">${T('Edit', 'עריכה')}</button><button class="txt" data-a="delP" data-x="${esc(p.id)}">${T('Delete', 'מחיקה')}</button></div></li>`).join('')}</ul>` : ''}<div class="row"><button data-a="period">${T('Record first day', 'רישום היום הראשון')}</button></div></section>`;
  },
  ask() {
    const p = latest(), r = S.set.rav, slots = p?.hefsek ? SLOTS : ['h'];
    if (![...slots, 'g', 'o'].includes(draft.slot)) { const k = p?.hefsek ? C.today() - C.num(p.hefsek) : 0; draft.slot = !p ? 'g' : k >= 1 && k <= 7 ? k + (new Date().getHours() < 13 ? 'm' : 'e') : 'h'; }
    const A = { wait: T('Waiting for an answer', 'ממתין לתשובה'), see: T('Rav wants to see the cloth', 'הרב מבקש לראות את העד'), good: T('Rav said it is fine', 'הרב אמר שזה בסדר'), bad: T('Rav said there is a problem', 'הרב אמר שיש בעיה') };
    return `<section class="aqua"><h2>${T('Send a question to your rav', 'שליחת שאלה לרב')}</h2><p>${T('The app does not read the color or give an answer. It helps you send a clear question.', 'האפליקציה אינה בודקת את הצבע ואינה פוסקת. היא עוזרת לשלוח שאלה ברורה.')}</p>
${photo ? `<img class="pic" src="${photo.url}" alt="${T('Your photo', 'התמונה שלך')}">` : ''}<div class="row"><label class="btn file">${photo ? T('Take again', 'צילום מחדש') : T('Take a photo', 'צילום תמונה')}<input type="file" id="f-cam" accept="image/*" capture="environment"></label><label class="btn alt file">${T('Choose a photo', 'בחירת תמונה')}<input type="file" id="f-lib" accept="image/*"></label>${photo ? `<button class="txt" data-a="noPhoto">${T('Remove', 'הסרה')}</button>` : ''}</div>
<ul class="b"><li>${T('Daylight near a window, not direct sun. No flash, no filter.', 'אור יום ליד חלון, לא שמש ישירה. בלי פלאש ובלי פילטר.')}</li><li>${T('Lay the cloth flat on plain white paper.', 'להניח את העד על נייר לבן וחלק.')}</li><li>${T('Do not wash the cloth. Keep it in an envelope: the rav may need to see it.', 'לא לשטוף את העד. לשמור אותו במעטפה: ייתכן שהרב יצטרך לראות אותו.')}</li></ul></section>
<section><h2>${T('Details', 'פרטים')}</h2><label>${T('What is it about?', 'על מה השאלה?')}<select id="slot" data-d="slot">${[...slots, 'g', 'o'].map(k => opt(k, draft.slot, slotName(k))).join('')}</select></label>
<div class="two"><label>${T('Date', 'תאריך')}<input type="date" id="qdate" data-d="date" value="${esc(draft.date)}" max="${C.iso(C.today())}"></label><label>${T('Time', 'שעה')}<input type="time" id="qtime" data-d="time" value="${esc(draft.time)}"></label></div>
<label>${T('Light in the photo', 'התאורה בתמונה')}<select id="light" data-d="light">${opt('day', draft.light, T('Daylight', 'אור יום'))}${opt('lamp', draft.light, T('Indoor light', 'תאורה מלאכותית'))}</select></label>
<label>${T('Anything else the rav should know', 'מה עוד חשוב שהרב יידע')}<textarea id="qnote" data-d="note" maxlength="1000" placeholder="${T('A known wound, medication, recent exam, size of the stain', 'פצע ידוע, תרופה, בדיקת רופא, גודל הכתם')}">${esc(draft.note)}</textarea></label>
<label class="ck"><input type="checkbox" id="kept" data-d="kept" ${draft.kept ? 'checked' : ''}>${T('I kept the cloth', 'העד שמור אצלי')}</label>
<label>${T('Language of the message', 'שפת ההודעה')}<select id="mlang" data-d="mlang">${opt('', draft.mlang, T('Same as the app', 'כמו האפליקציה'))}${opt('he', draft.mlang, 'עברית')}${opt('en', draft.mlang, 'English')}</select></label></section>
<section class="sun"><h2>${T('Your message', 'ההודעה')}</h2><pre id="msg" dir="auto"></pre><div class="row">${canShare() ? `<button data-a="share">${photo ? T('Send photo and message', 'שליחת התמונה וההודעה') : T('Send message', 'שליחת ההודעה')}</button>` : ''}<button class="alt" data-a="copy">${T('Copy message', 'העתקת ההודעה')}</button></div>
<div class="row" id="direct"></div>${r.phone || r.email ? `<p class="small">${esc(r.name)} <bdi>${esc(r.phone)}</bdi> <bdi>${esc(r.email)}</bdi>. ${T('These links carry only the words. Attach the photo in the chat.', 'הקישורים מעבירים רק את הטקסט. את התמונה מצרפים בשיחה.')}</p>` : `<p class="small"><a href="#setup">${T('Add your rav’s number', 'הוספת מספר הרב')}</a> ${T('to open his chat directly.', 'כדי לפתוח ישירות שיחה איתו.')}</p>`}
<p>${T('After you send it, keep track of the answer:', 'אחרי השליחה, כדאי לעקוב אחר התשובה:')}</p><div class="row"><button class="gold" data-a="logQ">${T('I sent it, add to my list', 'שלחתי, להוסיף לרשימה')}</button></div></section>
<section><h2>${T('Your questions', 'השאלות שלך')}</h2>${S.qs.length ? `<ul class="list">${[...S.qs].reverse().map(q => `<li><b>${slotName(q.slot)}</b><span>${civL(C.num(q.date))}</span>${q.note ? `<span class="small">${esc(q.note)}</span>` : ''}<label>${T('Answer', 'תשובה')}<select id="q-${esc(q.id)}" data-q="${esc(q.id)}">${Object.entries(A).map(([k, v]) => opt(k, q.ans, v)).join('')}</select></label><div class="row"><button class="txt" data-a="delQ" data-x="${esc(q.id)}">${T('Delete', 'מחיקה')}</button></div></li>`).join('')}</ul>` : `<p>${T('Questions you send will be listed here with the rav’s answers. Photos are not kept.', 'שאלות שנשלחו יופיעו כאן עם תשובות הרב. התמונות אינן נשמרות.')}</p>`}</section>`;
  },
  guide() {
    return `<section><h2>${T('Colors, in words', 'המראות, במילים')}</h2><p class="lead">${T('This is background, not a ruling. When in doubt, show the cloth to your rav.', 'זהו רקע כללי, לא פסק הלכה. בכל ספק יש להראות את העד לרב.')}</p><p class="small">${T('There are no color samples here on purpose. Screens change colors, so a match would mislead.', 'בכוונה אין כאן דוגמאות צבע. המסך משנה צבעים, והשוואה אליו עלולה להטעות.')}</p></section>
${GUIDE.groups.map(([c, tag, name, items, foot]) => `<section class="${c}"><p><b>${P(tag)}</b></p><h2>${P(name)}</h2><ul class="b">${items.map(i => `<li>${P(i)}</li>`).join('')}</ul><p>${P(foot)}</p></section>`).join('')}
<section class="deep"><h2>${T('Before you ask', 'לפני ששואלים')}</h2><ol><li>${T('Do not wash, rub or throw away the cloth.', 'לא לשטוף, לא לשפשף ולא לזרוק את העד.')}</li><li>${T('Note the day, the time and which bedikah it was.', 'לרשום את היום, השעה ואיזו בדיקה זו הייתה.')}</li><li>${T('Say whether it was on a bedikah cloth or on clothing. The rules are different.', 'לציין אם נמצא על עד בדיקה או על בגד. הדינים שונים.')}</li><li>${T('Mention any wound, medical exam or medication.', 'לספר על פצע, בדיקה רפואית או תרופות.')}</li></ol><div class="row"><a class="btn alt" href="#ask">${T('Ask the rav', 'שאלת רב')}</a></div></section>
<section><h2>${T('Where customs differ', 'היכן נחלקו המנהגים')}</h2>${GUIDE.differ.map(([h, rows]) => `<details><summary>${P(h)}</summary><dl>${rows.map(([a, b]) => `<div><dt>${P(a)}</dt><dd>${P(b)}</dd></div>`).join('')}</dl></details>`).join('')}</section>
<section class="aqua"><h3>${T('Chassidic communities', 'קהילות חסידיות')}</h3><p>${T('We found no published color rulings by individual Chassidic courts that we could check, so none are listed. Each community follows its own dayan.', 'לא מצאנו פסקים מפורסמים של חצרות חסידיות מסוימות בענייני מראות שיכולנו לאמת, ולכן לא הובאו כאן. כל קהילה נוהגת לפי הדיין שלה.')}</p></section>
<section><h3>${T('Sources', 'מקורות')}</h3><ul class="b">${GUIDE.sources.map(([n, u]) => `<li><a href="${u}" target="_blank" rel="noopener noreferrer">${P(n)}</a></li>`).join('')}</ul><p class="warn">${T('A rav has not yet reviewed this text. Have one check it before you rely on it or share it.', 'הטקסט טרם נבדק על ידי רב. יש לתת לרב לעבור עליו לפני שסומכים עליו או מפיצים אותו.')}</p></section>`;
  },
  setup() {
    const s = S.set, r = s.rav;
    return `<section class="sun"><h2>${T('Your minhagim', 'המנהגים שלכם')}</h2><p>${T('Go over these once with your rav. Every date in the app follows them.', 'כדאי לעבור עליהם פעם אחת עם הרב. כל התאריכים באפליקציה נקבעים לפיהם.')}</p>
<label>${T('Days before hefsek tahara, counting the first', 'ימי המתנה עד הפסק טהרה, כולל הראשון')}<select id="s-wait" data-s="wait">${[4, 5, 6, 7].map(n => opt(n, s.wait, n)).join('')}</select></label>
<label>${T('Onah beinonis', 'עונה בינונית')}<select id="s-bein" data-s="beinonit">${opt('30', s.beinonit, T('Day 30', 'יום ל׳'))}${opt('31', s.beinonit, T('Day 31', 'יום ל״א'))}${opt('both', s.beinonit, T('Both days', 'שני הימים'))}</select></label>
<label class="ck"><input type="checkbox" id="s-24" data-s="full24" ${s.full24 ? 'checked' : ''}>${T('Keep onah beinonis for a full 24 hours', 'פרישה בעונה בינונית במשך יממה שלמה')}</label>
<label class="ck"><input type="checkbox" id="s-oz" data-s="orzarua" ${s.orzarua ? 'checked' : ''}>${T('Keep the Or Zarua (the onah before)', 'נוהגים כאור זרוע (העונה שלפני)')}</label>
<label class="ck"><input type="checkbox" id="s-ok" data-s="checked" ${s.checked ? 'checked' : ''}>${T('These match our practice', 'ההגדרות תואמות את מנהגנו')}</label></section>
<section><h3>${T('Dates your rav gave you', 'תאריכים שקבע הרב')}</h3><p class="small">${T('For an established cycle, the Chabad count, or any special ruling.', 'לווסת קבוע, למניין של חב״ד או לכל הוראה מיוחדת.')}</p>${s.extra.length ? `<ul class="list">${s.extra.map((x, i) => `<li><b>${civL(C.num(x.date))}, ${x.tod === 'eve' ? T('night', 'לילה') : T('day', 'יום')}</b><div class="row"><button class="txt" data-a="delX" data-x="${i}">${T('Delete', 'מחיקה')}</button></div></li>`).join('')}</ul>` : ''}<div class="row"><button class="alt" data-a="extra">${T('Add a date', 'הוספת תאריך')}</button></div></section>
<section class="aqua"><h2>${T('Your rav', 'הרב')}</h2><label>${T('Name', 'שם')}<input id="r-name" data-r="name" value="${esc(r.name)}" autocomplete="off"></label><label>${T('Phone, with country code', 'טלפון, עם קידומת מדינה')}<input id="r-phone" data-r="phone" type="tel" dir="ltr" value="${esc(r.phone)}" placeholder="+1 212 555 0100" autocomplete="off"></label><label>${T('Email', 'דוא״ל')}<input id="r-email" data-r="email" type="email" dir="ltr" value="${esc(r.email)}" autocomplete="off"></label><label>${T('Sign messages as (optional)', 'חתימה על ההודעות (רשות)')}<input id="r-sign" data-s="sign" value="${esc(s.sign)}" autocomplete="off"></label></section>
<section><h2>${T('Privacy and backup', 'פרטיות וגיבוי')}</h2><p>${T('Your record is stored only on this phone, without a password of its own. Anyone who can unlock the phone can open it. Photos are never stored here.', 'הרישום נשמר רק בטלפון הזה, בלי סיסמה משלו. מי שפותח את הטלפון יכול לראות אותו. תמונות אינן נשמרות כאן.')}</p><p>${T('Deleting the app or clearing Safari data erases the record, so save a backup now and then.', 'מחיקת האפליקציה או נתוני ספארי תמחק את הרישום, ולכן כדאי לשמור גיבוי מדי פעם.')}</p>
<div class="row"><button data-a="backup">${T('Save a backup', 'שמירת גיבוי')}</button><label class="btn alt file">${T('Restore a backup', 'שחזור מגיבוי')}<input type="file" id="f-back" accept=".json,application/json"></label></div><div class="row"><button class="txt" data-a="wipe">${T('Erase everything', 'מחיקת הכול')}</button></div></section>${install()}`;
  },
};
const install = () => { // iPhone Safari only: home-screen apps keep their own storage, so install comes first
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent), alone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  return !ios || alone || window.claude ? '' : `<section class="aqua"><h3>${T('Put it on your Home Screen', 'הוספה למסך הבית')}</h3><ol><li>${T('Tap the Share button in Safari.', 'ללחוץ על כפתור השיתוף בספארי.')}</li><li>${T('Choose “Add to Home Screen”.', 'לבחור ״הוסף למסך הבית״.')}</li><li>${T('Open it from there before you enter anything. The Home Screen app keeps its own separate record.', 'לפתוח משם לפני שמזינים נתונים. האפליקציה במסך הבית שומרת רישום נפרד.')}</li></ol></section>`;
};

/* ---- Question for the rav ---- */
let photo = null;
const nowT = () => { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const fresh = () => ({ slot: '', date: C.iso(C.today()), time: nowT(), light: 'day', note: '', kept: false, mlang: '' });
let draft = fresh();
const canShare = () => { try { return !!navigator.share && !window.claude && (!photo || navigator.canShare?.({ files: [photo.file] })); } catch { return false; } };
const message = () => {
  const keep = L; if (draft.mlang) L = draft.mlang;
  const p = latest(), n = okDate(draft.date) ? C.num(draft.date) : null;
  const out = [T('Shalom. I have a question about a mareh.', 'שלום וברכה. יש לי שאלה במראה.'), `${T('About', 'נושא')}: ${slotName(draft.slot)}`,
    n !== null && `${T('Date', 'תאריך')}: ${civL(n)} (${T('by day', 'ביום')} ${hd(n)})${draft.time ? ', ' + draft.time : ''}`,
    p && draft.slot !== 'o' && `${T('This count began', 'תחילת הראייה')}: ${civL(C.num(p.date))}`,
    p?.hefsek && draft.slot !== 'h' && `${T('Hefsek tahara', 'הפסק טהרה')}: ${civL(C.num(p.hefsek))}`,
    photo && (draft.light === 'day' ? T('The photo was taken in daylight.', 'התמונה צולמה באור יום.') : T('The photo was taken in indoor light.', 'התמונה צולמה בתאורה מלאכותית.')),
    draft.note.trim(), draft.kept && T('I kept the cloth and can bring it to you.', 'העד שמור אצלי ואפשר להביא אותו לרב.'),
    T('Can this be answered this way, or do you need to see the cloth?', 'האם אפשר להשיב כך, או שיש צורך לראות את העד עצמו?'), S.set.sign].filter(Boolean).join('\n');
  L = keep; return out;
};
const refreshMsg = () => {
  const m = $('#msg'); if (!m) return;
  const text = message(), r = S.set.rav, ph = r.phone.replace(/\D/g, ''), e = encodeURIComponent(text), mail = /^[^\s@?&]+@[^\s@?&]+$/.test(r.email);
  m.textContent = text;
  $('#direct').innerHTML = (ph ? `<a class="btn alt" target="_blank" rel="noopener noreferrer" href="https://wa.me/${ph}?text=${e}">WhatsApp</a><a class="btn alt" href="sms:+${ph}&body=${e}">${T('Text message', 'הודעת טקסט')}</a>` : '') + (mail ? `<a class="btn alt" href="mailto:${esc(r.email)}?subject=${encodeURIComponent(T('A question', 'שאלה'))}&body=${e}">${T('Email', 'דוא״ל')}</a>` : '');
};
async function setPhoto(f) { // redrawn once so location and other hidden data are dropped; colors are not adjusted
  const src = URL.createObjectURL(f);
  try {
    const im = new Image(); im.src = src; await im.decode();
    const k = Math.min(1, 3000 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .95)); if (!b) throw 0;
    if (photo) URL.revokeObjectURL(photo.url);
    photo = { file: new File([b], 'photo.jpg', { type: 'image/jpeg' }), url: URL.createObjectURL(b) }; draw(true);
  } catch { toast(T('This photo could not be opened. Try another one.', 'לא ניתן לפתוח את התמונה. אפשר לנסות אחרת.')); }
  URL.revokeObjectURL(src);
}

/* ---- Files ---- */
async function saveFile(name, type, text) {
  if (window.claude?.use) { const d = await claude.use('downloads'); if (!d) return toast(T('Saving files is not available here.', 'שמירת קבצים אינה זמינה כאן.')); try { await d.save({ filename: name, data: new Blob([text], { type }) }); } catch { toast(T('The file was not saved.', 'הקובץ לא נשמר.')); } return; }
  const file = new File([text], name, { type }), ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  if (ios && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
function ics() {
  const p = latest(), t = C.today(), ev = [], add = (n, h) => n >= t && ev.push([n, h]);
  if (p && !p.mikvah) {
    if (!p.hefsek) add(C.earliestHefsek(p, S.set.wait), '1300');
    else if (!blocks(p).length) { for (let k = 1; k <= 7; k++) { add(C.cleanDay(p.hefsek, k), '0800'); add(C.cleanDay(p.hefsek, k), '1500'); } add(C.mikvahEve(p.hefsek), '1200'); }
  }
  futureOnos().forEach(o => o.night ? add(o.n - 1, '1400') : add(o.n - 1, '2000'));
  if (!ev.length) return toast(T('There are no dates to add yet.', 'עדיין אין תאריכים להוספה.'));
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, ''), title = T('Luach reminder', 'תזכורת לוח');
  saveFile('luach.ics', 'text/calendar', ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Luach//EN', ...[...new Set(ev.map(e => C.iso(e[0]).replace(/-/g, '') + 'T' + e[1] + '00'))].flatMap(d =>
    ['BEGIN:VEVENT', `UID:${d}@luach`, `DTSTAMP:${stamp}`, `DTSTART:${d}`, 'DURATION:PT15M', `SUMMARY:${title}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${title}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT']), 'END:VCALENDAR', ''].join('\r\n'));
}

/* ---- Dialogs and messages ---- */
const dlg = $('#dlg'); let onOk = null, tt;
const ask = (title, body, ok, fn) => { onOk = fn; dlg.innerHTML = `<form method="dialog"><h2 id="dlg-t">${title}</h2>${body}<p class="warn" id="err" role="alert" hidden></p><div class="row"><button value="ok">${ok}</button><button type="button" class="alt" data-a="close">${T('Cancel', 'ביטול')}</button></div></form>`; dlg.showModal(); };
dlg.addEventListener('submit', e => { e.preventDefault(); const er = onOk?.(new FormData(e.target)); if (er) { $('#err').hidden = false; $('#err').textContent = er; } else dlg.close(); });
function toast(m, undo) { $('#toast').innerHTML = `<span>${m}</span>${undo ? `<button data-a="undo">${T('Undo', 'ביטול')}</button>` : ''}`; $('#toast').classList.add('on'); clearTimeout(tt); tt = setTimeout(() => $('#toast').classList.remove('on'), 6000); }
const dateIn = (v, max = C.iso(C.today())) => `<label>${T('Date', 'תאריך')}<input type="date" name="date" id="d-date" required value="${v}" ${max ? `max="${max}"` : ''}></label>`;

const act = {
  close: () => dlg.close(),
  undo() { if (before) { S = clean(JSON.parse(before)); L = S.lang; before = null; write(); draw(true); $('#toast').classList.remove('on'); } },
  lang() { S.lang = L = L === 'he' ? 'en' : 'he'; write(); if (demo) demo.lang = L; draw(); },
  period(x) {
    const p = S.periods.find(q => q.id === x), v = p || { date: C.iso(C.today()), tod: 'day', kind: 'flow' };
    ask(p ? T('Edit first day', 'עריכת היום הראשון') : T('Record first day', 'רישום היום הראשון'), `${dateIn(v.date)}<label>${T('When did it begin?', 'מתי התחיל?')}<select name="tod" id="d-tod">${opt('day', v.tod, T('Daytime, sunrise to sunset', 'ביום, מהנץ עד השקיעה'))}${opt('eve', v.tod, T('Evening, after sunset', 'בערב, אחרי השקיעה'))}${opt('late', v.tod, T('After midnight, before sunrise', 'אחרי חצות, לפני הנץ'))}</select></label><label>${T('What was it?', 'מה היה?')}<select name="kind" id="d-kind">${opt('flow', v.kind, T('A period', 'ראייה'))}${opt('stain', v.kind, T('Only a stain the rav ruled on', 'רק כתם שהרב פסק עליו'))}</select></label><p class="small">${T('If it began close to sunset or sunrise, ask your rav which side it counts on.', 'אם התחיל סמוך לשקיעה או לנץ, יש לשאול רב לאיזו עונה הוא שייך.')}</p>`, T('Save', 'שמירה'), f => {
      const d = { date: f.get('date'), tod: f.get('tod'), kind: f.get('kind') };
      if (!okDate(d.date) || C.num(d.date) > C.today()) return T('Choose a date up to today.', 'יש לבחור תאריך עד היום.');
      if (S.periods.some(q => q !== p && C.start(q).n === C.start(d).n)) return T('This day is already recorded.', 'היום הזה כבר רשום.');
      if (p?.hefsek && C.num(p.hefsek) < C.start(d).n) return T('That is after the hefsek tahara you recorded.', 'התאריך מאוחר מהפסק הטהרה שנרשם.');
      commit(() => p ? Object.assign(p, d) : S.periods.push({ id: uid(), ...d, hefsek: null, mikvah: null, bed: {} }), T('Saved', 'נשמר'));
    });
  },
  hefsek() {
    const p = latest(), e = C.earliestHefsek(p, S.set.wait), again = !!p.hefsek;
    ask(T('Hefsek tahara', 'הפסק טהרה'), `<p>${T('Done before sunset on this date. Clean day 1 begins that evening.', 'נעשה לפני השקיעה בתאריך זה. יום א׳ לנקיים מתחיל באותו ערב.')}</p>${dateIn(C.iso(C.today()))}${again ? `<p class="small">${T('A new date starts the seven days again and clears the bedikos marked so far.', 'תאריך חדש מתחיל את שבעת הנקיים מחדש ומוחק את הבדיקות שסומנו.')}</p>` : ''}<label class="ck"><input type="checkbox" name="early" id="d-early">${T('My rav approved a date earlier than my usual wait', 'הרב אישר תאריך מוקדם מההמתנה הרגילה')}</label>`, T('Save', 'שמירה'), f => {
      const d = f.get('date'), n = okDate(d) ? C.num(d) : 0;
      if (!n || n > C.today()) return T('Choose a date up to today.', 'יש לבחור תאריך עד היום.');
      if (n < C.start(p).n) return T('That is before the first day.', 'התאריך קודם ליום הראשון.');
      if (n < e && !f.get('early')) return T(`By your settings the earliest date is ${civL(e)}. Ask your rav, then tick the box if he approves.`, `לפי ההגדרות, התאריך המוקדם ביותר הוא ${civL(e)}. יש לשאול רב, ולסמן את התיבה אם אישר.`);
      if (d === p.hefsek) return;
      const q = S.qs.findLast?.(q => q.pid === p.id && q.slot === 'h' && q.date === d);
      commit(() => { p.hefsek = d; p.mikvah = null; p.bed = q ? { h: q.ans === 'good' ? 'good' : q.ans === 'bad' ? 'bad' : 'asked' } : {}; if (q) q.hef = d; }, T('Saved', 'נשמר'));
    });
  },
  mikvah() { const p = latest(), m = C.iso(C.mikvahEve(p.hefsek)); ask(T('Record mikvah', 'רישום טבילה'), `<p>${T('The evening of:', 'בערב של:')}</p>${dateIn(m)}`, T('Save', 'שמירה'), f => { const d = f.get('date'); if (!okDate(d) || d < m || C.num(d) > C.today()) return T(`Choose a date from ${civL(C.num(m))} up to today.`, `יש לבחור תאריך מ${civL(C.num(m))} עד היום.`); commit(() => { p.mikvah = d; }, T('Saved', 'נשמר')); }); },
  slot(k) {
    if (k !== 'h' && C.cleanDay(latest().hefsek, +k[0]) > C.today()) return toast(T('That day has not come yet.', 'היום הזה עוד לא הגיע.'));
    const b = (v, c, t) => `<button type="button" class="${c}" data-a="mark" data-x="${k}:${v}">${t}</button>`;
    dlg.innerHTML = `<div><h2 id="dlg-t">${slotName(k)}</h2>${b('ok', '', T('Done, no question', 'נעשתה, אין שאלה'))}<button type="button" class="gold" data-a="askSlot" data-x="${k}">${T('I have a question', 'יש לי שאלה')}</button>${b('good', 'alt', T('Rav said it is fine', 'הרב אמר שזה בסדר'))}${b('bad', 'alt', T('Rav said there is a problem', 'הרב אמר שיש בעיה'))}<div class="row">${latest().bed[k] ? `<button type="button" class="txt" data-a="mark" data-x="${k}:">${T('Clear', 'ניקוי')}</button>` : ''}<button type="button" class="txt" data-a="close">${T('Cancel', 'ביטול')}</button></div></div>`; dlg.showModal();
  },
  mark(x) { const [k, v] = x.split(':'), p = latest(); dlg.close(); commit(() => { if (v) p.bed[k] = v; else delete p.bed[k]; if (v === 'good' || v === 'bad') S.qs.forEach(q => { if (q.pid === p.id && q.hef === p.hefsek && q.slot === k && ['wait', 'see'].includes(q.ans)) q.ans = v; }); }, T('Saved', 'נשמר')); },
  askSlot(k) { dlg.close(); const h = latest().hefsek; draft = { ...fresh(), slot: k, date: k === 'h' ? h : C.iso(C.cleanDay(h, +k[0])) }; if (draft.date !== C.iso(C.today())) draft.time = ''; location.hash = 'ask'; },
  noPhoto() { URL.revokeObjectURL(photo.url); photo = null; draw(true); },
  async share() { try { await navigator.share({ text: message(), ...(photo ? { files: [photo.file] } : {}) }); } catch (e) { if (e.name !== 'AbortError') toast(T('Sharing did not open. Copy the message instead.', 'השיתוף לא נפתח. אפשר להעתיק את ההודעה.')); } },
  async copy() { try { await navigator.clipboard.writeText(message()); toast(T('Message copied', 'ההודעה הועתקה')); } catch { getSelection().selectAllChildren($('#msg')); toast(T('Text selected. Tap Copy.', 'הטקסט סומן. ללחוץ על העתקה.')); } },
  logQ() {
    if (!okDate(draft.date)) return toast(T('Choose a date first.', 'יש לבחור תאריך.'));
    const p = latest(), inBed = p?.hefsek && SLOTS.includes(draft.slot);
    commit(() => { S.qs.push({ id: uid(), pid: p?.id || '', hef: p?.hefsek || null, slot: draft.slot, date: draft.date, note: draft.note, ans: 'wait' }); if (inBed) p.bed[draft.slot] = 'asked'; if (photo) URL.revokeObjectURL(photo.url); photo = null; draft = fresh(); }, T('Added. Mark the answer when it comes.', 'נוסף. אפשר לסמן את התשובה כשתגיע.'));
  },
  delQ(x) { commit(() => { S.qs = S.qs.filter(q => q.id !== x); }, T('Deleted', 'נמחק')); },
  delP(x) { commit(() => { S.periods = S.periods.filter(p => p.id !== x); }, T('Deleted', 'נמחק')); },
  delX(x) { commit(() => S.set.extra.splice(+x, 1), T('Deleted', 'נמחק')); },
  extra() { ask(T('Date from your rav', 'תאריך שקבע הרב'), `${dateIn(C.iso(C.today()), '')}<label>${T('Night or day', 'לילה או יום')}<select name="tod" id="d-tod">${opt('eve', '', T('Night that begins on this date', 'הלילה שמתחיל בתאריך זה'))}${opt('day', '', T('Daytime of this date', 'היום של תאריך זה'))}</select></label>`, T('Save', 'שמירה'), f => { if (!okDate(f.get('date'))) return T('Choose a date.', 'יש לבחור תאריך.'); commit(() => S.set.extra.push({ date: f.get('date'), tod: f.get('tod') }), T('Saved', 'נשמר')); }); },
  day(x) { view.day = +x; draw(true); },
  month(x) { const d = new Date(view.month * 864e5); view.month = Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + +x, 1) / 864e5); draw(true); },
  ics,
  backup() { saveFile(`luach-${C.iso(C.today())}.json`, 'application/json', JSON.stringify(S)); },
  wipe() { ask(T('Erase everything?', 'למחוק הכול?'), `<p>${T('This deletes every date, question and setting from this phone. It cannot be undone.', 'פעולה זו מוחקת מהטלפון את כל התאריכים, השאלות וההגדרות. אי אפשר לבטל אותה.')}</p>`, T('Erase', 'מחיקה'), () => { demo = null; before = null; try { localStorage.removeItem(KEY); } catch {} const l = L; S = clean({ lang: l }); draft = fresh(); photo = null; location.hash = 'today'; draw(); }); },
  demo() {
    demo = S; const t = C.today(), s = t - 8;
    S = clean({ lang: L, set: { ...demo.set, checked: true }, periods: [{ id: 'a', date: C.iso(s - 28), tod: 'day', hefsek: C.iso(s - 24), mikvah: C.iso(s - 17) }, { id: 'b', date: C.iso(s), tod: 'day', hefsek: C.iso(s + 4), bed: { h: 'ok', '1m': 'ok', '1e': 'ok', '2m': 'ok', '2e': 'good', '3m': 'ok', '3e': 'ok', '4m': 'ok' } }] }); draw();
  },
  endDemo() { S = demo; S.lang = L; demo = null; before = null; draft = fresh(); write(); draw(); },
};

/* ---- Drawing ---- */
const TABS = [['today', ['Today', 'היום'], '<path d="M4 21V11a8 8 0 0 1 16 0v10zM4 16q4-2 8 0t8 0"/>'], ['calendar', ['Calendar', 'לוח'], '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 2.8V7M16 2.8V7"/>'],
  ['ask', ['Ask', 'שאלה'], '<path d="M4 5h16v11.500h-8L7 21v-4.500H4z"/><path d="M8 9.500h8M8 12.500h5"/>'], ['guide', ['Guide', 'מדריך'], '<path d="M12 6.500C9.500 4.500 6.500 4 3.500 4.500v14c3-.500 6 0 8.500 2 2.500-2 5.500-2.500 8.500-2v-14C17.500 4 14.500 4.500 12 6.500zM12 6.500v14"/>'],
  ['setup', ['Setup', 'הגדרות'], '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.200"/><circle cx="9" cy="17" r="2.200"/>']];
const view = { month: C.today(), day: C.today(), last: '' };
function draw(stay) {
  const tab = TABS.some(t => t[0] === location.hash.slice(1)) ? location.hash.slice(1) : 'today', v = $('#view'), top = v.scrollTop, t = C.today();
  const root = document.documentElement; root.lang = L; root.dir = L === 'he' ? 'rtl' : 'ltr';
  $('header h1').textContent = T('Luach Tahara', 'לוח טהרה');
  $('#now').innerHTML = `${hd(t)}<br>${civ(t)} · <button class="txt" data-a="lang" lang="${T('he', 'en')}" style="color:#fff;font-size:16px;min-height:44px;margin-block:-12px">${T('עברית', 'English')}</button>`;
  $('#tabs').innerHTML = TABS.map(([k, n, i]) => `<a href="#${k}" ${k === tab ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${i}</svg>${P(n)}</a>`).join('');
  v.innerHTML = screens[tab](); refreshMsg();
  v.scrollTop = stay || view.last === tab ? top : 0; view.last = tab;
}
addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b) act[b.dataset.a](b.dataset.x); });
addEventListener('input', e => { const k = e.target.dataset?.d; if (k) { draft[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; refreshMsg(); } });
addEventListener('change', e => {
  const el = e.target, d = el.dataset || {}, v = el.type === 'checkbox' ? el.checked : el.value;
  if (el.id === 'f-cam' || el.id === 'f-lib') { if (el.files[0]) setPhoto(el.files[0]); }
  else if (el.id === 'f-back') { const f = el.files[0]; f?.text().then(x => { const j = JSON.parse(x); if (!Array.isArray(j.periods) || !j.set) throw 0; commit(() => { demo = null; S = clean(j); L = S.lang; }, T('Backup restored', 'הגיבוי שוחזר')); }).catch(() => toast(T('This is not a Luach backup file.', 'זה אינו קובץ גיבוי של הלוח.'))); }
  else if (d.s) { S.set[d.s] = d.s === 'wait' ? +v : v; write(); }
  else if (d.r) { S.set.rav[d.r] = v; write(); }
  else if (d.q) { const q = S.qs.find(q => q.id === d.q); commit(() => { q.ans = v; const p = S.periods.find(p => p.id === q.pid); if (p && p.hefsek && p.hefsek === q.hef && SLOTS.includes(q.slot)) p.bed[q.slot] = v === 'good' || v === 'bad' ? v : 'asked'; }, T('Answer saved', 'התשובה נשמרה')); }
});
addEventListener('hashchange', () => draw());
let day0 = C.today(); // a phone app stays open overnight
document.addEventListener('visibilitychange', () => { if (!document.hidden && C.today() !== day0) { day0 = view.day = view.month = C.today(); if (!photo && !draft.note) draft = { ...fresh(), slot: draft.slot }; if (!dlg.open) draw(true); } });
window.claude?.hot?.snapshot?.(() => ({ draft }));
const boot = d => { if (d?.draft) draft = { ...fresh(), ...d.draft }; draw(); };
window.claude?.hot?.ready ? claude.hot.ready(boot) : boot();
if (!window.claude) { navigator.storage?.persist?.().catch(() => {}); if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {}); }
}
