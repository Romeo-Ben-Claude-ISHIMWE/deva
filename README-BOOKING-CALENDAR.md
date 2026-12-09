# Bookings in Google Calendar, and booking emails

When a patient books on devamc.com/book:

1. They must give their **full name, email and WhatsApp number**.
2. The time disappears from the website for that doctor (other patients can no longer pick it).
3. An event is added to the clinic's **Google Calendar**, and the **doctor is invited** to it, so it
   also appears in the doctor's own Google Calendar. Google emails the invitation to the doctor.
4. The patient gets an **email** with the booking details, sent from the clinic's Gmail, and the usual
   **WhatsApp** message.
5. **Reception** gets an email (and a WhatsApp message once WhatsApp Business is connected), and so
   does the **doctor** on WhatsApp.

The calendar follows the dashboard: moving a booking moves the event (the patient gets an email with
the new time), and cancelling it removes the event (Google tells the doctor). If the patient cancels
on WhatsApp, reception gets an email. When the doctor accepts or declines the invitation in Google
Calendar, the appointment in the dashboard shows it.

**Doctors' own busy times.** If a doctor shares their calendar's free/busy with the clinic account,
the website also hides the hours the doctor is busy there (a meeting, surgery, leave). Each doctor:
Google Calendar → Settings → their calendar → *Share with specific people* → add the clinic account
(devamedicalcenter@gmail.com) with **See only free/busy (hide details)**. In the dashboard,
Settings → Booking notifications → **Check calendar sharing** shows whose busy times are visible.

If Google is unreachable or refuses a call, the booking is still saved and the website keeps working;
the server tries again every few minutes, and the appointment shows what is waiting.

## Setup (once)

This uses the same Google Cloud project and sign-in as the Business Profile posts
(README-GOOGLE-BUSINESS.md). Unlike Business Profile, Calendar and Gmail need **no approval from
Google**: they work as soon as the steps below are done.

1. In the Google Cloud project (**Deva website**), **APIs & Services → Library**, enable:
   - Google Calendar API
   - Gmail API
2. **OAuth consent screen → Data access**: add these scopes besides `business.manage`:
   `https://www.googleapis.com/auth/calendar` and `https://www.googleapis.com/auth/gmail.send`.
   The app must be **In production** (Audience → Publish app).
3. If not done yet: create the OAuth client and add `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` in
   DigitalOcean (README-GOOGLE-BUSINESS.md, steps 3–4).
4. Dashboard → **Settings → Google → Connect** (or **Reconnect** if it was connected before).
   Sign in as devamedicalcenter@gmail.com and **tick every permission** Google lists.
5. Settings → Google: check the three ticks (Business Profile, Calendar, Gmail), and choose the
   **bookings calendar** (the main calendar, or a calendar such as "Deva bookings").
6. Settings → **Booking notifications**: reception email and WhatsApp, and each doctor's Google email
   (and WhatsApp). Save.

### WhatsApp messages to staff

Automatic WhatsApp messages need WhatsApp Business (README-WHATSAPP.md) and one more approved
template, **deva_staff_new_booking** (category Utility), with this text:

> New website booking {{1}}: {{2}} with {{3}} on {{4}} at {{5}}. Patient phone: {{6}}. Open the dashboard to confirm it.

Until then, staff are told by email.

## Doctors' calendars in the clinic account

The clinic's Google Calendar (devamedicalcenter@gmail.com) has one calendar per doctor
("Dentist Benoit", "Dentist Dheeraj", …) where reception enters appointments. Under
**Settings → Booking notifications**, choose each doctor's calendar in the **Calendar** column.
For a doctor with a calendar chosen:

- Website bookings are added straight into that calendar, titled like reception's entries
  ("Name +2507… · online (DV-XXXX)"), with no invitation.
- Any time taken in that calendar (by reception or online) can't be booked on the website.
- The public schedule shows the doctor's free time (see below).

New doctor: in Google Calendar, Other calendars → + → Create new calendar ("Dr …"), then choose it
here. A doctor without a clinic calendar can still use their own Google account (Google email column).

## Live free time on the public schedule

The "Next 7 days" table on the home page (and the 14-day cards on each doctor's page) read
`GET /api/schedule/live` when the page opens and every two minutes after. For each doctor with a
calendar (clinic calendar or own Google account), the website asks Google for the busy times
(free/busy only — no names, phones or event details) and shows the doctor's working hours less
those times:

- Some appointments that day → the free parts of the hours, e.g. "9:00 AM – 10:00 AM, 1:00 PM – 6:00 PM".
- Every hour taken (or the doctor blocked the day) → "Fully booked".
- Gaps shorter than one booking slot (30 minutes) are not shown.

A green "Live free times from our doctors' calendars · updated …" line shows when this is working.
If Google is not connected, the page shows the normal hours, as before. Results are kept two minutes
on the server, so a change in Google Calendar shows within about two minutes.
