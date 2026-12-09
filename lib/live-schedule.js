'use strict';
// Live doctor hours: a day's working hours minus the busy times on the doctor's own Google Calendar.
// Website bookings also show as busy there (the doctor is invited), so those are not counted:
// a booked patient does not make the doctor "unavailable" on the public schedule.

const { clinicOffset } = require('./google-calendar');

const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const toHHMM = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// Parts of [start, end) ranges left after removing the cut ranges.
function subtract(ranges, cuts) {
  let out = ranges.map((r) => [r[0], r[1]]);
  for (const [cs, ce] of cuts) {
    const next = [];
    for (const [s, e] of out) {
      if (ce <= s || cs >= e) { next.push([s, e]); continue; }
      if (cs > s) next.push([s, cs]);
      if (ce < e) next.push([ce, e]);
    }
    out = next;
  }
  return out;
}

// slots: [{start:"09:00", end:"18:00"}] for that date; busy: [[startMs, endMs]];
// booked: ["10:00", …] website bookings for that doctor on that date.
// Returns null when Google changes nothing, otherwise { slots, off }.
function liveDay({ iso, slots, busy, booked = [], slotMinutes = 30, minMinutes = 15 }) {
  if (!slots || !slots.length || !busy || !busy.length) return null;
  const midnight = Date.parse(`${iso}T00:00:00${clinicOffset(iso)}`);
  const dayBusy = busy
    .map(([s, e]) => [Math.max(0, Math.floor((s - midnight) / 60000)), Math.min(24 * 60, Math.ceil((e - midnight) / 60000))])
    .filter(([s, e]) => e > s);
  // Busy blocks that are only website bookings (back-to-back ones merged, as Google merges them) are
  // left out; anything longer the doctor blocked themselves still counts in full.
  const bookings = booked.map((t) => [toMin(t), toMin(t) + slotMinutes]).sort((x, y) => x[0] - y[0])
    .reduce((acc, r) => { const last = acc[acc.length - 1]; if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else acc.push(r); return acc; }, []);
  const cuts = dayBusy.filter(([s, e]) => !bookings.some(([bs, be]) => bs <= s && e <= be));
  if (!cuts.length) return null;
  const working = slots.map((s) => [toMin(s.start), toMin(s.end)]);
  const left = subtract(working, cuts).filter(([s, e]) => e - s >= minMinutes);
  const same = left.length === working.length && left.every(([s, e], i) => s === working[i][0] && e === working[i][1]);
  if (same) return null;
  return { slots: left.map(([s, e]) => ({ start: toHHMM(s), end: toHHMM(e) })), off: left.length === 0 };
}

module.exports = { liveDay, subtract };
