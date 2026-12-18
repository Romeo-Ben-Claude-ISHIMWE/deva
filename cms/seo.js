'use strict';
// Search engines and AI assistants: structured data (schema.org JSON-LD), FAQ, robots.txt and llms.txt.
const sched = require('./schedule');

const SITE_URL = 'https://devamc.com';
const abs = (u) => (!u ? undefined : /^https?:/.test(u) ? u : SITE_URL + encodeURI(u));
const clean = (o) => JSON.parse(JSON.stringify(o)); // drops undefined values
const strip = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const CLINIC_ID = `${SITE_URL}/#clinic`;

// schema.org MedicalSpecialty values that clearly match our specialty and department names.
const SPECIALTY_RULES = [
  [/dent/i, 'Dentistry'], [/gyn/i, 'Gynecologic'], [/obstet/i, 'Obstetric'], [/pediatric|paediatric/i, 'Pediatric'],
  [/cardi/i, 'Cardiovascular'], [/pulmon/i, 'Pulmonary'], [/general practi|family/i, 'PrimaryCare'], [/laborator/i, 'LaboratoryScience'],
  [/imaging|radiolog|x-ray/i, 'Radiography'], [/dermat|hair/i, 'Dermatology'],
];
function specialtiesOf(...names) {
  const out = new Set();
  for (const n of names) for (const [re, v] of SPECIALTY_RULES) if (re.test(n || '')) out.add(v);
  return [...out];
}

// "MON - SAT" + "08:30AM - 08:00PM" → OpeningHoursSpecification. Unreadable lines are left out.
const DAYS = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const ORDER = Object.keys(DAYS);
function openingHours(lines) {
  const text = (lines || []).join(' ').toLowerCase();
  const days = text.match(/\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\s*(?:-|–|to)\s*(mon|tue|wed|thu|fri|sat|sun)[a-z]*/);
  const times = text.replace(/\s+/g, '').match(/(\d{1,2}[:.]\d{2}(?:am|pm)?)(?:-|–|to)(\d{1,2}[:.]\d{2}(?:am|pm)?)/);
  if (!days || !times) return [];
  const opens = sched.parseTime(times[1].replace('.', ':'));
  const closes = sched.parseTime(times[2].replace('.', ':'));
  if (!opens || !closes) return [];
  const from = ORDER.indexOf(days[1]);
  const to = ORDER.indexOf(days[2]);
  return [{ '@type': 'OpeningHoursSpecification', dayOfWeek: ORDER.slice(from, to + 1).map((k) => DAYS[k]), opens, closes }];
}

function address(s) {
  const loc = s.location || {};
  return clean({
    '@type': 'PostalAddress',
    streetAddress: loc.streetAddress || (s.addressLines || []).slice(0, 2).join(', '),
    addressLocality: loc.locality || 'Kigali',
    addressRegion: loc.region || 'Kigali City',
    addressCountry: 'RW',
  });
}

function clinic(ctx) {
  const s = ctx.settings;
  const loc = s.location || {};
  const lat = Number(loc.latitude);
  const lng = Number(loc.longitude);
  const phones = [s.phone, s.otherPhone].filter(Boolean);
  return clean({
    '@type': ['MedicalClinic', 'MedicalOrganization'],
    '@id': CLINIC_ID,
    name: s.siteName,
    alternateName: loc.alternateNames && loc.alternateNames.length ? loc.alternateNames : undefined,
    description: s.seo?.description || undefined,
    url: `${SITE_URL}/`,
    logo: abs(s.logo),
    image: abs(s.seo?.ogImage || s.logo),
    telephone: phones[0],
    email: s.email || undefined,
    address: address(s),
    geo: Number.isFinite(lat) && Number.isFinite(lng) && lat && lng ? { '@type': 'GeoCoordinates', latitude: lat, longitude: lng } : undefined,
    hasMap: loc.mapUrl || undefined,
    openingHoursSpecification: openingHours(s.openingHours),
    medicalSpecialty: specialtiesOf(...ctx.departments.map((d) => d.title), ...ctx.specialties.map((x) => x.name)),
    availableService: ctx.departments.map((d) => ({ '@type': 'MedicalTherapy', name: d.title, url: `${SITE_URL}/departments/${encodeURI(d.slug)}` })),
    isAcceptingNewPatients: true,
    contactPoint: phones.map((p) => ({ '@type': 'ContactPoint', telephone: p, contactType: 'appointments', availableLanguage: ['English'] })),
    sameAs: (s.social || []).map((x) => x.url).filter(Boolean),
    potentialAction: { '@type': 'ReserveAction', target: { '@type': 'EntryPoint', urlTemplate: `${SITE_URL}/book`, actionPlatform: ['http://schema.org/DesktopWebPlatform', 'http://schema.org/MobileWebPlatform'] }, result: { '@type': 'Reservation', name: 'Doctor appointment' } },
  });
}

