# Cost per counsellor seat per month

EduCRM, NOVA '26 AI Hackathon entry. All figures in INR, exclusive of GST unless stated.
Prices for cloud and messaging were read on **26 December 2026**; the FX rate used throughout is
**1 USD = ₹92.89** (ECB reference rate for 24 December 2026, via `api.frankfurter.app`).

The headline: **₹45 per counsellor seat per month** to run the platform for a 50-seat office,
**₹125** once half a day a month of ops time is counted, and **₹438** all-in if you also bill the
WhatsApp, SMS and email traffic a busy counsellor actually generates. There is no per-seat licence:
the code is submitted to TAWG outright.

## 1. Platform cost (what the software costs to run)

| Line item | Monthly (₹) | Basis | Per seat at 50 (₹) | Source |
| --- | ---: | --- | ---: | --- |
| App server | 1,672 | 1 × DigitalOcean Basic droplet, 2 GiB RAM / 2 vCPU, $18/month | 33.44 | DigitalOcean Droplet Pricing, read 26 Dec 2026: 2 GiB / 2 vCPU = $18.00/month |
| Off-site backup storage | 500 | ~5 GB database plus documents, object storage | 10.00 | Assumption |
| Domain + TLS | 100 | ₹1,200/year domain; TLS certificate free (Let's Encrypt) | 2.00 | Assumption |
| Monitoring, logs | 0 | Same host, no third-party monitoring | 0.00 | Assumption |
| **Platform subtotal** | **2,272** | | **45.44** | |
| Ops and maintenance | 4,000 | 0.5 day/month at ₹1,000/hour | 80.00 | Assumption |
| **Platform with ops** | **6,272** | | **125.44** | |

The database is SQLite on the same host. There is no managed database, no Redis, no queue, no
search cluster and no CDN, because the workload is one office and the browser loads nothing from
outside. That is most of why the platform line is ₹45 rather than the ₹300-600 per seat a
SaaS CRM charges.

## 2. Channel usage per counsellor seat per month

Volumes are assumptions for a counsellor working 60-80 active leads; the rates are Meta's
published India rates, effective 1 October 2026.

| Line item | Volume / seat / month | Rate (₹) | Monthly / seat (₹) | Source |
| --- | ---: | ---: | ---: | --- |
| WhatsApp utility (reminders, confirmations) | 1,200 messages | 0.1150 | 138.00 | Meta India rate card, utility |
| WhatsApp marketing (campaigns to opted-in leads) | 150 messages | 0.8631 | 129.47 | Meta India rate card, marketing |
| SMS | 250 messages | 0.15 | 37.50 | Assumption (gateway rate) |
| Email | 400 messages | 0.02 | 8.00 | Assumption (transactional provider) |
| Calls | existing office PBX / trunk | 0 | 0.00 | Excluded: carrier per-minute cost is unchanged by EduCRM |
| **Usage subtotal** | | | **312.97** | |

Meta's rates are before tax; Facebook India adds 18% GST on its invoice. Service replies inside the
24-hour window are free for the first 1,000 per business number each month, which is why inbound
WhatsApp replies are not billed above.

Sources: Meta, *Pricing on the WhatsApp Business Platform* (developers.facebook.com), and two
independent India rate summaries read on 26 Dec 2026 that quote the same figures (messageone.in,
superlane.io): marketing ₹0.8631, utility / authentication / service ₹0.1150 per delivered message.

## 3. All-in

| | Per seat / month (₹) |
| --- | ---: |
| Platform (no ops labour) | 45.44 |
| Platform with ops labour | 125.44 |
| Channel usage at the volumes above | 312.97 |
| **All-in, with ops labour** | **438.41** |

## 4. How the platform cost moves with headcount

Fixed platform cost ₹2,272/month (₹6,272 with ops), so per seat:

| Seats | Platform only (₹/seat) | With ops labour (₹/seat) |
| ---: | ---: | ---: |
| 25 | 90.88 | 250.88 |
| 50 | 45.44 | 125.44 |
| 100 | 22.72 | 62.72 |
| 200 | 11.36 | 31.36 |

Two counsellors on a shared desktop and a ₹6/month server is the whole deployment. That is the
honest reason the cost line is low: the product was built to run on one small box in one office,
not to be a multi-tenant SaaS.

## 5. What is not in these numbers

- GST (18%) on Meta and cloud invoices.
- Per-minute telephony charges, which the office already pays and EduCRM does not change.
- One-off setup: about 2 hours of IT time to register devices and point the provider webhooks at
  the office IP (₹2,000 at the same ₹1,000/hour rate).
- The three-minute demo video and the write-up, which are entry costs, not running costs.

## 6. How to check the numbers

Every rate that is not marked "assumption" has its source named above. The volumes in section 2 are
assumptions, and the sheet is built so they can be replaced: change the volume column and the
per-seat figure follows. `docs/cost-per-user.csv` holds the same rows in machine-readable form.
