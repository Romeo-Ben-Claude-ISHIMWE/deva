'use strict';
// Cleans what the dashboard sends before it is saved, then regenerates the site.
const crypto = require('crypto');
const sanitizeHtml = require('sanitize-html');
const schedule_ = require('../cms/schedule');
const { renderSite } = require('../cms/render');
const { CONTENT_FILES, MANIFEST } = require('../cms/build');

const RICH = {
  allowedTags: sanitizeHtml.defaults.allowedTags.concat(['img', 'h1', 'h2', 'span', 'section', 'iframe', 'video', 'source', 'figure', 'figcaption', 'center', 'u', 's', 'font']),
  allowedAttributes: {
    '*': ['class', 'style', 'id', 'dir', 'title', 'align', 'role', 'aria-*', 'data-*'],
    a: ['href', 'target', 'rel', 'name'],
    img: ['src', 'alt', 'width', 'height', 'loading'],
    iframe: ['src', 'width', 'height', 'allow', 'allowfullscreen', 'frameborder', 'loading', 'referrerpolicy'],
    video: ['src', 'controls', 'poster', 'width', 'height', 'muted', 'loop', 'playsinline'],
    source: ['src', 'type'],
    td: ['colspan', 'rowspan'],
    th: ['colspan', 'rowspan', 'scope'],
    font: ['color', 'size', 'face'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https', 'data'] },
  allowedIframeHostnames: ['www.youtube.com', 'youtube.com', 'www.youtube-nocookie.com', 'player.vimeo.com', 'www.facebook.com', 'www.google.com'],
  allowProtocolRelative: false,
  exclusiveFilter: (frame) => frame.tag === 'iframe' && !frame.attribs.src,
  transformTags: { a: (tag, attribs) => (attribs.target === '_blank' ? { tagName: 'a', attribs: { ...attribs, rel: 'noopener' } } : { tagName: tag, attribs }) },
};

const html = (value) => sanitizeHtml(String(value || ''), RICH).trim();
const text = (value, max = 500) => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
const url = (value) => {
  const v = text(value, 500);
  if (!v) return '';
  if (/^(https?:\/\/|\/|mailto:|tel:|#)/i.test(v)) return v;
  return `/${v.replace(/^\.?\/*/, '')}`;
};
const bool = (value, fallback = true) => (value === undefined ? fallback : Boolean(value));
const int = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : fallback);
const list = (value) => (Array.isArray(value) ? value : []);

class ValidationError extends Error { constructor(message) { super(message); this.status = 400; } }

function slugify(value) {
  return String(value || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}
function slug(value, fallback, label) {
  // Existing URLs may contain accents (dr-aimé-niyonsaba); keep them, but nothing that breaks a path.
  const v = text(value, 120) || slugify(fallback);
  if (!/^[\p{L}\p{N}][\p{L}\p{N}.\-_]*$/u.test(v)) throw new ValidationError(`${label}: the URL slug "${v}" may only use letters, numbers, dots and dashes.`);
  return v;
}
function unique(items, key, label) {
  const seen = new Set();
  for (const item of items) {
    const k = String(item[key]).toLowerCase();
    if (seen.has(k)) throw new ValidationError(`Two ${label} use the same ${key} "${item[key]}".`);
    seen.add(k);
  }
}
const nextId = (items) => items.reduce((m, x) => Math.max(m, int(x.id)), 0) + 1;
function ids(items) {
  let next = nextId(items);
  return items.map((x) => ({ ...x, id: int(x.id) > 0 ? int(x.id) : next++ }));
}

const SOCIAL = ['facebook', 'instagram', 'linkedin', 'x', 'twitter', 'youtube', 'tiktok'];

const normalizers = {
  settings(d) {
    const menuItem = (m) => ({ label: text(m.label, 60), url: url(m.url), ...(m.icon ? { icon: text(m.icon, 60) } : {}), ...(list(m.children).length ? { children: list(m.children).map((c) => ({ label: text(c.label, 60), url: url(c.url) })).filter((c) => c.label) } : {}) });
    return {
      siteName: text(d.siteName, 100) || 'Deva Medical Center',
      tagline: text(d.tagline, 160),
      logo: url(d.logo), favicon: url(d.favicon), breadcrumbImage: url(d.breadcrumbImage),
      seasonalLogo: (() => {
        const sl = d.seasonalLogo || {};
        const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
        return { image: url(sl.image), from: day(sl.from), until: day(sl.until) };
      })(),
      announcements: (() => {
        const a = d.announcements || {};
        const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
        return {
          enabled: bool(a.enabled),
          interval: Math.min(30, Math.max(3, int(a.interval, 6))),
          items: list(a.items).map((x) => ({
            text: text(x.text, 160), kind: ['promo', 'info', 'alert'].includes(x.kind) ? x.kind : 'info',
            link: url(x.link), linkLabel: text(x.linkLabel, 30), from: day(x.from), until: day(x.until),
          })).filter((x) => x.text).slice(0, 12),
        };
      })(),
      phone: text(d.phone, 40), otherPhone: text(d.otherPhone, 40),
      whatsapp: text(d.whatsapp, 20).replace(/\D/g, ''),
      whatsappMessage: text(d.whatsappMessage, 200),
      email: text(d.email, 120),
      addressLines: list(d.addressLines).map((l) => text(l, 120)).filter(Boolean),
      openingHours: list(d.openingHours).map((l) => text(l, 120)).filter(Boolean),
      social: list(d.social).map((s) => ({ network: SOCIAL.includes(s.network) ? s.network : 'facebook', url: url(s.url) })).filter((s) => /^https?:/.test(s.url)),
      footerAbout: text(d.footerAbout, 600),
      copyright: text(d.copyright, 160),
      seo: {
        title: text(d.seo?.title, 120), ogTitle: text(d.seo?.ogTitle, 120), description: text(d.seo?.description, 320), ogImage: url(d.seo?.ogImage),
        googleVerification: text(d.seo?.googleVerification, 120).replace(/[^\w-]/g, ''), bingVerification: text(d.seo?.bingVerification, 120).replace(/[^\w-]/g, ''),
      },
      location: {
        streetAddress: text(d.location?.streetAddress, 160),
        locality: text(d.location?.locality, 80) || 'Kigali',
        directions: text(d.location?.directions, 200),
        latitude: /^-?\d{1,2}(\.\d+)?$/.test(String(d.location?.latitude ?? '').trim()) ? String(d.location.latitude).trim() : '',
        longitude: /^-?\d{1,3}(\.\d+)?$/.test(String(d.location?.longitude ?? '').trim()) ? String(d.location.longitude).trim() : '',
        mapUrl: /^https:\/\//.test(d.location?.mapUrl || '') ? text(d.location.mapUrl, 500) : '',
        alternateNames: list(d.location?.alternateNames).map((n) => text(n, 80)).filter(Boolean).slice(0, 5),
      },
      faq: list(d.faq).map((f) => ({ q: text(f.q, 200), a: text(f.a, 1200) })).filter((f) => f.q && f.a).slice(0, 30),
      analyticsId: text(d.analyticsId, 40),
      booking: {
        enabled: bool(d.booking?.enabled),
        slotMinutes: [10, 15, 20, 30, 45, 60, 90, 120].includes(int(d.booking?.slotMinutes)) ? int(d.booking.slotMinutes) : 30,
        daysAhead: Math.min(120, Math.max(1, int(d.booking?.daysAhead, 30))),
        perSlot: Math.min(20, Math.max(1, int(d.booking?.perSlot, 1))),
        leadMinutes: Math.min(2880, Math.max(0, int(d.booking?.leadMinutes, 60))),
        countryCode: /^\d{1,3}$/.test(String(d.booking?.countryCode || '')) ? String(d.booking.countryCode) : '250',
        intro: text(d.booking?.intro, 400),
      },
      insurances: list(d.insurances).map((i) => ({ name: text(i.name, 80), logo: url(i.logo) })).filter((i) => i.name || i.logo),
      menu: list(d.menu).map(menuItem).filter((m) => m.label),
    };
  },
  home(d) {
    const sec = d.sections || {};
    const section = (s, extra = {}) => ({ subtitle: text(s?.subtitle, 120), title: text(s?.title, 160), visible: bool(s?.visible), ...extra });
    return {
      slides: list(d.slides).map((s) => ({ subtitle: text(s.subtitle, 120), title: text(s.title, 160), description: text(s.description, 400), image: url(s.image), primaryLabel: text(s.primaryLabel, 40), primaryUrl: url(s.primaryUrl), secondaryLabel: text(s.secondaryLabel, 40), secondaryUrl: url(s.secondaryUrl) })).filter((s) => s.title || s.image),
      about: { subtitle: text(d.about?.subtitle, 120), title: text(d.about?.title, 160), html: html(d.about?.html), image: url(d.about?.image), imageSmall: url(d.about?.imageSmall), buttonLabel: text(d.about?.buttonLabel, 40), buttonUrl: url(d.about?.buttonUrl) },
      sections: {
        insurances: section(sec.insurances),
        departments: section(sec.departments, { limit: Math.min(12, Math.max(1, int(sec.departments?.limit, 6))) }),
        doctors: section(sec.doctors),
        schedule: section(sec.schedule),
        counters: { visible: bool(sec.counters?.visible), image: url(sec.counters?.image) },
        news: section(sec.news, { limit: Math.min(12, Math.max(1, int(sec.news?.limit, 4))) }),
        cta: { visible: bool(sec.cta?.visible) },
        faq: section(sec.faq),
        contact: { visible: bool(sec.contact?.visible), formTitle: text(sec.contact?.formTitle, 120) },
      },
      counters: list(d.counters).map((c) => ({ icon: text(c.icon, 60) || 'fas fa-users', value: text(c.value, 12), suffix: text(c.suffix, 6), label: text(c.label, 60) })).filter((c) => c.label),
      cta: { title: text(d.cta?.title, 160), text: text(d.cta?.text, 600), image: url(d.cta?.image), buttonLabel: text(d.cta?.buttonLabel, 40), buttonUrl: url(d.cta?.buttonUrl) },
    };
  },
  doctors(d) {
    const specialties = ids(list(d.specialties).map((s) => ({ id: s.id, name: text(s.name, 80), slug: '' })).filter((s) => s.name))
      .map((s, i) => ({ ...s, slug: slug(list(d.specialties).find((x) => int(x.id) === s.id)?.slug || '', s.name, `Specialty ${i + 1}`) }));
    unique(specialties, 'slug', 'specialties');
    const specialtyIds = new Set(specialties.map((s) => s.id));
    const doctors = ids(list(d.doctors).filter((x) => text(x.name))).map((x, i) => ({
      id: x.id, slug: slug(x.slug, x.name, x.name), name: text(x.name, 120), designation: text(x.designation, 160),
      specialtyId: specialtyIds.has(int(x.specialtyId, -1)) ? int(x.specialtyId) : null,
      photo: url(x.photo), location: text(x.location, 200), shortDescription: text(x.shortDescription, 1200),
      bio: html(x.bio), bookingPhone: text(x.bookingPhone, 40), metaDescription: text(x.metaDescription, 320),
      published: bool(x.published), order: i,
    }));
    const doctorIds = new Set(doctors.map((x) => x.id));
    const rowId = (v) => (/^s_[a-z0-9]{4,16}$/.test(String(v || '')) ? String(v) : `s_${crypto.randomBytes(4).toString('hex')}`);
    const schedule = list(d.schedule).filter((r) => text(r.doctor)).map((r) => {
      const week = schedule_.toWeek(r);
      for (const key of schedule_.DAY_KEYS) {
        for (const s of week[key]) if (s.end < s.start) throw new ValidationError(`${text(r.doctor, 120)}, ${schedule_.DAY_NAMES[key]}: the shift ends before it starts (${schedule_.formatSlot(s)}).`);
      }
      const bookUntil = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(r.bookUntil || '')) ? String(r.bookUntil) : '';
      return { id: rowId(r.id), speciality: text(r.speciality, 120), doctor: text(r.doctor, 120), doctorId: doctorIds.has(int(r.doctorId, -1)) ? int(r.doctorId) : null, week, online: bool(r.online), bookUntil };
    });
    unique(schedule, 'id', 'schedule rows');
    const rowIds = new Set(schedule.map((r) => r.id));
    const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
    const exceptions = list(d.exceptions).filter((e) => rowIds.has(e.scheduleId)).map((e) => {
      if (!isDate(e.from)) throw new ValidationError('Every leave or special-hours entry needs a valid start date.');
      const to = isDate(e.to) ? e.to : e.from;
      if (to < e.from) throw new ValidationError(`An entry for ${schedule.find((r) => r.id === e.scheduleId).doctor} ends before it starts.`);
      const kind = e.kind === 'hours' ? 'hours' : 'off';
      const slots = kind === 'hours' ? schedule_.cleanSlots(e.slots) : [];
      if (kind === 'hours' && !slots.length) throw new ValidationError('Special hours need at least one start and end time.');
      return { id: rowId(e.id).replace(/^s_/, 'x_'), scheduleId: e.scheduleId, from: e.from, to, kind, slots, note: text(e.note, 120) };
    }).sort((a, b) => a.from.localeCompare(b.from));
    return { specialties, doctors, schedule, exceptions };
  },
  departments(d) {
    const departments = ids(list(d.departments).filter((x) => text(x.title))).map((x, i) => ({
      id: x.id, slug: slug(x.slug, x.title, x.title), title: text(x.title, 120), excerpt: text(x.excerpt, 400), image: url(x.image),
      body: html(x.body), metaDescription: text(x.metaDescription, 320), published: bool(x.published), order: i,
    }));
    unique(departments, 'slug', 'departments');
    return { departments };
  },
  posts(d) {
    const categories = ids(list(d.categories).filter((c) => text(c.name))).map((c) => ({ id: c.id, name: text(c.name, 80), slug: slug(c.slug, c.name, c.name) }));
    unique(categories, 'slug', 'categories');
    const catIds = new Set(categories.map((c) => c.id));
    const posts = ids(list(d.posts).filter((p) => text(p.title))).map((p) => {
      const date = /^\d{4}-\d{2}-\d{2}$/.test(p.date || '') ? p.date : new Date().toISOString().slice(0, 10);
      const tags = list(p.tags).map((t) => (typeof t === 'string' ? { name: t } : t)).map((t) => ({ name: text(t.name, 60), slug: slugify(t.slug || t.name) })).filter((t) => t.name && t.slug);
      return {
        id: p.id, slug: slug(p.slug, p.title, p.title), title: text(p.title, 200), excerpt: text(p.excerpt, 400), image: url(p.image),
        author: text(p.author, 80) || 'Admin', date, categoryIds: list(p.categoryIds).map((c) => int(c)).filter((c) => catIds.has(c)),
        tags, body: html(p.body), metaDescription: text(p.metaDescription, 320), status: p.status === 'draft' ? 'draft' : 'published',
        postToGoogle: p.postToGoogle !== false,
      };
    });
    unique(posts, 'slug', 'posts');
    return { categories, posts };
  },
  team(d) {
    const members = ids(list(d.members).filter((m) => text(m.name))).map((m, i) => ({
      id: m.id, name: text(m.name, 120), role: text(m.role, 120), group: text(m.group, 60) || 'Our team',
      photo: url(m.photo), bio: text(m.bio, 600), published: bool(m.published), order: i,
    }));
    return { intro: text(d.intro, 800), members };
  },
  pages(d) {
    const RESERVED = new Set(['admin', 'api', 'book', 'assets', 'blog', 'blog-category', 'blog-tags', 'contact', 'content', 'cms', 'departments', 'doctors', 'doctors-category', 'our-team', 'lib', 'node_modules', 'index.html']);
    const pages = list(d.pages).filter((p) => text(p.title)).map((p) => {
      const s = slug(p.slug, p.title, p.title);
      if (RESERVED.has(s.toLowerCase())) throw new ValidationError(`"${s}" is reserved; pick another URL for page "${p.title}".`);
      return { slug: s, title: text(p.title, 160), html: html(p.html), metaDescription: text(p.metaDescription, 320), status: p.status === 'draft' ? 'draft' : 'published' };
    });
    unique(pages, 'slug', 'pages');
    return { pages };
  },
};

// Builds the full list of files to commit for one content change.
async function buildSave(repo, name, data, now = new Date()) {
  const content = {};
  for (const file of CONTENT_FILES) content[file] = file === name ? data : await repo.readJSON(`content/${file}.json`, {});
  const rendered = renderSite(content, { now });
  const previous = await repo.readJSON(MANIFEST, []);
  const files = [{ path: `content/${name}.json`, content: data }];
  for (const [path, body] of Object.entries(rendered)) files.push({ path, content: body });
  for (const path of previous) if (!(path in rendered)) files.push({ path, content: null });
  files.push({ path: MANIFEST, content: Object.keys(rendered).sort() });
  return files;
}

function normalize(name, data) {
  if (!normalizers[name]) throw new ValidationError('Unknown content type.');
  if (!data || typeof data !== 'object') throw new ValidationError('Missing content.');
  return normalizers[name](data);
}

module.exports = { normalize, buildSave, sanitize: html, slugify, ValidationError, CONTENT_FILES };
