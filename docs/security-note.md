# Security note — EduCRM

**To:** Head of Admissions, Head of IT, and the TAWG Creatology judging panel
**From:** The Hypothesizers · individual entry, NOVA '26 AI Hackathon · 26 December 2026

## The rule we built to

The DPDP Act applies from 13 May 2027, penalties up to ₹250 crore. The hackathon's first hard
requirement is stricter than the Act: **only registered office devices, on the office network, may
open student data; contacts stay masked, bulk export is blocked, every view is logged.** EduCRM is
built around that sentence rather than adding it at the end.

## Five controls, and how each is enforced

**1. The office network decides who gets in.** Every data request is checked against allowed ranges
(`OFFICE_CIDRS`, default loopback plus the private ranges). Anything else gets a 403 with no student
data in the body and an `office_network_check` audit row with the IP. A counsellor on home Wi-Fi sees
the block screen, not a read-only view. *`src/access.js` → `requireOffice`.*

**2. Only registered devices, and they can be cut off.** A device becomes trusted only when someone
on the office network enters the registration code IT holds. The server then issues an HttpOnly,
SameSite=Strict cookie signed with a key that lives on the server, never in the browser. Revoking a
device in the app stops its next request; a copied cookie fails from another device because the id
and its signature must both verify. *`src/access.js` → `requireDevice`; `POST /api/devices/:id/revoke`.*

**3. Contacts stay masked until someone asks, on the record.** Phone and email come back masked
(`+919••••••435`) from every list and detail response. A reveal is a separate endpoint, one field at
a time, role-scoped, and it writes a `contact_reveal` audit row before returning the value. No
endpoint returns a record with contacts in clear. *`src/util.js` → `maskPhone`, `maskEmail`;
`POST /api/students/:id/reveal`.*

**4. Bulk export is refused, not discouraged.** `POST /api/export` counts rows first. Above 20
records, or for any role but manager, it returns 403 and records a blocked `bulk_export` row. The
legitimate path is one record at a time, itself logged. A blocked attempt is louder in the audit log
than a small successful export. *`src/routes.js` → `/export`, cap in `MAX_EXPORT_ROWS`.*

**5. Every view is logged.** `audit_log` takes a row for every list, detail, reveal, stage change,
note, message, lead capture, metrics view, device change and sign-in, and for every refusal: wrong
network, unknown device, out-of-scope record, wrong role, bad password, bad webhook signature. Each
row carries user, email, action, record id, outcome, IP, device fingerprint and time. Managers read
it in the app. *`src/db.js` → `audit`.*

## Three supporting decisions

- **Nothing is fetched from outside.** CSP `default-src 'self'`, no CDNs, no external fonts, no
  analytics, plus `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`. No third-party script
  can read a record, and no record is sent anywhere to be rendered.
- **Roles are enforced on the server.** Counsellor sees own, team lead sees team, manager sees all.
  The filter is a SQL clause built from the session, not a hidden menu item; another team's record
  returns 403 and is logged.
- **Channel webhooks are authenticated.** Each provider payload must carry an HMAC-SHA256 signature
  over the raw body with that channel's secret. Unsigned payloads are stored as rejected and refused
  with 401, so nobody can inject a fake conversation into a timeline.

## What we deliberately did not build

No cloud database, no mobile app, no offline cache: each is a copy of student data outside the
office, which is the one thing the brief rules out. No LLM call on student records. No call or screen
recordings stored.

## Residual risks, stated plainly

1. **The office network itself.** A guest on office Wi-Fi with the registration code could enrol a
   device. The code is held by IT, rotated per intake, and every enrolment is logged with label and time.
2. **A person, not a system.** A counsellor can photograph a screen or read a number aloud. Masking
   and logging make that a deliberate act with a trail, not an accident.
3. **The database file at rest.** SQLite is a file on the server: full-disk encryption and a locked
   server room are deployment requirements. The app does not encrypt at rest yet.
4. **No MFA on staff sign-in.** Passwords are scrypt-hashed and sessions expire in 12 hours; a second
   factor is the obvious next step.
5. **VPN ranges.** If the office VPN sits inside an allowed range, a home worker on it is treated as
   in the office. That is a policy choice for IT, not something the app can judge.

## Check it yourself in ten minutes

`npm install && npm start` prints the office ranges and the device code. Register the device, sign in
as `manager@nova.example` / `admissions-nova-2026`. Open a student: contacts are masked; press Reveal and a
`contact_reveal` row appears at the top of **Audit log**. Press **Export students (CSV)**: refused,
and a blocked `bulk_export` row appears. Restart with `OFFICE_CIDRS=10.9.9.0/24 npm start` and every
request is refused off-network. `npm test` runs 35 automated checks covering all of the above on a
scratch database.

*Everything in this build runs on synthetic data. No real student record was used at any point.*
