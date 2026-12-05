# Notifications & Email Setup

PainRadar supports two push/digest delivery channels: **Web Push (VAPID)** and **Email (SMTP or Resend)**.

## 1. Web Push (VAPID)
Generate a VAPID key pair once:
```bash
npx web-push generate-vapid-keys
```
Add these environment variables to your server environment (names only — never commit secret values):
- `VAPID_PUBLIC_KEY`
- `VAPID_PRIVATE_KEY`
- `VAPID_SUBJECT` (e.g. `mailto:you@example.com`)

Then open **Notifications** in PainRadar to verify configuration status and click **Send test push**.

## 2. Email Channel (SMTP / Gmail App Password or Resend)
Set `EMAIL_PROVIDER` to `smtp`, `resend`, or `none`:

### Option A: SMTP (e.g., Gmail App Password)
- `EMAIL_PROVIDER=smtp`
- `EMAIL_FROM`
- `SMTP_HOST` (e.g. `smtp.gmail.com`)
- `SMTP_PORT` (e.g. `587` or `465`)
- `SMTP_SECURE` (`true` for port `465`, `false` for `587`)
- `SMTP_USER`
- `SMTP_PASS`

### Option B: Resend
- `EMAIL_PROVIDER=resend`
- `EMAIL_FROM`
- `RESEND_API_KEY`

### Option C: Google Apps Script Webhook (Recommended for Render Free Tier + Gmail)
Works over HTTPS (`443`) without SMTP ports or a custom domain:
- `EMAIL_PROVIDER=apps_script`
- `EMAIL_WEBHOOK_URL` (the deployed Apps Script Web App `/exec` URL)
- `EMAIL_WEBHOOK_SECRET` (any shared secret string matching `WEBHOOK_SECRET` in your Apps Script)

### App Links
- `APP_BASE_URL` (e.g. `https://your-app.vercel.app`) — used to build links inside email bodies.

Configure recipient email, per-event toggles, quiet hours, daily cap, bundle window, and long-job threshold in **Settings**, then click **Send test email**.