const website = (ctx) => ({ '@type': 'WebSite', '@id': `${SITE_URL}/#website`, url: `${SITE_URL}/`, name: ctx.settings.siteName, publisher: { '@id': CLINIC_ID }, inLanguage: 'en' });

function physician(ctx, d, url) {
  const sp = ctx.specialtyById.get(d.specialtyId);
  return clean({
    '@type': 'Physician',
    '@id': `${SITE_URL}${encodeURI(url)}#physician`,
    name: d.name,
    url: SITE_URL + encodeURI(url),
    image: abs(d.photo),
    description: d.shortDescription || undefined,
    jobTitle: d.role || d.designation || undefined,
    medicalSpecialty: specialtiesOf(d.role || d.designation, sp && sp.name),
    telephone: d.bookingPhone || ctx.settings.phone,
    address: address(ctx.settings),
    worksFor: { '@id': CLINIC_ID },
    memberOf: { '@id': CLINIC_ID },
    potentialAction: { '@type': 'ReserveAction', target: `${SITE_URL}/book?doctor=${d.id}` },
  });
}

function department(ctx, d, url) {
  return clean({
    '@type': 'MedicalWebPage',
    '@id': `${SITE_URL}${encodeURI(url)}#page`,
    url: SITE_URL + encodeURI(url),
    name: `${d.title} at ${ctx.settings.siteName}`,
    description: d.metaDescription || d.excerpt || undefined,
    about: { '@type': 'MedicalSpecialty', name: d.title },
    specialty: specialtiesOf(d.title)[0],
    primaryImageOfPage: abs(d.image),
    publisher: { '@id': CLINIC_ID },
    isPartOf: { '@id': `${SITE_URL}/#website` },
  });
}

function blogPosting(ctx, p, url) {
  return clean({
    '@type': 'BlogPosting',
    '@id': `${SITE_URL}${encodeURI(url)}#article`,
    mainEntityOfPage: SITE_URL + encodeURI(url),
    headline: p.title.slice(0, 110),
    description: p.metaDescription || p.excerpt || undefined,
    image: abs(p.image),
    datePublished: p.date || undefined,
    dateModified: p.updatedAt || p.date || undefined,
    author: { '@type': 'Organization', name: ctx.settings.siteName, url: `${SITE_URL}/` },
    publisher: { '@id': CLINIC_ID },
    keywords: (p.tags || []).map((t) => t.name).join(', ') || undefined,
    wordCount: strip(p.body).split(' ').filter(Boolean).length || undefined,
    inLanguage: 'en',
  });
}

function breadcrumbs(items) {
  return { '@type': 'BreadcrumbList', itemListElement: items.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE_URL + encodeURI(url) })) };
}

const faqPage = (faq) => ({ '@type': 'FAQPage', mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) });

// JSON-LD block; "<" is escaped so text cannot close the script tag.
function script(nodes) {
  const graph = nodes.filter(Boolean);
  if (!graph.length) return '';
  return `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')}</script>`;
}

