/* Deva Medical Center – small site helpers: appointment forms, the doctors filter and live availability. */
(function () {
  'use strict';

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
    '.deva-days{display:grid;grid-template-columns:repeat(auto-fill,minmax(118px,1fr));gap:8px;margin-bottom:12px}' +
    '.deva-day{border:1px solid #dfe5ec;border-radius:6px;padding:8px 10px;background:#fff;font-size:14px;line-height:1.35}' +
    '.deva-day strong{display:block;color:#065cb6}.deva-day.closed{background:#f6f7f8;color:#8a9099}.deva-day.today{border-color:#2da658;box-shadow:0 0 0 1px #2da658}' +
    '.deva-day small{display:block;margin-top:2px}' +
    '.deva-wa-ok{display:flex;gap:8px;align-items:center;font-weight:400;cursor:pointer}.deva-wa-ok input{width:18px;height:18px}' +
    '.deva-faq-item{border:1px solid #e3e9ef;border-radius:8px;margin-bottom:10px;background:#fff}' +
    '.deva-faq-item summary{cursor:pointer;padding:16px 18px;font-weight:700;font-size:18px;color:#1b2a38;list-style:none;display:flex;justify-content:space-between;gap:12px}' +
    '.deva-faq-item summary::-webkit-details-marker{display:none}.deva-faq-item summary::after{content:"+";color:#2da658;font-size:22px;line-height:1}' +
    '.deva-faq-item[open] summary::after{content:"\\2212"}.deva-faq-item p{padding:0 18px 16px;margin:0;font-size:17px;color:#4a5866}' +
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
  function cell(data, row, iso) {
    var a = on(data, row, iso);
    var td = el('td');
    if (a.ex && a.ex.kind === 'off') td.appendChild(el('span', 'deva-pill off', a.ex.note || 'Not available'));
    else if (a.ex) { td.appendChild(document.createTextNode(slotsText(a.slots) + ' ')); td.appendChild(el('span', 'deva-pill ' + (a.ex.live ? 'live' : 'special'), a.ex.note || 'Special hours')); }
    else td.textContent = a.slots.length ? slotsText(a.slots) : '-';
    return td;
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

    var wrap = el('div', 'table-responsive');
    var table = el('table', 'table table-striped text-nowrap table-bordered align-middle deva-live');
    var head = el('thead', 'table-dark');
    var hr = el('tr');
    hr.appendChild(el('th', '', 'Doctor'));
    days.forEach(function (iso) {
      var th = el('th', iso === today ? 'today' : '', iso === today ? 'Today' : label(iso, { weekday: 'short' }));
      th.appendChild(el('div', '', label(iso, { day: 'numeric', month: 'short' })));
      hr.appendChild(th);
    });
    head.appendChild(hr);
    table.appendChild(head);
    var body = el('tbody');
    data.rows.forEach(function (row) {
      var tr = el('tr');
      var name = el('td');
      name.appendChild(el('strong', '', row.doctor));
      name.appendChild(el('div', '', row.speciality));
      tr.appendChild(name);
      days.forEach(function (iso) { var td = cell(data, row, iso); if (iso === today) td.className = 'today'; tr.appendChild(td); });
      body.appendChild(tr);
    });
    table.appendChild(body);
    wrap.appendChild(table);
    live.appendChild(wrap);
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
      var parts = [];
      var open = false;
      var note = '';
      data.rows.forEach(function (row) {
        var a = on(data, row, iso);
        if (a.slots.length) { open = true; parts.push(slotsText(a.slots)); }
        if (a.ex) note = a.ex.note || (a.ex.kind === 'off' ? 'Not available' : 'Special hours');
      });
      var card = el('div', 'deva-day' + (open ? '' : ' closed') + (iso === today ? ' today' : ''));
      card.appendChild(el('strong', '', (i === 0 ? 'Today, ' : '') + label(iso, { weekday: 'short', day: 'numeric', month: 'short' })));
      card.appendChild(document.createTextNode(open ? parts.join(', ') : 'Not available'));
      if (note) card.appendChild(el('small', 'deva-pill ' + (open ? 'special' : 'off'), note));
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
