# Security note — EduCRM

**To:** Head of Admissions, Head of IT, and the TAWG Creatology judging panel
**From:** The Hypothesizers (individual entry, NOVA '26 AI Hackathon)
**Date:** 26 December 2026
**Subject:** Why student data cannot leave the office in this build, and what is still open

## The rule we built to

The DPDP Act applies from 13 May 2027, with penalties up to ₹250 crore. The hackathon's first hard
requirement is simpler and stricter than the Act: **only registered office devices, on the office
network, may open student data; contacts stay masked, bulk export is blocked, and every view is
logged.** EduCRM is built around that sentence rather than adding it afterwards.

## Five controls, and how each one is enforced

**1. The office network decides who gets in.** Every data request is checked against a list of
allowed network ranges (`OFFICE_CIDRS`, default loopback plus the private ranges). A request from
anywhere else gets a 403 with no student data in the response, and an `office_network_check` row
with the IP. A counsellor working from home on their own Wi-Fi sees the block screen, not a
read-only view. *Code: `src/access.js` → `requireOffice`.*

**2. Only registered devices, and they can be cut off.** A device becomes trusted only when someone
on the office network enters the registration code the IT desk holds. The server then issues an
HttpOnly, SameSite=Strict cookie signed with an HMAC key that lives on the server, never in the
browser. Revoking a device in the app stops its next request. A copied cookie does not work from a
different device, because the device id and its signature must both verify. *Code: `src/access.js`
→ `requireDevice`, `currentDevice`; revocation in `src/routes.js`.*

**3. Contacts stay masked until someone asks, on the record.** Phone and email are stored once and
returned masked (`+919••••••435`, `ak•••••••@example.com`) from every list and detail response. A
reveal is a separate endpoint, one field at a time, role-scoped, and it writes a `contact_reveal`
audit row with the user, device, IP and reason before the value is returned. There is no endpoint
that returns a student record with contacts in clear. *Code: `src/util.js` → `maskPhone`,
`maskEmail`; `src/routes.js` → `/students/:id/reveal`.*

**4. Bulk export is refused, not discouraged.** `POST /api/export` counts the rows first. Above 20
records, or for any role other than manager, it returns 403 with an explanation and records a
`bulk_export` row marked blocked. The legitimate path is one record at a time, which is itself
logged. A blocked attempt is more visible in the audit log than a successful small export.
*Code: `src/routes.js` → `/export`; cap set by `MAX_EXPORT_ROWS`.*

**5. Every view is logged.** `audit_log` receives a row for each student list, student detail,
contact reveal, stage change, note, outbound message, lead capture, metrics view, audit view,
device change and sign-in, and for every refusal: wrong network, unknown device, out-of-scope
record, wrong role, bad password, bad webhook signature. Each row carries user, email, action,
record id, outcome, IP, device fingerprint, time and a JSON detail field. Managers read it in the
app. *Code: `src/db.js` → `audit`; called from `src/access.js` and every route.*

## Three supporting decisions

- **Nothing is fetched from outside.** The browser gets a `Content-Security-Policy` of
  `default-src 'self'`, with no CDNs, no external fonts and no analytics, plus `X-Frame-Options:
  DENY` and `Referrer-Policy: no-referrer`. No third-party script can read a student record.
- **Roles are enforced on the server.** Counsellors see their own students, team leads their team,
  managers everything. The filter is a SQL clause built from the session, not a hidden menu item;
  opening another team's record returns 403 and is logged.
- **Channel webhooks are authenticated.** Every provider payload must carry an HMAC-SHA256 signature
  over the raw body using that channel's secret. Unsigned or mis-signed payloads are stored as
  rejected events and refused with 401, so nobody can inject a fake conversation into a timeline.

## What we deliberately did not build

- No cloud database, no mobile app, no offline cache. Each is a copy of student data outside the
  office, which is the one thing the brief rules out.
- No LLM call on student records. The automation in this build is in routing and triage rules, not
  in sending a transcript to a third-party model.
- No call or screen recording storage. Recordings stay with the telephony provider.

## Residual risks, stated plainly

1. **The office network itself.** A guest on the office Wi-Fi with the registration code could
   register a device. Mitigation: the code is held by IT, rotated per intake, and every enrolment is
   logged with a label and a time.
2. **A person, not a system.** A counsellor can photograph a screen or read a number aloud. Masking
   and logging make that a deliberate act with a trail, not an accident.
3. **The database file at rest.** SQLite is a file on the server. Full-disk encryption and a locked
   server room are deployment requirements, not app features. The app does not encrypt at rest yet.
4. **No MFA on staff sign-in.** Passwords are hashed with scrypt and sessions expire in 12 hours, but
   a second factor is the obvious next step.
5. **VPN ranges.** If the office VPN sits inside an allowed range, a home worker on the VPN is
   treated as in the office. That is a policy choice for IT, not something the app can judge.

## How to check this yourself in ten minutes

1. `npm install && npm start`. The app prints the office ranges and the device registration code.
2. Open it, register the device with that code, sign in as `manager@nova.example` /
   `nova-demo-2026`.
3. Open any student: phone and email are masked. Press Reveal: the value appears, and a
   `contact_reveal` row is now at the top of **Audit log**.
4. Press **Export students (CSV)**: it is refused, and a blocked `bulk_export` row appears.
5. Stop the server, start it with `OFFICE_CIDRS=10.9.9.0/24 npm start`, reload: every request is
   refused with the off-network screen.
6. `npm test` runs 35 automated checks covering each control above on a scratch database, including
   the seven-channel timeline and device revocation.

*Everything in this build runs on synthetic data. No real student record was used at any point.*
