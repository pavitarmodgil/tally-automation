# WhatsApp

Customers order, check status, see their balance and get invoices on WhatsApp. The app talks to Meta's **WhatsApp Cloud API** directly (ADR 0006). The legacy Twilio sandbox is gone. Nothing in this document has been set up on a real Meta account; that is an owner action (`docs/OWNER_CHECKLIST.md` §5).

## What customers can do

| They send | They get |
|---|---|
| `hi`, `hello`, `menu`, `namaste`… or anything unclear | A list menu: New order, Repeat last order, Order status, My balance, Talk to us |
| `order`, `naya order` | A button that opens their personal order form (single-use link, valid 7 days) |
| `repeat`, `wahi`, `dobara` | Their last order at **today's** prices, with Place order / Change. Valid 30 minutes; a double tap places it once. |
| `status`, `kahan` | Their last 3 orders and a "My orders" button |
| `balance`, `hisab`, `baaki`, `pay` | Outstanding and overdue amounts, and a "Pay now" (UPI) button |
| `help`, `call me`, `baat karo` | "We'll call you", plus an alert to the staff numbers |
| Free text like `10 kulfi 2 fries` or `ek peti malai, 5 cone` | "I understood: …" and a button to a **pre-filled cart**. Nothing is ever ordered without them confirming on the form. |
| A voice note, image or sticker | A polite "please type your order" |
| `STOP` / `band karo` | No more updates or reminders. `START` / `chalu` turns them back on. |

Unknown numbers become **pending registrations** (Admin → Customers → New numbers) and the staff numbers are alerted. Staff approve them into customers in one step.

Customers also get notifications: order received, approved (with the invoice PDF), changed, rejected, cancelled, dispatched, delivered, payment received, and payment reminders. Staff get alerts for new orders, "I've paid" claims, new numbers and help requests.

