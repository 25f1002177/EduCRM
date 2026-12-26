# Three-minute walkthrough: timing sheet (v2, recorded 27 Dec 2026)

File: `educrm-walkthrough-v2.mp4`
Duration: 3:00.000 (180.0 s) · 1440x900 · 10 fps · no audio · screen-only capture of the live app at https://educrm-xi01.onrender.com
Narration is recorded separately; this cut is silent by design so a voice track can be muxed on top.

Every second below was checked against the rendered frames of this file, not against the recording plan.

| Time | On screen | What the frame proves |
| --- | --- | --- |
| 0:00-0:12 | Sign-in screen, office network badge in the sidebar footer | The product opens on authentication, not on a dashboard |
| 0:12-0:22 | Off-network screen: "student data is only available from a registered office device" | A home or phone browser gets nothing but that screen |
| 0:22-0:34 | Manager signs in, lands on the dashboard: 60 students, 341 interactions across 7 channels, blocked actions and contact reveals counters | One dashboard over every channel; the counters are live |
| 0:34-0:42 | Counselling pipeline board, seven stages from New to Lost, each card with owner | The counselling pipeline is the working surface, not a report |
| 0:42-0:58 | Global search opens Aparna Bose (#42): phone and email masked, 9 events on one timeline - outbound call, walk-in, video counselling, email, more walk-ins and video | One student timeline across call, walk-in, video and email |
| 0:58-1:10 | Reveal on the phone number, toast "Contact revealed and logged"; email stays masked | Masking is per field, and a reveal is an audited event |
| 1:10-1:18 | Export click refused: bulk export is blocked above the cap for this office, and export needs a manager | No bulk export out of the office, refused on camera |
| 1:18-1:26 | Audit log: `contact_reveal` allowed for manager@nova.example, `device_check` blocked, device id and time on each row | Every view is logged against a name and a device |
| 1:26-1:36 | Devices page, revoke this device, then the same page refuses: "This device is not registered for student data" | Revoking a device takes effect immediately on that device |
| 1:36-1:44 | Register-this-device form: device label plus the office registration code | A device comes back only with the office code |
| 1:44-2:00 | Dashboard, gateway panel: a WhatsApp payload for an unknown number pushed through `/api/gateway/whatsapp`; toast reports the new lead and the counsellor it was allocated to | One gateway for channel events, capture and allocation in one step |
| 2:00-2:08 | The same event pushed again: it lands on the same student (#62) instead of creating a second lead | Repeat events do not duplicate a student record |
| 2:08-2:16 | Pipeline board: both pushed leads in Contacted, each already owned by a counsellor | Allocation shows up on the board, not only in a toast |
| 2:16-2:24 | Counsellor signs in (Rahul Verma): 10 students, own pipeline only | Role-based views: a counsellor sees their own book |
| 2:24-2:38 | Team lead signs in (Arjun Sethi): 35 students, team pipeline | The team lead sees the team, the manager saw the office |
| 2:38-2:53 | Cost sheet on GitHub: per-seat table for 25, 50, 100 and 200 seats, platform only and with ops labour | Cost per counsellor seat per month, worked out per headcount |
| 2:53-3:00 | Close on the team-lead dashboard | Ends where the office works every day |

## What this cut does not show

- **Phone width.** Recorded and dropped: at 390 px the page headings clip, so the phone layout is not something to put in front of judges until it is fixed.
- **A second global-search jump.** Tried from the team-lead view and dropped: the search filtered the leads list instead of opening the student drawer. The search jump is shown once, at 0:42, where it works.
- **A hard duplicate rejection.** The gateway accepts a repeated event and attaches it to the same student rather than refusing it. The frame at 2:00 says "Event added to student #62"; no second lead is created.
- **A voice track.** This file is silent. Mux the narration over it.

## How it was captured

Headless Chrome on the live URL, one screenshot per ~100 ms, assembled with ffmpeg. A click ring marks where each click lands; there is no cursor in the frames. No screen was mocked, no state was seeded for the camera beyond the ordinary demo data the deployed app starts with.
