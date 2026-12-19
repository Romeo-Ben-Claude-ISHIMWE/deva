# WhatsApp booking messages

When a patient books at **devamc.com/book**, they get a WhatsApp message. It tells them the doctor is available at the chosen time and has **Confirm** and **Cancel** buttons. Their answer and any written reply appear under **Appointments** in the dashboard, where staff can confirm, ask to change the time, move the booking or reply.

## Two modes

| | Manual mode (works now) | Connected mode |
| --- | --- | --- |
| Booking message | Staff click **Send booking message**. WhatsApp opens with the text ready, and they press send. | Sent automatically the moment the patient books |
| Confirm / Ask to change | Opens WhatsApp with the text ready | Sent automatically |
| Patient taps Confirm / Cancel | — | Booking status changes by itself and the patient gets a thank-you |
| Patient writes back | They reply in the clinic's WhatsApp app | Reply appears in the dashboard with a **new reply** badge |
| Delivered / read ticks | — | Shown for each message |

The dashboard shows which mode is active, at the top of **Appointments**.

## Connecting the WhatsApp Business Platform (Cloud API)

You need a Meta Business account and a phone number for the API. Connected directly (as below), a number used with the Cloud API **cannot also be used in the WhatsApp or WhatsApp Business app**: use a new number, or move the clinic number over knowing the phone app stops working for it.

To keep **0788 333 111 in the WhatsApp Business app** and send from it automatically too, Meta's *coexistence* is needed. It is set up only through a WhatsApp partner (a Solution Partner or Tech Provider, for example 360dialog), using their sign-up flow; chats then show in both the app and the website. Groups are not synced, and broadcast lists and disappearing messages stop working on that number. The partner's API address and key replace the Graph API values below.

1. **Create the app.** Go to developers.facebook.com → My Apps → Create app → choose **Business** → add the **WhatsApp** product, and link your Meta Business account.
2. **Add the number.** In WhatsApp → API Setup, add and verify the clinic's number. Copy its **Phone number ID**.
3. **Create a permanent token.** In business.facebook.com → Settings → Users → **System users**, add a system user (Admin), assign it the app and the WhatsApp account, then click **Generate new token** with the `whatsapp_business_messaging` and `whatsapp_business_management` permissions. Copy the token.
4. **Copy the App secret** from App settings → Basic.
5. **Create the three message templates** in WhatsApp Manager → Message templates → Create. Use category **Utility** and language **English**, with exactly these names and texts. The `{{1}}`–`{{5}}` placeholders are the patient's first name, doctor, date, time and reference.

   **`deva_booking_received`**, with two **Quick reply** buttons: `Confirm` and `Cancel`
   > Hello {{1}}, thank you for booking at Deva Medical Center. {{2}} is available for you on {{3}} at {{4}}. Your reference is {{5}}. Please tap Confirm to keep this appointment or Cancel if you cannot come.

   **`deva_appointment_confirmed`**
   > Hello {{1}}, your appointment with {{2}} on {{3}} at {{4}} is confirmed (reference {{5}}). Deva Medical Center, KG 9 Ave 519, Nyarutarama, Kigali. Please arrive 15 minutes early.

   **`deva_appointment_update`**
   > Hello {{1}}, we need to change your appointment with {{2}} on {{3}} at {{4}} (reference {{5}}). Please reply to this message or call us so we can find another time.

   **`deva_visit_thank_you`** (sent once when staff mark the visit **Done**)
   > Hello {{1}}, thank you for visiting Deva Medical Center and seeing {{2}} on {{3}} at {{4}} (reference {{5}}). We hope you are feeling better. If you have a minute, please share your experience in a Google review: https://g.page/r/CTIY1LnMuy5mEAE/review

   Meta usually approves Utility templates within minutes to a few hours.
6. **Add the settings in DigitalOcean.** Go to App → `admin-service` → Settings → Environment Variables → Edit. Tick **Encrypt** for the first three.
   - `WHATSAPP_TOKEN`: the system-user token
   - `WHATSAPP_APP_SECRET`: the App secret
   - `WHATSAPP_VERIFY_TOKEN`: any long random text you make up (you'll enter it again in step 7)
   - `WHATSAPP_PHONE_NUMBER_ID`: the Phone number ID
7. **Connect the webhook.** In the Meta app → WhatsApp → Configuration → Webhook:
   - Callback URL: `https://devamc.com/api/whatsapp/webhook`
   - Verify token: the same text as `WHATSAPP_VERIFY_TOKEN`
   - Click **Verify and save**, then subscribe to the **messages** field.
8. **Test it.** Book a time for yourself at devamc.com/book. You should get the WhatsApp message within seconds, and tapping **Confirm** should turn the booking green in the dashboard.

## Notes

- **24-hour window.** WhatsApp lets the clinic send free text only within 24 hours of the patient's last message. Outside that window the dashboard opens WhatsApp for staff to send from the clinic phone, or they can use the **Confirm** / **Ask to change** buttons, which use templates.
- **Cost.** Meta charges per conversation for business-initiated Utility messages, at a few US cents in Rwanda. Replies within 24 hours of a patient's message are free. Check current prices at developers.facebook.com/docs/whatsapp/pricing.
- **Opting out.** Patients can untick "Send me updates on WhatsApp" when booking. The dashboard then shows *No WhatsApp* and staff call them instead.
- **Privacy.** Bookings and messages are stored in the private `deva-data` repository, never in the public website repository. Webhook calls are checked against the App secret, and a reply can only change a booking made with the same phone number.
