# Blog posts on Google Business Profile

When you publish a blog post in the dashboard, it is also posted on the clinic's Google
Business Profile, using Google's own Business Profile API (free, no other service).

Each Google post has:

- the post's **title** and **excerpt** (or the start of the article if the excerpt is empty)
- the **featured image** (JPG or PNG)
- a **Learn more** button that opens the full article on devamc.com

Publishing puts the post in a queue. Every 2 minutes the server checks the queue and posts
it as soon as the article is live on the website (usually 5–10 minutes after publishing,
because the site rebuilds). A post with a future date waits until 08:00 Kigali time on that day.

A post is sent **once**, when it is first published. Saving drafts, editing a published post,
or unpublishing and republishing it does not send it again. To keep a post off Google, untick
**Also post to Google Business Profile** before publishing. To send an older post, open it
and click **Send now** (or **Post again**).

If Google refuses a post (for example before your API access is approved), it stays in the
queue and is retried, for up to 14 days. **Settings → Google Business Profile** shows what is
waiting, what was posted, and any error.

## Setup (once)

### 1. Request API access from Google

Google only allows this for a Business Profile that is **verified and active for more than
60 days**, with the website listed on it (Deva qualifies).

1. Open [Google Cloud Console](https://console.cloud.google.com/), sign in with the Google
   account that manages the clinic's Business Profile, and **create a project**
   (for example "Deva website").
2. On the project's **Dashboard**, copy the **Project number**.
3. Fill in Google's form: [Business Profile API contact form](https://support.google.com/business/contact/api_default)
   → **Application for Basic API Access**. Use the email address that is an owner or manager
   of the Business Profile, and give the project number.
4. Wait for Google's email. This often takes about two weeks. Until then the API quota is 0
   and Google refuses posts; they wait in the queue.

### 2. Enable the APIs

In the Cloud project: **APIs & Services → Library**, search for and **Enable**:

- My Business Account Management API
- My Business Business Information API
- Google My Business API (some of these only appear after approval)

### 3. Create the sign-in credentials

1. **APIs & Services → OAuth consent screen** (Google Auth Platform): app name
   "Deva Medical Center website", user type **External**, your email as support and
   developer contact.
2. Under **Data access** (scopes), add `https://www.googleapis.com/auth/business.manage`.
3. Under **Audience**, click **Publish app** so its status is **In production**.
   While it is in "Testing", Google ends the connection after 7 days.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   type **Web application**, and under **Authorized redirect URIs** add exactly:

   `https://devamc.com/api/google/callback`

5. Copy the **Client ID** and **Client secret**.

### 4. Add them to DigitalOcean

**Apps → devamc → Settings → admin-service → Environment Variables → Edit**, add:

- `GOOGLE_CLIENT_ID` = the Client ID
- `GOOGLE_CLIENT_SECRET` = the Client secret (tick **Encrypt**)

Save. The app redeploys in a few minutes.

### 5. Connect from the dashboard

In the dashboard: **Settings → Google Business Profile → Connect Google Business Profile**.
Sign in with the Google account that manages the clinic's profile and click **Allow**.
Google shows a warning that the app is not verified: click **Advanced → Go to … (unsafe)**;
this is your own app, so that is expected.

If the account manages only one location, it is chosen automatically. Otherwise (or if
Google has not approved access yet), click **Choose location** in Settings later.

The connection is stored encrypted in the private data repository. To stop posting,
click **Disconnect**.
