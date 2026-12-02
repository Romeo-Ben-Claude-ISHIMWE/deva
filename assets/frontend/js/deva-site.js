/* Deva Medical Center – small site helpers: appointment forms and the doctors filter. */
(function () {
  'use strict';

  var style = document.createElement('style');
  style.textContent = '.deva-hp{position:absolute!important;left:-9999px!important;height:1px;overflow:hidden}' +
    '.deva-form-message{margin-bottom:15px;font-weight:600}.deva-form-message.ok{color:#2da658}.deva-form-message.err{color:#d63638}' +
    '.deva-appointment-form .title{margin-bottom:20px}.deva-form-card{background:#f5f8fb;padding:30px;border-radius:6px}' +
    '.related-news-carousel{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:24px}' +
    '.related-news-carousel .thumb img{width:100%;height:160px;object-fit:cover}' +
    '.deva-insurers img{max-height:70px;max-width:100%;object-fit:contain}.deva-insurer-name{font-weight:700}';
  document.head.appendChild(style);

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
    Array.prototype.forEach.call(form.elements, function (el) {
      if (el.name) data[el.name] = el.value.trim();
    });
    data.page = window.location.pathname;
    if (!data.name || !data.phone) {
      message(form, 'Please enter your name and phone number.', false);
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
    if (event.target.classList && event.target.classList.contains('deva-nav-select') && event.target.value) {
      window.location.href = event.target.value;
    }
  });
})();