Every outbound message is recorded with its delivery status (sent → delivered → read, or failed with Meta's reason) on the order timeline.

## Meta setup (owner)

1. **Business portfolio:** create or reuse one at business.facebook.com, then complete **Business verification**. Unverified portfolios are limited in how many people they can message.
2. **App:** developers.facebook.com → Create app → type *Business* → add the **WhatsApp** product.
3. **Free test number:** the app comes with a Meta test number. It can message only the recipient numbers you add (up to five) under WhatsApp → API Setup. Use it to try everything before touching your real number.
4. **Your number:** add it under WhatsApp → Phone numbers and verify it by SMS or call. **Read the coexistence note below first.**
5. **System-user token:** Business settings → Users → System users → add one with the *Admin* role. Assign the app and the WhatsApp account, then generate a token with `whatsapp_business_messaging` and `whatsapp_business_management`. That token is `WHATSAPP_ACCESS_TOKEN`. Prefer a non-expiring system-user token over the 24-hour token on the API Setup page.
6. **IDs and secrets:**
   - `WHATSAPP_PHONE_NUMBER_ID`: WhatsApp → API Setup → *Phone number ID* (not the phone number itself).
   - `WHATSAPP_APP_SECRET`: App settings → Basic → *App secret*. The app checks every webhook's `X-Hub-Signature-256` with it and rejects anything unsigned or tampered (403).
   - `WHATSAPP_VERIFY_TOKEN`: any long random string you choose.
   - `WHATSAPP_GRAPH_VERSION`: `v26.0`, the latest per Meta's docs on 2026-11-20. Meta supports each version for about two years.
7. **Webhook:** WhatsApp → Configuration → Callback URL `https://<your-domain>/api/webhooks/whatsapp`, with the same verify token. Subscribe to the **messages** field (this also delivers status updates).
8. Set `WHATSAPP_PROVIDER=meta` and restart. The app refuses to start if any of the four values is missing.

*Check:* send `hi` from a phone to the business number. The menu should arrive, and the message should appear on Admin → WhatsApp timelines.

### Number coexistence: check before migrating

Many distributors already use their number in the **WhatsApp Business app**. Historically, a number could be on the app **or** the Cloud API, not both, and moving it meant losing the app on that number. Meta has since been rolling out *coexistence*, which keeps the app and connects the Cloud API to the same number, but availability depends on region, number type and Meta's current rules. **Before migrating, check in Meta's onboarding flow (or with a Meta partner) whether your number can be connected with coexistence in India.** If it can't, choose between:

- moving the number (customers keep messaging the same number; the phone app stops working on it), or
- using a new number for ordering and announcing it.

Don't delete or re-register the existing number until you've decided.

## The 24-hour window and templates

- After a customer messages you, you can send them **free-form** messages (text, buttons, links, documents) for 24 hours.
- Outside that window, Meta only delivers **approved templates**.
- The app checks the window for every send:
  - **inside**, it sends the normal message;
  - **outside**, it sends the matching template if one is configured in Settings → WhatsApp → templates;
  - **otherwise** nothing is sent, and the timeline shows "Not sent: outside the 24-hour window and no approved template is configured for this message".
- If Meta answers "re-engagement required", the app falls back to the template too.

### Templates to submit (category: Utility, language: English)

Create these in WhatsApp Manager → Message templates. Keep the parameter **order** exactly as listed. The app fills `{{1}}`, `{{2}}`… in this order. After approval, enter each template's name and language in Settings → WhatsApp.

| Key | Suggested body | Parameters, in order |
|---|---|---|
| `order_received` | Thanks {{1}}! We got your order {{2}} ({{3}}). We'll message you when it's approved. | customer name, order number, order total |
| `order_approved` | Your order {{1}} is approved. Invoice {{2}}, total {{3}}. | order number, invoice number, invoice total |
| `order_changed` | Your order {{1}} is approved with changes: {{2}}. New total {{3}}. | order number, changes, new total |
| `order_rejected` | Sorry, we couldn't accept order {{1}}: {{2}}. Please call us if you have questions. | order number, reason |
| `invoice_ready` | Your invoice {{1}} ({{2}}) is ready. | invoice number, invoice total |
| `payment_reminder` | Hi {{1}}, a gentle reminder: {{2}} is overdue (total outstanding {{3}}). Pay here: {{4}} | customer name, overdue amount, outstanding amount, payment link |
| `payment_received` | We received {{1}} (receipt {{2}}). Thank you! Balance: {{3}}. | amount, receipt number, balance |
| `staff_alert` | {{1}} | message |

Utility templates must be transactional. Don't add promotions to them, or Meta may recategorise them as Marketing, which is priced differently. The bodies and parameters are `TEMPLATE_BODIES` and `TEMPLATE_PARAMS` in `apps/api/src/services/messages.ts` (a test keeps them consistent). The admin simulator renders template sends with these bodies.

### Payment reminders

Off by default. Settings → Collections → reminders sets:

- the minimum days between reminders per customer;
- quiet hours (no reminders outside 09:00–20:00 IST by default).

Customers who sent `STOP` never get them. Staff can also send one reminder from Collections. Reminders outside the 24-hour window need the `payment_reminder` template.

### Alerts to the owner and staff

Sent to Settings → WhatsApp → staff alert numbers. Outside the 24-hour window they use the `staff_alert` template, so approve it.

- New orders and "I've paid" claims (always on).
- **Daily summary** (Settings → Alerts, off by default, 20:00 IST): orders and value today, waiting for review, sync problems, overdue total and the top 3 overdue customers. Once a day; the template version is one line because Meta rejects line breaks in template parameters.
- **Tally offline** (on by default): when the bridge has not called in, or cannot reach Tally, for 15 minutes (adjustable) during business hours (09:00–21:00 IST by default). Once per outage, then one "connected again" message.

## Customising the texts

Every bot message is in `TEXTS` in `apps/api/src/services/messages.ts`, in plain English that reads naturally to Hinglish speakers. Any of them can be overridden in Settings → WhatsApp → texts (keep the `{placeholders}`).

## Trying it without Meta

`npm run demo` uses the **simulator** (`WHATSAPP_PROVIDER=simulator`). It produces Meta-shaped, correctly signed webhook payloads, so the same code path runs. Use Admin → WhatsApp simulator: pick a customer phone (or "new number") and type. The simulator is refused when `NODE_ENV=production`.

## Recording real payloads as test fixtures

The parser is tested against Meta-shaped payloads produced by the simulator (`packages/whatsapp/test/fixtures/meta-simulated/`). During the pilot on Meta's test number, capture **real** payloads too:

1. Start the app with `WHATSAPP_RECORD_DIR=packages/whatsapp/test/fixtures/meta-recorded` (or `node apps/api/src/main.ts --record packages/whatsapp/test/fixtures/meta-recorded`).
2. From a test phone: send a text, tap a menu list item, tap a button (for example "Place order" on a repeat order), and send a voice note and a photo. Let the app's replies be delivered and read.
3. Stop the app. The folder now holds one file per kind (`text.json`, `interactive-list_reply.json`, `interactive-button_reply.json`, `audio.json`, `image.json`, `status-delivered.json`, `status-read.json`…).

Only signed, verified requests are recorded, and existing files are never overwritten. Each file is redacted before it is written:
- phone numbers are replaced consistently (`from` still matches the contact);
- names, message text, captions, file details, and message, media and account ids are replaced;
- our own button and list ids and titles, error codes and timestamps are kept.

Read the files once before committing them. `packages/whatsapp/test/record.test.ts` then checks that every recorded payload parses to the kind its file name says. Anything that differs from the simulator's shapes shows up as a failing test to fix.

## Twilio

The legacy app used Twilio's WhatsApp sandbox. A Twilio fallback adapter was planned as an optional extra and is **not built in v1**. `WHATSAPP_PROVIDER=twilio` logs a warning and behaves like `disabled`: messages are recorded as not sent.