// Questions people (and AI assistants) ask about a clinic, answered from the site's own facts.
// Used when Settings → FAQ is empty; editing it in the dashboard replaces these.
function defaultFaq(ctx) {
  const s = ctx.settings;
  const specs = [...new Set(ctx.departments.map((d) => d.title))];
  const out = [];
  if ((s.addressLines || []).length) out.push({ q: `Where is ${s.siteName} located?`, a: `${s.siteName} is at ${(s.addressLines || []).join(', ')}${s.location && s.location.directions ? ` (${s.location.directions})` : ''}.` });
  if ((s.openingHours || []).length) out.push({ q: `What are ${s.siteName}'s opening hours?`, a: `We are open ${(s.openingHours || []).join(' ')}.` });
  out.push({ q: 'How do I book an appointment?', a: `Book online at ${SITE_URL}/book by choosing a doctor, a free day and a time. You can also call ${s.phone}${s.whatsapp ? ` or message us on WhatsApp at +${s.whatsapp}` : ''}.` });
  if (specs.length) out.push({ q: `What medical services does ${s.siteName} offer?`, a: `Our departments are ${specs.join(', ')}.` });
  if (ctx.doctors.length) out.push({ q: `Which doctors work at ${s.siteName}?`, a: ctx.doctors.map((d) => `${d.name} (${d.role || d.designation})`).join('; ') + '.' });
  return out;
}
const faqOf = (ctx) => ((ctx.settings.faq || []).length ? ctx.settings.faq : defaultFaq(ctx));

function robots() {
  return `# Search engines and AI assistants are welcome to read the public site.
User-agent: *
Allow: /
Disallow: /admin/
Disallow: /api/

# AI search and assistant crawlers (listed explicitly so the welcome is clear)
User-agent: GPTBot
User-agent: OAI-SearchBot
User-agent: ChatGPT-User
User-agent: PerplexityBot
User-agent: ClaudeBot
User-agent: Claude-SearchBot
User-agent: Google-Extended
User-agent: Applebot-Extended
Allow: /
Disallow: /admin/
Disallow: /api/

Sitemap: ${SITE_URL}/sitemap.xml
`;
}

// llms.txt: a plain summary that AI assistants can read in one request (https://llmstxt.org).
function llmsTxt(ctx, { doctorUrl, departmentUrl, postUrl }) {
  const s = ctx.settings;
  const line = (label, url, note) => `- [${label}](${SITE_URL}${encodeURI(url)})${note ? `: ${note}` : ''}`;
  const parts = [
    `# ${s.siteName}`,
    '',
    `> ${s.seo?.description || `${s.siteName} is a private medical clinic in Kigali, Rwanda.`}`,
    '',
    '## Key facts',
    `- Type: private medical clinic`,
    `- Address: ${(s.addressLines || []).join(', ')}${s.location && s.location.directions ? ` (${s.location.directions})` : ''}`,
    `- Opening hours: ${(s.openingHours || []).join(' ') || 'see website'}`,
    `- Phone: ${[s.phone, s.otherPhone].filter(Boolean).join(', ')}`,
    s.whatsapp ? `- WhatsApp: +${s.whatsapp}` : '',
    s.email ? `- Email: ${s.email}` : '',
    `- Online booking: ${SITE_URL}/book (choose doctor, day and time; confirmation by WhatsApp)`,
    '',
    '## Departments',
    ...ctx.departments.map((d) => line(d.title, departmentUrl(d), d.excerpt)),
    '',
    '## Doctors',
    ...ctx.doctors.map((d) => line(d.name, doctorUrl(d), d.role || d.designation)),
    '',
    '## Frequently asked questions',
    ...faqOf(ctx).flatMap((f) => [`### ${f.q}`, f.a, '']),
    '## Health articles',
    ...ctx.posts.slice(0, 20).map((p) => line(p.title, postUrl(p), p.excerpt)),
    '',
    '## Other pages',
    line('Contact and directions', '/contact'),
    line('Book an appointment', '/book'),
    line('All doctors', '/doctors'),
    ...ctx.pages.map((p) => line(p.title, `/${p.slug}`)),
    '',
  ];
  return parts.filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
}

module.exports = { SITE_URL, CLINIC_ID, clinic, website, physician, department, blogPosting, breadcrumbs, faqPage, script, faqOf, defaultFaq, robots, llmsTxt, openingHours, specialtiesOf, strip };
