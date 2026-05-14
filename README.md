# Fathom → New Era Webhook Handler

Cloudflare Worker that automates the post-call workflow for the **New Era
Career Accelerator** group coaching program.

## What it does

When a New Era group Zoom call finishes and Fathom has finished processing
the recording + transcript, Fathom fires a webhook to this Worker. The
Worker then:

1. **Verifies** the Fathom webhook signature.
2. **Parses the week number** from the call title (e.g. `Week 9 | New Era`).
3. **Pulls the transcript** from the Fathom API.
4. **Sends the transcript to Claude** to extract:
   - 5–7 highlights
   - 2–4 general power actions
   - The single most important power action (for the broadcast email)
   - One WhatsApp share prompt
   - Each participant's individual commitment (by name)
   - A 3-line opening hook for the weekly email
   - A 1–2 line replay hook for the broadcast email
   - A 3–4 line session description for the Simplero lesson page
   - A unique closing line for the weekly email
   - The next call date (if mentioned)
5. **Downloads the recording** from Fathom, stages it in **Cloudflare R2**,
   then uploads it to **Simplero** as an asset.
6. **Creates two draft broadcasts in Simplero**:
   - The replay/broadcast email (with a GIF + course link + top power action)
   - The weekly email for the following week's call (highlights + next
     theme + power actions + individual commitments)
7. **Emails Eleonora** via Resend with links to both drafts, the asset URL,
   and a sanity-check preview of the highlights and individual commitments.

## Project layout

```
src/
  index.js          Main Worker entry — orchestrates everything
  webhook.js        HMAC-SHA256 signature verification
  fathom.js         Fathom API client (call details, transcript, recording)
  curriculum.js     The hardcoded 12-week New Era curriculum + GIF picker
  claude.js         Anthropic Messages API call with the structured prompt
  simplero.js       Simplero API client (upload assets, create broadcasts)
  resend.js         Resend email API
  templates.js      HTML templates for both emails + the notification
wrangler.toml       Cloudflare Worker config
```

## Setup

### 1. Install Wrangler and log in

```bash
npm install
npx wrangler login
```

### 2. Create the R2 bucket

```bash
npx wrangler r2 bucket create new-era-recordings
```

### 3. Set the secrets

```bash
npx wrangler secret put FATHOM_API_KEY
npx wrangler secret put FATHOM_WEBHOOK_SECRET
npx wrangler secret put SIMPLERO_API_KEY
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put RESEND_API_KEY
```

### 4. Verify `wrangler.toml`

Check the `[vars]` block:

- `NOTIFICATION_EMAIL` — where the notification goes (you).
- `FROM_EMAIL` — must be a verified Resend sender on your domain.
- `SIMPLERO_BASE_URL` — your Simplero subdomain.
- `COURSE_URL` — the public course landing page (used as the "Watch the
  replay" link in the broadcast email).

### 5. Deploy

```bash
npx wrangler deploy
```

Wrangler will print the Worker URL (e.g.
`https://fathom-webhook-handler.<account>.workers.dev`).

### 6. Register the webhook in Fathom

In Fathom → Settings → Integrations → Webhooks → Add webhook:

- **URL:** `https://<your-worker>.workers.dev/fathom-webhook`
- **Events:** `meeting.processed` (or whatever your plan exposes for
  "recording + transcript ready").
- **Secret:** the value you put into `FATHOM_WEBHOOK_SECRET`.

### 7. Test

Trigger a test event from Fathom's dashboard. You should:

1. See a `202 Accepted` response.
2. Get a notification email within ~30 seconds with links to both drafts.
3. Find both drafts in your Simplero `Broadcasts` admin section.

To stream live Worker logs while testing:

```bash
npx wrangler tail
```

## How the content is generated

The Claude prompt (`src/claude.js`) is trained on Eleonora's voice with
in-prompt examples drawn from the existing Weeks 2–11 emails. It returns a
single JSON object, which the templates in `src/templates.js` assemble into
the HTML for each email.

The 12-week curriculum is hardcoded in `src/curriculum.js`. When week N's
call finishes, the Worker uses week (N+1)'s theme/description for the
weekly newsletter. Sprint weeks (8–11) are flagged in the curriculum but
the email subject template does **not** automatically prepend "SPRINT" —
the theme itself communicates that.

## Tweaking the output

- **Voice / examples** — edit `SYSTEM_PROMPT` in `src/claude.js`.
- **Email layout** — edit `src/templates.js`.
- **Curriculum changes** — edit `src/curriculum.js`.
- **GIF rotation** — replace the URLs in the `GIFS` array in
  `src/curriculum.js`.
- **Subject line format** — edit `weeklyEmailSubject` / `broadcastSubject`
  in `src/templates.js`.

## Security notes

- Secrets live only in Cloudflare's encrypted secret store. Nothing
  sensitive is in this repo.
- Webhook requests older than 5 minutes are rejected (replay protection).
- All API keys shared during initial setup should be rotated once
  deployment is verified.
