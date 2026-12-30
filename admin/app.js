/* Deva Medical Center dashboard. A small single-page app that talks to /api. */
(function () {
  'use strict';

  // ------------------------------------------------------------------ helpers
  // h() builds DOM nodes; text is always set as text, so visitor input can never inject HTML.
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = Boolean(v);
      else if (k === 'html') el.innerHTML = v; // only ever used with trusted, static strings
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      el.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return el;
  }
  const icon = (name) => h('i', { class: name, 'aria-hidden': 'true' });
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const today = () => new Date().toISOString().slice(0, 10);
  const fmtDate = (iso) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '');
  const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const slugify = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  const nextId = (items) => items.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1;

  function toast(message, isError) {
    const el = h('div', { class: `toast${isError ? ' err' : ''}` }, message);
    document.getElementById('toasts').append(el);
    setTimeout(() => el.remove(), isError ? 9000 : 6000);
  }

  // ------------------------------------------------------------------ api
  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'deva-admin', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !url.includes('/login')) { state.session = null; renderLogin('Your session ended. Please sign in again.'); throw new Error('signed out'); }
    if (!res.ok) { const err = new Error(data.error || `Request failed (${res.status})`); err.status = res.status; throw err; }
    return data;
  }

  const state = { session: null, cache: {}, dirty: false, editors: [], uploads: new Set() };
  // The version code this copy of the dashboard was loaded with (from app.js?v=…).
  const MY_VERSION = ((document.querySelector('script[src*="/admin/app.js"]') || {}).src || '').match(/[?&]v=(\w+)/)?.[1] || '';
  let lastVersionCheck = Date.now();
  function versionBanner(serverVersion) {
    if (!serverVersion || !MY_VERSION || serverVersion === MY_VERSION || document.getElementById('update-banner')) return;
    document.body.append(h('div', { id: 'update-banner', class: 'update-banner', role: 'status' },
      icon('fas fa-sync-alt'), ' A new version of the dashboard is available. ',
      h('button', { type: 'button', class: 'button-primary', onclick: () => { if (!state.dirty || confirm('You have unsaved changes. Reload anyway?')) location.reload(); } }, 'Reload now')));
  }
  async function checkVersion(force) {
    if (!force && Date.now() - lastVersionCheck < 120000) return;
    lastVersionCheck = Date.now();
    try { const s = await fetch('/api/admin/session', { credentials: 'same-origin', cache: 'no-store' }).then((r) => r.json()); versionBanner(s.version); } catch { /* offline: try again later */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });
  const can = (p) => Boolean(state.session && state.session.user.permissions.includes(p));

  async function load(name, fresh) {
    if (!fresh && state.cache[name]) return state.cache[name];
    const res = await api('GET', `/api/content/${name}`);
    state.cache[name] = res;
    return res;
  }

  async function save(name, data, summary) {
    const current = state.cache[name];
    const res = await api('PUT', `/api/content/${name}`, { data, version: current && current.version, summary });
    state.cache[name] = { data: res.data, version: res.version };
    state.dirty = false;
    if (res.storage === 'github') toast(res.changed ? 'Saved. The website updates in about 2–3 minutes.' : 'Saved — nothing had changed.');
    else toast('Saved locally (development mode).');
    for (const g of res.google || []) toast(`“${g.title}” will be posted on your Google Business Profile as soon as it is live on the website (usually within 5–10 minutes).`);
    return res.data;
  }

  async function guard(fn, button) {
    if (button) button.disabled = true;
    try { return await fn(); } catch (e) {
      if (e.message !== 'signed out') toast(e.message, true);
      if (e.status === 409) Object.keys(state.cache).forEach((k) => delete state.cache[k]);
      return undefined;
    } finally { if (button) button.disabled = false; }
  }

  // Uploaded files only reach the public site after the next deploy, so preview them through the API meanwhile.
  const mediaSrc = (url) => (url && state.uploads.has(url) ? `/api/media/file?path=${encodeURIComponent(url)}` : url);

  // ------------------------------------------------------------------ form widgets
  // Each widget reads and writes obj[key] directly; the page's Save button sends the whole object.
  function markDirty() { state.dirty = true; }
  function field(label, control, help) {
    return h('div', { class: 'field' }, h('label', {}, label, control), help ? h('div', { class: 'help' }, help) : null);
  }
  function input(obj, key, attrs = {}) {
    return h('input', { type: 'text', value: obj[key] ?? '', ...attrs, oninput: (e) => { obj[key] = attrs.type === 'number' ? Number(e.target.value) : e.target.value; markDirty(); if (attrs.onchange2) attrs.onchange2(e.target.value); } });
  }
  function textarea(obj, key, attrs = {}) {
    return h('textarea', { rows: 3, ...attrs, oninput: (e) => { obj[key] = e.target.value; markDirty(); } }, obj[key] ?? '');
  }
  function select(obj, key, options, attrs = {}) {
    const el = h('select', { ...attrs, onchange: (e) => { const v = e.target.value; obj[key] = attrs.numeric ? (v === '' ? null : Number(v)) : v; markDirty(); if (attrs.after) attrs.after(v); } },
      options.map(([value, label]) => h('option', { value: String(value ?? '') }, label)));
    el.value = String(obj[key] ?? '');
    return el;
  }
  function checkbox(obj, key, label, fallback = true) {
    return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: obj[key] ?? fallback, onchange: (e) => { obj[key] = e.target.checked; markDirty(); } }), label);
  }
  function lines(obj, key, attrs = {}) {
    return h('textarea', { rows: 3, ...attrs, oninput: (e) => { obj[key] = e.target.value.split('\n').map((l) => l.trim()).filter(Boolean); markDirty(); } }, (obj[key] || []).join('\n'));
  }
  function imageField(obj, key) {
    const preview = h('div', { class: 'preview' });
    const url = h('input', { type: 'text', value: obj[key] || '', placeholder: '/assets/uploads/…', 'aria-label': 'Image URL' });
    const refresh = () => { preview.style.backgroundImage = obj[key] ? `url("${mediaSrc(obj[key]).replace(/"/g, '%22')}")` : 'none'; url.value = obj[key] || ''; };
    url.addEventListener('input', () => { obj[key] = url.value.trim(); markDirty(); refresh(); });
    refresh();
    return h('div', { class: 'image-field' }, preview, h('div', { class: 'controls' },
      h('div', {}, h('button', { type: 'button', class: 'button button-small', onclick: () => openMediaPicker((picked) => { obj[key] = picked; markDirty(); refresh(); }) }, icon('fas fa-image'), ' Choose image'),
        ' ', obj[key] !== undefined ? h('button', { type: 'button', class: 'button-link danger', onclick: () => { obj[key] = ''; markDirty(); refresh(); } }, 'Remove') : null),
      url));
  }

  // Rich text editor (TinyMCE, like the WordPress classic editor). Falls back to a plain HTML box.
  function richEditor(obj, key, height = 420) {
    const id = `ed-${Math.random().toString(36).slice(2)}`;
    const area = h('textarea', { id, rows: 14, oninput: (e) => { obj[key] = e.target.value; markDirty(); } }, obj[key] || '');
    const wrap = h('div', { class: 'rich' }, area);
    requestAnimationFrame(() => {
      if (!window.tinymce) return;
      window.tinymce.init({
        target: area, height, menubar: 'edit insert format table', branding: false, promotion: false, license_key: 'gpl',
        plugins: 'link image lists table code media autoresize wordcount',
        toolbar: 'undo redo | blocks | bold italic underline | bullist numlist | alignleft aligncenter alignright | link image media table | removeformat code',
        convert_urls: false, relative_urls: false, verify_html: false, extended_valid_elements: '*[*]', valid_children: '+body[style]',
        autoresize_bottom_margin: 20, min_height: 300, max_height: 900,
        content_style: 'body{font-family:Nunito,Arial,sans-serif;font-size:16px;line-height:1.6;max-width:820px;margin:16px auto;padding:0 12px} img{max-width:100%;height:auto}',
        file_picker_types: 'image',
        file_picker_callback: (cb) => openMediaPicker((url) => cb(url, { alt: '' })),
        setup: (ed) => {
          state.editors.push(ed);
          ed.on('input change undo redo SetContent', () => { const v = ed.getContent(); if (v !== obj[key]) { obj[key] = v; markDirty(); } });
        },
      });
    });
    return wrap;
  }
  function destroyEditors() {
    for (const ed of state.editors) { try { ed.remove(); } catch { /* already gone */ } }
    state.editors = [];
  }

  function repeater(list, renderItem, makeItem, addLabel, titleOf) {
    const box = h('div', {});
    const draw = () => {
      box.replaceChildren(...list.map((item, i) => h('div', { class: 'repeater-item' },
        h('div', { class: 'item-tools' },
          h('button', { type: 'button', title: 'Move up', 'aria-label': 'Move up', disabled: i === 0, onclick: () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; markDirty(); draw(); } }, icon('fas fa-arrow-up')),
          h('button', { type: 'button', title: 'Move down', 'aria-label': 'Move down', disabled: i === list.length - 1, onclick: () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; markDirty(); draw(); } }, icon('fas fa-arrow-down')),
          h('button', { type: 'button', class: 'remove', title: 'Remove', 'aria-label': 'Remove', onclick: () => { if (confirm('Remove this item?')) { list.splice(i, 1); markDirty(); draw(); } } }, icon('fas fa-times'))),
        h('h3', {}, titleOf ? titleOf(item, i) : `#${i + 1}`),
        renderItem(item, i))),
      h('button', { type: 'button', class: 'button', onclick: () => { list.push(makeItem()); markDirty(); draw(); } }, icon('fas fa-plus'), ` ${addLabel}`));
    };
    draw();
    return box;
  }

  function postbox(title, ...content) {
    return h('div', { class: 'postbox' }, title ? h('h2', {}, title) : null, h('div', { class: 'inside' }, ...content));
  }
  function publishBox(opts) {
    const btn = h('button', { type: 'button', class: 'button-primary', onclick: (e) => guard(opts.onSave, e.currentTarget) }, opts.label || 'Update');
    return h('div', { class: 'postbox' }, h('h2', {}, 'Publish'), h('div', { class: 'inside' }, ...(opts.content || [])),
      h('div', { class: 'actions' }, opts.onDelete ? h('button', { type: 'button', class: 'button-link danger', onclick: (e) => guard(opts.onDelete, e.currentTarget) }, opts.deleteLabel || 'Move to Trash') : h('span'), btn));
  }

  // ------------------------------------------------------------------ media picker
  async function openMediaPicker(onPick) {
    const grid = h('div', { class: 'media-grid' }, 'Loading…');
    const close = () => backdrop.remove();
    const backdrop = h('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === backdrop) close(); } },
      h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Choose image' },
        h('header', {}, h('h2', {}, 'Choose image'), h('button', { type: 'button', 'aria-label': 'Close', onclick: close }, '×')),
        h('div', { class: 'body' }, uploadZone(async (uploaded) => { onPick(uploaded.url); close(); }), grid)));
    document.body.append(backdrop);
    const res = await guard(() => api('GET', '/api/media'));
    if (!res) return;
    grid.replaceChildren(...res.files.filter((f) => !f.name.endsWith('.pdf')).map((f) => h('button', { type: 'button', class: 'media-tile', title: f.name, onclick: () => { onPick(f.url); close(); } },
      h('img', { src: mediaSrc(f.url), alt: '', loading: 'lazy' }), h('span', { class: 'name' }, f.name))));
  }

  function uploadZone(onUploaded) {
    const status = h('p', {}, 'Drop images here or ');
    const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,application/pdf', multiple: true, class: 'sr-only', onchange: (e) => handle(e.target.files) });
    const zone = h('div', { class: 'dropzone' }, status, h('label', { class: 'button' }, 'Select files', fileInput), h('p', { class: 'help' }, 'PNG, JPG, WebP, GIF or PDF, up to 6 MB each.'));
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
    zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('drag'); handle(e.dataTransfer.files); });
    async function handle(files) {
      for (const file of files) {
        if (file.size > 6 * 1024 * 1024) { toast(`${file.name} is larger than 6 MB.`, true); continue; }
        status.textContent = `Uploading ${file.name}…`;
        const data = await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(file); });
        const res = await guard(() => api('POST', '/api/media', { filename: file.name, data }));
        if (res) { state.uploads.add(res.url); toast(`Uploaded ${res.name}.`); await onUploaded(res); }
      }
      status.textContent = 'Drop images here or ';
    }
    return zone;
  }

  // ------------------------------------------------------------------ login
  function renderLogin(message) {
    destroyEditors();
    const err = h('p', { class: 'err', hidden: !message }, message || '');
    const username = h('input', { id: 'user_login', type: 'text', autocomplete: 'username', required: true });
    const password = h('input', { id: 'user_pass', type: 'password', autocomplete: 'current-password', required: true });
    const button = h('button', { type: 'submit', class: 'button-primary' }, 'Log In');
    const form = h('form', { onsubmit: async (e) => {
      e.preventDefault();
      button.disabled = true;
      try {
        await api('POST', '/api/admin/login', { username: username.value, password: password.value });
        await boot();
      } catch (ex) { err.hidden = false; err.textContent = ex.message; button.disabled = false; }
    } }, err, h('label', { for: 'user_login' }, 'Username or Email Address'), username, h('label', { for: 'user_pass' }, 'Password'), password, h('div', {}, button), h('div', { style: 'clear:both' }));
    document.getElementById('app').replaceChildren(h('div', { class: 'login' },
      h('div', { class: 'login-logo' }, h('img', { src: '/assets/uploads/media-uploader/heading1753627291.png', alt: 'Deva Medical Center' })),
      form, h('p', { class: 'login-foot' }, h('a', { href: '/' }, '← Go to Deva Medical Center'))));
    username.focus();
  }

  // ------------------------------------------------------------------ shell
  const MENU = [
    { id: 'dashboard', label: 'Dashboard', icon: 'fas fa-tachometer-alt', href: '#/', perm: 'dashboard' },
    { id: 'appointments', label: 'Appointments', icon: 'far fa-calendar-check', href: '#/appointments', perm: 'appointments', badge: true },
    { id: 'posts', label: 'Posts', icon: 'fas fa-thumbtack', href: '#/posts', perm: 'content', sub: [['All Posts', '#/posts'], ['Add New', '#/posts/new'], ['Categories', '#/categories']] },
    { id: 'media', label: 'Media', icon: 'fas fa-photo-video', href: '#/media', perm: 'media' },
    { id: 'pages', label: 'Pages', icon: 'far fa-file-alt', href: '#/pages', perm: 'content', sub: [['All Pages', '#/pages'], ['Add New', '#/pages/new']] },
    { id: 'doctors', label: 'Doctors', icon: 'fas fa-user-md', href: '#/doctors', perm: 'content', sub: [['All Doctors', '#/doctors'], ['Add New', '#/doctors/new'], ['Schedule', '#/schedule'], ['Specialties', '#/specialties']] },
    { id: 'team', label: 'Team', icon: 'fas fa-users', href: '#/team', perm: 'content', sub: [['All Team', '#/team'], ['Add New', '#/team/new']] },
    { id: 'departments', label: 'Departments', icon: 'fas fa-clinic-medical', href: '#/departments', perm: 'content', sub: [['All Departments', '#/departments'], ['Add New', '#/departments/new']] },
    { id: 'appearance', label: 'Appearance', icon: 'fas fa-paint-brush', href: '#/homepage', perm: 'content', sub: [['Homepage', '#/homepage'], ['Menus', '#/menus']] },
    { id: 'users', label: 'Users', icon: 'fas fa-users', href: '#/users', perm: 'users' },
    { id: 'settings', label: 'Settings', icon: 'fas fa-sliders-h', href: '#/settings', perm: 'settings' },
    { id: 'profile', label: 'Profile', icon: 'fas fa-user-circle', href: '#/profile', perm: 'dashboard' },
  ];
  const SECTION_OF = { categories: 'posts', schedule: 'doctors', specialties: 'doctors', homepage: 'appearance', menus: 'appearance' };

  let newCount = 0;
  function shell(sectionId, content) {
    destroyEditors();
    const user = state.session.user;
    const main = h('div', { class: 'main', id: 'main', tabindex: '-1' });
    const sidebar = h('nav', { class: 'sidebar', 'aria-label': 'Dashboard menu' }, h('ul', {}, MENU.filter((m) => can(m.perm)).map((m) => {
      const current = m.id === sectionId;
      return h('li', { class: current ? 'current' : '' },
        h('a', { href: m.href, 'aria-current': current ? 'page' : null }, icon(m.icon), m.label, m.badge && newCount ? h('span', { class: 'badge', title: `${newCount} new` }, newCount) : null),
        current && m.sub ? h('ul', { class: 'sub' }, m.sub.map(([label, href]) => h('li', {}, h('a', { href, class: location.hash === href ? 'current' : '' }, label)))) : null);
    })));
    const bar = h('div', { class: 'adminbar' },
      h('button', { type: 'button', class: 'menu-toggle', 'aria-label': 'Toggle menu', onclick: () => document.body.classList.toggle('menu-open') }, icon('fas fa-bars')),
      h('a', { href: '/', target: '_blank', rel: 'noopener', title: 'Visit site' }, icon('fas fa-home'), h('span', { class: 'hide-mobile' }, 'Deva Medical Center')),
      state.session.storage.content === 'local' ? h('span', { class: 'pill', title: 'Edits are not being saved to GitHub' }, 'Local mode') : null,
      h('span', { class: 'spacer' }),
      h('a', { href: '#/profile', class: 'hide-mobile' }, `Howdy, ${user.name}`),
      h('button', { type: 'button', onclick: async () => { await api('POST', '/api/admin/logout'); state.session = null; state.cache = {}; history.replaceState(null, '', '#/'); lastHash = '#/'; document.getElementById('toasts').replaceChildren(); renderLogin(); } }, icon('fas fa-sign-out-alt'), h('span', { class: 'hide-mobile' }, 'Log Out')));
    document.getElementById('app').replaceChildren(bar, sidebar, main);
    document.body.classList.remove('menu-open');
    main.append(content);
    return main;
  }

  // ------------------------------------------------------------------ dashboard
  async function viewDashboard() {
    const res = await api('GET', '/api/dashboard');
    if (res.appointments) newCount = res.appointments.new;
    const boxes = [];
    if (res.counts) {
      const c = res.counts;
      boxes.push(postbox('At a Glance', h('ul', { class: 'glance' },
        h('li', {}, h('a', { href: '#/posts' }, icon('fas fa-thumbtack'), `${c.posts} Posts`)),
        h('li', {}, h('a', { href: '#/posts' }, icon('far fa-edit'), `${c.drafts} Drafts`)),
        h('li', {}, h('a', { href: '#/doctors' }, icon('fas fa-user-md'), `${c.doctors} Doctors`)),
        h('li', {}, h('a', { href: '#/departments' }, icon('fas fa-clinic-medical'), `${c.departments} Departments`)),
        h('li', {}, h('a', { href: '#/pages' }, icon('far fa-file-alt'), `${c.pages} Pages`)))));
    }
    if (res.appointments) {
      const a = res.appointments;
      boxes.push(postbox('Appointments',
        h('div', { class: 'appt-stats' },
          h('a', { href: '#/appointments?view=action', class: a.new ? 'hot' : '' }, h('strong', {}, String(a.new)), 'need action'),
          h('a', { href: '#/appointments?view=today' }, h('strong', {}, String(a.today)), 'today'),
          h('a', { href: '#/appointments?view=upcoming' }, h('strong', {}, String(a.upcoming)), 'upcoming')),
        res.whatsapp === 'manual' ? h('p', { class: 'help' }, icon('fab fa-whatsapp'), ' WhatsApp is in manual mode: messages open in WhatsApp for you to send.') : h('p', { class: 'help' }, icon('fab fa-whatsapp'), ' WhatsApp messages are sent automatically.'),
        a.latest.length ? h('table', { class: 'widefat' }, h('tbody', {}, a.latest.map((x) => h('tr', {},
          h('td', {}, h('a', { href: `#/appointments?open=${encodeURIComponent(x.id)}&file=${x.file}` }, x.name), x.unread ? h('span', { class: 'badge', style: 'margin-left:6px' }, 'reply') : null, h('div', { class: 'help' }, x.doctorName || 'Any doctor')),
          h('td', {}, x.date ? `${fmtDate(x.date)}${x.time ? ` · ${fmtTime(x.time)}` : ''}` : '—'),
          h('td', {}, h('span', { class: `status status-${x.status}` }, STATUS_LABELS[x.status] || x.status)))))) : h('p', {}, 'No bookings yet.'),
        h('p', {}, h('a', { href: '#/appointments' }, 'Open appointments →'))));
    }
    if (res.recentPosts) {
      boxes.push(postbox('Recent Posts', h('ul', { style: 'margin:0;padding-left:18px' }, res.recentPosts.map((p) => h('li', {}, h('a', { href: `#/posts/${p.id}` }, p.title), ' ', h('span', { class: 'help' }, `${fmtDate(p.date)}${p.status === 'draft' ? ' — Draft' : ''}`)))),
        h('p', {}, h('a', { class: 'button', href: '#/posts/new' }, 'Write a new post'))));
    }
    const notices = [];
    if (res.storage.content === 'local') notices.push(h('div', { class: 'notice warn' }, h('p', {}, h('strong', {}, 'Development mode: '), 'changes are saved on this server only. Set GITHUB_TOKEN in DigitalOcean so edits are published to GitHub.')));
    if (res.storage.data === 'local' && res.storage.content !== 'local') notices.push(h('div', { class: 'notice warn' }, h('p', {}, h('strong', {}, 'Appointments and users are not stored permanently. '), 'Set DATA_REPO to your private repository in DigitalOcean.')));
    return shell('dashboard', h('div', {}, h('h1', {}, 'Dashboard'), ...notices,
      h('div', { class: 'welcome' }, h('h2', {}, `Welcome, ${res.user.name}!`),
        h('p', {}, 'Manage the Deva Medical Center website from here. Changes you save are published automatically and appear on devamc.com within a few minutes.'),
        h('p', {}, can('content') ? [h('a', { class: 'button-primary', href: '#/homepage' }, 'Customize the homepage'), ' ', h('a', { class: 'button', href: '#/doctors' }, 'Edit doctors'), ' ', h('a', { class: 'button', href: '/', target: '_blank', rel: 'noopener' }, 'View your site')] : h('a', { class: 'button-primary', href: '#/appointments' }, 'Open appointments'))),
      h('div', { class: 'dash-grid' }, boxes)));
  }

  // ------------------------------------------------------------------ generic list table
  function listTable({ columns, rows, empty }) {
    if (!rows.length) return h('div', { class: 'empty' }, empty || 'Nothing here yet.');
    return h('table', { class: 'widefat' },
      h('thead', {}, h('tr', {}, columns.map((c) => h('th', { class: c.cls || '', scope: 'col' }, c.label)))),
      h('tbody', {}, rows.map((r) => h('tr', {}, columns.map((c) => h('td', { class: c.cls || '' }, c.render(r)))))));
  }
  function searchBox(value, onInput) {
    return h('p', { class: 'search-box' }, h('label', { class: 'sr-only', for: 'search' }, 'Search'), h('input', { id: 'search', type: 'search', value, placeholder: 'Search…', oninput: (e) => onInput(e.target.value) }));
  }

  // ------------------------------------------------------------------ posts
  async function viewPosts() {
    const { data } = await load('posts', true);
    let filter = 'all'; let q = '';
    const tableWrap = h('div');
    const cats = new Map(data.categories.map((c) => [c.id, c.name]));
    const draw = () => {
      const rows = data.posts.filter((p) => (filter === 'all' || p.status === filter) && (!q || p.title.toLowerCase().includes(q.toLowerCase())))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));
      tableWrap.replaceChildren(listTable({
        empty: 'No posts found.',
        rows,
        columns: [
          { label: 'Title', render: (p) => [h('a', { class: 'row-title', href: `#/posts/${p.id}` }, p.title), p.status === 'draft' ? h('span', { class: 'state' }, ' — Draft') : null,
            h('div', { class: 'row-actions' }, h('a', { href: `#/posts/${p.id}` }, 'Edit'), ' | ', p.status === 'published' ? h('a', { href: `/blog/${p.slug}`, target: '_blank', rel: 'noopener' }, 'View') : 'Not public', ' | ',
              h('button', { type: 'button', class: 'button-link danger', onclick: (e) => guard(async () => {
                if (!confirm(`Delete "${p.title}"? This cannot be undone from the dashboard.`)) return;
                const next = clone(data); next.posts = next.posts.filter((x) => x.id !== p.id);
                await save('posts', next, `Delete post: ${p.title}`); route();
              }, e.currentTarget) }, 'Delete'))] },
          { label: 'Author', cls: 'hide-mobile', render: (p) => p.author },
          { label: 'Categories', cls: 'hide-mobile', render: (p) => (p.categoryIds || []).map((id) => cats.get(id)).filter(Boolean).join(', ') || '—' },
          { label: 'Date', render: (p) => [p.status === 'published' ? 'Published' : 'Last modified', h('br'), fmtDate(p.date)] },
        ],
      }));
    };
    draw();
    const count = (s) => data.posts.filter((p) => s === 'all' || p.status === s).length;
    const tabs = h('ul', { class: 'subsubsub' }, [['all', 'All'], ['published', 'Published'], ['draft', 'Drafts']].map(([k, label], i) => h('li', {}, i ? ' | ' : '',
      h('a', { href: '#', class: filter === k ? 'current' : '', onclick: (e) => { e.preventDefault(); filter = k; tabs.querySelectorAll('a').forEach((a) => a.classList.remove('current')); e.target.classList.add('current'); draw(); } }, `${label} (${count(k)})`))));
    return shell('posts', h('div', {}, h('h1', {}, 'Posts', h('a', { class: 'button page-title-action', href: '#/posts/new' }, 'Add New Post')),
      h('div', { class: 'tablenav' }, tabs, searchBox(q, (v) => { q = v; draw(); })), tableWrap));
  }

  async function viewPostEditor(id) {
    const { data } = await load('posts', true);
    const all = clone(data);
    const isNew = id === 'new';
    const post = isNew ? { id: 0, title: '', slug: '', excerpt: '', image: '', author: state.session.user.name, date: today(), categoryIds: [], tags: [], body: '', metaDescription: '', status: 'draft' } : all.posts.find((p) => String(p.id) === id);
    if (!post) return shell('posts', h('div', { class: 'notice err' }, h('p', {}, 'Post not found.')));
    if (isNew) all.posts.push(post);
    let slugTouched = !isNew;
    const slugInput = h('input', { type: 'text', value: post.slug, 'aria-label': 'URL slug', oninput: (e) => { post.slug = slugify(e.target.value); slugTouched = true; markDirty(); } });
    const title = input(post, 'title', { class: 'title-input', placeholder: 'Add title', 'aria-label': 'Title', onchange2: (v) => { if (!slugTouched) { post.slug = slugify(v); slugInput.value = post.slug; } } });
    const tagsText = { v: (post.tags || []).map((t) => t.name).join(', ') };
    const catBox = h('div', {}, all.categories.map((c) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: post.categoryIds.includes(c.id), onchange: (e) => { post.categoryIds = e.target.checked ? [...post.categoryIds, c.id] : post.categoryIds.filter((x) => x !== c.id); markDirty(); } }), c.name)),
      h('p', {}, h('a', { href: '#/categories' }, '+ Manage categories')));
    const doSave = async (status) => {
      if (!post.title.trim()) { toast('Please add a title.', true); return; }
      post.status = status || post.status;
      post.tags = tagsText.v.split(',').map((t) => t.trim()).filter(Boolean).map((name) => ({ name, slug: slugify(name) }));
      if (!post.slug) post.slug = slugify(post.title);
      const saved = await save('posts', all, `${isNew ? 'Add' : 'Update'} post: ${post.title}`);
      const match = saved.posts.find((p) => p.slug === post.slug);
      if (isNew && match) location.hash = `#/posts/${match.id}`; else route();
    };
    const statusSel = select(post, 'status', [['published', 'Published'], ['draft', 'Draft']]);
    function googleBox(p) {
      const box = h('div', {});
      if (!state.session.googleBusiness) return box;
      const draw = (g) => {
        const id = String(p.id);
        const sent = g && g.sent[id], queued = g && g.queue.find((q) => q.postId === id), failed = g && g.failed[id];
        const resend = () => h('button', { type: 'button', class: 'button-link', onclick: (e) => guard(async () => { await api('POST', `/api/google/queue/${id}`); toast('Queued for Google Business Profile.'); draw(await api('GET', '/api/google/status')); }, e.currentTarget) }, sent ? 'Post again' : 'Send now');
        const line = (text, ...extra) => h('p', { class: 'help' }, icon('fab fa-google'), ` ${text} `, ...extra);
        box.replaceChildren(
          g && !g.connected ? line('Google Business Profile is not connected (Settings).') : null,
          checkbox(p, 'postToGoogle', 'Also post to Google Business Profile'),
          sent ? line(`Posted to Google on ${fmtDate(sent.at.slice(0, 10))}.`, sent.url ? h('a', { href: sent.url, target: '_blank', rel: 'noopener' }, 'View') : null, ' ', resend())
            : queued ? line(`Waiting to post to Google${queued.lastError ? `: ${queued.lastError}` : '.'}`)
            : failed ? line(`Could not post to Google: ${failed.error}`, resend())
            : !isNew && p.status === 'published' && g && g.connected ? line('Not on Google.', resend())
            : h('p', { class: 'help' }, 'Posted once, when the post is first published: photo, title, excerpt and a “Learn more” link.'));
      };
      draw(null);
      if (!isNew) api('GET', '/api/google/status').then(draw).catch(() => {});
      return box;
    }
    return shell('posts', h('div', {}, h('h1', {}, isNew ? 'Add New Post' : 'Edit Post', isNew ? null : h('a', { class: 'button page-title-action', href: '#/posts/new' }, 'Add New Post')),
      h('div', { class: 'editor-layout' },
        h('div', {}, title, h('div', { class: 'permalink' }, 'Permalink: ', h('span', {}, 'devamc.com/blog/'), slugInput,
          !isNew && post.status === 'published' ? h('a', { class: 'button button-small', href: `/blog/${post.slug}`, target: '_blank', rel: 'noopener' }, 'View post') : null),
          richEditor(post, 'body', 520),
          postbox('Excerpt', textarea(post, 'excerpt', { rows: 3, 'aria-label': 'Excerpt' }), h('p', { class: 'help' }, 'A short summary shown on the blog list and homepage.')),
          postbox('Search engine description', textarea(post, 'metaDescription', { rows: 2, maxlength: 320, 'aria-label': 'Meta description' }), h('p', { class: 'help' }, 'Shown by Google under the title. About 150 characters.'))),
        h('div', {},
          publishBox({ label: isNew ? 'Publish' : 'Update', onSave: () => doSave(isNew ? 'published' : null),
            content: [field('Status', statusSel), field('Publish date', input(post, 'date', { type: 'date' }), 'Posts dated in the future appear on that day after the next save.'), field('Author', input(post, 'author')),
              googleBox(post),
              isNew ? h('button', { type: 'button', class: 'button', onclick: (e) => guard(() => doSave('draft'), e.currentTarget) }, 'Save Draft') : null],
            onDelete: isNew ? null : async () => { if (!confirm('Delete this post?')) return; all.posts = all.posts.filter((p) => p !== post); await save('posts', all, `Delete post: ${post.title}`); location.hash = '#/posts'; } }),
          postbox('Categories', catBox),
          postbox('Tags', h('input', { type: 'text', value: tagsText.v, style: 'width:100%', 'aria-label': 'Tags', oninput: (e) => { tagsText.v = e.target.value; markDirty(); } }), h('p', { class: 'help' }, 'Separate tags with commas.')),
          postbox('Featured image', imageField(post, 'image'))))));
  }

  async function viewCategories() {
    const { data } = await load('posts', true);
    const all = clone(data);
    const draft = { name: '', slug: '' };
    const used = (id) => all.posts.filter((p) => (p.categoryIds || []).includes(id)).length;
    return shell('posts', h('div', {}, h('h1', {}, 'Categories'),
      h('div', { class: 'editor-layout', style: 'grid-template-columns:300px 1fr' },
        postbox('Add New Category', field('Name', input(draft, 'name')), field('Slug', input(draft, 'slug'), 'The URL-friendly version of the name.'),
          h('button', { type: 'button', class: 'button-primary', onclick: (e) => guard(async () => {
            if (!draft.name.trim()) return toast('Enter a name.', true);
            all.categories.push({ id: nextId(all.categories), name: draft.name.trim(), slug: slugify(draft.slug || draft.name) });
            await save('posts', all, `Add category: ${draft.name}`); route();
          }, e.currentTarget) }, 'Add New Category')),
        h('div', {}, listTable({ rows: all.categories, columns: [
          { label: 'Name', render: (c) => [h('input', { type: 'text', value: c.name, 'aria-label': 'Category name', oninput: (e) => { c.name = e.target.value; markDirty(); } }),
            h('div', { class: 'row-actions' }, h('a', { href: `/blog-category/${c.id}/${c.slug}`, target: '_blank', rel: 'noopener' }, 'View'), ' | ',
              h('button', { type: 'button', class: 'button-link danger', onclick: (e) => guard(async () => {
                if (!confirm(`Delete category "${c.name}"? Posts keep their other categories.`)) return;
                all.categories = all.categories.filter((x) => x !== c);
                all.posts.forEach((p) => { p.categoryIds = (p.categoryIds || []).filter((x) => x !== c.id); });
                await save('posts', all, `Delete category: ${c.name}`); route();
              }, e.currentTarget) }, 'Delete'))] },
          { label: 'Slug', render: (c) => c.slug },
          { label: 'Count', render: (c) => used(c.id) },
        ] }), h('p', {}, h('button', { type: 'button', class: 'button-primary', onclick: (e) => guard(async () => { await save('posts', all, 'Update categories'); route(); }, e.currentTarget) }, 'Save names'))))));
  }

  // ------------------------------------------------------------------ pages
  async function viewPages() {
    const { data } = await load('pages', true);
    return shell('pages', h('div', {}, h('h1', {}, 'Pages', h('a', { class: 'button page-title-action', href: '#/pages/new' }, 'Add New Page')),
      h('div', { class: 'notice' }, h('p', {}, 'The Home, Doctors, Departments, Blog and Contact pages are built automatically from their own sections. Use ', h('a', { href: '#/homepage' }, 'Appearance → Homepage'), ' for the front page.')),
      listTable({ rows: data.pages, columns: [
        { label: 'Title', render: (p) => [h('a', { class: 'row-title', href: `#/pages/${encodeURIComponent(p.slug)}` }, p.title), p.status === 'draft' ? h('span', { class: 'state' }, ' — Draft') : null,
          h('div', { class: 'row-actions' }, h('a', { href: `#/pages/${encodeURIComponent(p.slug)}` }, 'Edit'), ' | ', h('a', { href: `/${p.slug}`, target: '_blank', rel: 'noopener' }, 'View'))] },
        { label: 'Address', render: (p) => `/${p.slug}` },
      ] })));
  }

  async function viewPageEditor(slug) {
    const { data } = await load('pages', true);
    const all = clone(data);
    const isNew = slug === 'new';
    const page = isNew ? { title: '', slug: '', html: '<section class="text-editor-widget-wrapper padding-top-120 padding-bottom-120"><div class="container"><p>Start writing…</p></div></section>', metaDescription: '', status: 'published' } : all.pages.find((p) => p.slug === slug);
    if (!page) return shell('pages', h('div', { class: 'notice err' }, h('p', {}, 'Page not found.')));
    if (isNew) all.pages.push(page);
    const slugInput = h('input', { type: 'text', value: page.slug, 'aria-label': 'URL slug', oninput: (e) => { page.slug = slugify(e.target.value); markDirty(); } });
    const doSave = async () => {
      if (!page.title.trim()) return toast('Please add a title.', true);
      if (!page.slug) page.slug = slugify(page.title);
      await save('pages', all, `${isNew ? 'Add' : 'Update'} page: ${page.title}`);
      if (isNew) location.hash = `#/pages/${encodeURIComponent(page.slug)}`; else route();
    };
    return shell('pages', h('div', {}, h('h1', {}, isNew ? 'Add New Page' : 'Edit Page'),
      h('div', { class: 'editor-layout' },
        h('div', {}, input(page, 'title', { class: 'title-input', placeholder: 'Add title', 'aria-label': 'Title', onchange2: (v) => { if (isNew) { page.slug = slugify(v); slugInput.value = page.slug; } } }),
          h('div', { class: 'permalink' }, 'Permalink: devamc.com/', slugInput),
          h('div', { class: 'notice' }, h('p', {}, 'Tip: these pages keep the site’s layout blocks. Use the ', h('strong', {}, '<> Source code'), ' button to edit the HTML directly.')),
          richEditor(page, 'html', 620),
          postbox('Search engine description', textarea(page, 'metaDescription', { rows: 2, 'aria-label': 'Meta description' }))),
        h('div', {}, publishBox({ label: isNew ? 'Publish' : 'Update', onSave: doSave, content: [field('Status', select(page, 'status', [['published', 'Published'], ['draft', 'Draft (hidden)']])),
          !isNew ? h('p', {}, h('a', { href: `/${page.slug}`, target: '_blank', rel: 'noopener' }, 'View page →')) : null, h('p', { class: 'help' }, 'Add the page to the menu under Appearance → Menus.')],
          onDelete: isNew ? null : async () => { if (!confirm('Delete this page? Links to it will stop working.')) return; all.pages = all.pages.filter((p) => p !== page); await save('pages', all, `Delete page: ${page.title}`); location.hash = '#/pages'; } })))));
  }

  // ------------------------------------------------------------------ doctors
  async function viewDoctors() {
    const { data } = await load('doctors', true);
    const all = clone(data);
    const specs = new Map(all.specialties.map((s) => [s.id, s.name]));
    const move = async (i, d) => { const j = i + d; [all.doctors[i], all.doctors[j]] = [all.doctors[j], all.doctors[i]]; await save('doctors', all, 'Reorder doctors'); route(); };
    return shell('doctors', h('div', {}, h('h1', {}, 'Doctors', h('a', { class: 'button page-title-action', href: '#/doctors/new' }, 'Add New Doctor')),
      h('p', { class: 'help' }, 'Doctors appear on the website in this order. Use the arrows to reorder.'),
      listTable({ rows: all.doctors.map((d, i) => ({ d, i })), empty: 'No doctors yet.', columns: [
        { label: '', cls: 'thumb-cell hide-mobile', render: ({ d }) => h('img', { src: mediaSrc(d.photo), alt: '' }) },
        { label: 'Name', render: ({ d }) => [h('a', { class: 'row-title', href: `#/doctors/${d.id}` }, d.name), d.published === false ? h('span', { class: 'state' }, ' — Hidden') : null, h('div', { class: 'help' }, d.designation),
          h('div', { class: 'row-actions' }, h('a', { href: `#/doctors/${d.id}` }, 'Edit'), ' | ', h('a', { href: `/doctors/${d.slug}/${d.id}`, target: '_blank', rel: 'noopener' }, 'View'))] },
        { label: 'Specialty', cls: 'hide-mobile', render: ({ d }) => specs.get(d.specialtyId) || '—' },
        { label: 'Order', render: ({ i }) => [h('button', { type: 'button', class: 'button button-small', 'aria-label': 'Move up', disabled: i === 0, onclick: (e) => guard(() => move(i, -1), e.currentTarget) }, icon('fas fa-arrow-up')), ' ',
          h('button', { type: 'button', class: 'button button-small', 'aria-label': 'Move down', disabled: i === all.doctors.length - 1, onclick: (e) => guard(() => move(i, 1), e.currentTarget) }, icon('fas fa-arrow-down'))] },
      ] })));
  }

  async function viewDoctorEditor(id) {
    const { data } = await load('doctors', true);
    const all = clone(data);
    const isNew = id === 'new';
    const doc = isNew ? { id: 0, name: '', slug: '', designation: '', specialtyId: null, photo: '', location: 'KG 9 AV 519 Street No 6 Nyarutarama, Kigali - Rwanda', shortDescription: '', bio: '', bookingPhone: '+250 788 333 111', metaDescription: '', published: true } : all.doctors.find((d) => String(d.id) === id);
    if (!doc) return shell('doctors', h('div', { class: 'notice err' }, h('p', {}, 'Doctor not found.')));
    if (isNew) all.doctors.push(doc);
    const slugInput = h('input', { type: 'text', value: doc.slug, 'aria-label': 'URL slug', oninput: (e) => { doc.slug = e.target.value.trim(); markDirty(); } });
    const doSave = async () => {
      if (!doc.name.trim()) return toast('Please enter the doctor’s name.', true);
      if (!doc.slug) doc.slug = slugify(doc.name);
      const saved = await save('doctors', all, `${isNew ? 'Add' : 'Update'} doctor: ${doc.name}`);
      const match = saved.doctors.find((d) => d.slug === doc.slug && d.name === doc.name.trim());
      if (isNew && match) location.hash = `#/doctors/${match.id}`; else route();
    };
    return shell('doctors', h('div', {}, h('h1', {}, isNew ? 'Add New Doctor' : 'Edit Doctor'),
      h('div', { class: 'editor-layout' },
        h('div', {}, input(doc, 'name', { class: 'title-input', placeholder: 'Full name, e.g. Dr. Jane Uwase', 'aria-label': 'Name', onchange2: (v) => { if (isNew) { doc.slug = slugify(v); slugInput.value = doc.slug; } } }),
          h('div', { class: 'permalink' }, 'Permalink: devamc.com/doctors/', slugInput, isNew ? '' : `/${doc.id}`),
          postbox('Profile',
            h('div', { class: 'grid2' }, field('Title shown on the card', input(doc, 'designation'), 'e.g. Dental Surgeon'),
              field('Specialty', select(doc, 'specialtyId', [['', '— None —'], ...all.specialties.map((s) => [s.id, s.name])], { numeric: true }), h('a', { href: '#/specialties' }, 'Manage specialties'))),
            field('Short description', textarea(doc, 'shortDescription', { rows: 4 }), 'Shown at the top of the doctor’s page; the first words also appear on cards.'),
            h('div', { class: 'grid2' }, field('Location', input(doc, 'location')), field('Booking phone', input(doc, 'bookingPhone', { type: 'tel' })))),
          h('div', { class: 'postbox' }, h('h2', {}, 'Biography'), richEditor(doc, 'bio', 380)),
          postbox('Search engine description', textarea(doc, 'metaDescription', { rows: 2 }))),
        h('div', {},
          publishBox({ label: isNew ? 'Publish' : 'Update', onSave: doSave, content: [checkbox(doc, 'published', 'Show on the website'),
            !isNew ? h('p', {}, h('a', { href: `/doctors/${doc.slug}/${doc.id}`, target: '_blank', rel: 'noopener' }, 'View profile →')) : null,
            h('p', { class: 'help' }, 'Working hours are edited on the ', h('a', { href: '#/schedule' }, 'Schedule'), ' page.')],
            onDelete: isNew ? null : async () => {
              if (!confirm(`Delete ${doc.name}? Their profile page will be removed. To hide them temporarily, untick “Show on the website” instead.`)) return;
              all.doctors = all.doctors.filter((d) => d !== doc);
              all.schedule.forEach((r) => { if (r.doctorId === doc.id) r.doctorId = null; });
              await save('doctors', all, `Delete doctor: ${doc.name}`); location.hash = '#/doctors';
            } }),
          postbox('Photo', imageField(doc, 'photo'), h('p', { class: 'help' }, 'A portrait photo works best (about 450 × 550 px).'))))));
  }

  // ------------------------------------------------------------------ team (public "Our Team" page)
  const TEAM_GROUPS = ['Leadership', 'Reception', 'Nursing', 'Laboratory', 'Administration', 'Our team'];
  async function viewTeam() {
    const { data } = await load('team', true);
    const all = clone(data); all.members = all.members || [];
    const move = async (i, d) => { const j = i + d; [all.members[i], all.members[j]] = [all.members[j], all.members[i]]; await save('team', all, 'Reorder team'); route(); };
    const shown = all.members.filter((m) => m.published !== false).length;
    return shell('team', h('div', {}, h('h1', {}, 'Team', h('a', { class: 'button page-title-action', href: '#/team/new' }, 'Add New Person')),
      h('p', { class: 'help' }, shown ? ['The ', h('a', { href: '/our-team', target: '_blank', rel: 'noopener' }, 'Our Team page'), ' shows these people in this order, grouped by their group. Doctors have their own page.']
        : 'Add the owner, receptionists and other staff here. The “Our Team” page appears on the website, and in the menu under About Deva, once the first person is saved and shown.'),
      postbox('Introduction at the top of the page', textarea(all, 'intro', { rows: 3, maxlength: 800, placeholder: 'e.g. Behind every visit is a team that cares. Meet the people who welcome you, organise your care and keep Deva running.' }),
        h('button', { type: 'button', class: 'button', onclick: (e) => guard(async () => { await save('team', all, 'Update team introduction'); toast('Introduction saved.'); }, e.currentTarget) }, 'Save introduction')),
      listTable({ rows: all.members.map((m, i) => ({ m, i })), empty: 'No one added yet.', columns: [
        { label: '', cls: 'thumb-cell hide-mobile', render: ({ m }) => (m.photo ? h('img', { src: mediaSrc(m.photo), alt: '' }) : '') },
        { label: 'Name', render: ({ m }) => [h('a', { class: 'row-title', href: `#/team/${m.id}` }, m.name), m.published === false ? h('span', { class: 'state' }, ' — Hidden') : null, h('div', { class: 'help' }, m.role),
          h('div', { class: 'row-actions' }, h('a', { href: `#/team/${m.id}` }, 'Edit'))] },
        { label: 'Group', cls: 'hide-mobile', render: ({ m }) => m.group || 'Our team' },
        { label: 'Order', render: ({ i }) => [h('button', { type: 'button', class: 'button button-small', 'aria-label': 'Move up', disabled: i === 0, onclick: (e) => guard(() => move(i, -1), e.currentTarget) }, icon('fas fa-arrow-up')), ' ',
          h('button', { type: 'button', class: 'button button-small', 'aria-label': 'Move down', disabled: i === all.members.length - 1, onclick: (e) => guard(() => move(i, 1), e.currentTarget) }, icon('fas fa-arrow-down'))] },
      ] })));
  }

  async function viewTeamEditor(id) {
    const { data } = await load('team', true);
    const all = clone(data); all.members = all.members || [];
    const isNew = id === 'new';
    const m = isNew ? { id: 0, name: '', role: '', group: 'Reception', photo: '', bio: '', published: true } : all.members.find((x) => String(x.id) === id);
    if (!m) return shell('team', h('div', { class: 'notice err' }, h('p', {}, 'Person not found.')));
    if (isNew) all.members.push(m);
    const doSave = async () => {
      if (!String(m.name).trim()) return toast('Please enter the name.', true);
      const saved = await save('team', all, `${isNew ? 'Add' : 'Update'} team member: ${m.name}`);
      const match = (saved.members || []).filter((x) => x.name === String(m.name).trim()).pop();
      if (isNew && match) location.hash = `#/team/${match.id}`; else route();
    };
    return shell('team', h('div', {}, h('h1', {}, isNew ? 'Add Team Member' : 'Edit Team Member'),
      h('div', { class: 'editor-layout' },
        h('div', {}, input(m, 'name', { class: 'title-input', placeholder: 'Full name, e.g. Aline Uwase', 'aria-label': 'Name' }),
          postbox('Details',
            h('div', { class: 'grid2' }, field('Role', input(m, 'role', { placeholder: 'e.g. Receptionist' }), 'Shown under the name.'),
              field('Group', input(m, 'group', { list: 'team-groups' }), 'People with the same group are shown together, e.g. Leadership, Reception.')),
            h('datalist', { id: 'team-groups' }, TEAM_GROUPS.map((g) => h('option', { value: g }))),
            field('Short introduction (optional)', textarea(m, 'bio', { rows: 4, maxlength: 600 }), 'One or two sentences, e.g. languages spoken or years at Deva.'))),
        h('div', {},
          publishBox({ label: isNew ? 'Publish' : 'Update', onSave: doSave, content: [checkbox(m, 'published', 'Show on the website'),
            h('p', { class: 'help' }, 'Only add people who have agreed to have their name and photo on the website.')],
            onDelete: isNew ? null : async () => {
              if (!confirm(`Remove ${m.name} from the team page?`)) return;
              all.members = all.members.filter((x) => x !== m);
              await save('team', all, `Remove team member: ${m.name}`); location.hash = '#/team';
            } }),
          postbox('Photo', imageField(m, 'photo'), h('p', { class: 'help' }, 'A portrait photo works best (about 450 × 560 px). Without a photo, their initials are shown.'))))));
  }

  // ------------------------------------------------------------------ schedule calendar
  const DAYS = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];
  const JS_DAY = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const CLINIC_TZ = 'Africa/Kigali';
  const clinicToday = () => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: CLINIC_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch { return today(); } };
  const utcDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const isoAdd = (iso, n) => { const d = utcDate(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dayKeyOf = (iso) => JS_DAY[utcDate(iso).getUTCDay()];
  const dateLabel = (iso, opts) => utcDate(iso).toLocaleDateString(undefined, { timeZone: 'UTC', ...opts });
  const fmtTime = (hhmm) => { const [hh, mm] = hhmm.split(':').map(Number); return `${hh % 12 || 12}:${String(mm).padStart(2, '0')}${hh >= 12 ? 'pm' : 'am'}`; };
  const fmtSlots = (slots) => (slots.length ? slots.map((s) => `${fmtTime(s.start)}–${fmtTime(s.end)}`).join(', ') : 'Day off');
  const rangeLabel = (e) => (e.from === e.to ? dateLabel(e.from, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    : `${dateLabel(e.from, { day: 'numeric', month: 'short' })} – ${dateLabel(e.to, { day: 'numeric', month: 'short', year: 'numeric' })}`);
  const newRowId = (prefix) => `${prefix}_${Math.random().toString(16).slice(2, 10).padEnd(8, '0')}`;
  function availability(all, row, iso) {
    const ex = (all.exceptions || []).filter((e) => e.scheduleId === row.id && e.from <= iso && iso <= e.to).sort((a) => (a.kind === 'off' ? -1 : 1))[0];
    if (ex) return { slots: ex.kind === 'off' ? [] : ex.slots, ex };
    return { slots: (row.week && row.week[dayKeyOf(iso)]) || [], ex: null };
  }
  const shortName = (name) => String(name || '').replace(/^(prof\.?\s*)?(dr\.?\s*)?/i, '').replace(/^(dr\.?\s*)/i, '').trim();

  // Edits a list of {start,end} shifts in place.
  function slotsEditor(slots, onChange) {
    const box = h('div', { class: 'slots' });
    const draw = () => {
      box.replaceChildren(
        ...slots.map((s, i) => h('div', { class: 'slot' },
          h('input', { type: 'time', value: s.start, 'aria-label': 'Start time', step: 300, oninput: (e) => { s.start = e.target.value; onChange(); } }),
          h('span', {}, 'to'),
          h('input', { type: 'time', value: s.end, 'aria-label': 'End time', step: 300, oninput: (e) => { s.end = e.target.value; onChange(); } }),
          h('button', { type: 'button', class: 'icon-btn', title: 'Remove shift', 'aria-label': 'Remove shift', onclick: () => { slots.splice(i, 1); onChange(); draw(); } }, icon('fas fa-times')))),
        slots.length < 4 ? h('button', { type: 'button', class: 'button-link', onclick: () => { const last = slots[slots.length - 1]; slots.push(last ? { start: last.end, end: last.end < '20:00' ? '20:00' : '23:00' } : { start: '08:30', end: '17:30' }); onChange(); draw(); } }, slots.length ? '+ Add shift' : '+ Working') : null);
    };
    draw();
    return box;
  }

  function validWeek(all) {
    for (const r of all.schedule) {
      if (!r.doctor.trim()) return 'Every row needs a doctor name.';
      for (const [k, name] of DAYS) for (const s of r.week[k]) {
        if (!s.start || !s.end) return `${r.doctor}, ${name}: fill in both times or remove the shift.`;
        if (s.end <= s.start) return `${r.doctor}, ${name}: the shift ends before it starts.`;
      }
    }
    return null;
  }

  async function viewSchedule(params) {
    const { data } = await load('doctors', true);
    const all = clone(data);
    all.exceptions = all.exceptions || [];
    const tab = params.get('tab') || 'calendar';
    const persist = async (summary) => { const saved = await save('doctors', all, summary); Object.assign(all, clone(saved)); };

    const tabs = h('nav', { class: 'nav-tab-wrapper', 'aria-label': 'Schedule views' },
      [['calendar', 'Calendar'], ['hours', 'Weekly hours'], ['leave', 'Leave & special days']].map(([k, label]) => h('a', { href: `#/schedule?tab=${k}`, class: `nav-tab${tab === k ? ' nav-tab-active' : ''}`, 'aria-current': tab === k ? 'page' : null }, label)));

    let body;
    if (tab === 'hours') body = weeklyHours(all, persist);
    else if (tab === 'leave') body = leaveList(all, persist);
    else body = monthCalendar(all, persist, params);
    return shell('doctors', h('div', {}, h('h1', {}, 'Doctors Schedule', h('button', { type: 'button', class: 'button page-title-action', onclick: () => openLeaveModal(all, persist, {}) }, icon('fas fa-plus'), ' Add leave or special day')),
      h('p', { class: 'help' }, 'The usual weekly hours show on the homepage and on each doctor’s page. Leave and special days override them for those dates, and the booking forms won’t accept a date when the doctor is away.'),
      tabs, body));
  }

  function monthCalendar(all, persist, params) {
    const todayIso = clinicToday();
    let month = /^\d{4}-\d{2}$/.test(params.get('month') || '') ? params.get('month') : todayIso.slice(0, 7);
    let filter = params.get('doctor') || '';
    const grid = h('div', { class: 'cal-grid', role: 'grid' });
    const title = h('h2', { class: 'cal-title' });
    const draw = () => {
      const first = `${month}-01`;
      const offset = (utcDate(first).getUTCDay() + 6) % 7;
      const start = isoAdd(first, -offset);
      title.textContent = utcDate(first).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'long', year: 'numeric' });
      const rows = all.schedule.filter((r) => !filter || r.id === filter);
      const cells = [];
      for (let i = 0; i < 42; i++) {
        const iso = isoAdd(start, i);
        if (i >= 35 && iso.slice(0, 7) !== month) break;
        const inMonth = iso.slice(0, 7) === month;
        const statuses = rows.map((r) => ({ r, ...availability(all, r, iso) }));
        const working = statuses.filter((s) => s.slots.length);
        const changes = statuses.filter((s) => s.ex);
        const items = filter
          ? statuses.map((s) => h('div', { class: `chip ${s.ex ? (s.ex.kind === 'off' ? 'chip-off' : 'chip-special') : s.slots.length ? 'chip-work' : 'chip-none'}` }, s.ex && s.ex.kind === 'off' ? (s.ex.note || 'Not available') : fmtSlots(s.slots)))
          : [working.length ? h('div', { class: 'chip chip-work' }, `${working.length} working`) : h('div', { class: 'chip chip-none' }, 'Nobody scheduled'),
            ...changes.slice(0, 3).map((s) => h('div', { class: `chip ${s.ex.kind === 'off' ? 'chip-off' : 'chip-special'}`, title: s.r.doctor }, `${shortName(s.r.doctor)}: ${s.ex.kind === 'off' ? 'off' : 'special'}`)),
            changes.length > 3 ? h('div', { class: 'chip chip-none' }, `+${changes.length - 3} more`) : null];
        cells.push(h('button', { type: 'button', role: 'gridcell', class: `cal-day${inMonth ? '' : ' other'}${iso === todayIso ? ' today' : ''}${iso < todayIso ? ' past' : ''}`, 'aria-label': dateLabel(iso, { weekday: 'long', day: 'numeric', month: 'long' }), onclick: () => openDayModal(all, persist, iso, filter) },
          h('span', { class: 'num' }, String(Number(iso.slice(8)))), ...items));
      }
      grid.replaceChildren(...DAYS.map(([, n]) => h('div', { class: 'cal-head', role: 'columnheader' }, n.slice(0, 3))), ...cells);
    };
    const shift = (n) => { const [y, m] = month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); month = d.toISOString().slice(0, 7); history.replaceState(null, '', `#/schedule?tab=calendar&month=${month}${filter ? `&doctor=${filter}` : ''}`); draw(); };
    const doctorSel = h('select', { 'aria-label': 'Show doctor', onchange: (e) => { filter = e.target.value; history.replaceState(null, '', `#/schedule?tab=calendar&month=${month}${filter ? `&doctor=${filter}` : ''}`); draw(); } },
      h('option', { value: '' }, 'All doctors'), all.schedule.map((r) => h('option', { value: r.id }, r.doctor)));
    doctorSel.value = filter;
    draw();
    return h('div', { class: 'postbox cal' }, h('div', { class: 'cal-bar' },
      h('div', { class: 'cal-nav' }, h('button', { type: 'button', class: 'button', 'aria-label': 'Previous month', onclick: () => shift(-1) }, icon('fas fa-chevron-left')), title,
        h('button', { type: 'button', class: 'button', 'aria-label': 'Next month', onclick: () => shift(1) }, icon('fas fa-chevron-right')),
        h('button', { type: 'button', class: 'button', onclick: () => { month = todayIso.slice(0, 7); shift(0); } }, 'Today')),
      doctorSel),
    h('div', { class: 'cal-scroll' }, grid),
    h('p', { class: 'cal-legend' }, h('span', { class: 'chip chip-work' }, 'Working'), h('span', { class: 'chip chip-special' }, 'Special hours'), h('span', { class: 'chip chip-off' }, 'Not available'), ' Click a day to see who is in and to change it.'));
  }

  function modal(title, body, footer, small = true) {
    const close = () => bd.remove();
    const bd = h('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === bd) close(); } },
      h('div', { class: `modal${small ? ' small' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('header', {}, h('h2', {}, title), h('button', { type: 'button', 'aria-label': 'Close', onclick: close }, '×')),
        h('div', { class: 'body' }, body), footer ? h('footer', {}, footer(close)) : null));
    document.body.append(bd);
    const first = bd.querySelector('input,select,textarea,button.button-primary');
    if (first) first.focus();
    return close;
  }

  function openDayModal(all, persist, iso, filter) {
    const rows = all.schedule.filter((r) => !filter || r.id === filter);
    const list = h('table', { class: 'widefat' }, h('tbody', {}, rows.map((r) => {
      const a = availability(all, r, iso);
      return h('tr', {},
        h('td', {}, h('strong', {}, r.doctor), h('div', { class: 'help' }, r.speciality)),
        h('td', {}, a.ex ? h('span', { class: `chip ${a.ex.kind === 'off' ? 'chip-off' : 'chip-special'}` }, a.ex.kind === 'off' ? (a.ex.note || 'Not available') : `${fmtSlots(a.slots)}${a.ex.note ? ` · ${a.ex.note}` : ''}`)
          : h('span', { class: `chip ${a.slots.length ? 'chip-work' : 'chip-none'}` }, fmtSlots(a.slots))),
        h('td', { style: 'text-align:right;white-space:nowrap' }, a.ex
          ? h('button', { type: 'button', class: 'button-link danger', onclick: (e) => guard(async () => {
            const ex = a.ex;
            if (ex.from !== ex.to && !confirm(`This entry covers ${rangeLabel(ex)}. Remove all of it?`)) return;
            all.exceptions = all.exceptions.filter((x) => x.id !== ex.id); await persist(`Remove ${ex.kind === 'off' ? 'leave' : 'special hours'} for ${r.doctor}`); close(); route();
          }, e.currentTarget) }, 'Remove change')
          : h('span', {}, h('button', { type: 'button', class: 'button button-small', onclick: () => { close(); openLeaveModal(all, persist, { scheduleId: r.id, from: iso, to: iso, kind: 'off' }); } }, 'Mark off'), ' ',
            h('button', { type: 'button', class: 'button button-small', onclick: () => { close(); openLeaveModal(all, persist, { scheduleId: r.id, from: iso, to: iso, kind: 'hours', slots: a.slots.length ? clone(a.slots) : [{ start: '08:30', end: '17:30' }] }); } }, 'Change hours'))));
    })));
    const close = modal(dateLabel(iso, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), h('div', {}, list),
      (c) => [h('button', { type: 'button', class: 'button', onclick: () => { c(); openLeaveModal(all, persist, { from: iso, to: iso, kind: 'off', allDoctors: true, note: 'Clinic closed' }); } }, 'Close clinic this day'), h('button', { type: 'button', class: 'button-primary', onclick: c }, 'Done')], false);
  }

  function openLeaveModal(all, persist, preset) {
    const todayIso = clinicToday();
    const form = { scheduleId: preset.scheduleId || (all.schedule[0] && all.schedule[0].id) || '', from: preset.from || todayIso, to: preset.to || preset.from || todayIso, kind: preset.kind || 'off', slots: preset.slots || [{ start: '08:30', end: '17:30' }], note: preset.note || '', allDoctors: Boolean(preset.allDoctors) };
    const hoursBox = h('div', { hidden: form.kind !== 'hours' }, field('Hours on these days', slotsEditor(form.slots, () => {})));
    const doctorField = field('Doctor', select(form, 'scheduleId', all.schedule.map((r) => [r.id, `${r.doctor} — ${r.speciality}`])));
    doctorField.hidden = form.allDoctors;
    const body = h('div', {},
      h('label', { class: 'check', style: 'margin-bottom:12px' }, h('input', { type: 'checkbox', checked: form.allDoctors, onchange: (e) => { form.allDoctors = e.target.checked; doctorField.hidden = form.allDoctors; } }), 'All doctors (clinic closed, public holiday)'),
      doctorField,
      h('div', { class: 'grid2' }, field('From', input(form, 'from', { type: 'date' })), field('To (inclusive)', input(form, 'to', { type: 'date' }))),
      h('div', { class: 'field' }, h('div', { class: 'label' }, 'Type'),
        h('label', { class: 'check' }, h('input', { type: 'radio', name: 'kind', checked: form.kind === 'off', onchange: () => { form.kind = 'off'; hoursBox.hidden = true; } }), 'Not available (leave, training, holiday)'),
        h('label', { class: 'check' }, h('input', { type: 'radio', name: 'kind', checked: form.kind === 'hours', onchange: () => { form.kind = 'hours'; hoursBox.hidden = false; } }), 'Different hours on these days')),
      hoursBox,
      field('Note shown on the website (optional)', input(form, 'note', { maxlength: 60, placeholder: 'e.g. Annual leave, Public holiday, Conference' })));
    modal(preset.allDoctors ? 'Close the clinic' : 'Add leave or special day', body, (close) => [
      h('button', { type: 'button', class: 'button', onclick: close }, 'Cancel'),
      h('button', { type: 'button', class: 'button-primary', onclick: (e) => guard(async () => {
        if (!form.from) return toast('Choose a start date.', true);
        if (!form.to || form.to < form.from) form.to = form.from;
        if (form.kind === 'hours') {
          if (!form.slots.length) return toast('Add at least one shift.', true);
          if (form.slots.some((s) => !s.start || !s.end || s.end <= s.start)) return toast('Each shift needs a start time before its end time.', true);
        }
        const targets = form.allDoctors ? all.schedule.map((r) => r.id) : [form.scheduleId];
        if (!targets[0]) return toast('Choose a doctor.', true);
        for (const id of targets) all.exceptions.push({ id: newRowId('x'), scheduleId: id, from: form.from, to: form.to, kind: form.kind, slots: form.kind === 'hours' ? clone(form.slots) : [], note: form.note.trim() });
        const who = form.allDoctors ? 'all doctors' : all.schedule.find((r) => r.id === form.scheduleId).doctor;
        await persist(`${form.kind === 'off' ? 'Leave' : 'Special hours'} for ${who}: ${form.from}${form.to !== form.from ? ` to ${form.to}` : ''}`);
        close(); route();
      }, e.currentTarget) }, 'Save'),
    ]);
  }

  function leaveList(all, persist) {
    const todayIso = clinicToday();
    let showPast = false;
    const wrap = h('div');
    const byId = new Map(all.schedule.map((r) => [r.id, r]));
    const draw = () => {
      // Entries that are identical apart from the doctor (e.g. a clinic closure) are shown as one row.
      const groups = new Map();
      for (const e of all.exceptions.filter((x) => showPast || x.to >= todayIso)) {
        const key = JSON.stringify([e.from, e.to, e.kind, e.slots, e.note]);
        if (!groups.has(key)) groups.set(key, { ...e, items: [] });
        groups.get(key).items.push(e);
      }
      const rows = [...groups.values()].sort((a, b) => a.from.localeCompare(b.from));
      const who = (g) => (g.items.length === all.schedule.length && all.schedule.length > 1 ? h('strong', {}, 'All doctors')
        : g.items.map((e) => (byId.get(e.scheduleId) || {}).doctor || '—').join(', '));
      wrap.replaceChildren(listTable({ rows, empty: showPast ? 'No leave or special days yet.' : 'No upcoming leave or special days. Use “Add leave or special day”, or click a day in the calendar.', columns: [
        { label: 'Doctor', render: who },
        { label: 'Dates', render: (g) => [rangeLabel(g), g.to < todayIso ? h('span', { class: 'state' }, ' — Past') : null] },
        { label: 'Change', render: (g) => h('span', { class: `chip ${g.kind === 'off' ? 'chip-off' : 'chip-special'}` }, g.kind === 'off' ? 'Not available' : fmtSlots(g.slots)) },
        { label: 'Note', cls: 'hide-mobile', render: (g) => g.note || '—' },
        { label: '', render: (g) => h('button', { type: 'button', class: 'button-link danger', onclick: (ev) => guard(async () => {
          if (!confirm(`Remove this entry (${rangeLabel(g)})${g.items.length > 1 ? ` for ${g.items.length} doctors` : ''}?`)) return;
          const ids = new Set(g.items.map((e) => e.id));
          all.exceptions = all.exceptions.filter((x) => !ids.has(x.id)); await persist('Remove schedule change'); route();
        }, ev.currentTarget) }, 'Remove') },
      ] }), h('p', {}, h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: showPast, onchange: (e) => { showPast = e.target.checked; draw(); } }), 'Show past entries')));
    };
    draw();
    return wrap;
  }

  function weeklyHours(all, persist) {
    const box = h('div');
    const draw = () => box.replaceChildren(...all.schedule.map((r, i) => h('div', { class: 'postbox hours-card' },
      h('div', { class: 'hours-head' },
        h('div', { class: 'grid3', style: 'flex:1' },
          field('Doctor name', input(r, 'doctor')), field('Speciality', input(r, 'speciality')),
          field('Doctor profile', select(r, 'doctorId', [['', 'Not linked'], ...all.doctors.map((d) => [d.id, d.name])], { numeric: true }), 'Shows these hours on the profile and checks bookings.'),
          field('Online booking', checkbox(r, 'online', 'Patients can book online'), 'Untick to take bookings by phone only. The hours still show.'),
          field('Online bookings end by', input(r, 'bookUntil', { type: 'time', step: 1800 }), 'Optional. The last online appointment ends by this time, e.g. 16:00 if the doctor leaves at 17:00. Leave empty to use the full hours.')),
        h('div', { class: 'item-tools' },
          h('button', { type: 'button', title: 'Move up', 'aria-label': 'Move up', disabled: i === 0, onclick: () => { [all.schedule[i - 1], all.schedule[i]] = [all.schedule[i], all.schedule[i - 1]]; markDirty(); draw(); } }, icon('fas fa-arrow-up')),
          h('button', { type: 'button', class: 'remove', title: 'Remove doctor from schedule', 'aria-label': 'Remove doctor from schedule', onclick: () => { if (confirm(`Remove ${r.doctor || 'this row'} from the schedule? Their leave entries go too.`)) { all.exceptions = all.exceptions.filter((e) => e.scheduleId !== r.id); all.schedule.splice(i, 1); markDirty(); draw(); } } }, icon('fas fa-trash-alt')))),
      h('div', { class: 'week' }, DAYS.map(([k, name]) => h('div', { class: `weekday${r.week[k].length ? '' : ' off'}` },
        h('div', { class: 'weekday-name' }, name),
        slotsEditor(r.week[k], () => { markDirty(); }),
        k === 'mon' ? h('button', { type: 'button', class: 'button-link', title: 'Copy Monday’s hours to Tuesday–Friday', onclick: () => { for (const d of ['tue', 'wed', 'thu', 'fri']) r.week[d] = clone(r.week.mon); markDirty(); draw(); } }, 'Copy to Tue–Fri') : null))))),
    h('p', {}, h('button', { type: 'button', class: 'button', onclick: () => { all.schedule.push({ id: newRowId('s'), speciality: '', doctor: '', doctorId: null, week: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] } }); markDirty(); draw(); } }, icon('fas fa-plus'), ' Add doctor to schedule')));
    draw();
    return h('div', {}, box, h('p', { class: 'sticky-save' }, h('button', { type: 'button', class: 'button-primary', onclick: (e) => guard(async () => {
      const problem = validWeek(all);
      if (problem) return toast(problem, true);
      await persist('Update weekly hours'); route();
    }, e.currentTarget) }, 'Save weekly hours')));
  }

  async function viewSpecialties() {
    const { data } = await load('doctors', true);
    const all = clone(data);
    const draft = { name: '' };
    return shell('doctors', h('div', {}, h('h1', {}, 'Specialties'),
      h('div', { class: 'editor-layout', style: 'grid-template-columns:300px 1fr' },
        postbox('Add New Specialty', field('Name', input(draft, 'name')), h('button', { type: 'button', class: 'button-primary', onclick: (e) => guard(async () => {
          if (!draft.name.trim()) return toast('Enter a name.', true);
          all.specialties.push({ id: nextId(all.specialties), name: draft.name.trim(), slug: slugify(draft.name) });
          await save('doctors', all, `Add specialty: ${draft.name}`); route();
        }, e.currentTarget) }, 'Add Specialty')),
        h('div', {}, listTable({ rows: all.specialties, columns: [
          { label: 'Name', render: (s) => [h('input', { type: 'text', value: s.name, 'aria-label': 'Specialty name', oninput: (e) => { s.name = e.target.value; markDirty(); } }),
            h('div', { class: 'row-actions' }, h('button', { type: 'button', class: 'button-link danger', onclick: (e) => guard(async () => {
              if (!confirm(`Delete "${s.name}"? Doctors in it will have no specialty.`)) return;
              all.specialties = all.specialties.filter((x) => x !== s);
              all.doctors.forEach((d) => { if (d.specialtyId === s.id) d.specialtyId = null; });
              await save('doctors', all, `Delete specialty: ${s.name}`); route();
            }, e.currentTarget) }, 'Delete'))] },
          { label: 'Doctors', render: (s) => all.doctors.filter((d) => d.specialtyId === s.id).length },
          { label: 'Address', cls: 'hide-mobile', render: (s) => `/doctors-category/${s.id}/${s.slug}` },
        ] }), h('p', {}, h('button', { type: 'button', class: 'button-primary', onclick: (e) => guard(async () => { await save('doctors', all, 'Update specialties'); route(); }, e.currentTarget) }, 'Save names'))))));
  }

  // ------------------------------------------------------------------ departments
  async function viewDepartments() {
    const { data } = await load('departments', true);
    const all = clone(data);
    const move = async (i, d) => { const j = i + d; [all.departments[i], all.departments[j]] = [all.departments[j], all.departments[i]]; await save('departments', all, 'Reorder departments'); route(); };
    return shell('departments', h('div', {}, h('h1', {}, 'Departments', h('a', { class: 'button page-title-action', href: '#/departments/new' }, 'Add New Department')),
      listTable({ rows: all.departments.map((d, i) => ({ d, i })), columns: [
        { label: '', cls: 'thumb-cell hide-mobile', render: ({ d }) => h('img', { src: mediaSrc(d.image), alt: '' }) },
        { label: 'Title', render: ({ d }) => [h('a', { class: 'row-title', href: `#/departments/${d.id}` }, d.title), d.published === false ? h('span', { class: 'state' }, ' — Hidden') : null,
          h('div', { class: 'row-actions' }, h('a', { href: `#/departments/${d.id}` }, 'Edit'), ' | ', h('a', { href: `/departments/${d.slug}`, target: '_blank', rel: 'noopener' }, 'View'))] },
        { label: 'Summary', cls: 'hide-mobile', render: ({ d }) => d.excerpt },
        { label: 'Order', render: ({ i }) => [h('button', { type: 'button', class: 'button button-small', 'aria-label': 'Move up', disabled: i === 0, onclick: (e) => guard(() => move(i, -1), e.currentTarget) }, icon('fas fa-arrow-up')), ' ',
          h('button', { type: 'button', class: 'button button-small', 'aria-label': 'Move down', disabled: i === all.departments.length - 1, onclick: (e) => guard(() => move(i, 1), e.currentTarget) }, icon('fas fa-arrow-down'))] },
      ] })));
  }

  async function viewDepartmentEditor(id) {
    const { data } = await load('departments', true);
    const all = clone(data);
    const isNew = id === 'new';
    const dep = isNew ? { id: 0, title: '', slug: '', excerpt: '', image: '', body: '', metaDescription: '', published: true } : all.departments.find((d) => String(d.id) === id);
    if (!dep) return shell('departments', h('div', { class: 'notice err' }, h('p', {}, 'Department not found.')));
    if (isNew) all.departments.push(dep);
    const slugInput = h('input', { type: 'text', value: dep.slug, 'aria-label': 'URL slug', oninput: (e) => { dep.slug = slugify(e.target.value); markDirty(); } });
    const doSave = async () => {
      if (!dep.title.trim()) return toast('Please add a title.', true);
      if (!dep.slug) dep.slug = slugify(dep.title);
      const saved = await save('departments', all, `${isNew ? 'Add' : 'Update'} department: ${dep.title}`);
      const match = saved.departments.find((d) => d.slug === dep.slug);
      if (isNew && match) location.hash = `#/departments/${match.id}`; else route();
    };
    return shell('departments', h('div', {}, h('h1', {}, isNew ? 'Add New Department' : 'Edit Department'),
      h('div', { class: 'editor-layout' },
        h('div', {}, input(dep, 'title', { class: 'title-input', placeholder: 'Department name', 'aria-label': 'Title', onchange2: (v) => { if (isNew) { dep.slug = slugify(v); slugInput.value = dep.slug; } } }),
          h('div', { class: 'permalink' }, 'Permalink: devamc.com/departments/', slugInput, !isNew ? h('span', { class: 'help' }, ' Changing this breaks existing links.') : null),
          richEditor(dep, 'body', 480),
          postbox('Summary', textarea(dep, 'excerpt', { rows: 3 }), h('p', { class: 'help' }, 'Shown on the department cards.')),
          postbox('Search engine description', textarea(dep, 'metaDescription', { rows: 2 }))),
        h('div', {}, publishBox({ label: isNew ? 'Publish' : 'Update', onSave: doSave, content: [checkbox(dep, 'published', 'Show on the website'), !isNew ? h('p', {}, h('a', { href: `/departments/${dep.slug}`, target: '_blank', rel: 'noopener' }, 'View department →')) : null],
          onDelete: isNew ? null : async () => { if (!confirm(`Delete ${dep.title}?`)) return; all.departments = all.departments.filter((d) => d !== dep); await save('departments', all, `Delete department: ${dep.title}`); location.hash = '#/departments'; } }),
        postbox('Image', imageField(dep, 'image'))))));
  }

  // ------------------------------------------------------------------ homepage
  async function viewHomepage() {
    const { data } = await load('home', true);
    const home = clone(data);
    const sec = home.sections;
    const sectionBox = (key, label, extra) => postbox(label, checkbox(sec[key], 'visible', 'Show this section'),
      sec[key].title !== undefined ? h('div', { class: 'grid2' }, field('Small heading', input(sec[key], 'subtitle')), field('Heading', input(sec[key], 'title'))) : null, extra || null);
    return shell('appearance', h('div', {}, h('h1', {}, 'Homepage'),
      h('p', { class: 'help' }, 'Doctors, departments, the schedule and blog posts come from their own sections; here you choose headings and what is shown.'),
      postbox('Slider', repeater(home.slides, (s) => h('div', {},
        h('div', { class: 'grid2' }, field('Small heading', input(s, 'subtitle')), field('Heading', input(s, 'title'))),
        field('Text', textarea(s, 'description', { rows: 2 })),
        h('div', { class: 'grid2' }, field('Button 1 label', input(s, 'primaryLabel')), field('Button 1 link', input(s, 'primaryUrl'))),
        h('div', { class: 'grid2' }, field('Button 2 label', input(s, 'secondaryLabel')), field('Button 2 link', input(s, 'secondaryUrl'))),
        field('Background image', imageField(s, 'image'))),
      () => ({ subtitle: 'We Are Here To Help!', title: '', description: '', image: '', primaryLabel: 'Book Appointment', primaryUrl: '/contact', secondaryLabel: 'Read More', secondaryUrl: '/clinic' }), 'Add slide', (s, i) => `Slide ${i + 1}: ${s.title || 'untitled'}`)),
      postbox('About', h('div', { class: 'grid2' }, field('Small heading', input(home.about, 'subtitle')), field('Heading', input(home.about, 'title'))),
        h('div', { class: 'field' }, h('div', { class: 'label' }, 'Text'), richEditor(home.about, 'html', 320)),
        h('div', { class: 'grid2' }, field('Button label', input(home.about, 'buttonLabel')), field('Button link', input(home.about, 'buttonUrl'))),
        h('div', { class: 'grid2' }, field('Main image', imageField(home.about, 'image')), field('Small image', imageField(home.about, 'imageSmall')))),
      sectionBox('insurances', 'Insurance partners', h('p', { class: 'help' }, 'Partner logos are managed in ', h('a', { href: '#/settings' }, 'Settings → Insurance partners'), '. The section is hidden while the list is empty.')),
      sectionBox('departments', 'Departments', field('How many to show', input(sec.departments, 'limit', { type: 'number', min: 1, max: 12 }))),
      sectionBox('doctors', 'Doctors carousel'),
      sectionBox('schedule', 'Doctors schedule', h('p', {}, h('a', { href: '#/schedule' }, 'Edit the schedule →'))),
      postbox('Numbers', checkbox(sec.counters, 'visible', 'Show this section'), field('Background image', imageField(sec.counters, 'image')),
        repeater(home.counters, (c) => h('div', { class: 'grid3' }, field('Number', input(c, 'value')), field('After the number', input(c, 'suffix')), field('Label', input(c, 'label'))),
          () => ({ icon: 'fas fa-users', value: '0', suffix: '+', label: '' }), 'Add number', (c) => c.label || 'New number')),
      sectionBox('news', 'Blog posts', field('How many to show', input(sec.news, 'limit', { type: 'number', min: 1, max: 12 }))),
      postbox('Call to action', checkbox(sec.cta, 'visible', 'Show this section'), field('Heading', input(home.cta, 'title')), field('Text', textarea(home.cta, 'text')),
        h('div', { class: 'grid2' }, field('Button label', input(home.cta, 'buttonLabel')), field('Button link', input(home.cta, 'buttonUrl'))), field('Background image', imageField(home.cta, 'image'))),
      sectionBox('faq', 'Frequently asked questions', h('p', { class: 'help' }, 'Questions and answers are edited in ', h('a', { href: '#/settings' }, 'Settings'), '.')),
      postbox('Contact & appointment form', checkbox(sec.contact, 'visible', 'Show this section'), field('Form heading', input(sec.contact, 'formTitle')), h('p', { class: 'help' }, 'Phone numbers and address come from Settings.')),
      h('p', {}, h('button', { type: 'button', class: 'button-primary', onclick: (e) => guard(async () => { await save('home', home, 'Update homepage'); route(); }, e.currentTarget) }, 'Save homepage'))));
  }

  // ------------------------------------------------------------------ menus
  async function viewMenus() {
    const { data } = await load('settings', true);
    if (!can('settings')) return shell('appearance', h('div', { class: 'notice warn' }, h('p', {}, 'Only administrators can change the menu.')));
    const s = clone(data);
    const box = h('div');
    const row = (item, list, i, depth) => h('div', { class: 'menu-item' },
      h('div', { class: 'inline' }, h('input', { type: 'text', value: item.label, 'aria-label': 'Label', placeholder: 'Label', oninput: (e) => { item.label = e.target.value; markDirty(); } }),
        h('input', { type: 'text', value: item.url || '', 'aria-label': 'Link', placeholder: depth ? '/page' : '/page (leave empty for a dropdown title)', oninput: (e) => { item.url = e.target.value; markDirty(); } }),
        h('span', {}, h('button', { type: 'button', class: 'button button-small', 'aria-label': 'Move up', disabled: i === 0, onclick: () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; markDirty(); draw(); } }, icon('fas fa-arrow-up')), ' ',
          h('button', { type: 'button', class: 'button-link danger', onclick: () => { list.splice(i, 1); markDirty(); draw(); } }, 'Remove'))),
      depth === 0 ? h('div', { class: 'menu-children' }, (item.children || []).map((c, j) => row(c, item.children, j, 1)),
        h('button', { type: 'button', class: 'button button-small', onclick: () => { item.children = [...(item.children || []), { label: '', url: '/' }]; markDirty(); draw(); } }, '+ Add sub-item')) : null);
    const draw = () => box.replaceChildren(...s.menu.map((m, i) => row(m, s.menu, i, 0)), h('button', { type: 'button', class: 'button', onclick: () => { s.menu.push({ label: '', url: '/' }); markDirty(); draw(); } }, icon('fas fa-plus'), ' Add menu item'));
    draw();
    return shell('appearance', h('div', {}, h('h1', {}, 'Menus'), h('p', { class: 'help' }, 'The main menu at the top of every page. Items with sub-items open as a dropdown.'), postbox('Main menu', box),
      h('p', {}, h('button', { type: 'button', class: 'button-primary', onclick: (e) => guard(async () => { await save('settings', s, 'Update menu'); route(); }, e.currentTarget) }, 'Save Menu'))));
  }

  // ------------------------------------------------------------------ settings
  async function viewSettings(params) {
    const { data } = await load('settings', true);
    const s = clone(data);
    s.seo = s.seo || {};
    s.location = { streetAddress: '', locality: 'Kigali', directions: '', latitude: '', longitude: '', mapUrl: '', alternateNames: [], ...(s.location || {}) };
    s.faq = s.faq || [];
    s.booking = { enabled: true, slotMinutes: 30, perSlot: 1, daysAhead: 30, leadMinutes: 60, countryCode: '250', intro: '', ...(s.booking || {}) };
    return shell('settings', h('div', {}, h('h1', {}, 'Settings'),
      postbox('General', h('div', { class: 'grid2' }, field('Site name', input(s, 'siteName')), field('Tagline', input(s, 'tagline'))),
        field('Footer text', textarea(s, 'footerAbout')), field('Copyright line', input(s, 'copyright'), 'The year is added automatically.'),
        h('div', { class: 'grid3' }, field('Logo', imageField(s, 'logo')), field('Site icon', imageField(s, 'favicon')), field('Page header background', imageField(s, 'breadcrumbImage'))),
        (() => { s.seasonalLogo = s.seasonalLogo || { image: '', from: '', until: '' }; return h('div', { class: 'grid3' },
          field('Holiday logo (optional)', imageField(s.seasonalLogo, 'image'), 'Replaces the logo between the two dates, e.g. with a Santa hat.'),
          field('Show from', input(s.seasonalLogo, 'from', { type: 'date' })), field('Show until (inclusive)', input(s.seasonalLogo, 'until', { type: 'date' }))); })()),
      (() => {
        s.announcements = { enabled: true, interval: 6, items: [], ...(s.announcements || {}) };
        return postbox('Announcement bar',
          h('p', { class: 'help' }, 'A coloured strip at the very top of every page that slides through short messages: offers, news and service alerts. Each message can have start and end dates; it appears and disappears by itself. Keep each message short (one line on a phone is about 70 characters).'),
          h('div', { class: 'grid2' }, checkbox(s.announcements, 'enabled', 'Show the announcement bar'),
            field('Seconds per message', input(s.announcements, 'interval', { type: 'number', min: 3, max: 30 }), 'Visitors can also pause it or use the arrows.')),
          repeater(s.announcements.items, (x) => h('div', {},
            field('Message', input(x, 'text', { maxlength: 160, placeholder: 'e.g. New: teeth whitening and dental implants at Deva' })),
            h('div', { class: 'grid3' },
              field('Type', select(x, 'kind', [['promo', 'Offer / promotion (green)'], ['info', 'Information (blue)'], ['alert', 'Alert / important (red)']])),
              field('Button text', input(x, 'linkLabel', { maxlength: 30, placeholder: 'Book now' })),
              field('Button link', input(x, 'link', { placeholder: '/book' }), 'Leave empty for no button.')),
            h('div', { class: 'grid2' },
              field('Show from', input(x, 'from', { type: 'date' }), 'Empty = from now.'),
              field('Show until (inclusive)', input(x, 'until', { type: 'date' }), 'Empty = until you remove it.'))),
          () => ({ text: '', kind: 'promo', link: '/book', linkLabel: 'Book now', from: '', until: '' }), 'Add message', (x) => x.text || 'New message'));
      })(),
      postbox('Contact details', h('div', { class: 'grid2' }, field('Main phone', input(s, 'phone', { type: 'tel' })), field('Other phone', input(s, 'otherPhone', { type: 'tel' }))),
        h('div', { class: 'grid2' }, field('WhatsApp number', input(s, 'whatsapp', { type: 'tel' }), 'Country code and number, digits only: 250788333111'), field('WhatsApp greeting', input(s, 'whatsappMessage'))),
        field('Email', input(s, 'email', { type: 'email' })),
        h('div', { class: 'grid2' }, field('Address (one line per row)', lines(s, 'addressLines')), field('Opening hours (one line per row)', lines(s, 'openingHours')))),
      postbox('Social profiles', repeater(s.social, (x) => h('div', { class: 'grid2' }, field('Network', select(x, 'network', [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['linkedin', 'LinkedIn'], ['x', 'X (Twitter)'], ['youtube', 'YouTube'], ['tiktok', 'TikTok']])), field('Profile URL', input(x, 'url', { type: 'url' }))),
        () => ({ network: 'facebook', url: '' }), 'Add profile', (x) => x.network)),
      postbox('Insurance partners', h('p', { class: 'help' }, 'Shown on the homepage as a row of logos.'), repeater(s.insurances, (x) => h('div', { class: 'grid2' }, field('Name', input(x, 'name')), field('Logo', imageField(x, 'logo'))),
        () => ({ name: '', logo: '' }), 'Add partner', (x) => x.name || 'New partner')),
      postbox('Online booking',
        checkbox(s.booking, 'enabled', 'Patients can book online at devamc.com/book'),
        h('div', { class: 'grid3' },
          field('Appointment length', select(s.booking, 'slotMinutes', [[10, '10 minutes'], [15, '15 minutes'], [20, '20 minutes'], [30, '30 minutes'], [45, '45 minutes'], [60, '1 hour'], [90, '1½ hours'], [120, '2 hours']], { numeric: true })),
          field('Patients per time slot', input(s.booking, 'perSlot', { type: 'number', min: 1, max: 20 }), 'Usually 1.'),
          field('Book up to (days ahead)', input(s.booking, 'daysAhead', { type: 'number', min: 1, max: 120 }))),
        h('div', { class: 'grid2' },
          field('Minimum notice (minutes)', input(s.booking, 'leadMinutes', { type: 'number', min: 0, max: 2880 }), 'Times sooner than this today are not offered. 60 = one hour.'),
          field('Country code for local numbers', input(s.booking, 'countryCode', { maxlength: 3 }), '250 turns 0788… into +250788….')),
        field('Text at the top of the booking page', textarea(s.booking, 'intro', { rows: 2, maxlength: 400 })),
        h('p', { class: 'help' }, 'Doctors’ hours and leave come from Doctors → Schedule. WhatsApp: ', state.session.whatsapp === 'connected' ? 'connected, messages go out automatically.' : 'manual mode (not connected). See README-WHATSAPP.md.')),
      postbox('Location (for Google Maps and AI search)',
        h('div', { class: 'grid2' }, field('Street address', input(s.location, 'streetAddress'), 'e.g. 6 KG 519 St, off KG 9 Ave, Nyarutarama'), field('Landmark / directions', input(s.location, 'directions'), 'e.g. opposite the MTN Centre')),
        h('div', { class: 'grid3' }, field('Latitude', input(s.location, 'latitude', { inputmode: 'decimal' })), field('Longitude', input(s.location, 'longitude', { inputmode: 'decimal' })), field('Google Maps link', input(s.location, 'mapUrl', { type: 'url' }))),
        h('p', { class: 'help' }, 'Find the coordinates by right-clicking the clinic in Google Maps: the first item in the menu is “latitude, longitude”. Use the same name, address and phone everywhere (Google Business Profile, Facebook, directories).')),
      postbox('Frequently asked questions',
        h('p', { class: 'help' }, (s.faq || []).length ? 'Shown on the homepage and the Contact page, and given to Google and AI assistants as an FAQ.' : 'Empty: the site shows automatic questions built from your address, hours, departments and doctors. Add your own to replace them.'),
        repeater(s.faq, (f) => h('div', {}, field('Question', input(f, 'q', { maxlength: 200 })), field('Answer', textarea(f, 'a', { rows: 3, maxlength: 1200 }), 'Plain, factual answers work best for Google and AI assistants.')),
          () => ({ q: '', a: '' }), 'Add question', (f) => f.q || 'New question')),
      postbox('Search engines & sharing', h('div', { class: 'grid2' }, field('Homepage title', input(s.seo, 'title')), field('Title when shared', input(s.seo, 'ogTitle'))),
        field('Default description', textarea(s.seo, 'description', { rows: 2 })), field('Share image', imageField(s.seo, 'ogImage')),
        h('div', { class: 'grid2' }, field('Google Search Console code', input(s.seo, 'googleVerification'), 'From Search Console → Add property → HTML tag: the content="…" value only.'), field('Bing Webmaster code', input(s.seo, 'bingVerification'), 'From Bing Webmaster Tools → HTML meta tag: the content value.')),
        field('Google Analytics ID', input(s, 'analyticsId'), 'e.g. G-XXXXXXX. The current UA- ID is from Universal Analytics, which Google retired in 2024.')),
      state.session.user.permissions.includes('settings') ? googlePanel(params) : null,
      state.session.user.permissions.includes('settings') ? contactsPanel() : null,
      h('p', {}, h('button', { type: 'button', class: 'button-primary', onclick: (e) => guard(async () => { await save('settings', s, 'Update settings'); route(); }, e.currentTarget) }, 'Save Changes'))));
  }

  // Connects the clinic's Google Business Profile, so published blog posts appear there too.
  function googlePanel(params) {
    const body = h('div', {}, 'Loading…');
    const messages = { connected: ['Google connected.', false], cancelled: ['Connecting to Google was cancelled.', true], expired: ['The Google sign-in took too long. Please try again.', true],
      denied: ['Only an administrator can connect Google.', true], failed: ['Google sign-in failed. Please try again.', true],
      norefresh: ['Google did not give lasting access. Remove “Deva” from your Google account’s third-party access (myaccount.google.com/permissions) and connect again.', true] };
    const msg = params && messages[params.get('google')];
    if (msg) setTimeout(() => toast(...msg), 0);
    const draw = async (withLocations) => {
      const g = await api('GET', `/api/google/status${withLocations ? '?locations=1' : ''}`);
      const connect = h('button', { type: 'button', class: 'button-primary', onclick: (e) => guard(async () => { location.href = (await api('GET', '/api/google/connect')).url; }, e.currentTarget) }, g.connected ? 'Reconnect' : 'Connect Google');
      if (!g.appConfigured) {
        body.replaceChildren(h('p', {}, 'Not set up yet. Create the Google Cloud credentials and add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in DigitalOcean (see README-GOOGLE-BUSINESS.md).'),
          h('p', { class: 'help' }, `Authorized redirect URI to enter in Google Cloud: ${g.redirectUri}`));
        return;
      }
      if (!g.connected) { body.replaceChildren(h('p', {}, 'Sign in with the clinic’s Google account (the one that manages the Business Profile, e.g. devamedicalcenter@gmail.com).'), connect); return; }
      const feat = (on, label) => h('li', {}, icon(on ? 'fas fa-check' : 'fas fa-times'), ` ${label}`);
      const missing = !g.features.calendar || !g.features.gmail;
      const calBox = h('div', {});
      const drawCal = () => calBox.replaceChildren(h('p', {}, h('strong', {}, 'Bookings calendar: '), g.calendar.name, ' ',
        h('button', { type: 'button', class: 'button button-small', onclick: (e) => guard(async () => {
          const r = await api('GET', '/api/google/calendars');
          calBox.replaceChildren(field('Bookings calendar', h('select', { onchange: (ev) => guard(async () => { await api('PUT', '/api/google/calendar', { id: ev.target.value }); toast('Bookings calendar saved.'); draw(false); }) },
            r.calendars.map((c) => h('option', { value: c.id, selected: (c.primary ? 'primary' : c.id) === r.current || c.id === r.current }, c.primary ? `${c.name} (main calendar)` : c.name))),
            'Bookings for doctors without their own calendar go here, with the doctor invited (doctors with a calendar chosen under Booking notifications get theirs in it).'));
        }, e.currentTarget) }, 'Change')));
      if (g.features.calendar) drawCal();
      const sentList = Object.entries(g.sent).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, 5);
      body.replaceChildren(
        h('p', {}, icon('fab fa-google'), ` ${g.email ? `${g.email}, connected` : 'Connected'} by ${g.connectedBy} on ${fmtDate(g.connectedAt.slice(0, 10))}.`),
        h('ul', { class: 'plain-list', style: 'margin:0 0 10px;padding-left:0;list-style:none' }, feat(g.features.business, 'Blog posts to Business Profile'), feat(g.features.calendar, 'Bookings in Google Calendar'), feat(g.features.gmail, 'Booking emails from Gmail')),
        missing ? h('div', { class: 'notice warn' }, h('p', {}, 'Click Reconnect and allow every permission Google asks for, so bookings go into Google Calendar and booking emails are sent.')) : null,
        calBox,
        g.target ? h('p', {}, h('strong', {}, 'Posting to: '), g.target.title, g.target.address ? ` — ${g.target.address}` : '')
          : h('div', { class: 'notice warn' }, h('p', {}, 'Choose which Business Profile location to post to.')),
        g.locations ? field('Location', h('select', { onchange: (e) => guard(async () => { if (!e.target.value) return; await api('PUT', '/api/google/target', { location: e.target.value }); toast('Location saved.'); draw(false); }) },
          h('option', { value: '' }, '— choose —'), g.locations.map((l) => h('option', { value: l.location, selected: g.target && g.target.location === l.location }, `${l.title}${l.address ? ` — ${l.address}` : ''}`))))
          : g.locationsError ? h('div', { class: 'notice warn' }, h('p', {}, g.locationsError))
          : h('button', { type: 'button', class: 'button', onclick: (e) => guard(() => draw(true), e.currentTarget) }, g.target ? 'Change location' : 'Choose location'),
        g.queue.length ? h('p', {}, h('strong', {}, `Waiting to post (${g.queue.length}): `), g.queue.map((q) => q.lastError ? `post ${q.postId} — ${q.lastError}` : `post ${q.postId}`).join('; ')) : null,
        Object.keys(g.failed).length ? h('p', {}, h('strong', {}, 'Could not post: '), Object.entries(g.failed).map(([id, f]) => `post ${id} — ${f.error}`).join('; ')) : null,
        sentList.length ? h('div', {}, h('strong', {}, 'Recently posted:'), h('ul', { style: 'margin:4px 0 8px;padding-left:18px' }, sentList.map(([, x]) => h('li', {}, x.title || 'Post', ` — ${fmtDate(x.at.slice(0, 10))} `, x.url ? h('a', { href: x.url, target: '_blank', rel: 'noopener' }, 'View') : null)))) : null,
        h('p', {}, connect, ' ', h('button', { type: 'button', class: 'button', onclick: (e) => guard(async () => { if (!confirm('Disconnect Google? Blog posts, calendar events and booking emails will stop until you connect again.')) return; await api('POST', '/api/google/disconnect'); draw(false); }, e.currentTarget) }, 'Disconnect')));
    };
    draw(false).catch((e) => body.replaceChildren(h('p', {}, e.message)));
    return postbox('Google', h('p', { class: 'help' }, 'One Google sign-in for three things: new blog posts go to the Business Profile; each website booking goes into Google Calendar with the doctor invited; and booking emails are sent from the clinic’s Gmail.'), body);
  }

  // Who hears about new bookings, and where each doctor's own calendar is. Kept private (data repo).
  function contactsPanel() {
    const body = h('div', {}, 'Loading…');
    const draw = async (check) => {
      const r = await api('GET', `/api/booking-contacts${check ? '?check=1' : ''}`);
      const data = { reception: { ...r.reception }, doctors: Object.fromEntries(r.doctors.map((d) => [d.doctorId, { email: d.email, whatsapp: d.whatsapp, calendarId: d.calendarId }])) };
      const calPick = (d) => h('select', { 'aria-label': `${d.name} calendar`, onchange: (e) => { data.doctors[d.doctorId].calendarId = e.target.value; } },
        h('option', { value: '' }, '— none —'), (r.calendars || []).map((c) => h('option', { value: c.id, selected: c.id === d.calendarId }, c.name)));
      const box = (obj, key, attrs) => h('input', { type: attrs.type || 'text', value: obj[key] || '', placeholder: attrs.placeholder || '', 'aria-label': attrs.label, oninput: (e) => { obj[key] = e.target.value.trim(); } });
      const busyLabel = (id) => {
        if (!id || !r.busyCheck) return '';
        const v = r.busyCheck[id];
        return v === 'ok' ? 'Busy times visible' : v === 'notFound' ? 'Not shared yet' : v ? `Error: ${v}` : '';
      };
      body.replaceChildren(
        h('h3', { class: 'appt-h' }, 'Reception'),
        h('div', { class: 'grid2' }, field('Email', box(data.reception, 'email', { type: 'email', label: 'Reception email', placeholder: 'reception@…' }), 'Gets an email for every new booking and every cancellation.'),
          field('WhatsApp', box(data.reception, 'whatsapp', { type: 'tel', label: 'Reception WhatsApp', placeholder: '0788 …' }), r.whatsapp ? 'Gets a WhatsApp message for every new booking.' : 'Used once WhatsApp Business is connected.')),
        h('h3', { class: 'appt-h' }, 'Doctors'),
        h('p', { class: 'help' }, 'Calendar: the doctor’s calendar in the clinic’s Google Calendar (e.g. “Dentist Benoit”). Website bookings go straight into it, times already taken there cannot be booked online, and the public schedule shows the doctor’s free time from it. To add a doctor, create a calendar for them in Google Calendar (Other calendars → + → Create new calendar), then choose it here.'),
        h('p', { class: 'help' }, 'Google email (only for a doctor without a clinic calendar): their own Google account. Bookings are sent there as invitations, and the doctor shares their calendar with the clinic account (“See only free/busy”).'),
        r.calendarsError ? h('div', { class: 'notice warn' }, h('p', {}, `Could not read the clinic’s calendars: ${r.calendarsError}`)) : null,
        h('div', { class: 'table-wrap' }, h('table', { class: 'list-table' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Doctor'), r.calendars ? h('th', {}, 'Calendar') : null, h('th', {}, 'Google email'), h('th', {}, 'WhatsApp'), r.busyCheck ? h('th', {}, 'Check') : null)),
          h('tbody', {}, r.doctors.map((d) => h('tr', {},
            h('td', {}, d.name, d.speciality ? h('div', { class: 'help' }, d.speciality) : null),
            r.calendars ? h('td', {}, calPick(d)) : null,
            h('td', {}, box(data.doctors[d.doctorId], 'email', { type: 'email', label: `${d.name} email` })),
            h('td', {}, box(data.doctors[d.doctorId], 'whatsapp', { type: 'tel', label: `${d.name} WhatsApp` })),
            r.busyCheck ? h('td', {}, busyLabel(d.calendarId || d.email)) : null))))),
        r.busyCheckError ? h('div', { class: 'notice warn' }, h('p', {}, r.busyCheckError)) : null,
        h('p', {}, h('button', { type: 'button', class: 'button-primary', onclick: (e) => guard(async () => { await api('PUT', '/api/booking-contacts', data); toast('Contacts saved.'); draw(r.features.calendar); }, e.currentTarget) }, 'Save contacts'), ' ',
          r.features.calendar ? h('button', { type: 'button', class: 'button', onclick: (e) => guard(() => draw(true), e.currentTarget) }, 'Check calendar sharing') : null));
    };
    draw(false).catch((e) => body.replaceChildren(h('p', {}, e.message)));
    return postbox('Booking notifications', body);
  }

  // ------------------------------------------------------------------ media
  async function viewMedia() {
    const grid = h('div', { class: 'media-grid' }, 'Loading…');
    const refresh = async () => {
      const res = await guard(() => api('GET', '/api/media'));
      if (!res) return;
      grid.replaceChildren(...res.files.map((f) => h('button', { type: 'button', class: 'media-tile', title: f.name, onclick: () => showFile(f) },
        f.name.endsWith('.pdf') ? h('span', { class: 'file' }, icon('far fa-file-pdf')) : h('img', { src: mediaSrc(f.url), alt: '', loading: 'lazy' }), h('span', { class: 'name' }, f.name))));
    };
    const showFile = (f) => {
      const close = () => bd.remove();
      const urlBox = h('input', { type: 'text', value: f.url, readonly: true, style: 'width:100%', onclick: (e) => e.target.select() });
      const bd = h('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === bd) close(); } }, h('div', { class: 'modal small', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'File details' },
        h('header', {}, h('h2', {}, 'File details'), h('button', { type: 'button', 'aria-label': 'Close', onclick: close }, '×')),
        h('div', { class: 'body' }, f.name.endsWith('.pdf') ? null : h('img', { src: mediaSrc(f.url), alt: '', style: 'max-width:100%;max-height:300px;display:block;margin:0 auto 12px' }),
          h('dl', { class: 'detail-list' }, h('dt', {}, 'File name'), h('dd', {}, f.name), h('dt', {}, 'Size'), h('dd', {}, `${Math.round(f.size / 1024)} KB`)),
          field('File URL', urlBox, 'Copy this into any link or image field.')),
        h('footer', {}, can('media:delete') ? h('button', { type: 'button', class: 'button-link danger', onclick: (e) => guard(async () => {
          if (!confirm('Delete this file permanently?')) return;
          await api('DELETE', `/api/media?path=${encodeURIComponent(f.url)}`); toast('File deleted.'); close(); refresh();
        }, e.currentTarget) }, 'Delete permanently') : null, h('a', { class: 'button', href: mediaSrc(f.url), target: '_blank', rel: 'noopener' }, 'Open'), h('button', { type: 'button', class: 'button-primary', onclick: close }, 'Done'))));
      document.body.append(bd);
    };
    const main = shell('media', h('div', {}, h('h1', {}, 'Media Library'), uploadZone(refresh), grid));
    refresh();
    return main;
  }

  // ------------------------------------------------------------------ appointments
  const STATUS_LABELS = { new: 'New', contacted: 'Contacted', confirmed: 'Confirmed', reschedule: 'Wants new time', completed: 'Completed', cancelled: 'Cancelled', 'no-show': 'No-show' };
  const WA_TICKS = { manual: ['far fa-paper-plane', 'Opened in WhatsApp by staff'], sent: ['fas fa-check', 'Sent'], delivered: ['fas fa-check-double', 'Delivered'], read: ['fas fa-check-double wa-read', 'Read'], failed: ['fas fa-exclamation-triangle wa-failed', 'Not delivered'], received: ['fas fa-reply', 'Patient replied'] };
  const waState = (a) => {
    const msgs = a.messages || [];
    const lastIn = [...msgs].reverse().find((m) => m.dir === 'in');
    const lastOut = [...msgs].reverse().find((m) => m.dir === 'out');
    if (a.unread && lastIn) return { key: 'received', label: `Replied: “${lastIn.text.slice(0, 40)}”` };
    if (!a.whatsappOk) return { key: '', label: 'No WhatsApp (patient opted out)' };
    if (!lastOut) return { key: '', label: 'No message sent yet' };
    return { key: lastOut.status, label: `${WA_TICKS[lastOut.status] ? WA_TICKS[lastOut.status][1] : lastOut.status}: ${lastOut.kind === 'text' ? 'reply' : lastOut.kind} message` };
  };
  const waIcon = (a) => { const s = waState(a); return s.key ? h('span', { class: 'wa-tick', title: s.label }, icon(WA_TICKS[s.key][0]), h('span', { class: 'sr-only' }, s.label)) : h('span', { class: 'help', title: s.label }, '—'); };
  const whenLabel = (a, todayIso) => (a.date ? `${a.date === todayIso ? 'Today' : fmtDate(a.date)}${a.time ? ` · ${fmtTime(a.time)}` : ''}` : 'No date yet');
  const isReleased = (a) => a.status === 'cancelled' || a.status === 'no-show';
  const DOCTOR_REPLY = { accepted: 'doctor accepted', declined: 'doctor declined', tentative: 'doctor said maybe', needsAction: 'doctor has not replied yet' };
  const calendarLabel = (a) => {
    const c = a.calendar;
    if (c.error) return `Not added yet: ${c.error}${c.nextTryAt ? ` (trying again ${fmtDateTime(c.nextTryAt)})` : ''}`;
    if (c.removed) return 'Removed from the calendar (cancelled).';
    return [c.link ? h('a', { href: c.link, target: '_blank', rel: 'noopener' }, 'In Google Calendar') : 'In Google Calendar', c.doctorReply ? ` · ${DOCTOR_REPLY[c.doctorReply] || c.doctorReply}` : ''];
  };
  const OUT_WHAT = { 'patient:booked': 'Booking details to patient', 'patient:confirmed': 'Confirmation to patient', 'patient:moved': 'New time to patient', 'patient:reminder': 'Reminder to patient (day before)', 'patient:thanks': 'Thank-you to patient', 'reception:new': 'New booking to reception', 'reception:cancelled': 'Cancellation to reception', 'doctor:new': 'New booking to doctor' };
  const outboxLabel = (o) => `${o.channel === 'whatsapp' ? 'WhatsApp: ' : ''}${OUT_WHAT[`${o.to}:${o.kind}`] || `${o.kind} to ${o.to}`}: ${o.status === 'sent' ? `sent ${fmtDateTime(o.sentAt)}` : o.status === 'pending' ? (o.error ? `waiting (${o.error})` : 'waiting') : `${o.status}${o.error ? ` (${o.error})` : ''}`}`;
  const needsAction = (a) => a.status === 'new' || a.status === 'reschedule' || a.unread;
  const canFinish = (a, todayIso) => !!a.date && a.date <= todayIso && !['completed', 'cancelled', 'no-show'].includes(a.status);

  async function viewAppointments(params) {
    const month = params.get('month') || '';
    const res = await api('GET', `/api/appointments${month ? `?month=${encodeURIComponent(month)}` : ''}`);
    const todayIso = res.today;
    const views = {
      action: ['Needs action', (a) => needsAction(a)],
      today: ['Today', (a) => a.date === todayIso && !isReleased(a)],
      finish: ['Visits to close', (a) => canFinish(a, todayIso)],
      upcoming: ['Upcoming', (a) => a.date && a.date >= todayIso && !isReleased(a)],
      all: [month ? 'This month' : 'All recent', () => true],
    };
    let view = views[params.get('view')] ? params.get('view') : (month ? 'all' : (res.appointments.some(needsAction) ? 'action' : 'upcoming'));
    let q = '';
    const tableWrap = h('div');
    const sortKey = (a) => `${a.date || '9999'} ${a.time || '99'} ${a.createdAt}`;
    const draw = () => {
      const rows = res.appointments.filter(views[view][1]).filter((a) => !q || `${a.name} ${a.phone} ${a.email} ${a.doctorName} ${a.reference}`.toLowerCase().includes(q.toLowerCase()))
        .sort((a, b) => (view === 'all' ? b.createdAt.localeCompare(a.createdAt) : sortKey(a).localeCompare(sortKey(b))));
      tableWrap.replaceChildren(listTable({ rows, empty: view === 'action' ? 'Nothing needs your attention. New bookings and patient replies appear here.' : 'No appointments here.', columns: [
        { label: 'When', render: (a) => [h('strong', {}, whenLabel(a, todayIso)), a.date && a.date < todayIso ? h('div', { class: 'help' }, 'Past') : null] },
        { label: 'Patient', render: (a) => [h('a', { class: 'row-title', href: '#', onclick: (e) => { e.preventDefault(); openAppointment(a); } }, a.name), a.unread ? h('span', { class: 'badge', style: 'margin-left:6px' }, 'new reply') : null, h('div', { class: 'help' }, a.phone)] },
        { label: 'Doctor', cls: 'hide-mobile', render: (a) => [a.doctorName || a.department || 'Any doctor', a.speciality ? h('div', { class: 'help' }, a.speciality) : null] },
        { label: 'WhatsApp', render: (a) => waIcon(a) },
        { label: 'Status', render: (a) => (a.spam ? h('span', { class: 'status status-cancelled', title: `Filtered as spam: ${a.spam.reason}` }, 'Spam') : h('span', { class: `status status-${a.status}` }, STATUS_LABELS[a.status] || a.status)) },
        { label: 'Ref', cls: 'hide-mobile', render: (a) => h('code', {}, a.reference || '—') },
        { label: 'Visit', render: (a) => (canFinish(a, todayIso)
          ? h('div', { class: 'visit-actions' },
            h('button', { type: 'button', class: 'button button-small button-primary', title: 'Patient came: mark the visit completed (sends the thank-you email once)', onclick: () => act(a, { status: 'completed' }) }, icon('fas fa-check'), ' Done'), ' ',
            h('button', { type: 'button', class: 'button button-small', title: 'Patient did not come', onclick: () => act(a, { status: 'no-show' }) }, 'No-show'))
          : (a.status === 'completed' ? h('span', { class: 'help' }, icon('fas fa-check'), ' Done') : h('span', { class: 'help' }, '—'))) },
      ] }));
    };

    const replace = (updated) => { const i = res.appointments.findIndex((x) => x.id === updated.id); if (i >= 0) res.appointments[i] = updated; else res.appointments.push(updated); newCount = res.appointments.filter(needsAction).length; draw(); };
    let acting = false;
    const act = async (a, body, close) => {
      if (acting) return; // a second click while saving would save twice
      acting = true;
      // Show at once that something is happening, and lock the buttons while it saves.
      const clicked = document.activeElement && document.activeElement.tagName === 'BUTTON' ? document.activeElement : null;
      const locked = [...document.querySelectorAll('.modal-backdrop button, .visit-actions button')];
      locked.forEach((b) => { b.disabled = true; });
      const label = clicked ? clicked.innerHTML : '';
      if (clicked) clicked.textContent = 'Saving…';
      // In manual mode WhatsApp opens in a new tab. Open it now, inside the click, so the browser
      // does not block it as a pop-up; it is pointed at the message once the server answers.
      let win = null;
      const thanksByHand = body.status === 'completed' && !body.notify && a.date && a.whatsappOk && res.whatsapp !== 'connected' && !(a.messages || []).some((m) => m.kind === 'thanks');
      if (((body.notify || body.reply) && a.whatsappOk && res.whatsapp !== 'connected') || thanksByHand) {
        win = window.open('', '_blank');
        if (win) { try { win.opener = null; win.document.title = 'WhatsApp'; win.document.body.innerHTML = '<p style="font:16px sans-serif;padding:24px">Preparing the WhatsApp message…</p>'; } catch (e) { /* ignore */ } }
      }
      try {
        const out = await guard(() => api('PATCH', `/api/appointments/${encodeURIComponent(a.id)}`, { file: a.file, ...body }));
        if (!out) { if (win) win.close(); return; }
        replace(out.appointment);
        if (out.manualUrl) {
          if (win) win.location.href = out.manualUrl; else window.open(out.manualUrl, '_blank', 'noopener');
          toast(body.status === 'completed' ? `Visit marked done. WhatsApp opened with the thank-you and review link: press send there.${a.email ? ' A thank-you email goes out too.' : ''}` : 'WhatsApp opened with the message ready. Press send there.');
        } else {
          if (win) win.close();
          if (out.warning) toast(out.warning, true);
          else toast(body.notify || body.reply ? 'WhatsApp message sent.' : body.status === 'completed' ? (a.email ? 'Visit marked done. The patient gets a thank-you email with the review link.' : 'Visit marked done.') : 'Appointment updated.');
        }
        if (close) close();
        openAppointment(out.appointment);
      } finally {
        acting = false;
        locked.forEach((b) => { if (b.isConnected) b.disabled = false; });
        if (clicked && clicked.isConnected) clicked.innerHTML = label;
      }
    };

    const openAppointment = (a) => {
      document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove());
      const close = () => bd.remove();
      const digits = a.phone.replace(/\D/g, '');
      const reply = { v: '' };
      const note = { v: '' };
      const lastIn = (a.messages || []).filter((m) => m.dir === 'in').pop();
      const windowOpen = lastIn && Date.now() - Date.parse(lastIn.at) < 24 * 3600 * 1000;
      const timeline = (a.messages || []).length ? h('ul', { class: 'wa-thread' }, a.messages.map((m) => h('li', { class: `wa-msg ${m.dir}` },
        h('div', { class: 'wa-bubble' }, m.text),
        h('small', {}, `${m.dir === 'in' ? 'Patient' : (m.by || 'Automatic')} · ${fmtDateTime(m.at)}`, m.dir === 'out' && WA_TICKS[m.status] ? [' · ', icon(WA_TICKS[m.status][0]), ` ${WA_TICKS[m.status][1]}`] : null, m.error ? ` · ${m.error}` : '')))) : h('p', { class: 'help' }, a.whatsappOk ? 'No WhatsApp messages yet.' : 'The patient asked not to be contacted on WhatsApp. Please call them.');

      // Move to another day or time: loads that doctor's free slots.
      const moveBox = h('div', { class: 'move-box', hidden: true });
      const openMove = async () => {
        moveBox.hidden = false;
        if (!a.scheduleId) { moveBox.replaceChildren(h('p', { class: 'help' }, 'This request has no doctor schedule. Set the day and time in a note, or ask the patient to book online.')); return; }
        moveBox.replaceChildren(h('p', { class: 'help' }, 'Loading free times…'));
        const av = await guard(() => fetch(`/api/availability?scheduleId=${encodeURIComponent(a.scheduleId)}`).then((r) => r.json()));
        if (!av) return;
        const form = { date: '', time: '', force: false };
        const days = av.days.filter((d) => d.slots.length);
        const timeSel = h('select', { 'aria-label': 'Time', onchange: (e) => { form.time = e.target.value; } });
        const fillTimes = () => { const d = days.find((x) => x.date === form.date); timeSel.replaceChildren(...(d ? d.slots : []).map((t2) => h('option', { value: t2 }, fmtTime(t2)))); form.time = timeSel.value; };
        const daySel = h('select', { 'aria-label': 'Day', onchange: (e) => { form.date = e.target.value; fillTimes(); } }, days.map((d) => h('option', { value: d.date }, `${fmtDate(d.date)} (${d.slots.length} free)`)));
        form.date = daySel.value; fillTimes();
        moveBox.replaceChildren(days.length ? h('div', {},
          h('div', { class: 'grid2' }, field('New day', daySel), field('New time', timeSel)),
          h('p', {}, h('button', { type: 'button', class: 'button-primary', onclick: () => act(a, { date: form.date, time: form.time, status: 'confirmed', notify: 'confirmed' }, close) }, 'Move and send confirmation'), ' ',
            h('button', { type: 'button', class: 'button', onclick: () => act(a, { date: form.date, time: form.time }, close) }, 'Move without messaging'))) : h('p', { class: 'help' }, 'No free times in the coming weeks for this doctor.'));
      };

      const bd = h('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === bd) close(); } }, h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Appointment ${a.reference || ''}` },
        h('header', {}, h('h2', {}, a.name, ' ', h('span', { class: `status status-${a.status}` }, STATUS_LABELS[a.status] || a.status)), h('button', { type: 'button', 'aria-label': 'Close', onclick: close }, '×')),
        h('div', { class: 'body appt-body' },
          h('div', { class: 'appt-left' },
            h('p', { class: 'appt-when' }, icon('far fa-calendar-check'), ' ', whenLabel(a, todayIso), ' · ', a.doctorName || 'Any doctor'),
            h('p', {}, h('a', { class: 'button button-small', href: `tel:+${digits}` }, icon('fas fa-phone'), ' Call'), ' ',
              h('a', { class: 'button button-small', href: `https://wa.me/${digits}`, target: '_blank', rel: 'noopener' }, icon('fab fa-whatsapp'), ' Open chat'),
              a.email ? [' ', h('a', { class: 'button button-small', href: `mailto:${a.email}` }, icon('far fa-envelope'), ' Email')] : null),
            h('dl', { class: 'detail-list' },
              h('dt', {}, 'Reference'), h('dd', {}, h('code', {}, a.reference || '—')),
              h('dt', {}, 'Phone'), h('dd', {}, a.phone, a.whatsappOk ? '' : ' (no WhatsApp)'),
              h('dt', {}, 'Email'), h('dd', {}, a.email || '—'),
              h('dt', {}, 'Reason'), h('dd', { style: 'white-space:pre-wrap' }, a.message || '—'),
              h('dt', {}, 'Booked'), h('dd', {}, `${fmtDateTime(a.createdAt)} via ${a.source === 'booking-page' ? 'online booking' : (a.page || 'website form')}`),
              a.patientConfirmedAt ? [h('dt', {}, 'Patient confirmed'), h('dd', {}, fmtDateTime(a.patientConfirmedAt))] : null,
              a.spam ? [h('dt', {}, 'Filtered as spam'), h('dd', {}, `The message ${a.spam.reason}, so nobody was notified and it was not added to Needs action. If this is a real patient, change the status to New.`)] : null,
              a.autoClosed ? [h('dt', {}, 'Closed automatically'), h('dd', {}, `${fmtDateTime(a.autoClosed.at)}: the visit day passed while the booking was still “${STATUS_LABELS[a.autoClosed.from] || a.autoClosed.from}”. If the patient did come, change the status to Completed.`)] : null,
              a.calendar ? [h('dt', {}, 'Google Calendar'), h('dd', {}, calendarLabel(a))] : null,
              (a.outbox || []).length ? [h('dt', {}, 'Emails'), h('dd', {}, h('ul', { style: 'margin:0;padding-left:16px' }, a.outbox.map((o) => h('li', {}, outboxLabel(o)))))] : null),
            h('h3', { class: 'appt-h' }, 'Actions'),
            h('div', { class: 'appt-actions' },
              h('button', { type: 'button', class: 'button-primary', onclick: () => act(a, { status: 'confirmed', notify: 'confirmed', markRead: true }) }, icon('fas fa-check'), ' Confirm & message patient'),
              h('button', { type: 'button', class: 'button', onclick: () => act(a, { status: 'reschedule', notify: 'update', markRead: true }) }, icon('fas fa-exchange-alt'), ' Ask to change time'),
              h('button', { type: 'button', class: 'button', onclick: openMove }, icon('far fa-calendar-alt'), ' Move to another time'),
              (a.messages || []).some((m) => m.kind === 'booked' && m.status !== 'failed') ? null : h('button', { type: 'button', class: 'button', onclick: () => act(a, { notify: 'booked' }) }, icon('fab fa-whatsapp'), ' Send booking message')),
            moveBox,
            h('div', { class: 'grid2', style: 'margin-top:12px' },
              field('Status', select(a, 'status', Object.entries(STATUS_LABELS), { onchange: undefined, after: (v) => act(a, { status: v }) })),
              h('div', { class: 'field' }, h('label', {}, 'Staff note', h('textarea', { rows: 2, oninput: (e) => { note.v = e.target.value; } })), h('button', { type: 'button', class: 'button button-small', onclick: () => (note.v.trim() ? act(a, { note: note.v }) : toast('Write a note first.', true)) }, 'Save note'))),
            (a.notes || []).length ? h('ul', { class: 'notes' }, a.notes.map((n) => h('li', {}, n.text, h('small', {}, `${n.by} · ${fmtDateTime(n.at)}`)))) : null),
          h('div', { class: 'appt-right' },
            h('h3', { class: 'appt-h' }, icon('fab fa-whatsapp'), ' WhatsApp'),
            timeline,
            a.whatsappOk ? h('div', { class: 'wa-reply' },
              h('textarea', { rows: 2, placeholder: windowOpen ? 'Write a reply…' : 'Write a message (opens WhatsApp to send)…', 'aria-label': 'Reply', oninput: (e) => { reply.v = e.target.value; } }),
              h('button', { type: 'button', class: 'button-primary', onclick: () => (reply.v.trim() ? act(a, { reply: reply.v, markRead: true }) : toast('Write a message first.', true)) }, 'Send'),
              h('p', { class: 'help' }, res.whatsapp === 'connected' ? (windowOpen ? 'The patient wrote in the last 24 hours, so you can reply freely.' : 'More than 24 hours since the patient wrote: WhatsApp will open for you to send it from the clinic phone.') : 'Manual mode: WhatsApp opens with your message ready to send.')) : null,
            a.unread ? h('p', {}, h('button', { type: 'button', class: 'button button-small', onclick: () => act(a, { markRead: true }) }, 'Mark reply as handled')) : null))));
      document.body.append(bd);
    };

    draw();
    const tabs = h('ul', { class: 'subsubsub' }, Object.entries(views).map(([k, [label, fn]], i) => h('li', {}, i ? ' | ' : '',
      h('a', { href: '#', class: view === k ? 'current' : '', onclick: (e) => { e.preventDefault(); view = k; tabs.querySelectorAll('a').forEach((x) => x.classList.remove('current')); e.target.classList.add('current'); draw(); } }, `${label} (${res.appointments.filter(fn).length})`))));
    const monthSel = h('select', { 'aria-label': 'Month', onchange: (e) => { location.hash = e.target.value ? `#/appointments?month=${e.target.value}&view=all` : '#/appointments'; } },
      h('option', { value: '' }, 'Recent and upcoming'), res.months.map((m) => h('option', { value: m }, new Date(`${m}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))));
    monthSel.value = month;
    newCount = res.appointments.filter(needsAction).length;
    const main = shell('appointments', h('div', {}, h('h1', {}, 'Appointments', h('a', { class: 'button page-title-action', href: '/book', target: '_blank', rel: 'noopener' }, 'Open booking page'),
      h('span', { class: `wa-mode ${res.whatsapp}` }, icon('fab fa-whatsapp'), res.whatsapp === 'connected' ? ' WhatsApp connected' : ' WhatsApp: manual mode')),
      res.whatsapp === 'manual' ? h('div', { class: 'notice warn' }, h('p', {}, 'WhatsApp Business API is not connected yet, so patients do not get automatic messages. Use “Send booking message” or “Confirm & message patient”: WhatsApp opens with the message written for you. See README-WHATSAPP.md to connect it.')) : null,
      h('div', { class: 'tablenav' }, tabs, h('div', {}, monthSel, ' ', searchBox(q, (v) => { q = v; draw(); }))), tableWrap));
    const open = params.get('open');
    if (open) { const a = res.appointments.find((x) => x.id === open); if (a) openAppointment(a); }
    return main;
  }

  // ------------------------------------------------------------------ users & profile
  async function viewUsers() {
    const res = await api('GET', '/api/users');
    const edit = (u) => {
      const isNew = !u;
      const form = isNew ? { username: '', name: '', email: '', role: 'editor', password: '', active: true } : { ...u, password: '' };
      const close = () => bd.remove();
      const bd = h('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === bd) close(); } }, h('div', { class: 'modal small', role: 'dialog', 'aria-modal': 'true', 'aria-label': isNew ? 'Add user' : 'Edit user' },
        h('header', {}, h('h2', {}, isNew ? 'Add New User' : `Edit ${u.username}`), h('button', { type: 'button', 'aria-label': 'Close', onclick: close }, '×')),
        h('div', { class: 'body' }, field('Username', input(form, 'username', { autocomplete: 'off' })), field('Display name', input(form, 'name')), field('Email', input(form, 'email', { type: 'email' })),
          field('Role', select(form, 'role', Object.entries(res.roles)), 'Administrator: everything. Editor: website content and media. Receptionist: appointment requests only.'),
          field(isNew ? 'Password' : 'New password (leave empty to keep)', input(form, 'password', { type: 'password', autocomplete: 'new-password' }), 'At least 10 characters. Share it with the person privately.'),
          isNew ? null : checkbox(form, 'active', 'Account active (untick to block sign-in)')),
        h('footer', {}, h('button', { type: 'button', class: 'button', onclick: close }, 'Cancel'), h('button', { type: 'button', class: 'button-primary', onclick: (e) => guard(async () => {
          if (isNew) await api('POST', '/api/users', form); else await api('PUT', `/api/users/${encodeURIComponent(u.id)}`, form);
          toast(isNew ? 'User added.' : 'User updated.'); close(); route();
        }, e.currentTarget) }, isNew ? 'Add New User' : 'Update User'))));
      document.body.append(bd);
    };
    return shell('users', h('div', {}, h('h1', {}, 'Users', h('button', { type: 'button', class: 'button page-title-action', onclick: () => edit(null) }, 'Add New User')),
      listTable({ rows: res.users, columns: [
        { label: 'Username', render: (u) => [h('strong', {}, u.username), u.active ? null : h('span', { class: 'state' }, ' — Blocked'),
          h('div', { class: 'row-actions' }, u.builtIn ? 'Owner account (managed in DigitalOcean)' : [h('button', { type: 'button', class: 'button-link', onclick: () => edit(u) }, 'Edit'),
            u.id !== state.session.user.id ? [' | ', h('button', { type: 'button', class: 'button-link danger', onclick: (e) => guard(async () => {
              if (!confirm(`Delete ${u.username}? They will no longer be able to sign in.`)) return;
              await api('DELETE', `/api/users/${encodeURIComponent(u.id)}`); toast('User deleted.'); route();
            }, e.currentTarget) }, 'Delete')] : null])] },
        { label: 'Name', render: (u) => u.name },
        { label: 'Email', cls: 'hide-mobile', render: (u) => u.email || '—' },
        { label: 'Role', render: (u) => res.roles[u.role] || u.role },
      ] })));
  }

  async function viewProfile() {
    const u = state.session.user;
    return shell('profile', h('div', {}, h('h1', {}, 'Profile'),
      postbox('About you', h('dl', { class: 'detail-list' }, h('dt', {}, 'Username'), h('dd', {}, u.username), h('dt', {}, 'Name'), h('dd', {}, u.name), h('dt', {}, 'Role'), h('dd', {}, u.role))),
      u.builtIn ? h('div', { class: 'notice' }, h('p', {}, 'This is the owner account. Its password is the ADMIN_PASSWORD_HASH setting in DigitalOcean (see README-ADMIN.md). Create named accounts for staff under Users.'))
        : h('div', { class: 'notice' }, h('p', {}, 'Passwords are managed by an administrator. If you need a new password, ask an administrator to set one for you under Users.'))));
  }

  // ------------------------------------------------------------------ router
  const ROUTES = [
    [/^\/?$/, viewDashboard, 'dashboard'],
    [/^\/appointments$/, viewAppointments, 'appointments'],
    [/^\/posts$/, viewPosts, 'content'], [/^\/posts\/(new|\d+)$/, viewPostEditor, 'content'], [/^\/categories$/, viewCategories, 'content'],
    [/^\/pages$/, viewPages, 'content'], [/^\/pages\/(.+)$/, viewPageEditor, 'content'],
    [/^\/doctors$/, viewDoctors, 'content'], [/^\/doctors\/(new|\d+)$/, viewDoctorEditor, 'content'], [/^\/schedule$/, viewSchedule, 'content'], [/^\/specialties$/, viewSpecialties, 'content'],
    [/^\/team$/, viewTeam, 'content'], [/^\/team\/(new|\d+)$/, viewTeamEditor, 'content'],
    [/^\/departments$/, viewDepartments, 'content'], [/^\/departments\/(new|\d+)$/, viewDepartmentEditor, 'content'],
    [/^\/homepage$/, viewHomepage, 'content'], [/^\/menus$/, viewMenus, 'content'],
    [/^\/media$/, viewMedia, 'media'], [/^\/settings$/, viewSettings, 'settings'], [/^\/users$/, viewUsers, 'users'], [/^\/profile$/, viewProfile, 'dashboard'],
  ];
  let lastHash = location.hash;
  async function route() {
    if (!state.session) return;
    const [pathPart, query] = (location.hash.replace(/^#/, '') || '/').split('?');
    const params = new URLSearchParams(query || '');
    const match = ROUTES.find(([re]) => re.test(pathPart));
    if (!match) { location.hash = '#/'; return; }
    if (!can(match[2])) { shell('dashboard', h('div', { class: 'notice err' }, h('p', {}, 'Your role does not have access to this page.'))); return; }
    const arg = (pathPart.match(match[0]) || [])[1];
    state.dirty = false;
    checkVersion();
    try {
      await match[1](arg !== undefined ? decodeURIComponent(arg) : params, params);
      window.scrollTo(0, 0);
    } catch (e) {
      if (e.message !== 'signed out') shell(SECTION_OF[pathPart.split('/')[1]] || pathPart.split('/')[1] || 'dashboard', h('div', { class: 'notice err' }, h('p', {}, e.message)));
    }
  }
  window.addEventListener('hashchange', () => {
    if (state.dirty && !confirm('You have unsaved changes. Leave this page anyway?')) { history.replaceState(null, '', lastHash || '#/'); return; }
    lastHash = location.hash;
    route();
  });
  window.addEventListener('beforeunload', (e) => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });

  async function boot() {
    try {
      const session = await api('GET', '/api/admin/session');
      if (!session.authenticated) { renderLogin(); return; }
      state.session = session;
      versionBanner(session.version);
      lastHash = location.hash;
      await route();
    } catch (e) {
      if (e.message !== 'signed out') document.getElementById('app').replaceChildren(h('div', { class: 'login' }, h('p', { class: 'err' }, `The admin service is not reachable (${e.message}). Please try again shortly.`)));
    }
  }
  boot();
})();
