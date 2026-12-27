# Three-minute walkthrough: timing sheet (narrated cut, recorded 27 Dec 2026)

File: `educrm-walkthrough-v4-narrated.mp4`
Duration: 3:00.000 (180.0 s) · 1440x900 · 10 fps · narration track · screen capture of the live app at https://educrm-xi01.onrender.com
The picture is the same cut as the silent `educrm-walkthrough-v3.mp4`: frames pulled at the same timestamps are identical, so every time below applies to both files.

Every second below was checked against the rendered frames of this file, not against the recording plan.

| Time | On screen | What the frame proves |
| --- | --- | --- |
| 0:00-0:12 | Sign-in screen, office network badge in the sidebar footer, review password note | The product opens on authentication, not on a dashboard |
| 0:12-0:22 | Off-network screen: "Student data is closed outside the office" | A home or phone browser gets nothing but that screen |
| 0:22-0:34 | Manager signs in and lands on the dashboard: 60 students, 337 interactions across 7 channels, 6 blocked actions, 1 contact reveal | One dashboard over every channel; the counters are live |
| 0:34-0:42 | Counselling pipeline board, seven stages from New to Lost, each card with its owner | The counselling pipeline is the working surface, not a report |
| 0:42-1:02 | Global search opens Aparna Bose (#42): phone and email masked, 9 events on one timeline - outbound call, walk-in, video counselling, email, more walk-ins and video | One student timeline across call, walk-in, video and email |
| 1:02-1:08 | Reveal on the phone number, toast "Contact revealed and logged."; the email stays masked | Masking is per field, and a reveal is an audited event |
| 1:08-1:16 | Export click refused, toast "Bulk export is blocked. 60 records is above the 20-record cap for this office. Open records one at a time instead." | No bulk export out of the office, refused on camera with the reason |
| 1:16-1:24 | Audit log: `bulk_export` blocked for manager@nova.example, `contact_reveal` allowed, `device_check` blocked, device id and IP on every row, search box empty | Every view and every refusal is logged against a name and a device |
| 1:24-1:30 | Devices page: two registered office devices, each with Revoke | Device registration is a list the office controls |
| 1:30-1:38 | Revoke this device, then the same page refuses: "This device is not registered for student data. Register it on the office network to continue." with the toast "Device revoked. It can no longer open student data." | Revoking a device takes effect immediately on that device |
| 1:38-1:46 | Register-this-device form: device label plus the office registration code | A device comes back only with the office code |
| 1:46-2:02 | Dashboard after re-enrolment, fully rendered: 60 students, 337 interactions, channel mix across all seven channels, gateway panel | Nothing loads late; the office view is complete before the gateway beat |
| 2:02-2:08 | Gateway panel set to WhatsApp, a payload for a number that is not in the CRM pushed through `/api/gateway/whatsapp`: students 60 to 61, toast "New lead created and allocated to Rahul Verma." | One gateway for channel events; an unknown number is captured and allocated in one step |
| 2:08-2:14 | The same number pushed again: toast "Event added to student #61.", the count stays 61 | A repeat event lands on the same student instead of creating a second lead |
| 2:14-2:21 | Pipeline board: the new lead "Lead +91984…498" sits in New, already owned by Rahul Verma | Allocation shows up on the board, not only in a toast |
| 2:21-2:32 | Counsellor signs in (Rahul Verma): 10 students, 54 interactions, own channel mix only | Role-based views: a counsellor sees their own book |
| 2:32-2:40 | Team lead signs in (Arjun Sethi): 35 students, 189 interactions, team pipeline | The team lead sees the team, the manager saw the office |
| 2:40-2:51 | Cost sheet on GitHub (`docs/cost-per-user.md`): per-seat table for 25, 50, 100 and 200 seats, platform only and with ops labour | Cost per counsellor seat per month, worked out per headcount |
| 2:51-3:00 | Close on the team-lead dashboard | Ends where the office works every day |

## What this cut does not show

- **A phone beat.** The phone layout is fixed and verified at 390 px (no horizontal overflow on the dashboard or the pipeline board), but it is not in the cut: a phone beat would have to take the place of a beat that scores, and the brief's scoring lines are all on the desktop surfaces. The layout is there for anyone who opens the live URL on a phone.
- **A second global-search jump.** Tried from the team-lead view and dropped: the search filtered the leads list instead of opening the student drawer. The search jump is shown once, at 0:42, where it works.
- **A hard duplicate rejection.** The gateway accepts a repeated event and attaches it to the same student rather than refusing it. The frame at 2:08 says "Event added to student #61"; no second lead is created and the count stays at 61.
- **A second voice track.** The delivered file already carries the narration. The silent v3 cut is the same picture without it.

## How it was captured

Headless Chrome on the live URL, one screenshot per ~100 ms, assembled with ffmpeg. A click ring marks where each click lands; there is no cursor in the frames. The gateway panel ships a sample payload per channel: the number in it is not in the CRM, which is why the first push creates lead #61 and the second push lands on #61. No screen was mocked, and no state was seeded for the camera beyond the ordinary demo data the deployed app starts with.
