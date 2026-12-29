/* Deva Medical Center – small site helpers: appointment forms, the doctors filter and live availability. */
(function () {
  'use strict';
  var PAGE_LOADED = Date.now();

  var style = document.createElement('style');
  style.textContent = '.deva-hp{position:absolute!important;left:-9999px!important;height:1px;overflow:hidden}' +
    '.deva-form-message{margin-bottom:15px;font-weight:600}.deva-form-message.ok{color:#2da658}.deva-form-message.err{color:#d63638}' +
    '.deva-appointment-form .title{margin-bottom:20px}.deva-form-card{background:#f5f8fb;padding:30px;border-radius:6px}' +
    '.related-news-carousel{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:24px}' +
    '.related-news-carousel .thumb img{width:100%;height:160px;object-fit:cover}' +
    '.deva-insurers img{max-height:70px;max-width:100%;object-fit:contain}.deva-insurer-name{font-weight:700}' +
    '.deva-tabs{display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap}' +
    '.deva-tabs button{border:1px solid #2da658;background:#fff;color:#2da658;border-radius:20px;padding:6px 16px;font-weight:600;cursor:pointer}' +
    '.deva-tabs button[aria-selected=true]{background:#2da658;color:#fff}' +
    '.deva-notices{list-style:none;padding:12px 16px;margin:0 0 14px;background:#fff8e5;border-left:4px solid #dba617;border-radius:4px}' +
    '.deva-notices li{margin:2px 0}' +
    '.deva-live td,.deva-live th{text-align:center;vertical-align:middle}.deva-live td:first-child,.deva-live th:first-child{text-align:left}' +
    '.deva-live .today{box-shadow:inset 0 3px 0 #2da658}' +
    '.deva-pill{display:inline-block;border-radius:12px;padding:1px 10px;font-size:13px;font-weight:600;white-space:nowrap}' +
    '.deva-pill.off{background:#fcf0f1;color:#a12a2a}.deva-pill.special{background:#fff4d6;color:#7a5600}' +
    '.deva-days{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;margin-bottom:12px}' +
    '.deva-day{border:1px solid #dfe5ec;border-radius:10px;padding:10px;background:#fff;font-size:14px;line-height:1.35;text-align:center}.deva-day .deva-chip{margin:4px auto 0}.deva-day .deva-off{display:block;margin-top:4px}' +
    '.deva-day strong{display:block;color:#065cb6}.deva-day.closed{background:#f6f7f8;color:#8a9099}.deva-day.today{border-color:#2da658;box-shadow:0 0 0 1px #2da658}' +
    '.deva-day small{display:block;margin-top:2px}' +
    '.deva-wa-ok{display:flex;gap:8px;align-items:center;font-weight:400;cursor:pointer}.deva-wa-ok input{width:18px;height:18px}' +
    '.deva-faq-item{border:1px solid #e3e9ef;border-radius:8px;margin-bottom:10px;background:#fff}' +
    '.deva-faq-item summary{cursor:pointer;padding:16px 18px;font-weight:700;font-size:18px;color:#1b2a38;list-style:none;display:flex;justify-content:space-between;gap:12px}' +
    '.deva-faq-item summary::-webkit-details-marker{display:none}.deva-faq-item summary::after{content:"+";color:#2da658;font-size:22px;line-height:1}' +
    '.deva-faq-item[open] summary::after{content:"\\2212"}.deva-faq-item p{padding:0 18px 16px;margin:0;font-size:17px;color:#4a5866}' +
    '.deva-sched{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;min-width:860px;background:#fff;border:1px solid #e3e9ef;border-radius:12px;overflow:hidden;font-size:14px}' +
    '.deva-sched th,.deva-sched td{padding:9px 4px;border-bottom:1px solid #eef2f5;vertical-align:middle;text-align:center}' +
    '.deva-sched tr:last-child td{border-bottom:0}' +
    '.deva-sched thead th{background:#2da658;color:#fff;font-weight:600;border-bottom:0}' +
    '.deva-sched thead th small{display:block;font-size:12px;font-weight:500;opacity:.85;text-transform:uppercase;letter-spacing:.04em}' +
    '.deva-sched thead th b{display:block;font-size:17px}' +
    '.deva-sched thead th.today{background:#1f8a45}' +
    '.deva-sched thead th.today small{opacity:1}' +
    '.deva-sched col.doc{width:210px}' +
    '.deva-sched th:first-child,.deva-sched td:first-child{text-align:left;position:sticky;left:0;z-index:1;background:#fff;padding-left:16px;box-shadow:1px 0 0 #eef2f5}' +
    '.deva-sched thead th:first-child{background:#2da658;z-index:2}' +
    '.deva-sched td:first-child strong{display:block;color:#1b2a38;font-size:15px;line-height:1.25;overflow-wrap:anywhere}' +
    '.deva-sched td:first-child span{display:block;color:#6b7785;font-size:13px;line-height:1.3;margin-top:2px}' +
    '.deva-sched tbody tr:hover td{background:#f7fbf8}' +
    '.deva-sched td.today{background:#f3fbf6}' +
    '.deva-chip{display:table;margin:3px auto;padding:3px 7px;border-radius:7px;background:#e9f7ef;color:#1d7a40;font-weight:600;font-size:12.5px;line-height:1.35;white-space:nowrap;letter-spacing:-.01em}' +
    '.deva-chip.special{background:#fff4d6;color:#7a5600}' +
    '.deva-chip.full{background:#fdecee;color:#b42335}' +
    '.deva-chip.leave{background:#f1f2f4;color:#6b7785}' +
    '.deva-chip.past{background:#f1f2f4;color:#9aa3ad;font-weight:500}' +
    '.deva-off{color:#b8c0c8}' +
    '.deva-legend{display:flex;flex-wrap:wrap;gap:14px;margin:10px 0 0;font-size:13px;color:#6b7785}' +
    '.deva-legend span{display:inline-flex;align-items:center;gap:6px}.deva-legend i{width:14px;height:14px;border-radius:4px;display:inline-block;box-shadow:inset 0 0 0 1px rgba(0,0,0,.08)}' +
    '@media (max-width:600px){.deva-sched{min-width:960px}.deva-sched col.doc{width:132px}.deva-sched th:first-child,.deva-sched td:first-child{padding-left:10px}.deva-sched td:first-child strong{font-size:13.5px}.deva-sched td:first-child span{font-size:12px}}' +
    '.deva-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch;border-radius:12px}' +
    '.deva-live-badge{display:inline-flex;align-items:center;gap:8px;font-size:14px;color:#4a5866;margin:0 0 10px}' +
    '.deva-live-badge i{width:9px;height:9px;border-radius:50%;background:#2da658;box-shadow:0 0 0 0 rgba(45,166,88,.6);animation:devaPulse 2s infinite}' +
    '@keyframes devaPulse{0%{box-shadow:0 0 0 0 rgba(45,166,88,.6)}70%{box-shadow:0 0 0 8px rgba(45,166,88,0)}100%{box-shadow:0 0 0 0 rgba(45,166,88,0)}}' +
    '.deva-pill.live{background:#e6f6ec;color:#1d7a40}' +
    '.deva-date-hint{font-size:14px;margin-top:6px}.deva-date-hint.ok{color:#2da658}.deva-date-hint.err{color:#d63638}';
  document.head.appendChild(style);

  // ------------------------------------------------------------ schedule helpers
  var KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

  function readData(el) {
    try { return JSON.parse(el.textContent); } catch (e) { return null; }
  }
  function todayIn(tz) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    } catch (e) {
      return new Date().toISOString().slice(0, 10);
    }
  }
  function utc(iso) { var p = iso.split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); }
  function addDays(iso, n) { var d = utc(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function dayKey(iso) { return KEYS[utc(iso).getUTCDay()]; }
  function label(iso, opts) { return utc(iso).toLocaleDateString('en-GB', Object.assign({ timeZone: 'UTC' }, opts)); }
  function time(hhmm) {
    var h = +hhmm.slice(0, 2), m = hhmm.slice(3);
    return (h % 12 || 12) + ':' + m + ' ' + (h >= 12 ? 'PM' : 'AM');
  }
  // "8:30–10 AM", "11:45 AM–12:30 PM", "9 AM–6 PM".
  function short(hhmm) { var h = +hhmm.slice(0, 2), m = hhmm.slice(3); return (h % 12 || 12) + (m === '00' ? '' : ':' + m); }
  function range12(s) {
    var a = +s.start.slice(0, 2) >= 12 ? 'PM' : 'AM', b = +s.end.slice(0, 2) >= 12 ? 'PM' : 'AM';
    return a === b ? short(s.start) + '–' + short(s.end) + ' ' + b : short(s.start) + ' ' + a + '–' + short(s.end) + ' ' + b;
  }
  function nowMinutes(tz) {
    try {
      var p = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
      var g = function (t) { return +(p.filter(function (x) { return x.type === t; })[0] || {}).value; };
      return g('hour') * 60 + g('minute');
    } catch (e) { var d = new Date(); return d.getHours() * 60 + d.getMinutes(); }
  }
  function mins(hhmm) { return +hhmm.slice(0, 2) * 60 + +hhmm.slice(3); }
  // The cell content for one doctor on one day, as chips.
  function chips(data, row, iso, today) {
    var a = on(data, row, iso);
    var frag = document.createDocumentFragment();
    if (a.ex && a.ex.kind === 'off') { frag.appendChild(el('span', 'deva-chip ' + (a.ex.live ? 'full' : 'leave'), a.ex.live ? 'Fully booked' : (a.ex.note || 'Not available'))); return frag; }
    if (!a.slots.length) { frag.appendChild(el('span', 'deva-off', '—')); return frag; }
    var slots = a.slots;
    if (iso === today) {
      var now = nowMinutes(data.timeZone);
      slots = slots.filter(function (s) { return mins(s.end) > now; });
      if (!slots.length) { frag.appendChild(el('span', 'deva-chip past', 'Done for today')); return frag; }
    }
    slots.forEach(function (s) { frag.appendChild(el('span', 'deva-chip' + (a.ex && !a.ex.live ? ' special' : ''), range12(s))); });
    if (a.ex && !a.ex.live && a.ex.note) frag.appendChild(el('small', 'deva-pill special', a.ex.note));
    return frag;
  }
  function slotsText(slots) {
    return slots.map(function (s) { return time(s.start) + ' – ' + time(s.end); }).join(', ');
  }
  function on(data, row, iso) {
    // Live change from the doctor's Google Calendar (fetched from /api/schedule/live).
    var lv = data.live && data.live[row.id] && data.live[row.id][iso];
    // Free time: hours less the appointments in the doctor's calendar.
    if (lv) return { slots: lv.off ? [] : lv.slots, ex: lv.off ? { kind: 'off', note: 'Fully booked', live: true } : null };
    var ex = null;
    (data.exceptions || []).forEach(function (e) {
      if (e.scheduleId === row.id && e.from <= iso && iso <= e.to && (!ex || e.kind === 'off')) ex = e;
    });
    if (ex) return { slots: ex.kind === 'off' ? [] : ex.slots, ex: ex };
    return { slots: (row.week && row.week[dayKey(iso)]) || [], ex: null };
  }
  function range(from, to) {
    return from === to ? label(from, { weekday: 'short', day: 'numeric', month: 'short' })
      : label(from, { day: 'numeric', month: 'short' }) + ' – ' + label(to, { day: 'numeric', month: 'short' });
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // Home page: tabs for "Next 7 days" and "Usual hours", and a notice list of leave.
  function renderAll(box, data) {
    var today = todayIn(data.timeZone);
    var days = [];
    for (var i = 0; i < 7; i++) days.push(addDays(today, i));
    var live = box.querySelector('.deva-schedule-live');
    var usual = box.querySelector('.deva-schedule-usual');
    live.textContent = '';
    liveBadge(live, data);

    // Only special hours are listed above the table; days off just show as unavailable in it.
    var soon = (data.exceptions || []).filter(function (e) { return e.kind !== 'off' && e.to >= today && e.from <= addDays(today, 13); });
    if (soon.length) {
      var list = el('ul', 'deva-notices');
      soon.forEach(function (e) {
        var row = data.rows.filter(function (r) { return r.id === e.scheduleId; })[0];
        if (!row) return;
        var li = el('li');
        li.appendChild(el('strong', '', row.doctor + ': '));
        li.appendChild(document.createTextNode(e.kind === 'off'
          ? 'not available ' + range(e.from, e.to) + (e.note ? ' (' + e.note + ')' : '')
          : 'special hours ' + range(e.from, e.to) + ', ' + slotsText(e.slots) + (e.note ? ' (' + e.note + ')' : '')));
        list.appendChild(li);
      });
      live.appendChild(list);
    }

    var wrap = el('div', 'deva-scroll');
    var table = el('table', 'deva-sched');
    var cols = el('colgroup');
    cols.appendChild(el('col', 'doc'));
    days.forEach(function () { cols.appendChild(el('col')); });
    table.appendChild(cols);
    var head = el('thead');
    var hr = el('tr');
    hr.appendChild(el('th', '', 'Doctor'));
    days.forEach(function (iso) {
      var th = el('th', iso === today ? 'today' : '');
      th.appendChild(el('small', '', iso === today ? 'Today' : label(iso, { weekday: 'short' })));
      th.appendChild(el('b', '', label(iso, { day: 'numeric', month: 'short' })));
      hr.appendChild(th);
    });
    head.appendChild(hr);
    table.appendChild(head);
    var body = el('tbody');
    data.rows.forEach(function (row) {
      var tr = el('tr');
      var name = el('td');
      name.appendChild(el('strong', '', row.doctor));
      if (row.speciality) name.appendChild(el('span', '', row.speciality));
      tr.appendChild(name);
      days.forEach(function (iso) { var td = el('td', iso === today ? 'today' : ''); td.appendChild(chips(data, row, iso, today)); tr.appendChild(td); });
      body.appendChild(tr);
    });
    table.appendChild(body);
    wrap.appendChild(table);
    live.appendChild(wrap);
    var legend = el('div', 'deva-legend');
    [['#e9f7ef', data.liveAt ? 'Free to book' : 'Working hours'], ['#fdecee', 'Fully booked'], ['#f1f2f4', 'Not available']].forEach(function (x) {
      if (x[1] === 'Fully booked' && !data.liveAt) return;
      var sp = el('span'); var i = el('i'); i.style.background = x[0]; sp.appendChild(i); sp.appendChild(document.createTextNode(x[1])); legend.appendChild(sp);
    });
    live.appendChild(legend);
    if (box.querySelector('.deva-tabs')) return;

    var tabs = el('div', 'deva-tabs');
    tabs.setAttribute('role', 'tablist');
    var bNext = el('button', '', 'Next 7 days');
    var bUsual = el('button', '', 'Usual weekly hours');
    [bNext, bUsual].forEach(function (b) { b.type = 'button'; b.setAttribute('role', 'tab'); tabs.appendChild(b); });
    function show(next) {
      bNext.setAttribute('aria-selected', String(next));
      bUsual.setAttribute('aria-selected', String(!next));
      live.hidden = !next;
      usual.hidden = next;
    }
    bNext.addEventListener('click', function () { show(true); });
    bUsual.addEventListener('click', function () { show(false); });
    box.insertBefore(tabs, live);
    show(true);
  }

  // Doctor page: the next 14 days as cards, above the usual hours.
  function renderDoctor(box, data) {
    var today = todayIn(data.timeZone);
    var live = box.querySelector('.deva-schedule-live');
    live.textContent = '';
    liveBadge(live, data);
    live.appendChild(el('p', '', 'Next 14 days'));
    var grid = el('div', 'deva-days');
    for (var i = 0; i < 14; i++) {
      var iso = addDays(today, i);
      var open = data.rows.some(function (row) { return on(data, row, iso).slots.length; });
      var card = el('div', 'deva-day' + (open ? '' : ' closed') + (iso === today ? ' today' : ''));
      card.appendChild(el('strong', '', (i === 0 ? 'Today, ' : '') + label(iso, { weekday: 'short', day: 'numeric', month: 'short' })));
      data.rows.forEach(function (row) { card.appendChild(chips(data, row, iso, today)); });
      grid.appendChild(card);
    }
    live.appendChild(grid);
    live.appendChild(el('p', '', 'Usual weekly hours'));
  }

  // "Live" line above the schedule once the doctors' Google Calendars have been read.
  function liveBadge(live, data) {
    if (!data.liveAt) return;
    var p = el('p', 'deva-live-badge');
    p.appendChild(el('i'));
    var at = new Date(data.liveAt).toLocaleTimeString('en-GB', { timeZone: data.timeZone, hour: 'numeric', minute: '2-digit', hour12: true });
    p.appendChild(document.createTextNode('Live free times from our doctors\' calendars · updated ' + at));
    live.appendChild(p);
  }

  function initSchedules() {
    var boxes = [];
    Array.prototype.forEach.call(document.querySelectorAll('.deva-schedule'), function (box) {
      var data = readData(box.querySelector('.deva-schedule-data'));
      if (!data || !data.rows || !data.rows.length) return;
      var draw = function () { if (box.getAttribute('data-mode') === 'doctor') renderDoctor(box, data); else renderAll(box, data); };
      draw();
      boxes.push({ data: data, draw: draw });
    });
    if (!boxes.length || !window.fetch) return;
    // Doctors' Google Calendar changes: fetched now and every two minutes while the page is open.
    function refresh() {
      if (document.hidden) return;
      fetch('/api/schedule/live', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (res) {
        if (!res || !res.live || !res.doctors) return;
        boxes.forEach(function (b) {
          var before = JSON.stringify(b.data.live || null) + b.data.liveAt;
          b.data.live = res.days || {};
          b.data.liveAt = res.updatedAt;
          if (JSON.stringify(b.data.live) + b.data.liveAt !== before) b.draw();
        });
      }).catch(function () {});
    }
    refresh();
    setInterval(refresh, 120000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
  }

  // ------------------------------------------------------------ booking forms
  function formData(form) {
    var node = form.querySelector('.deva-schedule-data');
    return node ? readData(node) : null;
  }

  // Returns { ok, text } for the chosen doctor and date, or null when there is nothing to check.
  function checkDate(form) {
    var data = formData(form);
    var doctor = form.elements.doctorId && form.elements.doctorId.value;
    var date = form.elements.preferredDate && form.elements.preferredDate.value;
    if (!data || !date) return null;
    var today = todayIn(data.timeZone);
    if (date < today) return { ok: false, text: 'Please choose today or a later date.' };
    if (!doctor) return null;
    var rows = data.rows.filter(function (r) { return String(r.doctorId) === String(doctor); });
    if (!rows.length) return null;
    var slots = [];
    var notes = [];
    rows.forEach(function (row) { var a = on(data, row, date); slots = slots.concat(a.slots); if (a.ex && a.ex.note) notes.push(a.ex.note); });
    if (slots.length) return { ok: true, text: 'Available ' + label(date, { weekday: 'long' }) + ': ' + slotsText(slots) + '.' };
    var next = null;
    for (var i = 1; i <= 60 && !next; i++) {
      var iso = addDays(date, i);
      if (rows.some(function (row) { return on(data, row, iso).slots.length; })) next = iso;
    }
    return { ok: false, text: 'Not available on ' + label(date, { weekday: 'long', day: 'numeric', month: 'long' }) + (notes.length ? ' (' + notes[0] + ')' : '') + '.' + (next ? ' Next available: ' + label(next, { weekday: 'long', day: 'numeric', month: 'long' }) + '.' : '') };
  }

  function updateHint(form) {
    var hint = form.querySelector('.deva-date-hint');
    if (!hint) return;
    var r = checkDate(form);
    hint.textContent = r ? r.text : '';
    hint.className = 'deva-date-hint' + (r ? (r.ok ? ' ok' : ' err') : '');
  }

  function message(form, text, ok) {
    var box = form.querySelector('.deva-form-message');
    if (!box) return;
    box.textContent = text;
    box.className = 'deva-form-message ' + (ok ? 'ok' : 'err');
  }

  function onSubmit(event) {
    var form = event.target;
    if (!form.classList || !form.classList.contains('deva-appointment-form')) return;
    event.preventDefault();
    var data = {};
    Array.prototype.forEach.call(form.elements, function (field) {
      if (field.name) data[field.name] = field.type === 'checkbox' ? field.checked : field.value.trim();
    });
    data.page = window.location.pathname;
    data.formMs = Date.now() - PAGE_LOADED; // bots send forms instantly
    if (!data.name || !data.phone) {
      message(form, 'Please enter your name and phone number.', false);
      return;
    }
    var check = checkDate(form);
    if (check && !check.ok) {
      message(form, check.text + ' Please pick another date.', false);
      return;
    }
    var button = form.querySelector('button[type=submit]');
    if (button) button.disabled = true;
    message(form, 'Sending…', true);
    fetch('/api/appointments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'deva-site' },
      body: JSON.stringify(data)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) { return { ok: res.ok, body: body }; });
    }).then(function (result) {
      if (result.ok) {
        form.reset();
        updateHint(form);
        message(form, 'Thank you! Your request was received. Our team will call you shortly to confirm.', true);
      } else {
        message(form, result.body.error || 'Sorry, we could not send your request. Please call us instead.', false);
      }
    }).catch(function () {
      message(form, 'Network problem. Please try again or call us.', false);
    }).then(function () {
      if (button) button.disabled = false;
    });
  }

  document.addEventListener('submit', onSubmit);
  document.addEventListener('change', function (event) {
    var t = event.target;
    if (t.classList && t.classList.contains('deva-nav-select') && t.value) {
      window.location.href = t.value;
      return;
    }
    if (t.form && t.form.classList.contains('deva-appointment-form') && (t.name === 'doctorId' || t.name === 'preferredDate')) updateHint(t.form);
  });

  function init() {
    initSchedules();
    Array.prototype.forEach.call(document.querySelectorAll('.deva-appointment-form'), function (form) {
      var data = formData(form);
      if (data && form.elements.preferredDate) form.elements.preferredDate.min = todayIn(data.timeZone);
      updateHint(form);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

/* Analytics: count phone, WhatsApp and email taps (no personal data is sent). */
(function () {
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a || !window.gtag) return;
    var h = a.getAttribute('href') || '';
    var kind = /^tel:/i.test(h) ? 'phone' : /wa\.me|whatsapp/i.test(h) ? 'whatsapp' : /^mailto:/i.test(h) ? 'email' : /g\.page\/r\/.+\/review/.test(h) ? 'review_link' : '';
    if (!kind) return;
    try { window.gtag('event', kind === 'review_link' ? 'review_click' : 'contact', { method: kind }); } catch (err) {}
  }, true);
})();

/* Holiday logo: show it only between its dates (Kigali time), whenever the page was built. */
(function () {
  var today = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
  var imgs = document.querySelectorAll('img[data-season-logo]');
  for (var i = 0; i < imgs.length; i++) {
    var im = imgs[i], on = today >= im.getAttribute('data-season-from') && today <= im.getAttribute('data-season-until');
    var want = on ? im.getAttribute('data-season-logo') : im.getAttribute('data-logo');
    if (want && im.getAttribute('src') !== want) im.setAttribute('src', want);
  }
})();

/* Announcement bar: slides through the messages that are on today (Kigali time). Pauses on hover and focus,
   has a pause button, and stays still for visitors who ask for reduced motion. Closing it hides it for the visit. */
(function () {
  var bar = document.querySelector('.deva-announce');
  if (!bar) return;
  var today = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
  var all = Array.prototype.slice.call(bar.querySelectorAll('.deva-announce-item'));
  var items = all.filter(function (it) {
    var from = it.getAttribute('data-from'), until = it.getAttribute('data-until');
    var on = (!from || from <= today) && (!until || until >= today);
    if (!on) it.parentNode.removeChild(it);
    return on;
  });
  var key = 'deva-announce-closed:' + items.map(function (it) { return it.textContent; }).join('|').length + ':' + items.length;
  var closed = false;
  try { closed = window.sessionStorage.getItem(key) === '1'; } catch (e) {}
  if (!items.length || closed) { bar.hidden = true; return; }
  bar.hidden = false;
  if (items.length === 1) bar.classList.add('single');
  var i = Math.max(0, items.findIndex ? items.findIndex(function (it) { return it.hasAttribute('data-active'); }) : 0);
  items.forEach(function (it, n) { if (n === i) it.setAttribute('data-active', ''); else it.removeAttribute('data-active'); it.setAttribute('aria-hidden', n === i ? 'false' : 'true'); });
  bar.setAttribute('data-kind', items[i].getAttribute('data-kind'));

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  var seconds = Number(bar.getAttribute('data-interval')) || 6;
  var paused = false, hovering = false, timer = null;
  var pauseBtn = bar.querySelector('[data-a="pause"]');
  var track = bar.querySelector('.deva-announce-track');

  function show(n) {
    var old = items[i];
    i = (n + items.length) % items.length;
    var next = items[i];
    if (old === next) return;
    old.classList.add('leaving'); old.removeAttribute('data-active'); old.setAttribute('aria-hidden', 'true');
    setTimeout(function () { old.classList.remove('leaving'); }, 520);
    next.setAttribute('data-active', ''); next.setAttribute('aria-hidden', 'false');
    bar.setAttribute('data-kind', next.getAttribute('data-kind'));
  }
  function moving() { return items.length > 1 && !paused && !hovering && !(reduce && reduce.matches); }
  function schedule() {
    clearInterval(timer); timer = null;
    // A message that changes by itself is not read out; one the visitor moves to with the arrows is.
    track.setAttribute('aria-live', moving() ? 'off' : 'polite');
    if (moving()) timer = setInterval(function () { show(i + 1); }, seconds * 1000);
  }
  function setPaused(p) {
    paused = p;
    if (pauseBtn) {
      pauseBtn.setAttribute('aria-label', p ? 'Play messages' : 'Pause messages');
      pauseBtn.innerHTML = p ? '<i class="fas fa-play" aria-hidden="true"></i>' : '<i class="fas fa-pause" aria-hidden="true"></i>';
    }
    schedule();
  }
  bar.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button[data-a]') : null;
    if (!b) return;
    var a = b.getAttribute('data-a');
    if (a === 'prev') show(i - 1);
    else if (a === 'next') show(i + 1);
    else if (a === 'pause') setPaused(!paused);
    else if (a === 'close') {
      bar.hidden = true; clearInterval(timer);
      try { window.sessionStorage.setItem(key, '1'); } catch (err) {}
    }
    if (a === 'prev' || a === 'next') schedule();
  });
  bar.addEventListener('mouseenter', function () { hovering = true; schedule(); });
  bar.addEventListener('mouseleave', function () { hovering = false; schedule(); });
  bar.addEventListener('focusin', function () { hovering = true; schedule(); });
  bar.addEventListener('focusout', function (e) { if (!bar.contains(e.relatedTarget)) { hovering = false; schedule(); } });
  if (reduce && reduce.addEventListener) reduce.addEventListener('change', schedule);
  bar.addEventListener('click', function (e) {
    var link = e.target.closest ? e.target.closest('.deva-announce-link') : null;
    if (link) { try { window.gtag('event', 'select_promotion', { promotion_name: (link.parentNode.textContent || '').trim().slice(0, 100) }); } catch (err) {} }
  });
  schedule();
})();
