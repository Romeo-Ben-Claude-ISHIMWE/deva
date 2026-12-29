/* Deva Medical Center – online booking (/book). Doctor → day → time → details → done. */
(function () {
  'use strict';
  var PAGE_LOADED = Date.now();

  var css = '' +
    '.deva-book-intro{font-size:18px;color:#5d6a77;margin-bottom:18px}' +
    '.deva-steps{display:flex;gap:6px;list-style:none;padding:0;margin:0 0 22px;counter-reset:s;flex-wrap:wrap}' +
    '.deva-steps li{counter-increment:s;flex:1;min-width:120px;padding:10px 12px;border-radius:6px;background:#eef2f6;color:#7a8896;font-weight:700;font-size:15px}' +
    '.deva-steps li::before{content:counter(s);display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;background:#fff;color:#7a8896;margin-right:8px;font-size:13px}' +
    '.deva-steps li.done{background:#e3f4e9;color:#1f7a42}.deva-steps li.done::before{content:"\\2713";color:#1f7a42}' +
    '.deva-steps li.now{background:#2da658;color:#fff}.deva-steps li.now::before{color:#2da658}' +
    '.deva-book-grid{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:28px;align-items:start}' +
    '@media(max-width:991px){.deva-book-grid{grid-template-columns:1fr}.deva-book-summary{order:-1}}' +
    '.deva-book-summary{position:sticky;top:90px;background:#f5f8fb;border-radius:8px;padding:20px}' +
    '.deva-book-summary h4{margin:0 0 12px;font-size:18px}.deva-book-summary dl{display:grid;grid-template-columns:70px 1fr;gap:6px 10px;margin:0 0 12px;font-size:15px}' +
    '.deva-book-summary dt{color:#7a8896;font-weight:600}.deva-book-summary dd{margin:0;font-weight:700;color:#1b2a38}' +
    '.deva-book-help{font-size:14px;margin:0;color:#5d6a77}' +
    '.deva-book h3{font-size:24px;margin:0 0 14px}' +
    '.deva-chips{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}' +
    '.deva-chip{border:1px solid #cfd8e1;background:#fff;border-radius:20px;padding:6px 14px;font-size:14px;cursor:pointer;color:#3b4a58}' +
    '.deva-chip[aria-pressed=true]{background:#065cb6;border-color:#065cb6;color:#fff}' +
    '.deva-docs{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px}' +
    '.deva-doc{display:flex;gap:12px;align-items:center;text-align:left;border:2px solid #e3e9ef;background:#fff;border-radius:8px;padding:10px;cursor:pointer;width:100%}' +
    '.deva-doc:hover,.deva-doc:focus{border-color:#2da658;outline:none}.deva-doc[aria-pressed=true]{border-color:#2da658;background:#f0faf3}' +
    '.deva-doc img,.deva-doc .ph{width:58px;height:58px;border-radius:50%;object-fit:cover;object-position:top;flex:none;background:#e3e9ef}' +
    '.deva-doc strong{display:block;font-size:15px;color:#1b2a38;line-height:1.3}.deva-doc span{font-size:13px;color:#6b7885;line-height:1.3;display:block}' +
    '.deva-days-scroll{display:flex;gap:8px;overflow-x:auto;padding:4px 2px 10px;scroll-snap-type:x mandatory}' +
    '.deva-dayb{flex:none;width:92px;scroll-snap-align:start;border:2px solid #e3e9ef;border-radius:8px;background:#fff;padding:8px 6px;cursor:pointer;text-align:center;line-height:1.3}' +
    '.deva-dayb b{display:block;font-size:13px;color:#6b7885;text-transform:uppercase}.deva-dayb big{display:block;font-size:24px;font-weight:700;color:#1b2a38}' +
    '.deva-dayb small{display:block;font-size:12px;color:#2da658;font-weight:700}' +
    '.deva-dayb:disabled{cursor:default;background:#f4f6f8;opacity:.75}.deva-dayb:disabled small{color:#a0aab4}' +
    '.deva-dayb[aria-pressed=true]{border-color:#2da658;background:#2da658}.deva-dayb[aria-pressed=true] *{color:#fff!important}' +
    '.deva-times h4{font-size:15px;color:#6b7885;margin:14px 0 8px;text-transform:uppercase;letter-spacing:.04em}' +
    '.deva-timegrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px}' +
    '.deva-timeb{border:2px solid #cfe9d8;background:#fff;border-radius:6px;padding:9px 4px;font-weight:700;color:#1f7a42;cursor:pointer;font-size:15px}' +
    '.deva-timeb:hover,.deva-timeb:focus{border-color:#2da658;outline:none}.deva-timeb[aria-pressed=true]{background:#2da658;border-color:#2da658;color:#fff}' +
    '.deva-book form .form-group{margin-bottom:14px}.deva-book label{font-weight:700;display:block;margin-bottom:4px}' +
    '.deva-book .form-control{height:auto;padding:10px 12px}.deva-book .hint{font-size:13px;color:#6b7885;margin-top:4px}' +
    '.deva-check{display:flex;gap:10px;align-items:flex-start;font-weight:400!important}.deva-check input{margin-top:5px;width:18px;height:18px}' +
    '.deva-err{color:#c62828;font-weight:700;margin:10px 0}.deva-back{background:none;border:0;color:#065cb6;cursor:pointer;padding:0;margin-bottom:12px;font-weight:600}' +
    '.deva-done{background:#f0faf3;border:1px solid #bfe5cc;border-radius:10px;padding:26px}.deva-done h3{color:#1f7a42}' +
    '.deva-ref{font-size:28px;font-weight:800;letter-spacing:.08em;color:#1b2a38;background:#fff;border:2px dashed #2da658;border-radius:8px;display:inline-block;padding:6px 16px;margin:6px 0 14px}' +
    '.deva-wa{display:flex;gap:10px;align-items:flex-start;background:#fff;border-radius:8px;padding:12px;margin-top:14px}.deva-wa i{color:#25d366;font-size:26px}' +
    '.deva-muted{color:#6b7885}.deva-empty{padding:18px;background:#f5f8fb;border-radius:8px}' +
    '.deva-dayb.alt small{color:#065cb6}' +
    '.deva-alts{margin-top:16px;padding:16px;border-radius:8px;background:#eef5fc;border:1px solid #cfe0f2}' +
    '.deva-alts h4{margin:0 0 10px;font-size:16px;color:#1b2a38;text-transform:none;letter-spacing:0}' +
    '.deva-alts .deva-doc{margin-top:8px}.deva-alts .deva-doc em{font-style:normal;color:#1f7a42;font-weight:700;font-size:13px;display:block}';
  var style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  var app = document.getElementById('deva-book-app');
  var dataEl = document.getElementById('deva-book-data');
  if (!app || !dataEl) return;
  var data;
  try { data = JSON.parse(dataEl.textContent); } catch (e) { return; }

  var state = { step: 1, speciality: '', doctor: null, days: null, date: '', time: '', loading: false, error: '', alt: {} };

  // Doctors of the same kind, offered when the chosen one is off or full. The speciality names differ a little
  // between doctors ("Gynecology - Obstetrics", "Gynecology-Obstetrics"), so they are grouped by key words.
  function group(s) {
    s = String(s || '').toLowerCase();
    if (/gyn|obst/.test(s)) return 'gyn';
    if (/dent|orthodon/.test(s)) return 'dent';
    if (/pa?ediatr/.test(s)) return 'peds';
    if (/internal|internist|pulmon/.test(s)) return 'int';
    if (/general/.test(s)) return 'gp';
    return s;
  }
  function peers(d) {
    var g = group(d.speciality);
    return g ? data.doctors.filter(function (x) { return x.scheduleId !== d.scheduleId && group(x.speciality) === g; }) : [];
  }
  function loadPeers(d) {
    state.alt = {};
    peers(d).forEach(function (x) {
      fetch('/api/availability?scheduleId=' + encodeURIComponent(x.scheduleId), { headers: { Accept: 'application/json' } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (b) {
          if (!b || !state.doctor || state.doctor.scheduleId !== d.scheduleId) return; // the patient picked someone else meanwhile
          state.alt[x.scheduleId] = { doc: x, days: b.days || [] };
          if (state.step === 2 || state.step === 3) render();
        })
        .catch(function () {});
    });
  }
  // Other doctors with free times on one day, most free times first.
  function altsOn(date) {
    return Object.keys(state.alt).map(function (k) {
      var a = state.alt[k];
      return { doc: a.doc, day: a.days.filter(function (z) { return z.date === date; })[0] };
    }).filter(function (a) { return a.day && a.day.slots.length; })
      .sort(function (a, b) { return b.day.slots.length - a.day.slots.length; });
  }
  // Each other doctor's next free day, soonest first.
  function altsNext() {
    return Object.keys(state.alt).map(function (k) {
      var a = state.alt[k];
      return { doc: a.doc, day: a.days.filter(function (z) { return z.slots.length; })[0] };
    }).filter(function (a) { return a.day; })
      .sort(function (a, b) { return a.day.date < b.day.date ? -1 : 1; });
  }
  function altButton(a, label) {
    return el('button', { type: 'button', class: 'deva-doc', onclick: function () { pickDoctor(a.doc, a.day.date); } },
      a.doc.photo ? el('img', { src: a.doc.photo, alt: '', loading: 'lazy' }) : el('span', { class: 'ph' }),
      el('span', {}, el('strong', { text: a.doc.doctor }), el('span', { text: a.doc.speciality }), el('em', { text: label })));
  }

  // ---------------------------------------------------------------- helpers
  function el(tag, attrs) {
    var e = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.indexOf('on') === 0) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined || c === false) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) e.appendChild(x); });
      else e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return e;
  }
  function utc(iso) { var p = iso.split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); }
  function fmt(iso, opts) { return utc(iso).toLocaleDateString('en-GB', Object.assign({ timeZone: 'UTC' }, opts)); }
  function time12(t) { var h = +t.slice(0, 2); return (h % 12 || 12) + ':' + t.slice(3) + ' ' + (h >= 12 ? 'PM' : 'AM'); }
  function params() { var o = {}; location.search.replace(/^\?/, '').split('&').forEach(function (kv) { if (!kv) return; var p = kv.split('='); o[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ''); }); return o; }
  function scrollTop() { var top = app.getBoundingClientRect().top + window.pageYOffset - 110; if (window.pageYOffset > top) window.scrollTo({ top: top, behavior: 'smooth' }); }

  function summary() {
    var dl = document.getElementById('deva-book-summary');
    if (!dl) return;
    var vals = [state.doctor ? state.doctor.doctor : '—', state.date ? fmt(state.date, { weekday: 'short', day: 'numeric', month: 'short' }) : '—', state.time ? time12(state.time) : '—'];
    var dds = dl.querySelectorAll('dd');
    for (var i = 0; i < dds.length; i++) dds[i].textContent = vals[i];
    var steps = document.querySelectorAll('.deva-steps li');
    for (var j = 0; j < steps.length; j++) {
      var n = j + 1;
      steps[j].className = n < state.step ? 'done' : n === state.step ? 'now' : '';
      if (n === state.step) steps[j].setAttribute('aria-current', 'step'); else steps[j].removeAttribute('aria-current');
    }
  }

  function go(step) { state.step = step; state.error = ''; render(); scrollTop(); }

  // ---------------------------------------------------------------- step 1: doctor
  function stepDoctor() {
    var specs = [];
    data.doctors.forEach(function (d) { if (d.speciality && specs.indexOf(d.speciality) === -1) specs.push(d.speciality); });
    specs.sort();
    var list = data.doctors.filter(function (d) { return !state.speciality || d.speciality === state.speciality; });
    return el('div', {},
      el('h3', { text: 'Choose a doctor' }),
      el('div', { class: 'deva-chips', role: 'group', 'aria-label': 'Filter by speciality' },
        [''].concat(specs).map(function (s) {
          return el('button', { type: 'button', class: 'deva-chip', 'aria-pressed': String(state.speciality === s), onclick: function () { state.speciality = s; render(); } }, s || 'All specialities');
        })),
      data.doctors.length ? el('div', { class: 'deva-docs' }, list.map(function (d) {
        return el('button', { type: 'button', class: 'deva-doc', 'aria-pressed': String(Boolean(state.doctor && state.doctor.scheduleId === d.scheduleId)), onclick: function () { pickDoctor(d); } },
          d.photo ? el('img', { src: d.photo, alt: '', loading: 'lazy' }) : el('span', { class: 'ph' }),
          el('span', {}, el('strong', { text: d.doctor }), el('span', { text: d.speciality })));
      })) : el('p', { class: 'deva-empty', text: 'No doctors take online bookings yet. Please call us.' }));
  }

  function pickDoctor(d, keepDate) {
    state.doctor = d; state.date = ''; state.time = ''; state.days = null;
    go(keepDate ? 3 : 2);
    state.loading = true; render();
    loadPeers(d);
    fetch('/api/availability?scheduleId=' + encodeURIComponent(d.scheduleId), { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, b: b }; }); })
      .then(function (r) {
        state.loading = false;
        if (!r.ok) { state.error = r.b.error || 'Could not load free times.'; render(); return; }
        state.days = r.b.days || [];
        var kept = keepDate && state.days.filter(function (x) { return x.date === keepDate && x.slots.length; })[0];
        var first = state.days.filter(function (x) { return x.slots.length; })[0];
        if (kept) state.date = kept.date; else if (first) state.date = first.date;
        render();
      })
      .catch(function () { state.loading = false; state.error = 'Network problem. Please try again or call us.'; render(); });
  }

  // ---------------------------------------------------------------- steps 2 + 3: day and time
  function stepDayTime() {
    var back = el('button', { type: 'button', class: 'deva-back', onclick: function () { go(1); } }, '‹ Change doctor');
    if (state.loading) return el('div', {}, back, el('p', { class: 'deva-muted', text: 'Finding free times for ' + state.doctor.doctor + '…' }));
    if (state.error) return el('div', {}, back, el('p', { class: 'deva-err', text: state.error }));
    var days = state.days || [];
    var open = days.filter(function (x) { return x.slots.length; });
    if (!open.length) {
      var next = altsNext();
      return el('div', {}, back, el('h3', { text: 'No free times online' }),
        el('p', { class: 'deva-empty' }, state.doctor.doctor + ' has no free times in the coming weeks. Please call ', el('a', { href: 'tel:' + String(data.phone).replace(/[^\d+]/g, '') }, data.phone), ' and we will help you.'),
        next.length ? el('div', { class: 'deva-alts' }, el('h4', { text: 'Or book another doctor of the same speciality' }),
          next.map(function (a) { return altButton(a, 'Next free: ' + fmt(a.day.date, { weekday: 'long', day: 'numeric', month: 'long' })); })) : null);
    }
    var day = days.filter(function (x) { return x.date === state.date; })[0];
    var groups = [['Morning', '00:00', '12:00'], ['Afternoon', '12:00', '17:00'], ['Evening', '17:00', '24:00']];
    var times = el('div', { class: 'deva-times' });
    if (day && day.slots.length) {
      times.appendChild(el('h3', { text: 'Choose a time on ' + fmt(day.date, { weekday: 'long', day: 'numeric', month: 'long' }) }));
      groups.forEach(function (g) {
        var slots = day.slots.filter(function (t) { return t >= g[1] && t < g[2]; });
        if (!slots.length) return;
        times.appendChild(el('h4', { text: g[0] }));
        times.appendChild(el('div', { class: 'deva-timegrid' }, slots.map(function (t) {
          return el('button', { type: 'button', class: 'deva-timeb', 'aria-pressed': String(state.time === t), onclick: function () { state.time = t; go(4); } }, time12(t));
        })));
      });
    } else if (day) {
      // A day this doctor is off or full: say so, and offer doctors of the same speciality who are free that day.
      var others = altsOn(day.date);
      var dayName = fmt(day.date, { weekday: 'long', day: 'numeric', month: 'long' });
      times.appendChild(el('div', { class: 'deva-alts', role: 'status' },
        el('h4', { text: state.doctor.doctor + ' is ' + (day.working ? 'fully booked' : 'not available') + ' on ' + dayName + (day.note && !day.working ? ' (' + day.note + ')' : '') + '.' }),
        others.length ? [el('p', { style: 'margin:0', text: 'Free that day, same speciality:' })].concat(others.map(function (a) {
          return altButton(a, a.day.slots.length + ' free time' + (a.day.slots.length === 1 ? '' : 's') + ' on ' + fmt(day.date, { weekday: 'short', day: 'numeric', month: 'short' }));
        })) : el('p', { style: 'margin:0', text: 'Please choose another day.' })));
    }
    return el('div', {}, back,
      el('h3', { text: 'Choose a day' }),
      el('div', { class: 'deva-days-scroll', role: 'group', 'aria-label': 'Days' }, days.map(function (x) {
        var n = x.slots.length;
        var alts = n ? 0 : altsOn(x.date).length; // off or full, but another doctor of the same speciality is free
        var why = x.note || (x.working ? 'Full' : 'Off');
        return el('button', { type: 'button', class: 'deva-dayb' + (alts ? ' alt' : ''), disabled: !n && !alts, 'aria-pressed': String(state.date === x.date),
          'aria-label': fmt(x.date, { weekday: 'long', day: 'numeric', month: 'long' }) + (n ? ', ' + n + ' free times' : ', ' + why + (alts ? ', other doctors free' : '')),
          onclick: function () { state.date = x.date; state.time = ''; state.step = 3; render(); } },
          el('b', { text: fmt(x.date, { weekday: 'short' }) }), el('big', { text: fmt(x.date, { day: 'numeric' }) }), el('b', { text: fmt(x.date, { month: 'short' }) }),
          el('small', { text: n ? n + ' free' : (alts ? 'Others free' : why) }));
      })),
      times);
  }

  // ---------------------------------------------------------------- step 4: details
  function stepDetails() {
    var err = el('p', { class: 'deva-err', role: 'alert', hidden: !state.error }, state.error || '');
    var form = el('form', { novalidate: true, onsubmit: submit },
      el('button', { type: 'button', class: 'deva-back', onclick: function () { state.step = 3; render(); } }, '‹ Change day or time'),
      el('h3', { text: 'Your details' }),
      el('div', { class: 'form-group' }, el('label', { for: 'bk-name', text: 'Full name' }), el('input', { id: 'bk-name', name: 'name', class: 'form-control', required: true, maxlength: 120, autocomplete: 'name' })),
      el('div', { class: 'form-group' }, el('label', { for: 'bk-phone', text: 'Mobile number (WhatsApp)' }), el('input', { id: 'bk-phone', name: 'phone', type: 'tel', class: 'form-control', required: true, maxlength: 40, autocomplete: 'tel', placeholder: '0788 123 456' }),
        el('div', { class: 'hint', text: 'Rwandan numbers can start with 07. From abroad, start with + and the country code.' })),
      el('div', { class: 'form-group' }, el('label', { for: 'bk-email', text: 'Email' }), el('input', { id: 'bk-email', name: 'email', type: 'email', class: 'form-control', required: true, maxlength: 160, autocomplete: 'email' })),
      el('div', { class: 'form-group' }, el('label', { for: 'bk-msg', text: 'Reason for the visit (optional)' }), el('textarea', { id: 'bk-msg', name: 'message', class: 'form-control', rows: 3, maxlength: 2000 })),
      el('div', { class: 'deva-hp', 'aria-hidden': 'true' }, el('label', {}, 'Website ', el('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off' }))),
      el('div', { class: 'form-group' }, el('label', { class: 'deva-check' }, el('input', { type: 'checkbox', name: 'whatsappOk', checked: true }), el('span', {}, 'Send me the confirmation and updates on WhatsApp'))),
      err,
      el('div', { class: 'btn-wrapper' }, el('button', { type: 'submit', class: 'boxed-btn lawyer-page' }, 'Book ' + time12(state.time) + ', ' + fmt(state.date, { weekday: 'short', day: 'numeric', month: 'short' }))));
    return form;
  }

  function submit(event) {
    event.preventDefault();
    var f = event.target;
    var body = { scheduleId: state.doctor.scheduleId, date: state.date, time: state.time, name: f.name.value.trim(), phone: f.phone.value.trim(), email: f.email.value.trim(), message: f.message.value.trim(), whatsappOk: f.whatsappOk.checked, website: f.website.value, page: '/book', formMs: Date.now() - PAGE_LOADED };
    if (body.name.length < 2) return showError(f, 'Please enter your name.');
    if (body.phone.replace(/\D/g, '').length < 9) return showError(f, 'Please enter your mobile number.');
    var btn = f.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Booking…';
    fetch('/api/appointments', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'deva-site' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return { ok: r.ok, status: r.status, b: b }; }); })
      .then(function (r) {
        if (r.ok) { try { if (window.gtag) window.gtag('event', 'generate_lead', { method: 'online_booking', speciality: state.doctor.speciality || '' }); } catch (e) {}
          state.done = { ref: r.b.reference, wa: r.b.whatsapp, phone: body.phone, whatsappOk: body.whatsappOk, email: r.b.email ? body.email : '' }; state.step = 5; render(); scrollTop(); return; }
        if (r.status === 409) {
          // The time was taken meanwhile: reload free times and go back to the time list.
          pickDoctor(state.doctor, state.date);
          setTimeout(function () { alertBox(r.b.error); }, 600);
          return;
        }
        btn.disabled = false; btn.textContent = 'Try again';
        showError(f, r.b.error || 'Sorry, we could not book that. Please try again or call us.');
      })
      .catch(function () { btn.disabled = false; btn.textContent = 'Try again'; showError(f, 'Network problem. Please try again.'); });
  }
  function showError(f, text) { var e = f.querySelector('.deva-err'); e.hidden = false; e.textContent = text; }
  function alertBox(text) { var p = el('p', { class: 'deva-err', role: 'alert', text: text }); app.insertBefore(p, app.firstChild); }

  // ---------------------------------------------------------------- done
  function stepDone() {
    var d = state.done;
    var when = fmt(state.date, { weekday: 'long', day: 'numeric', month: 'long' }) + ' at ' + time12(state.time);
    var waText = d.wa === 'sent'
      ? 'We have sent a WhatsApp message to ' + d.phone + '. Please tap “Confirm” in that message to keep your appointment.'
      : d.whatsappOk ? 'Our team will confirm your appointment on WhatsApp (' + d.phone + ') shortly.' : 'Our team will call you on ' + d.phone + ' to confirm.';
    return el('div', { class: 'deva-done' },
      el('h3', { text: 'Your booking request is in' }),
      el('p', {}, el('strong', { text: state.doctor.doctor }), ' · ', when),
      el('div', {}, 'Your reference'), el('div', { class: 'deva-ref', text: d.ref }),
      el('div', { class: 'deva-wa' }, el('i', { class: 'fab fa-whatsapp', 'aria-hidden': 'true' }), el('p', { style: 'margin:0', text: waText })),
      d.email ? el('p', { class: 'deva-muted', style: 'margin-top:10px', text: 'We are also emailing your booking details to ' + d.email + '.' }) : null,
      el('p', { class: 'deva-muted', style: 'margin-top:14px' }, 'Deva Medical Center, KG 9 Ave 519, Nyarutarama, Kigali. Please arrive 15 minutes early. To change your booking, reply on WhatsApp or call ', el('a', { href: 'tel:' + String(data.phone).replace(/[^\d+]/g, '') }, data.phone), '.'),
      el('div', { class: 'btn-wrapper', style: 'margin-top:10px' }, el('a', { class: 'boxed-btn reverse-color', href: '/' }, 'Back to the home page')));
  }

  function render() {
    var view = state.step === 1 ? stepDoctor() : state.step <= 3 ? stepDayTime() : state.step === 4 ? stepDetails() : stepDone();
    app.replaceChildren ? app.replaceChildren(view) : (app.innerHTML = '', app.appendChild(view));
    summary();
    if (state.step === 4) { var n = document.getElementById('bk-name'); if (n) n.focus({ preventScroll: true }); }
  }

  // Deep links: /book?doctor=19 (profile id) or /book?s=s_ab12cd34 (schedule row).
  var p = params();
  var pre = data.doctors.filter(function (d) { return (p.s && d.scheduleId === p.s) || (p.doctor && String(d.doctorId) === p.doctor); })[0];
  if (pre) pickDoctor(pre); else render();
})();
