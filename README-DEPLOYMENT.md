# Deva Medical Center website

The site is hosted on DigitalOcean App Platform as two components built from this repository:

- **Static site** (`devamc`) – serves the HTML pages, assets and the dashboard files in `admin/`.
- **Web service** (`admin-service`) – `npm start`, routed at `/api`. It handles sign-in, saving content, uploads and appointment requests.

Pages are generated from `content/*.json` by `cms/build.js`. Don't edit the generated HTML by hand: it is overwritten on the next save. Edit content in the dashboard, or change the JSON and run `npm run build`.

The booking forms on the home, contact, doctor and department pages post to `/api/appointments`; requests appear under **Appointments** in the dashboard.

See `README-ADMIN.md` for the dashboard and its one-time setup.
