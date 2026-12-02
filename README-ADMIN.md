# Deva dashboard (admin panel)

A WordPress-style dashboard at **https://devamc.com/admin/** for managing the whole website without touching code.

| Section | What it manages |
| --- | --- |
| Dashboard | At-a-glance counts, latest appointment requests, recent posts |
| Appointments | Requests sent from the booking forms: call/WhatsApp the patient, change status, add notes |
| Posts | Blog posts with a visual editor, drafts, publish dates, categories, tags, featured image |
| Media | Upload images and PDFs (drag and drop), copy their URLs, delete unused files |
| Pages | Clinic, Hair Transplantation, galleries, and any new page you add |
| Doctors | Profiles, photos, biographies, specialties, display order, and the weekly schedule |
| Departments | Department pages, images, summaries, order, show/hide |
| Appearance | Homepage (slider, about, sections, numbers, call to action) and the main menu |
| Users | Staff accounts with roles |
| Settings | Phones, WhatsApp, email, address, opening hours, social links, insurance partners, logo, SEO |

## Roles

- **Administrator** – everything, including users and settings.
- **Editor** – website content and media.
- **Receptionist** – appointment requests only.

The owner account (`ADMIN_USERNAME`) is always an administrator. Create named accounts for staff under **Users**.

## How saving works

The website stays a fast static site. When someone presses **Update** in the dashboard:

1. The change is validated and any HTML is cleaned (scripts and unsafe embeds are removed).
2. Every affected page is regenerated from `content/*.json` using the templates in `cms/`.
3. The changes are committed to this repository on GitHub.
4. DigitalOcean's autodeploy publishes them. **The live site updates in about 2–3 minutes.**

Every edit is a Git commit with the editor's name, so you have a full history and can undo any change from GitHub.

Appointment requests and staff accounts contain personal data, so they are **never** stored in this public repository. They go to a separate **private** repository (`DATA_REPO`).

## One-time setup

1. **Create the private data repository** on GitHub, for example `deva-data`. Make it **Private** and tick “Add a README” so it has a first commit.
2. **Create a GitHub token:** GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token.
   - Repository access: *Only select repositories* → `deva` and `deva-data`.
   - Permissions: **Contents: Read and write**.
3. **Add environment variables** in DigitalOcean (App → `admin-service` → Settings → Environment Variables). Tick *Encrypt* for the token and secrets.
   - `GITHUB_TOKEN` = the token from step 2
   - `DATA_REPO` = `Romeo-Ben-Claude-ISHIMWE/deva-data`
   - `CONTENT_REPO` = `Romeo-Ben-Claude-ISHIMWE/deva` (the default)
   - `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH`, `SESSION_SECRET` are already set.
4. Save. DigitalOcean redeploys, then sign in at `/admin/`. The dashboard shows a yellow **Local mode** badge if the token is missing.

To create a new owner password hash:

```bash
node -e "console.log(require('./lib/auth').hashPassword('YOUR-LONG-PASSWORD'))"
```

## Developing locally

```bash
npm install
cp .env.example .env      # set ADMIN_PASSWORD_HASH and SESSION_SECRET; leave GITHUB_TOKEN empty
npm start                 # http://localhost:8080 and http://localhost:8080/admin/
npm test                  # API, permissions, sanitising and GitHub-commit tests
npm run build             # regenerate all pages from content/*.json
```

Without `GITHUB_TOKEN`, edits are written straight into this folder (content) and `.data/` (appointments and users).

## Files

- `content/*.json` – all website content (edited through the dashboard)
- `cms/layout.html`, `cms/render.js` – page templates; `cms/build.js` regenerates the site
- `server.js`, `lib/` – the API (`/api/*`, served by the `admin-service` component)
- `admin/` – the dashboard app
- `assets/frontend/js/deva-site.js` – booking forms and small site helpers
