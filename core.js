// Pure calendar logic: dates, repeats, .ics, quick-add. No DOM. Tested by test.mjs.
// Days are integers (days since 1970-01-01) so daylight saving can never shift one.
const DAY = 864e5, MON = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'], WDS = ['SU','MO','TU','WE','TH','FR','SA'];
const pad = n => String(n).padStart(2, '0'), mod = (a, b) => ((a % b) + b) % b;
const ymd = (y, m, d) => Date.UTC(y, m, d) / DAY;
const d2n = s => { const [y, m, d] = s.split('-').map(Number); return ymd(y, m - 1, d); };
const parts = n => { const t = new Date(n * DAY); return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() }; };
const n2d = n => { const p = parts(n); return `${p.y}-${pad(p.m + 1)}-${pad(p.d)}`; };
const wd = n => mod(n + 4, 7);
const localN = (t = new Date()) => ymd(t.getFullYear(), t.getMonth(), t.getDate());
const validDate = s => typeof s === 'string' && /^[12]\d{3}-(0\d|1[0-2])-[0-3]\d$/.test(s) && n2d(d2n(s)) === s;
const at = (n, min) => { const p = parts(n); return new Date(p.y, p.m, p.d, 0, min).getTime(); };
const t2m = s => { const m = /^(\d{1,2}):(\d\d)/.exec(s || ''); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
const m2t = m => `${pad(Math.floor(mod(m, 1440) / 60))}:${pad(mod(m, 60))}`;

// Any stored or imported object -> a well-formed event, or null.
function clean(e) {
  if (!e || !validDate(e.date)) return null;
  const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
  const int = (v, a, b, d) => v !== null && v !== '' && Number.isFinite(+v) ? Math.min(b, Math.max(a, Math.round(+v))) : d;
  const dates = v => Array.isArray(v) ? [...new Set(v.filter(validDate))].sort() : [];
  const r = e.repeat, allDay = !!e.allDay;
  return {
    title: str(e.title, 300), cal: str(e.cal, 60), date: e.date, allDay, days: int(e.days, 1, 400, 1),
    start: allDay ? 0 : int(e.start, 0, 1439, 540), dur: int(e.dur, 5, 43200, 60),
    loc: str(e.loc, 300), url: str(e.url, 1000), notes: str(e.notes, 8000),
    remind: Array.isArray(e.remind) ? [...new Set(e.remind.filter(Number.isFinite))].slice(0, 9) : [],
    repeat: r && ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(r.freq) ? {
      freq: r.freq, interval: int(r.interval, 1, 99, 1), nth: !!r.nth, until: validDate(r.until) ? r.until : '',
      days: Array.isArray(r.days) ? [...new Set(r.days.filter(d => Number.isInteger(d) && d >= 0 && d < 7))].sort() : []
    } : null,
    skip: dates(e.skip), done: dates(e.done), task: !!e.task
  };
}
const isBar = e => e.allDay || e.dur >= 1440;
const spanOf = e => e.allDay ? e.days - 1 : Math.floor((e.start + e.dur - 1) / 1440);
const nthDay = (y, m, w, k) => { // k-th weekday w of a month; k = 5 means the last
  const first = ymd(y, m, 1), x = first + mod(w - wd(first), 7) + (k - 1) * 7;
  return x > ymd(y, m + 1, 0) ? x - 7 : x;
};
// Start days of every occurrence that touches [a, b].
function occs(e, a, b) {
  const s = d2n(e.date), r = e.repeat; a -= spanOf(e);
  if (!r) return s >= a && s <= b ? [s] : [];
  const out = [], end = Math.min(b, r.until ? d2n(r.until) : Infinity), iv = r.interval, skip = new Set(e.skip);
  const put = x => { if (x >= s && x >= a && x <= end && !skip.has(n2d(x))) out.push(x); };
  if (r.freq === 'DAILY') for (let x = s + Math.max(0, Math.ceil((a - s) / iv)) * iv; x <= end; x += iv) put(x);
  if (r.freq === 'WEEKLY') {
    const days = r.days.length ? r.days : [wd(s)], w0 = s - wd(s);
    for (let w = w0 + Math.max(0, Math.floor((a - w0) / 7 / iv)) * 7 * iv; w <= end; w += 7 * iv) for (const d of days) put(w + d);
  }
  if (r.freq === 'MONTHLY' || r.freq === 'YEARLY') {
    const p = parts(s), step = r.freq === 'YEARLY' ? 12 * iv : iv, q = parts(Math.max(a, s));
    for (let k = Math.max(0, Math.floor(((q.y - p.y) * 12 + q.m - p.m) / step) - 1); ; k++) {
      const m = p.m + k * step; if (ymd(p.y, m, 1) > end) break;
      if (r.nth && r.freq === 'MONTHLY') put(nthDay(p.y, m, wd(s), Math.ceil(p.d / 7)));
      else { const x = ymd(p.y, m, p.d); if (parts(x).d === p.d) put(x); } // no 31st or 29 Feb: skipped
    }
  }
  return out;
}
// Move the start date onto the first real occurrence. null = the rule never happens.
function settle(e) {
  if (!e.repeat) return e;
  const s = d2n(e.date), f = occs({ ...e, skip: [], allDay: true, days: 1 }, s, s + 366 * 8)[0];
  return f === undefined ? null : { ...e, date: n2d(f) };
}
const firstOcc = (e, n) => occs({ ...e, skip: [], allDay: true, days: 1 }, d2n(e.date), n)[0];
// Edit one occurrence (on day occN) of `orig` into `next`. Returns [[id, event|null], ...].
function editOcc(id, orig, occN, next, scope, newId) {
  if (!orig.repeat) return [[id, settle(next)]];
  const delta = d2n(next.date) - occN, move = l => l.map(d => n2d(d2n(d) + delta)), day = n2d(occN);
  const r = next.repeat && { ...next.repeat };
  if (r && delta) {
    if (r.freq === 'WEEKLY' && String(r.days) === String(orig.repeat.days)) r.days = r.days.map(d => mod(d + delta, 7)).sort();
    if (r.until && r.until === orig.repeat.until) r.until = n2d(d2n(r.until) + delta);
  }
  if (scope === 'one') return [[id, { ...orig, skip: [...orig.skip, day].sort() }], [newId, { ...next, repeat: null, skip: [], done: next.done.includes(day) ? [next.date] : [] }]];
  if (scope === 'next' && firstOcc(orig, occN) < occN) return [
    [id, { ...orig, repeat: { ...orig.repeat, until: n2d(occN - 1) } }],
    [newId, settle({ ...next, repeat: r, skip: move(orig.skip.filter(d => d >= day)), done: move(next.done.filter(d => d >= day)) })]];
  return [[id, settle({ ...next, date: r ? n2d(d2n(orig.date) + delta) : next.date, repeat: r, skip: move(orig.skip), done: move(next.done) })]];
}
function deleteOcc(id, orig, occN, scope) {
  if (!orig.repeat || scope === 'all') return [[id, null]];
  if (scope === 'one') return [[id, { ...orig, skip: [...orig.skip, n2d(occN)].sort() }]];
  return firstOcc(orig, occN) < occN ? [[id, { ...orig, repeat: { ...orig.repeat, until: n2d(occN - 1) } }]] : [[id, null]];
}

/* ---------- .ics ---------- */
const icsEsc = s => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
const icsUn = s => s.replace(/\\([\\,;nN])/g, (_, c) => /n/i.test(c) ? '\n' : c);
const fold = l => { const enc = new TextEncoder(); let o = '', len = 0; for (const c of l) { const b = enc.encode(c).length; if (len + b > 73) { o += '\r\n '; len = 1; } o += c; len += b; } return o; };
function toICS(list) {
  const D = n => n2d(n).replace(/-/g, ''), T = (n, m) => D(n + Math.floor(m / 1440)) + 'T' + m2t(m).replace(':', '') + '00';
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, ''), L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Daybook calendar//EN'];
  for (const [id, e] of list) {
    const s = d2n(e.date), r = e.repeat;
    L.push('BEGIN:VEVENT', `UID:${id}@daybook`, `DTSTAMP:${stamp}`, `SUMMARY:${icsEsc(e.title)}`);
    if (e.allDay) L.push(`DTSTART;VALUE=DATE:${D(s)}`, `DTEND;VALUE=DATE:${D(s + e.days)}`);
    else L.push(`DTSTART:${T(s, e.start)}`, `DTEND:${T(s, e.start + e.dur)}`);
    if (r) {
      let x = `RRULE:FREQ=${r.freq};INTERVAL=${r.interval}`; const k = Math.ceil(parts(s).d / 7);
      if (r.freq === 'WEEKLY') x += ';WKST=SU;BYDAY=' + (r.days.length ? r.days : [wd(s)]).map(d => WDS[d]).join();
      if (r.freq === 'MONTHLY' && r.nth) x += `;BYDAY=${k > 4 ? -1 : k}${WDS[wd(s)]}`;
      if (r.until) x += ';UNTIL=' + D(d2n(r.until)) + (e.allDay ? '' : 'T235959');
      L.push(x);
    }
    for (const d of e.skip) L.push(e.allDay ? `EXDATE;VALUE=DATE:${D(d2n(d))}` : `EXDATE:${T(d2n(d), e.start)}`);
    if (e.loc) L.push('LOCATION:' + icsEsc(e.loc));
    if (e.url) L.push('URL:' + e.url.replace(/\s/g, ''));
    if (e.notes) L.push('DESCRIPTION:' + icsEsc(e.notes));
    for (const m of e.remind) L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEsc(e.title || 'Reminder'), `TRIGGER:${e.allDay ? (540 - m >= 0 ? `PT${540 - m}M` : `-PT${m - 540}M`) : `-PT${m}M`}`, 'END:VALARM');
    L.push('END:VEVENT');
  }
  return [...L, 'END:VCALENDAR', ''].map(fold).join('\r\n');
}
// "20260901T130000" in some zone -> {n, min} in this computer's zone.
function icsTime(v, tz) {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?/.exec(v || ''); if (!m) return null;
  const n = ymd(+m[1], m[2] - 1, +m[3]); if (!m[4]) return { n, date: true };
  const wall = { n, min: m[4] * 60 + +m[5] }; let utc = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]);
  if (!m[7]) {
    if (!tz) return wall;
    try {
      const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
      const off = t => { const p = Object.fromEntries(f.formatToParts(t).map(x => [x.type, +x.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - t; };
      const w = utc; utc = w - off(w); utc = w - off(utc);
    } catch { return wall; } // unknown zone name: keep the wall-clock time
  }
  const t = new Date(utc); return { n: localN(t), min: t.getHours() * 60 + t.getMinutes() };
}
const icsDur = s => { const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/.exec(s || ''); return m ? (m[1] === '-' ? -1 : 1) * ((+m[2] || 0) * 10080 + (+m[3] || 0) * 1440 + (+m[4] || 0) * 60 + (+m[5] || 0)) : null; };
function fromICS(text) {
  const byUid = new Map(), moved = [], out = []; let e = null, sub = 0;
  for (const line of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    const m = /^([\w-]+)((?:;[\w-]+=(?:"[^"]*"|[^:;]*))*):(.*)$/.exec(line); if (!m) continue;
    const k = m[1].toUpperCase(), v = m[3], tz = /;TZID="?([^":;]+)/i.exec(m[2])?.[1];
    if (k === 'BEGIN') { if (v === 'VEVENT') { e = { ex: [], remind: [] }; sub = 0; } else if (e) sub++; continue; }
    if (k === 'END') {
      if (v !== 'VEVENT') { if (e && sub) sub--; continue; }
      const x = e; e = null; if (!x) continue;
      if (x.rid && x.uid) moved.push(x);
      if (!x.s || x.cancel) continue;
      const allDay = !!x.s.date, len = x.e ? (x.e.n - x.s.n) * 1440 + (x.e.min || 0) - (x.s.min || 0) : x.dur ?? (allDay ? 1440 : 60);
      const ev = { title: x.title || 'Untitled', date: n2d(x.s.n), allDay, days: Math.max(1, Math.round(len / 1440)), start: x.s.min || 0, dur: Math.max(5, len), loc: x.loc, url: x.url, notes: x.notes, skip: x.ex.map(n2d), remind: x.remind.map(r => allDay ? 540 + r : r).filter(r => r >= 0) };
      if (x.rule && !x.rid) {
        const R = Object.fromEntries(x.rule.split(';').map(p => p.split('='))), by = (R.BYDAY || '').split(',').filter(Boolean), u = R.UNTIL && icsTime(R.UNTIL);
        ev.repeat = { freq: R.FREQ, interval: +R.INTERVAL || 1, nth: R.FREQ === 'MONTHLY' && by.length > 0, until: u ? n2d(u.n) : '', days: R.FREQ === 'WEEKLY' ? by.map(d => WDS.indexOf(d.slice(-2))) : [] };
        const c = clean(ev); if (+R.COUNT && c?.repeat) ev.repeat.until = n2d(occs({ ...c, skip: [], allDay: true, days: 1 }, x.s.n, x.s.n + 36600)[R.COUNT - 1] ?? x.s.n);
      }
      const c = clean(ev); if (!c) continue;
      if (!x.rid && x.uid) byUid.set(x.uid, c);
      out.push(c); continue;
    }
    if (!e) continue;
    if (sub) { if (k === 'TRIGGER') { const d = icsDur(v); if (d !== null) e.remind.push(-d); } continue; }
    if (k === 'DTSTART') e.s = icsTime(v, tz); else if (k === 'DTEND') e.e = icsTime(v, tz); else if (k === 'DURATION') e.dur = icsDur(v);
    else if (k === 'SUMMARY') e.title = icsUn(v); else if (k === 'LOCATION') e.loc = icsUn(v); else if (k === 'DESCRIPTION') e.notes = icsUn(v);
    else if (k === 'URL') e.url = v; else if (k === 'UID') e.uid = v; else if (k === 'RRULE') e.rule = v; else if (k === 'STATUS') e.cancel = v === 'CANCELLED';
    else if (k === 'EXDATE') e.ex.push(...v.split(',').map(d => icsTime(d, tz)?.n).filter(Number.isFinite)); else if (k === 'RECURRENCE-ID') e.rid = icsTime(v, tz);
  }
  for (const x of moved) { const p = byUid.get(x.uid); if (p) p.skip = [...new Set([...p.skip, n2d(x.rid.n)])].sort(); }
  return out;
}

/* ---------- quick add: "Bio lab every tue thu 3-4:15pm @ Rm 204" ---------- */
function parseQuick(text, today, nowMin = 0) {
  const W = '(?:sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?)s?\\b', M = `(?:${MON.join('|')})[a-z]*\\.?`;
  const DATE = `(?:${M}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|(?:next\\s+)?${W}|today|tonight|tomorrow|tmrw)`;
  const T = '(\\d{1,2})(?::(\\d\\d))?(?:\\s*([ap])\\.?m\\b\\.?)?', wn = s => ['su', 'mo', 'tu', 'we', 'th', 'fr', 'sa'].indexOf(s.slice(0, 2).toLowerCase());
  let s = ` ${text.replace(/\u0001/g, '')} `;
  const e = { title: '', allDay: true, days: 1, start: 0, dur: 60, loc: '', url: '', notes: '', remind: null, repeat: null, skip: [], done: [], task: false };
  // Offer each match to f until it accepts one, then cut that text out (\u0001 marks the gap).
  const take = (re, f) => { let hit = false; s = s.replace(new RegExp(re, 'gi'), (...m) => { if (hit || f(m) === false) return m[0]; hit = true; return '\u0001'; }); return hit; };
  const soon = (y, m, d, fixed) => { const x = ymd(y, m, d); return !fixed && x < today - 60 ? ymd(y + 1, m, d) : x; };
  const day = str => {
    const q = str.toLowerCase().trim(), y = parts(today).y; let m;
    if (/^to(day|night)$/.test(q)) return today; if (/^(tomorrow|tmrw)$/.test(q)) return today + 1;
    if ((m = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/.exec(q)) && MON.includes(m[1])) return m[2] > 31 ? null : soon(+m[3] || y, MON.indexOf(m[1]), +m[2], m[3]);
    if ((m = /^(\d+)\/(\d+)(?:\/(\d+))?$/.exec(q))) return m[1] > 12 || m[2] > 31 || +m[1] === 0 ? null : soon(m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : y, m[1] - 1, +m[2], m[3]);
    const nx = /^next\s+/.test(q), w = wn(q.replace(/^next\s+/, '')); if (w < 0) return null;
    const x = today + (mod(w - wd(today), 7) || (nx ? 7 : 0)); return nx && x < today - wd(today) + 7 ? x + 7 : x;
  };
  // No am/pm given: 1-7 means the afternoon.
  const mins = (h, m, ap) => { h = +h; m = +m || 0; if (h > 23 || m > 59) return null; ap = (ap || '').toLowerCase(); if (ap === 'p' && h < 12) h += 12; if (ap === 'a' && h === 12) h = 0; if (!ap && h > 0 && h < 8) h += 12; return h * 60 + m; };
  let n = null, start = null, until = '';
  take('https?://[^\\s\u0001]+', m => { e.url = m[0]; });
  take('\\b(?:due|todo:?|to-do:?|task:)(?:\\s+(?:on|by))?(?=\\s)', () => { e.task = true; });
  take(`\\b(?:until|till|thru|through)\\s+(${DATE})`, m => { const x = day(m[1]); if (x === null) return false; until = n2d(x); });
  take(`\\b(?:every|each)\\s+(other\\s+)?(day\\b|weekday\\b|week\\b|month\\b|year\\b|(?:${W}(?:\\s*(?:,|&|/|and\\b)\\s*|\\s+)?)+)`, m => {
    const k = m[2].toLowerCase().trim(), f = { day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY', year: 'YEARLY' }[k];
    e.repeat = { freq: f || 'WEEKLY', interval: m[1] ? 2 : 1, nth: false, until, days: f ? [] : k === 'weekday' ? [1, 2, 3, 4, 5] : [...new Set(k.split(/[^a-z]+/).map(wn).filter(d => d >= 0))].sort() };
  });
  take('\\b(?:from\\s+|at\\s+)?' + T + '\\s*(?:-|–|—|to)\\s*' + T + '(?![\\w/:])', m => {
    if (!m[3] && !m[6] && !m[2] && !m[5]) return false;
    let a = mins(m[1], m[2], m[3] || m[6]), b = mins(m[4], m[5], m[6] || m[3]); if (a === null || b === null) return false;
    if (!m[3] && m[6] && a >= b) a = mod(a - 720, 1440); if (m[3] && !m[6] && b <= a) b += 720;
    start = a; e.dur = mod(b - a, 1440) || 1440;
  }) || take('(?:\\bat\\s+|@\\s*|\\b)' + T + '(?![\\w/:]|\\s*[-–]\\s*\\d)', m => {
    if (!m[3] && !m[2] && !/^at\s/i.test(m[0])) return false; const a = mins(m[1], m[2], m[3]); if (a === null) return false; start = a;
  }) || take('\\b(?:at\\s+)?(noon|midnight)\\b', m => { start = m[1].toLowerCase() === 'noon' ? 720 : 0; });
  take('\\bfor\\s+(\\d+(?:\\.\\d+)?)\\s*(h|m)(?:(?:ou)?rs?|in(?:ute)?s?)?\\b', m => { e.dur = Math.min(1440, Math.max(5, Math.round(m[1] * (m[2].toLowerCase() === 'h' ? 60 : 1)))); });
  take('\\bin\\s+(\\d{1,3})\\s+(day|week)s?\\b', m => { n = today + m[1] * (m[2].toLowerCase() === 'week' ? 7 : 1); }) || take(`\\b(?:on\\s+|by\\s+)?(${DATE})(?=[\\s,\u0001]|$)`, m => { const x = day(m[1]); if (x === null) return false; n = x; if (/tonight/i.test(m[1]) && start === null) start = 1140; });
  take('@\\s*([^@\u0001]*[^@\u0001\\s])', m => { e.loc = m[1].trim(); });
  if (start !== null) { e.allDay = false; e.start = start; }
  if (n === null) n = !e.repeat && start !== null && start < nowMin ? today + 1 : today;
  e.date = n2d(n); e.title = s.replace(/[\u0001@]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s,–-]+|(?:[\s,–-]|\s(?:on|at|from|by))+$/gi, '').trim();
  return settle(e) || { ...e, repeat: null };
}
