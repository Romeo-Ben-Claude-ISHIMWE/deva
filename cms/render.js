'use strict';
// Turns the content/*.json files into the static HTML pages of devamc.com.
// renderSite() is pure: it takes content and returns { 'path/index.html': html }.
const fs = require('fs');
const path = require('path');
const sched = require('./schedule');
const assets = require('./assets');
const seo = require('./seo');

const SITE_URL = 'https://devamc.com';
const LAYOUT = fs.readFileSync(path.join(__dirname, 'layout.html'), 'utf8');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SOCIAL_ICONS = { facebook: 'fab fa-facebook', instagram: 'fab fa-instagram', linkedin: 'fab fa-linkedin', x: 'fab fa-twitter-square', twitter: 'fab fa-twitter-square', youtube: 'fab fa-youtube', tiktok: 'fab fa-tiktok' };
const SOCIAL_NAMES = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', x: 'Twitter (X)', twitter: 'Twitter (X)', youtube: 'YouTube', tiktok: 'TikTok' };
const POSTS_PER_PAGE = 10;

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const href = (url) => esc(encodeURI(decodeURISafe(url || '')));
function decodeURISafe(value) { try { return decodeURI(value); } catch { return value; } }
const words = (text, n) => { const w = String(text || '').trim().split(/\s+/); return w.length > n ? `${w.slice(0, n).join(' ')}...` : w.join(' '); };
function parseDate(iso) { const [y, m, d] = String(iso || '').split('-').map(Number); return { y, m: (m || 1) - 1, d: d || 1 }; }
const fmtLong = (iso) => { const { y, m, d } = parseDate(iso); return `${String(d).padStart(2, '0')} ${MONTHS[m]} ${y}`; };
const fmtShort = (iso) => { const { y, m, d } = parseDate(iso); return `${String(d).padStart(2, '0')} ${MONTHS[m]} ${String(y).slice(2)}`; };
const telHref = (phone) => `tel:${String(phone || '').replace(/[^\d+]/g, '')}`;
const doctorUrl = (d) => `/doctors/${d.slug}/${d.id}`;
const specialtyUrl = (s) => `/doctors-category/${s.id}/${s.slug}`;
const postUrl = (p) => `/blog/${p.slug}`;
const categoryUrl = (c) => `/blog-category/${c.id}/${c.slug}`;
const departmentUrl = (d) => `/departments/${d.slug}`;
const fileFor = (url) => `${url.replace(/^\/+|\/+$/g, '')}${url === '/' ? '' : '/'}index.html`.replace(/^\//, '');

function whatsappUrl(settings) {
  const number = String(settings.whatsapp || '').replace(/\D/g, '');
  if (!number) return '';
  return `https://wa.me/${number}${settings.whatsappMessage ? `?text=${encodeURIComponent(settings.whatsappMessage)}` : ''}`;
}

// ------------------------------------------------------------------ shared chrome
function topBar(s) {
  const icons = (s.social || []).filter((x) => x.url).map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener" aria-label="${esc(SOCIAL_NAMES[x.network] || x.network)}"><i class="${SOCIAL_ICONS[x.network] || 'fas fa-link'}"></i></a></li>`);
  const wa = whatsappUrl(s);
  if (wa) icons.push(`<li><a href="${esc(wa)}" target="_blank" rel="noopener" aria-label="WhatsApp"><i class="fab fa-whatsapp"></i></a></li>`);
  return `<div class="top-bar-area header-variant-10"><div class="container"><div class="row"><div class="col-lg-12"><div class="top-bar-inner">
<div class="left-content"><ul class="social-icons">${icons.join('')}</ul></div>
<div class="right-content"><ul><li><div class="btn-wrapper"><a class="boxed-btn reverse-color" href="/book">Book Appointment</a></div></li></ul></div>
</div></div></div></div></div>`;
}

// Announcement bar: a strip above everything that slides through short messages (offers, news, alerts).
// Each message can have dates; the page script shows only those that are on today, Kigali time,
// because a page built today may still be served next week.
const ANNOUNCE_ICONS = { promo: 'fas fa-tag', alert: 'fas fa-exclamation-circle', info: 'fas fa-info-circle' };
function announcementBar(s) {
  const a = s.announcements || {};
  const today = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
  const items = (a.items || []).filter((x) => x && String(x.text || '').trim() && (!x.until || x.until >= today));
  if (a.enabled === false || !items.length) return '';
  const isOn = (x) => (!x.from || x.from <= today) && (!x.until || x.until >= today);
  const first = items.findIndex(isOn);
  const slides = items.map((x, i) => {
    const kind = ANNOUNCE_ICONS[x.kind] ? x.kind : 'info';
    const link = x.link ? ` <a class="deva-announce-link" href="${href(x.link)}"${/^https?:/.test(x.link) && !/devamc\.com/.test(x.link) ? ' target="_blank" rel="noopener"' : ''}>${esc(x.linkLabel || 'Learn more')} <span aria-hidden="true">›</span></a>` : '';
    return `<p class="deva-announce-item" data-kind="${kind}" data-from="${esc(x.from || '')}" data-until="${esc(x.until || '')}"${i === first ? ' data-active=""' : ''}><i class="${ANNOUNCE_ICONS[kind]}" aria-hidden="true"></i> <span>${esc(String(x.text).trim())}</span>${link}</p>`;
  }).join('');
  const interval = Math.min(Math.max(Number(a.interval) || 6, 3), 30);
  return `<div class="deva-announce" role="region" aria-label="Announcements" data-interval="${interval}" data-kind="${first >= 0 ? (ANNOUNCE_ICONS[items[first].kind] ? items[first].kind : 'info') : 'info'}"${first < 0 ? ' hidden' : ''}><div class="container deva-announce-inner">
<div class="deva-announce-track">${slides}</div>
<div class="deva-announce-ctrl"><button type="button" data-a="prev" aria-label="Previous message"><i class="fas fa-chevron-left" aria-hidden="true"></i></button><button type="button" data-a="pause" aria-label="Pause messages"><i class="fas fa-pause" aria-hidden="true"></i></button><button type="button" data-a="next" aria-label="Next message"><i class="fas fa-chevron-right" aria-hidden="true"></i></button><button type="button" data-a="close" aria-label="Close announcements"><i class="fas fa-times" aria-hidden="true"></i></button></div>
</div></div>`;
}

function isCurrent(url, currentUrl) {
  if (!url || !currentUrl) return false;
  if (url === '/') return currentUrl === '/';
  return currentUrl === url || currentUrl.startsWith(`${url}/`) || (url === '/doctors' && currentUrl.startsWith('/doctors-category/')) || (url === '/blog' && /^\/blog-(category|tags)\//.test(currentUrl));
}

function menu(items, currentUrl) {
  return (items || []).map((item) => {
    const icon = item.icon ? `<i class="${esc(item.icon)}"></i> ` : '';
    if (item.children && item.children.length) {
      const active = item.children.some((c) => isCurrent(c.url, currentUrl)) ? ' current-menu-item' : '';
      return `<li class="menu-item-has-children${active}"><a${item.url ? ` href="${href(item.url)}"` : ''}>${icon}${esc(item.label)}</a><ul class="sub-menu">${item.children.map((c) => `<li><a href="${href(c.url)}">${esc(c.label)}</a></li>`).join('')}</ul></li>`;
    }
    return `<li${isCurrent(item.url, currentUrl) ? ' class="current-menu-item"' : ''}><a href="${href(item.url || '/')}">${icon}${esc(item.label)}</a></li>`;
  }).join('');
}

// A holiday logo (e.g. with a Santa hat) replaces the normal one from one date to another, Kigali time.
// The build picks the logo for its own day; the page script switches it if a visitor comes later.
function logoImg(s, cls) {
  const sl = s.seasonalLogo || {};
  const on = sl.image && sl.from && sl.until;
  const today = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
  const src = on && today >= sl.from && today <= sl.until ? sl.image : s.logo;
  const data = on ? ` data-logo="${esc(href(s.logo))}" data-season-logo="${esc(href(sl.image))}" data-season-from="${esc(sl.from)}" data-season-until="${esc(sl.until)}"` : '';
  return `<img alt="${esc(s.siteName)}"${cls ? ` class="${cls}"` : ''} src="${href(src)}"${data}/>`;
}

function header(s, isHome, currentUrl) {
  const cls = isHome ? 'header-style-03 header-variant-10' : 'header-style-01 navbar-variant-01';
  const items = menu(s.menu, currentUrl);
  return `<div class="${cls}"><nav class="navbar navbar-area navbar-expand-lg${isHome ? '' : ' nav-style-01'}"><div class="container nav-container">
<div class="responsive-mobile-menu"><div class="logo-wrapper"><a class="logo" href="/">${logoImg(s)}</a></div>
<button aria-expanded="false" aria-label="Toggle navigation" class="navbar-toggler" data-target="#bizcoxx_main_menu" data-toggle="collapse" type="button"><span class="navbar-toggler-icon"></span></button></div>
<div class="collapse navbar-collapse" id="bizcoxx_main_menu">${isHome ? `<ul class="navbar-nav" style="font-size:40px;">${items}</ul>` : `<ul class="navbar-nav"><span style="font-size:30px;">${items}</span></ul>`}</div>
<div class="nav-right-content"><div class="icon-part"><ul></ul></div></div>
</div></nav></div>`;
}

function breadcrumb(s, title, trail) {
  const crumbs = [['Home', '/'], ...trail].map(([label, url]) => (url
    ? `<li style="font-size:28px;"><a href="${href(url)}">${esc(label)}</a></li>`
    : `<li style="font-size:28px;">${esc(label)}</li>`)).join('');
  return `<section class="breadcrumb-area breadcrumb-bg navbar-variant-01" style="background-image: url(${href(s.breadcrumbImage)});"><div class="container"><div class="row"><div class="col-lg-12"><div class="breadcrumb-inner">
<h1 class="page-title">${esc(title)}</h1><ul class="page-list"><div>${crumbs}<li style="font-size:28px;">${esc(title)}</li></div></ul>
</div></div></div></div></section>`;
}

function recentPostItems(posts, n) {
  return posts.slice(0, n).map((p) => `<li class="single-recent-post-item"><div class="thumb"><img alt="${esc(p.title)}" src="${href(p.image)}"/></div><div class="content"><h4 class="title"><a href="${href(postUrl(p))}">${esc(p.title)}</a></h4><span class="time"><i class="far fa-calendar-alt"></i> ${fmtLong(p.date)}</span></div></li>`).join('');
}

// The clinic's Google review link (Google Business Profile → Get more reviews).
const reviewUrl = (s) => s.reviewUrl || 'https://g.page/r/CTIY1LnMuy5mEAE/review';

function footer(s, posts, year) {
  const social = (s.social || []).filter((x) => x.url).map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(SOCIAL_NAMES[x.network] || x.network)}</a></li>`).join('');
  return `<footer class="footer-area home-variant-10"><div class="footer-top padding-top-90 padding-bottom-65"><div class="container"><div class="row">
<div class="col-lg-3 col-md-6"><div class="footer-widget widget"><div class="about_us_widget style-01">${logoImg(s, 'footer-logo')}<p>${esc(s.footerAbout)}</p></div></div></div>
<div class="col-lg-3 col-md-6"><div class="footer-widget widget"><h4 class="widget-title style-01">Recent Posts</h4><ul class="recent_post_item">${recentPostItems(posts, 2)}</ul></div></div>
<div class="col-lg-3 col-md-6"><div class="footer-widget widget"><div class="sidebars-single-content"><h4 class="widget-title">Contact info</h4><ul class="contact_info_list">
<li class="single-info-item"><div class="icon"><i class="fa fa-home"></i></div><div class="details">${mapsUrl(s) ? `<a href="${esc(mapsUrl(s))}" target="_blank" rel="noopener" title="Open in Google Maps">${esc((s.addressLines || []).join(' '))}</a>` : esc((s.addressLines || []).join(' '))}</div></li>
<li class="single-info-item"><div class="icon"><i class="fa fa-phone"></i></div><div class="details"><a href="${telHref(s.phone)}">${esc(s.phone)}</a></div></li>
<li class="single-info-item"><div class="icon"><i class="fas fa-envelope-open"></i></div><div class="details"><a href="mailto:${esc(s.email)}">${esc(s.email)}</a></div></li>
</ul></div></div></div>
<div class="col-lg-3 col-md-6"><div class="footer-widget widget widget_nav_menu"><h4 class="widget-title">Follow Us</h4><ul>${social}</ul>${reviewUrl(s) ? `<a class="deva-review-link" href="${esc(reviewUrl(s))}" target="_blank" rel="noopener" style="display:inline-block;margin-top:14px;padding:10px 16px;border-radius:999px;background:#fff;color:#0B2A63;font-weight:700">&#9733; Review us on Google</a>` : ''}</div></div>
</div></div></div>
<div class="copyright-area copyright-bg"><div class="container"><div class="row"><div class="col-lg-12"><div class="copyright-item"><div class="copyright-area-inner">&copy; ${year} ${esc(s.copyright)} · <a href="${href('/privacy-policy')}">Privacy policy</a></div></div></div></div></div></div>
</footer>`;
}

function widgets(s) {
  const options = {};
  if (s.whatsapp) options.whatsapp = `+${String(s.whatsapp).replace(/\D/g, '')}`;
  if (s.phone) options.call = s.phone;
  if (!Object.keys(options).length) return '';
  Object.assign(options, { call_to_action: 'Chat with us', button_color: '#2da658', position: 'right', order: 'whatsapp,call' });
  return `<script>(function(){var options=${JSON.stringify(options)};var proto='https:',host='getbutton.io',url=proto+'//static.'+host;var s=document.createElement('script');s.async=true;s.src=url+'/widget-send-button/js/init.js';s.onload=function(){WhWidgetSendButton.init(host,proto,options);};var x=document.getElementsByTagName('script')[0];x.parentNode.insertBefore(s,x);})();</script>`;
}

function analytics(s) {
  const id = String(s.analyticsId || '').trim();
  if (!/^[A-Z]{1,3}-[A-Z0-9-]+$/i.test(id)) return '';
  return `<script async src="https://www.googletagmanager.com/gtag/js?id=${esc(id)}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${JSON.stringify(id)});</script>`;
}

// Title shown in Google: the page's own words first, then the clinic and city.
function seoTitle(ctx, title, custom) {
  if (custom) return custom;
  const brand = ctx.settings.siteName || 'Deva Medical Center';
  const full = `${title} | ${brand}`;
  return full.length <= 65 ? full : `${title} | Deva`;
}

function page(ctx, { url, title, description, image, isHome = false, crumbs = null, main, scripts = '', titleTag = '', noindex = false, jsonld = [], ogType = '' }) {
  const s = ctx.settings;
  const fullTitle = isHome ? (s.seo?.title || s.siteName) : seoTitle(ctx, title, titleTag);
  // Search results show about 160 characters: cut longer descriptions at a word, with an ellipsis.
  const rawDesc = String(description || s.seo?.description || '').replace(/\s+/g, ' ').trim();
  const desc = rawDesc.length <= 160 ? rawDesc : `${rawDesc.slice(0, 157).replace(/\s+\S*$/, '').replace(/[\s,;:.–-]+$/, '')}…`;
  const ogImage = image || s.seo?.ogImage || s.logo;
  const ogImageAbs = /^https?:/.test(ogImage || '') ? ogImage : SITE_URL + encodeURI(ogImage || '');
  const canonical = SITE_URL + encodeURI(url === '/' ? '/' : url.replace(/\/+$/, ''));
  const trail = crumbs ? [['Home', '/'], ...crumbs.filter(([, u]) => u), [title, url]] : null;
  const head = [
    `<title>${esc(fullTitle)}</title>`,
    `<meta name="description" content="${esc(desc)}"/>`,
    noindex ? '<meta name="robots" content="noindex, follow"/>' : '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1"/>',
    `<link rel="canonical" href="${esc(canonical)}"/>`,
    `<link rel="icon" type="image/png" href="${href(s.favicon)}"/>`,
    '<meta name="geo.region" content="RW-01"/>',
    '<meta name="geo.placename" content="Kigali"/>',
    s.location && s.location.latitude && s.location.longitude ? `<meta name="geo.position" content="${esc(`${s.location.latitude};${s.location.longitude}`)}"/><meta name="ICBM" content="${esc(`${s.location.latitude}, ${s.location.longitude}`)}"/>` : '',
    s.seo?.googleVerification ? `<meta name="google-site-verification" content="${esc(s.seo.googleVerification)}"/>` : '',
    s.seo?.bingVerification ? `<meta name="msvalidate.01" content="${esc(s.seo.bingVerification)}"/>` : '',
    `<meta property="og:site_name" content="${esc(s.siteName)}"/>`,
    '<meta property="og:locale" content="en_RW"/>',
    `<meta property="og:type" content="${ogType || (isHome ? 'website' : 'article')}"/>`,
    `<meta property="og:title" content="${esc(isHome ? (s.seo?.ogTitle || s.siteName) : title)}"/>`,
    `<meta property="og:description" content="${esc(desc)}"/>`,
    `<meta property="og:url" content="${esc(canonical)}"/>`,
    `<meta property="og:image" content="${esc(ogImageAbs)}"/>`,
    '<meta name="twitter:card" content="summary_large_image"/>',
    `<meta name="twitter:title" content="${esc(fullTitle)}"/>`,
    `<meta name="twitter:description" content="${esc(desc)}"/>`,
    `<meta name="twitter:image" content="${esc(ogImageAbs)}"/>`,
    seo.script([...jsonld, trail && trail.length > 1 ? seo.breadcrumbs(trail) : null]),
  ].filter(Boolean).join('\n');
  // Images below the header load only when they come into view.
  main = String(main).replace(/<img(?![^>]*\bloading=)/g, '<img loading="lazy" decoding="async"');
  const parts = {
    ANALYTICS: analytics(s),
    WIDGETS: widgets(s),
    HEAD: head,
    TOPBAR: announcementBar(s) + topBar(s),
    HEADER: header(s, isHome, url),
    BREADCRUMB: crumbs ? breadcrumb(s, title, crumbs) : '',
    MAIN: main,
    FOOTER: footer(s, ctx.posts, ctx.year),
    SCRIPTS: scripts,
  };
  return assets.stamp(LAYOUT.replace(/\{\{([A-Z_]+)\}\}/g, (m, key) => (key in parts ? parts[key] : m)), assets.SITE_ASSETS);
}

// ------------------------------------------------------------------ forms
function appointmentForm(ctx, { title, doctorId = '', department = '', compact = false, buttonLabel = 'Make an Appointment' }) {
  const options = ctx.doctors.map((d) => `<option value="${d.id}"${String(d.id) === String(doctorId) ? ' selected' : ''}>${esc(d.name)} — ${esc(d.designation)}</option>`).join('');
  const row = (field) => `<div class="form-group">${field}</div>`;
  return `<form class="contact-page-form deva-appointment-form" novalidate>
${title ? `<h3 class="title">${esc(title)}</h3>` : ''}
<div class="deva-form-message" role="status" aria-live="polite"></div>
<input type="hidden" name="department" value="${esc(department)}"/>
<div class="deva-hp" aria-hidden="true"><label>Website <input type="text" name="website" tabindex="-1" autocomplete="off"/></label></div>
${row('<input class="form-control" name="name" placeholder="Your Name" required maxlength="120" type="text" autocomplete="name"/>')}
${row('<input class="form-control" name="phone" placeholder="Your Phone" required maxlength="40" type="tel" autocomplete="tel"/>')}
${row('<input class="form-control" name="email" placeholder="Your Email (optional)" maxlength="160" type="email" autocomplete="email"/>')}
${compact ? '' : row(`<select class="form-control" name="doctorId"><option value="">Any doctor / not sure</option>${options}</select>`)}
${compact ? '' : row(`<input class="form-control" name="preferredDate" type="date" aria-label="Preferred date" min="${ctx.buildDate}"/><div class="deva-date-hint" aria-live="polite"></div>`)}
${compact ? '' : scheduleData(ctx, ctx.schedule)}
<div class="form-group textarea"><textarea class="form-control" name="message" placeholder="How can we help?" rows="${compact ? 5 : 6}" maxlength="2000"></textarea></div>
<div class="form-group"><label class="deva-wa-ok"><input type="checkbox" name="whatsappOk" checked/> Contact me on WhatsApp</label></div>
<div class="btn-wrapper"><button class="boxed-btn lawyer-page" type="submit">${esc(buttonLabel)}</button></div>
</form>`;
}

// ------------------------------------------------------------------ cards
function doctorCard(ctx, d, homeVariant) {
  const sp = ctx.specialtyById.get(d.specialtyId);
  const catLink = sp ? `<a href="${href(specialtyUrl(sp))}">${homeVariant ? '' : esc(sp.name)}</a>` : '';
  const card = `<div class="appointment-single-item${homeVariant ? ' lawyyer-home' : ''}"><div class="thumb" style="background-image: url(${href(d.photo)});">${homeVariant ? '' : `<div class="cat">${catLink}</div>`}</div>
<div class="content"><span class="designation">${esc(d.role)}</span><a href="${href(doctorUrl(d))}"><h4 class="title">${esc(d.name)}</h4></a>
<span class="location"><i class="fas fa-map-marker-alt"></i>${esc(d.location)}</span><p>${esc(words(d.shortDescription, 10))}</p>
<div class="btn-wrapper"><a class="boxed-btn" href="${href(doctorUrl(d))}"${homeVariant ? ' style="color:#2da658"' : ''}>Book Now${homeVariant ? ' <i class="fas fa-long-arrow-alt-right"></i>' : ''}</a></div></div></div>`;
  return homeVariant ? card : `<div class="col-lg-4">${card}</div>`;
}

// The usual weekly hours. Sunday appears only when someone works on Sundays.
function scheduleTable(rows) {
  const weeks = rows.map((r) => sched.toWeek(r));
  const days = sched.DAY_KEYS.filter((k) => k !== 'sun' || weeks.some((w) => w.sun.length));
  const body = rows.map((r, i) => `<tr><td>${esc(r.speciality)}</td><td>${esc(r.doctor)}</td>${days.map((k) => `<td>${esc(sched.formatSlots(weeks[i][k]))}</td>`).join('')}</tr>`).join('');
  return `<div class="table-responsive"><table class="table table-striped text-nowrap table-hover table-bordered align-middle"><thead class="table-dark"><tr><th>Speciality</th><th>Doctor Name</th>${days.map((k) => `<th>${sched.DAY_NAMES[k]}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
}

// Schedule data for deva-site.js, which shows the coming days with leave and special hours.
// Only entries that are not over yet are embedded; the page works out "today" in the clinic's time zone.
function scheduleData(ctx, rows) {
  const ids = new Set(rows.map((r) => r.id));
  const data = {
    timeZone: sched.CLINIC_TIME_ZONE,
    rows: rows.map((r) => ({ id: r.id, doctor: r.doctor, speciality: r.speciality, doctorId: r.doctorId, week: sched.toWeek(r) })),
    exceptions: ctx.exceptions.filter((e) => ids.has(e.scheduleId) && e.to >= ctx.buildDate).map(({ id, scheduleId, from, to, kind, slots, note }) => ({ id, scheduleId, from, to, kind, slots, note })),
  };
  // JSON inside <script>: escape "<" so text such as "</script>" cannot end the block.
  return `<script type="application/json" class="deva-schedule-data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

function scheduleBlock(ctx, rows, mode) {
  return `<div class="deva-schedule" data-mode="${mode}">${scheduleData(ctx, rows)}<div class="deva-schedule-live"></div><div class="deva-schedule-usual">${scheduleTable(rows)}</div></div>`;
}

function sectionTitle(sec) {
  return `<div class="row justify-content-center"><div class="col-lg-8"><div class="section-title desktop-center margin-bottom-60 lawyer-home"><span class="subtitle">${esc(sec.subtitle)}</span><h2 class="title">${esc(sec.title)}</h2></div></div></div>`;
}

// The clinic's Google Business Profile on Maps. Directions tapped there count in the profile's statistics.
function mapsUrl(s) {
  const loc = s.location || {};
  return /^https:\/\/(www\.)?(maps\.)?google\.[a-z.]+\//.test(loc.mapUrl || '') ? loc.mapUrl : '';
}
function directionsButton(s, cls) {
  const u = mapsUrl(s);
  return u ? `<a class="${cls}" href="${esc(u)}" target="_blank" rel="noopener"><i class="fas fa-directions"></i> Get directions</a>` : '';
}

function contactItems(s, style) {
  const items = [
    ['fab fa-whatsapp', 'Chat with us', [s.whatsapp ? `+${String(s.whatsapp).replace(/\D/g, '').replace(/^(\d{3})(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4')}` : '']],
    ['flaticon-phone-1', 'Other Contact', [s.otherPhone]],
    ['fas fa-map-marker-alt', 'Location', s.addressLines || []],
    ['far fa-clock', 'Opening Hours', s.openingHours || []],
    ['fas fa-phone', 'Phone', [s.phone]],
    ['far fa-envelope', 'Email Address', [s.email]],
  ].filter(([, , lines]) => lines.some(Boolean));
  if (style === 'home') {
    return `<ul class="lawyer-contact-list">${items.map(([icon, title, lines]) => `<li class="lawyer-contact-item"><div class="icon"><i class="${icon}"></i></div><div class="content"><span class="title">${esc(title)}</span>${lines.filter(Boolean).map((l) => `<span class="details">${esc(l)}</span>`).join('')}${title === 'Location' ? directionsButton(s, 'deva-directions-btn') : ''}</div></li>`).join('')}</ul>`;
  }
  return items.map(([icon, title, lines], i) => `<div class="col-md-6 col-lg-4"><div class="single-contact-item"><div class="icon style-0${(i % 4) + 1}"><i class="${icon}"></i></div><div class="content"><span class="title">${esc(title)}</span>${lines.filter(Boolean).map((l) => `<p class="details">${esc(l)}</p>`).join('')}${title === 'Location' ? directionsButton(s, 'deva-directions-btn') : ''}</div></div></div>`).join('');
}

// ------------------------------------------------------------------ pages
function renderHome(ctx) {
  const { settings: s, home: h } = ctx;
  const sec = h.sections || {};
  const out = [];
  out.push(`<div class="header-slider-wrapper"><div class="header-slider-one global-carousel-init" data-autoplay="true" data-desktopitem="1" data-loop="true" data-margin="0" data-mobileitem="1" data-nav="true" data-tabletitem="1">${(h.slides || []).map((sl, i) => `
<div class="header-area lawyer-home" style="background-image: url(${href(sl.image)});"><div class="container"><div class="row justify-content-center"><div class="col-lg-8"><div class="header-inner">
<span class="subtitle">${esc(sl.subtitle)}</span><${i === 0 ? 'h1' : 'h2'} class="title">${esc(sl.title)}</${i === 0 ? 'h1' : 'h2'}><p class="description">${esc(sl.description)}</p>
<div class="btn-wrapper margint-top-30">${sl.primaryLabel ? `<a class="boxed-btn laywer" href="${href(sl.primaryUrl)}">${esc(sl.primaryLabel)}</a>` : ''} ${sl.secondaryLabel ? `<a class="boxed-btn laywer blank" href="${href(sl.secondaryUrl)}">${esc(sl.secondaryLabel)}</a>` : ''}</div>
</div></div></div></div></div>`).join('')}</div></div>`);

  const a = h.about || {};
  out.push(`<div class="lawyer-about-area lawyer-home padding-top-115 padding-bottom-110"><div class="container"><div class="row">
<div class="col-lg-6"><div class="left-content-area"><img alt="${esc(a.title || ctx.settings.siteName)}" src="${href(a.image)}"/>${a.imageSmall ? `<div class="shape"><img alt="" src="${href(a.imageSmall)}"/></div>` : ''}</div></div>
<div class="col-lg-6"><div class="right-content-area"><span class="subtitle">${esc(a.subtitle)}</span><h2 class="title">${esc(a.title)}</h2><div class="description">${a.html || ''}</div>
${a.buttonLabel ? `<div class="btn-wrapper"><a class="boxed-btn lawyer-home" href="${href(a.buttonUrl)}">${esc(a.buttonLabel)}</a></div>` : ''}</div></div>
</div></div></div>`);

  const insurers = (s.insurances || []).filter((i) => i.name || i.logo);
  if (sec.insurances?.visible !== false && insurers.length) {
    out.push(`<div class="lawyer-what-we-offer-area padding-top-120 industry-section-bg padding-bottom-90"><div class="container">${sectionTitle(sec.insurances)}
<div class="row justify-content-center deva-insurers">${insurers.map((i) => `<div class="col-6 col-md-4 col-lg-2 margin-bottom-30 text-center">${i.logo ? `<img alt="${esc(i.name)}" src="${href(i.logo)}" loading="lazy"/>` : `<span class="deva-insurer-name">${esc(i.name)}</span>`}</div>`).join('')}</div></div></div>`);
  }

  if (sec.departments?.visible !== false) {
    const deps = ctx.departments.slice(0, sec.departments?.limit || 6);
    out.push(`<div class="lawyer-what-we-offer-area padding-top-120 industry-section-bg padding-bottom-90"><div class="container">${sectionTitle(sec.departments)}<div class="row">${deps.map((d) => `
<div class="col-lg-4 col-md-6"><div class="construction-single-what-we-cover-item lawyer-home margin-bottom-30"><div class="img-icon"><img alt="${esc(d.title)}" src="${href(d.image)}"/></div>
<div class="content"><h4 class="title"><a href="${href(departmentUrl(d))}">${esc(d.title)}</a></h4><p style="font-size:22px;">${esc(d.excerpt)}</p>
<a class="readmore" href="${href(departmentUrl(d))}" style="color:#2da658;">Read More <i class="fas fa-long-arrow-alt-right"></i></a></div></div></div>`).join('')}</div></div></div>`);
  }

  if (sec.doctors?.visible !== false) {
    out.push(`<div class="const-team-member-area padding-top-60 padding-bottom-60"><div class="container">${sectionTitle(sec.doctors)}<div class="row justify-content-center"><div class="col-lg-12"><div class="team-member-carousel-area margin-top-10">
<div class="industry-member-carousel global-carousel-init logistic-dots lawyer-home" data-autoplay="true" data-desktopitem="4" data-dots="true" data-loop="false" data-margin="30" data-mobileitem="1" data-stagepadding="0" data-tabletitem="2">${ctx.doctors.map((d) => doctorCard(ctx, d, true)).join('')}</div>
</div></div></div></div></div>`);
  }

  if (sec.schedule?.visible !== false && ctx.schedule.length) {
    out.push(`<div class="const-team-member-area padding-top-60 padding-bottom-60"><div class="container">${sectionTitle(sec.schedule)}<div class="row justify-content-center"><div class="col-lg-12"><div class="container py-4">${scheduleBlock(ctx, ctx.schedule, 'all')}</div></div></div></div></div>`);
  }

  if (sec.counters?.visible !== false && (h.counters || []).length) {
    out.push(`<div class="lawyer-counterup-area padding-top-115 padding-bottom-115" style="background-image: url(${href(sec.counters?.image)});"><div class="container"><div class="row">${h.counters.map((c) => `
<div class="col-lg-3 col-md-6"><div class="lawyer-home-counterup-item"><div class="icon"><i class="${esc(c.icon)}"></i></div><div class="count-wrap"><span class="count-num">${esc(c.value)}</span>${esc(c.suffix)}</div><h4 class="title">${esc(c.label)}</h4></div></div>`).join('')}</div></div></div>`);
  }

  if (sec.news?.visible !== false && ctx.posts.length) {
    out.push(`<div class="const-news-area padding-bottom-120 industry-section-bg padding-top-115"><div class="container">${sectionTitle(sec.news)}<div class="row"><div class="col-lg-12"><div class="blog-grid-carosel-wrapper">
<div class="global-carousel-init logistic-dots lawyer-home" data-autoplay="true" data-desktopitem="3" data-dots="true" data-loop="true" data-margin="30" data-mobileitem="1" data-tabletitem="2">${ctx.posts.slice(0, sec.news?.limit || 4).map((p) => {
      const { m, d } = parseDate(p.date);
      return `<div class="single-portfolio-blog-grid lawyer-home"><div class="thumb"><img alt="${esc(p.title)}" class="thumb" src="${href(p.image)}"/><div class="time-wrap"><span class="date">${d}</span><span class="month">${MONTHS[m]}</span></div></div>
<div class="content"><h4 class="title"><a href="${href(postUrl(p))}">${esc(p.title)}</a></h4><p class="excerpt">${esc(p.excerpt)}</p><a class="readmore" href="${href(postUrl(p))}"></a></div></div>`;
    }).join('')}</div></div></div></div></div></div>`);
  }

  const c = h.cta || {};
  if (sec.cta?.visible !== false && c.title) {
    out.push(`<section class="lawyer-call-to-action padding-top-120 padding-bottom-120" style="background-image: url(${href(c.image)});"><div class="container"><div class="row justify-content-center"><div class="col-lg-8"><div class="inner-wrap">
<h3 class="title">${esc(c.title)}</h3><p>${esc(c.text)}</p>${c.buttonLabel ? `<div class="btn-wrapper"><a class="boxed-btn lawyer-home" href="${href(c.buttonUrl)}">${esc(c.buttonLabel)}</a></div>` : ''}
</div></div></div></div></section>`);
  }

  const faq = seo.faqOf(ctx);
  if (sec.faq?.visible !== false && faq.length) out.push(faqSection(faq, sec.faq));

  if (sec.contact?.visible !== false) {
    out.push(`<div class="lawyer-contact-area padding-top-120 padding-bottom-120" id="appointment"><div class="container"><div class="row">
<div class="col-lg-6"><div class="left-contnet-wrap">${contactItems(s, 'home')}</div></div>
<div class="col-lg-6"><div class="right-content-wrap">${appointmentForm(ctx, { title: sec.contact?.formTitle || 'Request a consultation' })}</div></div>
</div></div></div>`);
  }
  return page(ctx, { url: '/', isHome: true, main: out.join('\n'), ogType: 'website', jsonld: [seo.website(ctx), seo.clinic(ctx), faq.length ? seo.faqPage(faq) : null] });
}

function faqSection(faq, sec = {}) {
  return `<section class="deva-faq padding-top-100 padding-bottom-60" id="faq"><div class="container"><div class="row justify-content-center"><div class="col-lg-9">
<div class="section-title desktop-center margin-bottom-40 lawyer-home"><span class="subtitle">${esc(sec.subtitle || 'Questions')}</span><h2 class="title">${esc(sec.title || 'Frequently asked questions')}</h2></div>
${faq.map((f, i) => `<details class="deva-faq-item"${i === 0 ? ' open' : ''}><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('\n')}
</div></div></div></section>`;
}

function doctorsListMain(ctx, doctors, activeSpecialty) {
  const options = ctx.specialties.map((sp) => `<option value="${href(specialtyUrl(sp))}"${activeSpecialty && activeSpecialty.id === sp.id ? ' selected' : ''}>${esc(sp.name)}</option>`).join('');
  return `<section class="appointment-content-area padding-top-120 padding-bottom-90"><div class="container">
<div class="row"><div class="col-lg-12"><div class="top-search-wrapper"><div class="right-part"><select class="form-control deva-nav-select" aria-label="Filter by specialty"><option value="/doctors">All specialties</option>${options}</select></div></div></div></div>
<div class="row">${doctors.length ? doctors.map((d) => doctorCard(ctx, d, false)).join('') : '<div class="col-lg-12"><p>No doctors listed in this specialty yet.</p></div>'}</div>
</div></section>`;
}

function initials(name) {
  return String(name || '').replace(/^(dr|prof)\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
}

function teamMain(ctx) {
  const groups = [];
  for (const m of ctx.team.members) {
    let g = groups.find((x) => x.name === m.group);
    if (!g) groups.push(g = { name: m.group, members: [] });
    g.members.push(m);
  }
  const card = (m) => `<div class="col-lg-3 col-md-4 col-6"><div class="deva-team-card">
${m.photo ? `<div class="deva-team-photo"><img alt="${esc(m.name)}" loading="lazy" src="${href(m.photo)}"/></div>` : `<div class="deva-team-photo deva-team-initials" aria-hidden="true">${esc(initials(m.name))}</div>`}
<div class="deva-team-body"><h3 class="deva-team-name">${esc(m.name)}</h3>${m.role ? `<p class="deva-team-role">${esc(m.role)}</p>` : ''}${m.bio ? `<p class="deva-team-bio">${esc(m.bio)}</p>` : ''}</div></div></div>`;
  return `<section class="padding-top-100 padding-bottom-90"><div class="container">
${ctx.team.intro ? `<div class="row justify-content-center"><div class="col-lg-8"><p class="deva-team-intro">${esc(ctx.team.intro)}</p></div></div>` : ''}
${groups.map((g) => `${groups.length > 1 || g.name !== 'Our team' ? `<div class="text-center"><h2 class="deva-team-group">${esc(g.name)}</h2></div>` : ''}<div class="row justify-content-center">${g.members.map(card).join('')}</div>`).join('\n')}
<div class="deva-team-doctors"><p>Looking for a doctor?</p><a class="boxed-btn" href="/doctors">Meet our doctors</a></div>
</div></section>`;
}

function renderDoctor(ctx, d) {
  const sp = ctx.specialtyById.get(d.specialtyId);
  const rows = ctx.schedule.filter((r) => String(r.doctorId) === String(d.id));
  const main = `<section class="blog-details-content-area padding-top-100 padding-bottom-100"><div class="container"><div class="row"><div class="col-lg-12"><div class="appointment-details-item">
<div class="top-part"><div class="thumb"><img alt="${esc(d.name)}" class="full" src="${href(d.photo)}"/></div>
<div class="content"><span class="designation">${esc(d.role)}</span><h2 class="title">${esc(d.name)}</h2>
<div class="short-description" style="font-size:25px;">${esc(d.shortDescription)}</div>
<div class="location"><i class="fas fa-map-marked-alt"></i> ${esc(d.location)}</div>
${d.bookingPhone ? `<center><b>Book your appointment: <a href="${telHref(d.bookingPhone)}" style="color:green">${esc(d.bookingPhone)}</a></b></center>` : ''}
${sp ? `<p class="margin-top-20"><a href="${href(specialtyUrl(sp))}">More in ${esc(sp.name)} <i class="fas fa-long-arrow-alt-right"></i></a></p>` : ''}
</div></div>
<div class="row margin-top-60">
<div class="col-lg-7">${d.bio ? `<div class="description-wrap"><h3 class="title">About ${esc(d.name)}</h3>${d.bio}</div>` : ''}
${rows.length ? `<h3 class="title margin-top-40">Availability</h3>${scheduleBlock(ctx, rows, 'doctor')}` : ''}</div>
<div class="col-lg-5"><div class="right-content-wrap deva-form-card deva-book-card">${rows.length && rows.every((r) => r.online === false)
  ? `<h3 class="title">Book with ${esc(d.name)}</h3><p>Appointments with ${esc(d.name)} are booked by phone.</p><div class="btn-wrapper"><a class="boxed-btn lawyer-page" href="${telHref(d.bookingPhone || ctx.settings.phone)}">Call ${esc(d.bookingPhone || ctx.settings.phone)}</a></div>`
  : rows.length && rows.some((r) => r.online !== false) && (ctx.settings.booking || {}).enabled !== false
  ? `<h3 class="title">Book with ${esc(d.name)}</h3><p>Pick a free day and time online. Our team will confirm your appointment.</p><div class="btn-wrapper"><a class="boxed-btn lawyer-page" href="/book?doctor=${d.id}">See free times &amp; book</a></div><p class="deva-book-alt">Prefer to talk? Call <a href="${telHref(d.bookingPhone || ctx.settings.phone)}">${esc(d.bookingPhone || ctx.settings.phone)}</a></p>`
  : appointmentForm(ctx, { title: `Book with ${d.name}`, doctorId: d.id })}</div></div>
</div>
</div></div></div></div></section>`;
  // The shorter of the specialty and the job title, capitalised; "in Kigali" only when it still fits.
  const role = [sp && sp.name, d.role].filter(Boolean).sort((a, b) => a.length - b.length)[0] || 'Doctor';
  const spName = role.charAt(0).toUpperCase() + role.slice(1);
  const autoDesc = `${d.name}, ${d.role} at ${ctx.settings.siteName} in Nyarutarama, Kigali. ${words(d.shortDescription, 18)} See free times and book online.`.replace(/\s+/g, ' ');
  return page(ctx, { url: doctorUrl(d), title: d.name, titleTag: seoTitle(ctx, `${d.name} – ${spName}${`${d.name} – ${spName} in Kigali | Deva`.length <= 65 ? ' in Kigali' : ''}`), description: d.metaDescription || autoDesc, image: d.photo, crumbs: [['Doctors', '/doctors'], ...(sp ? [[sp.name, specialtyUrl(sp)]] : [])], main, ogType: 'profile', jsonld: [seo.physician(ctx, d, doctorUrl(d))] });
}

function departmentsSidebar(ctx, active) {
  return `<div class="widget-area"><div class="widget-nav-menu margin-bottom-30 service-category sidebars-single-content"><ul>${ctx.departments.map((d) => `<li><a class="service-widget${active && active.id === d.id ? ' active' : ''}" href="${href(departmentUrl(d))}"><div class="service-title"><h6 class="title">${esc(d.title)}</h6></div></a></li>`).join('')}</ul></div>
<div class="no-padding-border service-widget widget"><div class="attorney-contact-form-wrap"><div class="attorney-contact-form">${appointmentForm(ctx, { title: 'Have a Query?', compact: true, department: active ? active.title : '', buttonLabel: 'Submit Request' })}</div></div></div></div>`;
}

function departmentsListMain(ctx) {
  return `<section class="service-area service-page padding-120"><div class="container"><div class="row">${ctx.departments.map((d, i) => `
<div class="col-lg-4 col-md-6"><div class="single-what-we-cover-item-02 margin-bottom-30"><div class="single-what-img"><img alt="${esc(d.title)}" src="${href(d.image)}"/></div><div class="img-icon style-0${(i % 6) + 1}"><img alt="" src="${href(d.image)}"/></div>
<div class="content"><a href="${href(departmentUrl(d))}"><h4 class="title">${esc(d.title)}</h4></a><p>${esc(d.excerpt)}</p></div></div></div>`).join('')}</div></div></section>`;
}

function renderDepartment(ctx, d) {
  const main = `<div class="page-content service-details padding-top-120 padding-bottom-115"><div class="container"><div class="row">
<div class="col-lg-8"><div class="service-details-item">${d.image ? `<div class="thumb margin-bottom-40"><img alt="${esc(d.title)}" src="${href(d.image)}"/></div>` : ''}<div class="service-description">${d.body || ''}</div></div></div>
<div class="col-lg-4">${departmentsSidebar(ctx, d)}</div>
</div></div></div>`;
  return page(ctx, { url: departmentUrl(d), title: d.title, titleTag: seoTitle(ctx, `${d.title} in Kigali`), description: d.metaDescription || d.excerpt, image: d.image, crumbs: [['Departments', '/departments']], main, jsonld: [seo.department(ctx, d, departmentUrl(d))] });
}

function blogSidebar(ctx) {
  return `<div class="widget-area"><div class="widget_archive blog-widget widget"><div class="widget_archive style-01"><h3 class="widget-title style-01">Blog Categories</h3><ul>${ctx.categories.map((c) => `<li><a href="${href(categoryUrl(c))}"><i class="fas fa-chevron-right"></i>${esc(c.name)}</a></li>`).join('')}</ul></div></div>
<div class="blog-widget widget"><h4 class="widget-title style-01">Recent Posts</h4><ul class="recent_post_item">${recentPostItems(ctx.posts, 4)}</ul></div></div>`;
}

function postMeta(ctx, p, long) {
  const cats = (p.categoryIds || []).map((id) => ctx.categoryById.get(id)).filter(Boolean);
  const catHtml = cats.length ? `<li><div class="cats"><i class="fas fa-${long ? 'folder' : 'microchip'}"></i> ${cats.map((c) => `<a href="${href(categoryUrl(c))}">${esc(c.name)}</a>`).join(', ')}</div></li>` : '';
  return long
    ? `<ul class="post-meta"><li><i class="fas fa-calendar-alt"></i> ${fmtLong(p.date)}</li><li><i class="fas fa-user"></i> ${esc(p.author)}</li>${catHtml}</ul>`
    : `<ul class="post-meta"><li><a href="${href(postUrl(p))}"><i class="fa fa-user"></i> ${esc(p.author)}</a></li><li><a href="${href(postUrl(p))}"><i class="far fa-clock"></i> ${fmtShort(p.date)}</a></li>${catHtml}</ul>`;
}

function blogListMain(ctx, posts, pagination) {
  const items = posts.map((p) => `<div class="blog-classic-item-01 margin-bottom-60"><div class="thumbnail"><img alt="${esc(p.title)}" src="${href(p.image)}"/></div><div class="content">${postMeta(ctx, p, false)}
<h4 class="title"><a href="${href(postUrl(p))}">${esc(p.title)}</a></h4><p>${esc(p.excerpt)}</p><div class="btn-wrapper"><a class="boxed-btn reverse-color" href="${href(postUrl(p))}">Read More</a></div></div></div>`).join('');
  return `<section class="blog-content-area padding-120"><div class="container"><div class="row"><div class="col-lg-8">${items || '<p>No posts yet.</p>'}
<nav aria-label="Page navigation" class="pagination-wrapper">${pagination || ''}</nav></div><div class="col-lg-4">${blogSidebar(ctx)}</div></div></div></section>`;
}

function renderPost(ctx, p) {
  const url = postUrl(p);
  const share = encodeURIComponent(SITE_URL + encodeURI(url));
  const t = encodeURIComponent(p.title);
  const related = ctx.posts.filter((x) => x.id !== p.id && (x.categoryIds || []).some((c) => (p.categoryIds || []).includes(c))).slice(0, 3);
  const main = `<section class="blog-details-content-area padding-top-100 padding-bottom-60"><div class="container"><div class="row"><div class="col-lg-8"><div class="blog-details-item">
<div class="thumb"><img alt="${esc(p.title)}" src="${href(p.image)}" loading="eager" fetchpriority="high"/></div>
<div class="entry-content">${postMeta(ctx, p, true)}<div class="content-area">${p.body || ''}</div></div>
<div class="blog-details-footer"><div class="left">${(p.tags || []).length ? `<ul class="tags"><li class="title">Tags</li>${p.tags.map((tag) => `<li><a href="${href(`/blog-tags/${tag.slug}`)}">${esc(tag.name)}</a></li>`).join('')}</ul>` : ''}</div>
<div class="right"><ul class="social-share"><li class="title">Share</li><li><a class="facebook" target="_blank" rel="noopener" href="https://www.facebook.com/sharer/sharer.php?u=${share}"><i class="fab fa-facebook-f"></i></a></li><li><a class="twitter" target="_blank" rel="noopener" href="https://twitter.com/intent/tweet?text=${t}&amp;url=${share}"><i class="fab fa-twitter"></i></a></li><li><a class="linkedin" target="_blank" rel="noopener" href="https://www.linkedin.com/shareArticle?mini=true&amp;url=${share}&amp;title=${t}"><i class="fab fa-linkedin-in"></i></a></li><li><a class="whatsapp" target="_blank" rel="noopener" href="https://wa.me/?text=${t}%20${share}"><i class="fab fa-whatsapp"></i></a></li></ul></div></div>
</div>
${related.length ? `<div class="related-post-area margin-top-40"><div class="section-title"><h4 class="title">Related Post</h4><div class="related-news-carousel margin-top-30">${related.map((r) => `<div class="single-blog-grid-02"><div class="thumb"><img alt="${esc(r.title)}" src="${href(r.image)}"/></div><div class="content"><h4 class="title"><a href="${href(postUrl(r))}">${esc(r.title)}</a></h4></div></div>`).join('')}</div></div></div>` : ''}
</div><div class="col-lg-4">${blogSidebar(ctx)}</div></div></div></section>`;
  return page(ctx, { url, title: p.title, description: p.metaDescription || p.excerpt, image: p.image, crumbs: [['Blog', '/blog']], main: main.replace(/<(\/?)h1(\b[^>]*)>/gi, '<$1h2$2>'), jsonld: [seo.blogPosting(ctx, p, url)] });
}

// Online booking: choose a doctor, a free day and a time slot, then enter details.
// The page is static; /assets/frontend/js/deva-booking.js asks /api/availability for free times.
function renderBook(ctx) {
  const s = ctx.settings;
  const bk = s.booking || {};
  const photoOf = (row) => { const d = ctx.allDoctors.find((x) => x.id === row.doctorId); return d ? d.photo : ''; };
  const rows = ctx.schedule.filter((r) => r.online !== false && (sched.DAY_KEYS.some((k) => sched.toWeek(r)[k].length) || ctx.exceptions.some((e) => e.scheduleId === r.id && e.kind === 'hours')));
  const data = rows.map((r) => {
    const d = ctx.allDoctors.find((x) => x.id === r.doctorId);
    return { scheduleId: r.id, doctor: r.doctor, speciality: r.speciality, doctorId: r.doctorId, photo: photoOf(r), designation: d ? d.designation : '', profile: d && d.published !== false ? doctorUrl(d) : '' };
  });
  const json = JSON.stringify({ doctors: data, phone: s.phone, whatsapp: s.whatsapp, timeZone: sched.CLINIC_TIME_ZONE }).replace(/</g, '\\u003c');
  const main = bk.enabled === false
    ? `<section class="padding-top-100 padding-bottom-100"><div class="container"><p>Online booking is closed at the moment. Please call <a href="${telHref(s.phone)}">${esc(s.phone)}</a>.</p></div></section>`
    : `<section class="deva-book padding-top-60 padding-bottom-100"><div class="container">
<script type="application/json" id="deva-book-data">${json}</script>
<p class="deva-book-intro">${esc(bk.intro || 'Choose a doctor, then a day and time that suit you.')}</p>
<ol class="deva-steps" aria-label="Booking steps"><li data-step="1">Doctor</li><li data-step="2">Day</li><li data-step="3">Time</li><li data-step="4">Your details</li></ol>
<div class="deva-book-grid">
<div class="deva-book-main" id="deva-book-app" aria-live="polite">
<noscript><p>Online booking needs JavaScript. Please call <a href="${telHref(s.phone)}">${esc(s.phone)}</a> to book.</p></noscript>
<div class="deva-book-loading">Loading doctors…</div>
</div>
<aside class="deva-book-summary" aria-label="Your booking"><h4>Your booking</h4><dl id="deva-book-summary"><dt>Doctor</dt><dd>—</dd><dt>Day</dt><dd>—</dd><dt>Time</dt><dd>—</dd></dl>
<p class="deva-book-help">Need help? Call <a href="${telHref(s.phone)}">${esc(s.phone)}</a></p></aside>
</div></div></section>`;
  return page(ctx, { url: '/book', title: 'Book an Appointment', titleTag: seoTitle(ctx, 'Book a Doctor Appointment Online in Kigali'), description: `Book an appointment online at ${s.siteName}: choose a doctor, a free day and time, and confirm on WhatsApp.`, crumbs: [], main,
    scripts: '<script src="/assets/frontend/js/deva-booking.js" defer></script>' });
}

function renderContact(ctx) {
  const main = `<div class="inner-contact-section padding-top-120 padding-bottom-60"><div class="container"><div class="row">${contactItems(ctx.settings, 'page')}</div></div></div>
<div class="lawyer-contact-area padding-bottom-120" id="appointment"><div class="container"><div class="row justify-content-center"><div class="col-lg-8"><div class="right-content-wrap">${appointmentForm(ctx, { title: 'Request an appointment' })}</div></div></div></div></div>`;
  const faq = seo.faqOf(ctx);
  return page(ctx, { url: '/contact', title: 'Contact', titleTag: seoTitle(ctx, 'Contact & Directions, Nyarutarama'), description: `Contact ${ctx.settings.siteName} in Nyarutarama, Kigali: call ${ctx.settings.phone}, WhatsApp us, or find directions and opening hours.`, crumbs: [], main: main + faqSection(faq), jsonld: [seo.clinic(ctx), faq.length ? seo.faqPage(faq) : null] });
}

function sitemap(entries) {
  const loc = (u) => SITE_URL + encodeURI(u);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.map(({ url, lastmod }) => `  <url><loc>${esc(loc(url))}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`;
}

// ------------------------------------------------------------------ entry point
function buildContext(content, now = new Date()) {
  const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0);
  const doctorsData = content.doctors || {};
  const ctx = {
    settings: content.settings || {},
    home: content.home || {},
    specialties: doctorsData.specialties || [],
    doctors: (doctorsData.doctors || []).filter((d) => d.published !== false).sort(byOrder),
    allDoctors: doctorsData.doctors || [],
    schedule: doctorsData.schedule || [],
    exceptions: doctorsData.exceptions || [],
    buildDate: sched.addDays(sched.todayInClinic(now), -1),
    departments: ((content.departments || {}).departments || []).filter((d) => d.published !== false).sort(byOrder),
    categories: (content.posts || {}).categories || [],
    posts: ((content.posts || {}).posts || []).filter((p) => p.status === 'published' && (!p.date || p.date <= now.toISOString().slice(0, 10)))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)) || a.id - b.id),
    pages: ((content.pages || {}).pages || []).filter((p) => p.status !== 'draft'),
    team: { intro: (content.team || {}).intro || '', members: ((content.team || {}).members || []).filter((m) => m.published !== false).sort(byOrder) },
    year: now.getFullYear(),
  };
  ctx.specialtyById = new Map(ctx.specialties.map((s) => [s.id, s]));
  // The team page shows up in the menu, under "About Deva", as soon as one person is published.
  if (ctx.team.members.length) {
    const menuItems = JSON.parse(JSON.stringify(ctx.settings.menu || []));
    const linked = (items) => items.some((m) => m.url === '/our-team' || linked(m.children || []));
    if (!linked(menuItems)) {
      const about = menuItems.find((m) => (m.children || []).some((c) => c.url === '/clinic'));
      if (about) about.children.splice(about.children.findIndex((c) => c.url === '/clinic') + 1, 0, { label: 'Our Team', url: '/our-team' });
      else menuItems.splice(Math.min(1, menuItems.length), 0, { label: 'Our Team', url: '/our-team' });
    }
    ctx.settings = { ...ctx.settings, menu: menuItems };
  }
  // A job title that is blank or just repeats the doctor's name says nothing: show the specialty instead.
  for (const d of ctx.doctors) {
    const sp = ctx.specialtyById.get(d.specialtyId);
    const t = String(d.designation || '').trim();
    d.role = (!t || t.toLowerCase() === String(d.name || '').trim().toLowerCase()) ? (sp ? sp.name : 'Doctor') : t;
  }
  ctx.categoryById = new Map(ctx.categories.map((c) => [c.id, c]));
  return ctx;
}

function renderSite(content, options = {}) {
  const ctx = buildContext(content, options.now);
  const files = {};
  const urls = [];
  const add = (url, html, lastmod) => { files[fileFor(url)] = html; if (!/<meta name="robots" content="noindex/.test(html)) urls.push({ url, lastmod }); };

  add('/', renderHome(ctx));
  const specNames = [...new Set(ctx.specialties.map((x) => x.name))];
  add('/doctors', page(ctx, { url: '/doctors', title: 'Doctors', titleTag: seoTitle(ctx, 'Our Doctors & Specialists in Kigali'), description: `Meet the ${ctx.doctors.length} doctors at ${ctx.settings.siteName}, Nyarutarama, Kigali: ${specNames.slice(0, 6).join(', ')}. Book online.`, crumbs: [], main: doctorsListMain(ctx, ctx.doctors) }));
  for (const sp of ctx.specialties) {
    const list = ctx.doctors.filter((d) => d.specialtyId === sp.id);
    add(specialtyUrl(sp), page(ctx, { url: specialtyUrl(sp), title: `${sp.name} Doctors`, titleTag: seoTitle(ctx, `${sp.name.charAt(0).toUpperCase() + sp.name.slice(1)} Doctors in Kigali`), description: list.length ? `${sp.name} at ${ctx.settings.siteName}, Kigali: ${list.map((d) => d.name).join(', ')}. See their hours and book online.` : `${sp.name} at ${ctx.settings.siteName}, Kigali.`, noindex: !list.length, crumbs: [['Doctors', '/doctors']], main: doctorsListMain(ctx, list, sp) }));
  }
  for (const d of ctx.doctors) add(doctorUrl(d), renderDoctor(ctx, d));

  add('/departments', page(ctx, { url: '/departments', title: 'Departments', titleTag: seoTitle(ctx, 'Medical Departments & Services in Kigali'), description: `Medical services at ${ctx.settings.siteName}, Nyarutarama, Kigali: ${ctx.departments.map((d) => d.title).join(', ')}.`, crumbs: [], main: departmentsListMain(ctx) }));
  for (const d of ctx.departments) add(departmentUrl(d), renderDepartment(ctx, d));

  const pages = Math.max(1, Math.ceil(ctx.posts.length / POSTS_PER_PAGE));
  for (let n = 1; n <= pages; n += 1) {
    const url = n === 1 ? '/blog' : `/blog/page/${n}`;
    const nav = pages > 1 ? `<ul class="pagination">${Array.from({ length: pages }, (_, i) => `<li class="page-item${i + 1 === n ? ' active' : ''}"><a class="page-link" href="${i === 0 ? '/blog' : `/blog/page/${i + 1}`}">${i + 1}</a></li>`).join('')}</ul>` : '';
    add(url, page(ctx, { url, title: n === 1 ? 'Blog' : `Blog – page ${n}`, titleTag: n === 1 ? seoTitle(ctx, 'Health Tips & Medical Advice') : '', description: `Health tips and medical advice from the doctors at ${ctx.settings.siteName}, Kigali${n > 1 ? ` (page ${n})` : ''}.`, crumbs: [], main: blogListMain(ctx, ctx.posts.slice((n - 1) * POSTS_PER_PAGE, n * POSTS_PER_PAGE), nav) }));
  }
  for (const p of ctx.posts) add(postUrl(p), renderPost(ctx, p), p.date);
  for (const c of ctx.categories) {
    const list = ctx.posts.filter((p) => (p.categoryIds || []).includes(c.id));
    add(categoryUrl(c), page(ctx, { url: categoryUrl(c), title: `${c.name} articles`, description: `${c.name} articles from ${ctx.settings.siteName}, Kigali: ${list.slice(0, 3).map((p) => p.title).join('; ')}.`, noindex: list.length < 2, crumbs: [['Blog', '/blog']], main: blogListMain(ctx, list) }));
  }
  const tags = new Map();
  for (const p of ctx.posts) for (const t of p.tags || []) { if (!tags.has(t.slug)) tags.set(t.slug, { ...t, posts: [] }); tags.get(t.slug).posts.push(p); }
  // Tag pages repeat other pages' content: kept for visitors, hidden from search results.
  for (const t of tags.values()) add(`/blog-tags/${t.slug}`, page(ctx, { url: `/blog-tags/${t.slug}`, title: `Tag: ${t.name.trim()}`, description: `Articles tagged ${t.name.trim()} at ${ctx.settings.siteName}.`, noindex: true, crumbs: [['Blog', '/blog']], main: blogListMain(ctx, t.posts) }));

  add('/contact', renderContact(ctx));
  add('/book', renderBook(ctx));
  if (ctx.team.members.length) {
    add('/our-team', page(ctx, { url: '/our-team', title: 'Our Team', titleTag: seoTitle(ctx, 'Our Team in Nyarutarama, Kigali'),
      description: ctx.team.intro ? ctx.team.intro.slice(0, 300) : `Meet the people behind ${ctx.settings.siteName} in Nyarutarama, Kigali: ${ctx.team.members.slice(0, 4).map((m) => `${m.name}${m.role ? ` (${m.role})` : ''}`).join(', ')}.`,
      crumbs: [], main: teamMain(ctx) }));
  }
  for (const p of ctx.pages) {
    // The page header already holds the one <h1>; headings inside the content become <h2>.
    add(`/${p.slug}`, page(ctx, { url: `/${p.slug}`, title: p.title, description: p.metaDescription, crumbs: [], main: (p.html || '').replace(/<(\/?)h1(\b[^>]*)>/gi, '<$1h2$2>') }));
  }
  files['sitemap.xml'] = sitemap(urls);
  files['robots.txt'] = seo.robots();
  // Shown for addresses that do not exist (DigitalOcean: static site → Custom pages → Error document "404.html").
  files['404.html'] = page(ctx, { url: '/404', title: 'Page not found', noindex: true, crumbs: [], main: `<section class="padding-top-100 padding-bottom-100"><div class="container"><div class="row justify-content-center"><div class="col-lg-8 text-center">
<h2>Sorry, we could not find that page.</h2><p>It may have moved. These links may help:</p>
<p><a class="boxed-btn lawyer-page" href="/book">Book an appointment</a></p>
<p><a href="/doctors">Our doctors</a> · <a href="/departments">Departments</a> · <a href="/blog">Health tips</a> · <a href="/contact">Contact &amp; directions</a></p>
<p>Or call us on <a href="${telHref(ctx.settings.phone)}">${esc(ctx.settings.phone)}</a>.</p></div></div></div></section>` });
  files['llms.txt'] = seo.llmsTxt(ctx, { doctorUrl, departmentUrl, postUrl });
  return files;
}

module.exports = { renderSite, esc, SITE_URL };
