# EduCRM

An admissions CRM for a counselling office, built for the **NOVA '26 AI Hackathon** (TAWG Creatology ×
IIM Bangalore), individual entry, EduCRM case.

Two things had to be true at once, and they pull against each other: **no student data leaves the
office**, and **every channel lands on one timeline**. So the access gate sits in front of the data,
and the gateway sits in front of the channels. Everything else in the product is built on those two.

- One timeline per student across calls, WhatsApp, SMS, email, web chat, video sessions and walk-ins.
- Office-network and registered-device checks on every data request, contacts masked by default,
  bulk export refused, every view written to an audit log.
- Lead capture with automatic allocation, a seven-stage counselling pipeline, and counsellor /
  team-lead / manager views enforced on the server.
- 74 automated checks (`npm test`) on a scratch database, including each of the two hard requirements.

## Live demo

**https://educrm-xi01.onrender.com** (Render free plan, so the first visit after a quiet spell can take
about 50 seconds to wake).

- The first visit asks you to register the device: any label, and the office code `NOVA-OFFICE-2026`.
  The quickest way in is **https://educrm-xi01.onrender.com/join**, which registers the device and then
  offers one tap per role; the QR on that page opens it on a phone.
- Sign in with `manager@nova.example` / `admissions-nova-2026` (also `arjun.sethi@nova.example` for a team
  lead, `rahul.verma@nova.example` and `divya.nair@nova.example` for counsellors).
- The public URL runs with `DEMO_OPEN_NETWORK=1` so a reviewer outside the office can still get in.
  The gate is not removed: it is the same code path, with the network check switched to demo mode, and
  the off-network screen is served at **/blocked**. Unset `DEMO_OPEN_NETWORK`, or set it to `0`, and
  only the listed office CIDRs get through.
- The database is SQLite on the host's ephemeral disk, re-seeded on every boot, so the demo always
  comes up populated and nothing a reviewer does persists.

## Walkthrough video

**2:32, narrated, one continuous take against the live URL:** https://drive.google.com/file/d/11gOxp8QyvphktGvoUcJrko-XfpPIsNdk/view

The walkthrough is narrated over the recorded app. It walks the gate, the student timeline, masking
and audit, the export refusal, device revoke, the channel gateway with lead allocation, the three role
views and the cost sheet. The frame-by-frame timing sheet is `docs/video-timing-sheet.md`.

## Screens

| | |
| --- | --- |
| ![Dashboard](docs/screenshots/dashboard.png) | ![Counselling pipeline](docs/screenshots/pipeline.png) |
| Dashboard: channel mix, pipeline health, the gateway demo control | Counselling pipeline, seven stages, owner on every card |
| ![Student timeline](docs/screenshots/student-timeline.png) | ![Audit log](docs/screenshots/audit-log.png) |
| One student timeline across all seven channels, contacts masked | Audit log: who opened what, from which device, and what was refused |

![Device gate](docs/screenshots/device-gate.png)
![Off-network block](docs/screenshots/off-network-block.png)

Phone widths: [dashboard](docs/screenshots/phone-dashboard.png).

## Quick start

```bash
npm install
npm start          # seeds synthetic data on first run, listens on :3000
```

The console prints the office network ranges and the device registration code
(`NOVA-OFFICE-2026` unless you set `DEVICE_ENROLL_CODE`). Then:

1. Open http://localhost:3000 — it asks you to register this device (that is the device gate working).
2. Enter any label and the registration code.
3. Sign in:

| Role | Email | Password |
| --- | --- | --- |
| Manager | manager@nova.example | admissions-nova-2026 |
| Team lead (North) | arjun.sethi@nova.example | admissions-nova-2026 |
| Counsellor (North) | rahul.verma@nova.example | admissions-nova-2026 |
| Counsellor (South) | divya.nair@nova.example | admissions-nova-2026 |

All data is synthetic: 60 invented students, 354 interactions, 6 counsellors, 2 team leads, 1 manager.

```bash
npm test           # 35 end-to-end checks against a scratch database
npm run seed       # wipe and re-seed the demo data
```

## The two hard requirements (55 of 100 points)

### 1. No data leaves the office (30 points)

