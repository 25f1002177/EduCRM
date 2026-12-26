# Three-minute walkthrough: shot list and script

Target 3:00. Record at 1440×900 on the live URL, cursor visible, no pause over two seconds.
Every claim below is something the app actually does; nothing is described that is not on screen.

## 0:00–0:20 — The problem, in one line

Screen: the sign-in card, then the device gate.

> "An admissions office takes enquiries on seven channels, and the student's story is scattered across
> all of them. EduCRM puts one timeline behind every channel, and keeps that data inside the office."

## 0:20–0:55 — The office gate (data security)

Screen: register the device with the code, sign in as the manager, then open /blocked in a second tab.

> "Before any student data loads, two checks run: the request has to come from an office network range,
> and the device has to be registered. Unregistered device, no data. Off the office network, this is
> what a counsellor sees instead of a record."

## 0:55–1:35 — One CRM for every channel

Screen: dashboard channel mix, pipeline board, open a student, the timeline.

> "Seven adapters, one gateway: calls, WhatsApp, SMS, email, web chat, video sessions, walk-ins. Each
> message is signed, de-duplicated and matched to a student by phone or email. A number that is not in
> the CRM yet becomes a lead and is allocated to the counsellor with the most room. Here is one student:
> web chat, a missed call, a walk-in, all on the same timeline, in order."

## 1:35–2:05 — Contacts masked, exports blocked, every view logged

Screen: reveal a phone number, the audit log, the blocked export row.

> "Phone and email stay masked until someone reveals them, and the reveal is written down: who, which
> record, which device. Bulk export is refused at the API, not hidden in the UI. Every view lands in this
> log, including the refusals."

## 2:05–2:35 — Roles and ease of use

Screen: sign out, sign in as a counsellor, then a team lead; show the filtered pipeline.

> "A counsellor sees their own students. A team lead sees their team and the load per counsellor. A
> manager sees the whole office. The server enforces it, so a role cannot be widened from the browser.
> Search is one box: type a name, press Enter."

## 2:35–2:55 — What it costs

Screen: docs/cost-per-user.md open beside the app.

> "The platform runs on one small droplet: about ₹45 per counsellor seat a month at fifty seats, ₹125
> once you count half a day of ops a month, and ₹438 all-in if you also bill the WhatsApp and SMS
> traffic a busy counsellor actually sends. The sheet in the repo breaks out every line and its source."

## 2:55–3:00 — Close

Screen: dashboard.

> "No data leaves the office, and no channel is left out. That is the whole product."
