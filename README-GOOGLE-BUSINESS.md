# Blog posts on Google Business Profile

When you publish a blog post in the dashboard, it is also posted to the clinic's
Google Business Profile, through [Postiz](https://postiz.com).

Each Google post has:

- the post's **title** and **excerpt** (or the start of the article if the excerpt is empty)
- the **featured image** (JPG or PNG)
- a **Learn more** button that opens the full article on devamc.com

It appears on Google about 15 minutes after you publish, so the website has time to
update. A post with a future publish date goes to Google at 08:00 Kigali time on that day.

A post is sent **once**, when it is first published. Saving drafts, editing a published
post, or unpublishing and republishing it does not send it again. To keep a post off
Google, untick **Also post to Google Business Profile** in the editor before publishing.

If sending fails, the post is still saved on the website, the dashboard shows the
reason, and it tries again the next time you click **Update** on that post.

## Setup (once)

1. Create an account on [postiz.com](https://postiz.com).
2. In Postiz, add a channel: **Google My Business**. Sign in with the Google account that
   manages Deva Medical Center's Business Profile and choose the clinic's location.
3. In Postiz, open **Settings** and copy the **Public API** key.
4. In DigitalOcean: **Apps → devamc → Settings → admin-service → Environment Variables →
   Edit**. Add `POSTIZ_API_KEY` with the key as its value, tick **Encrypt**, and save.
   The app redeploys in a few minutes.
5. Open a post in the dashboard: under **Publish** you should now see
   **Also post to Google Business Profile**.

Optional settings:

- `POSTIZ_GOOGLE_INTEGRATION_ID`: only needed if Postiz has more than one Google
  Business channel. Without it, the first connected one is used.
- `POSTIZ_API_URL`: only for a self-hosted Postiz.