| What the brief asks | How this build enforces it | Where |
| --- | --- | --- |
| Only the office network | Every data request is checked against `OFFICE_CIDRS`; anything else gets 403 with no student data and an audit row | `src/access.js` `requireOffice` |
| Only registered office devices | Device cookie is HMAC-signed, HttpOnly, SameSite=Strict, issued only at enrolment with the IT code; manager can revoke a device and its next request fails | `src/access.js` `requireDevice`; `POST /api/devices/:id/revoke` |
| Contacts stay masked | Phone and email are masked in every list and detail response; a reveal is a separate, role-scoped, audited action | `src/util.js` `maskPhone`/`maskEmail`; `POST /api/students/:id/reveal` |
| Bulk export is blocked | Export counts rows first; above 20 records or below manager role it is refused and the attempt is recorded | `src/routes.js` `POST /export` |
| Every view is logged | `audit_log` gets a row for every list, detail, reveal, stage change, note, message, sign-in and every refusal, with user, device, IP and time | `src/db.js` `audit`; read at `GET /api/audit` |
| Nothing loaded from outside | CSP `default-src 'self'`, no CDNs or external fonts, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` | `server.js` |

Try it in the running app: open a student (contacts masked) → Reveal (value appears, audit row
written) → Export students (refused, blocked row written) → restart with
`OFFICE_CIDRS=10.9.9.0/24 npm start` and every request is refused.

### 2. One CRM for every channel (25 points)

Every channel posts to one endpoint, `POST /api/gateway/:channel`, with an HMAC-SHA256 signature over
the raw body. The gateway stores the raw event, normalises it through the channel's adapter, matches
the person on phone or email, deduplicates on the provider message id, and writes one timeline row.

| Channel | Adapter accepts | Timeline row |
| --- | --- | --- |
| Call | `call_sid`, `direction`, `from`/`to`, `duration_s`, `agent_ext`, `transcript_summary` | Inbound or outbound call with duration |
| WhatsApp | `wa_message_id`, `from`, `text`, `media_type`, `template` | Message, media or template |
| SMS | `sms_id`, `from`, `text`, `sender_id` | SMS |
| Email | `message_id`, `from`, `subject`, `body_text`, `thread_id` | Email with subject |
| Web chat | `message_id`, `session_id`, `name`, `phone`, `email`, `page`, `text` | Chat with the page it started on |
| Video | `meeting_id`, `phone`/`email`, `duration_min`, `notes` | Counselling session |
| Walk-in | `visit_id`, `name`, `phone`, `campus`, `purpose` | Front-desk visit |

An unknown number creates a lead and allocates it; an inbound reply moves a `new` lead to
`contacted`; a repeated provider id is deduplicated rather than double-counted. Outbound messages
from the app take the same path, so the timeline is the record either way.

The dashboard has a **Push a channel event through the gateway** panel that posts a signed sample
payload for any of the seven channels, so the whole path can be shown in one click.

## Also built (the rest of the brief)

- **Lead capture and allocation** — round robin, team first, capped by counsellor capacity, least
  recently assigned breaks ties; every allocation is written to `allocation_log` with its reason.
- **Counselling pipeline** — new → contacted → counselled → application → offer → enrolled → lost,
  as a board with stage changes recorded against the record.
- **Role-based views** — counsellor (own students), team lead (team), manager (all, audit log,
  devices). Enforced in SQL from the session, not in the UI.
- **Metrics** — channel mix, pipeline distribution, blocked actions, contact reveals, interaction
  count, scoped to the viewer's role.

## Architecture

![architecture](docs/architecture.svg)

Editable source: `docs/architecture.mmd` (Mermaid). The written version:

- **Browser** on a registered office device → **access gate** (office range → device registry →
  session and role) → **app** (capture, allocation, pipeline, role-scoped views, audit writer).
- **Providers** → signed webhook → **channel gateway** → raw event → adapter → normaliser → identity
  match → timeline row → app → **SQLite**.
- The **audit trail** is written by the gate, the app and the gateway, and read by managers in the
  app.

Data model: `students`, `interactions`, `channel_events` (raw provider payloads), `notes`,
`allocation_log`, `audit_log`, `devices`, `sessions`, `users`, `teams`. Schema in `src/db.js`.

API surface: `GET /api/health`, `POST /api/devices/enroll`, `GET /api/devices`,
`POST /api/devices/:id/revoke`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/me`,
`GET /api/students`, `GET /api/students/:id`, `POST /api/students/:id/reveal`,
`PATCH /api/students/:id/stage`, `POST /api/students/:id/notes`, `POST /api/students/:id/message`,
`GET /api/leads`, `POST /api/leads`, `POST /api/gateway/:channel`,
`POST /api/gateway/:channel/simulate`, `POST /api/export`, `GET /api/audit`, `GET /api/metrics`.

## What is real, what is simulated, what is missing

Real and running: the access gate, device registry and revocation, masking and audited reveals,
export blocking, audit logging, the seven-channel gateway with signature checks, deduplication,
identity matching, lead allocation, the pipeline, role scoping, metrics.

Simulated in this build:

- **Outbound delivery.** Messages are recorded on the timeline through the gateway; no WhatsApp,
  telephony, SMS or email provider is called. The payload shapes and the signature check are real, so
  a provider can be pointed at `/api/gateway/<channel>` without changing the app.
- **Video and walk-in** events are webhook payloads from those systems, not integrations.

Not built yet, in rough order of what we would do next:

1. Provider credentials and live webhook registration for WhatsApp Business and the telephony trunk.
2. Identity merge when the same person writes from two numbers or addresses.
3. MFA on staff sign-in; encryption at rest for the SQLite file.
4. Consent capture and a retention policy engine for the DPDP Act.
5. Per-counsellor dashboards on response time and conversion by channel.

## Counsellor brief: a local read of the timeline

Open any student and the record opens with a three-line brief and one next best action:

- where the file sits in the funnel, with the count of events and channels behind it;
- what the last contact was, and how long ago;
- what is stuck — an unanswered question, an unanswered message, a quiet file, a stage that
  has stopped moving, or nothing at all.

Every line is a button. Clicking it opens the trail: the interaction ids it was built from, with
channel, direction, time and summary, and the same rows highlighted in the timeline underneath.
Nothing in the brief is a score, and nothing in it is unattributed.

**What runs it:** `src/brief.js`, deterministic rules over the interaction rows the office already
holds. No network call, no model weights, no third-party service, no token bill — the code runs in
the same Node process that serves the page, on the same box. That is deliberate: "no student data
leaves the office" stays literally true, and a rule engine that runs offline is worth more here than
a model that would have to phone out.

**What it costs:** nothing per call. Measured at 0.012 ms per brief on a nine-event timeline
(2,000 runs in-process), with no additional memory beyond the process it already runs in. It adds no
host, no API key and no line to the cost sheet.

The tests cover it: three lines, every citation resolving to a real interaction on that student's
timeline, the action carrying its reason and its sources, the same timeline producing the same words,
an unanswered question becoming the stuck line, and phone numbers or email addresses in event text
being masked in the brief.

## Cost per counsellor seat

**₹45 per seat per month** to run the platform for a 50-seat office, **₹125** with half a day a month
of ops time, **₹438** all-in once WhatsApp, SMS and email usage at stated volumes is added. No
per-seat licence. Full working, sources and sensitivity table: [`docs/cost-per-user.md`](docs/cost-per-user.md)
and [`docs/cost-per-user.csv`](docs/cost-per-user.csv).

## Security note

[`docs/security-note.md`](docs/security-note.md) — the five controls, the supporting decisions, the
residual risks (office network, screen photography, at-rest encryption, MFA, VPN ranges), and how to
verify each control in ten minutes.

## Repository layout

```
server.js              express app, security headers, boot
src/db.js              schema, migrations, audit writer
src/access.js          office-network gate, device registry, sessions, roles
src/gateway.js         seven channel adapters, normaliser, identity match, dedupe
src/allocate.js        lead allocation policy
src/routes.js          API
src/seed.js            synthetic data (60 students, 337 interactions)
public/                dashboard, pipeline board, student timeline, audit log
test/smoke.test.js     35 end-to-end checks
docs/                  architecture, security note, cost sheet, screenshots
```

## License and ownership

Submitted to TAWG Creatology for the NOVA '26 AI Hackathon; per the competition rules all submitted
code becomes TAWG's property. No third-party code beyond Express and better-sqlite3 (MIT).
