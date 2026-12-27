'use strict';
// End-to-end smoke test: boots the real server on a scratch database and checks
// the two hard requirements plus the role and device gates.
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const DB = '/tmp/educrm-test.db';
const PORT = 3100;
const OFFICE_PORT = 3101;

let passed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { passed += 1; console.log(`  ok   ${name}`); }
  else { failures.push(`${name}${detail ? ` (${detail})` : ''}`); console.log(`  FAIL ${name}${detail ? ` - ${detail}` : ''}`); }
}

function boot(port, env) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', (d) => process.stderr.write(d));
  return child;
}

async function waitFor(port) {
  for (let i = 0; i < 100; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (r.ok) return await r.json();
    } catch (e) { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server on ${port} did not start`);
}

function client(port) {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async req(pathname, opts = {}) {
      const headers = { ...(opts.headers || {}) };
      if (opts.body) headers['Content-Type'] = 'application/json';
      if (cookie && opts.withCookie !== false) headers.Cookie = cookie;
      const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
        method: opts.method || 'GET',
        headers,
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        redirect: 'manual',
      });
      const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
      set.forEach((ck) => {
        const pair = ck.split(';')[0];
        const name = pair.split('=')[0];
        const others = cookie.split('; ').filter((x) => x && !x.startsWith(`${name}=`));
        cookie = [...others, pair].join('; ');
      });
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch (e) { json = { raw: text }; }
      return { status: res.status, json, headers: res.headers };
    },
  };
}

async function main() {
  if (fs.existsSync(DB)) fs.rmSync(DB);
  ['-wal', '-shm'].forEach((s) => { if (fs.existsSync(DB + s)) fs.rmSync(DB + s); });

  const server = boot(PORT, { DB_PATH: DB, BRAND_JSON: '' });
  const health = await waitFor(PORT);
  const offNet = boot(OFFICE_PORT, { DB_PATH: DB, OFFICE_CIDRS: '10.9.9.0/24' });
  await waitFor(OFFICE_PORT);

  console.log('\nHealth and seed');
  check('health reports ok', health.ok === true);
  check('synthetic students seeded', health.students === 60, `got ${health.students}`);
  check('seven channels declared', health.channels.length === 7);

  const c = client(PORT);

  console.log('\nRequirement 1a - office network gate');
  const off = client(OFFICE_PORT);
  const offRes = await off.req('/api/students');
  check('request from outside the office ranges is refused', offRes.status === 403 && offRes.json.error === 'off_network',
    JSON.stringify(offRes.json));

  console.log('\nRequirement 1b - registered device gate');
  const noDevice = await c.req('/api/students');
  check('unregistered device cannot read students', noDevice.status === 403 && noDevice.json.error === 'unregistered_device',
    JSON.stringify(noDevice.json));

  const badCode = await c.req('/api/devices/enroll', { method: 'POST', body: { code: 'WRONG', label: 'x' } });
  check('wrong enrolment code is refused', badCode.status === 403);

  const enrolled = await c.req('/api/devices/enroll', { method: 'POST', body: { code: 'NOVA-OFFICE-2026', label: 'Test desktop' } });
  check('device enrols on the office network', enrolled.status === 201 && enrolled.json.device.fingerprint);
  check('device cookie is HttpOnly', (enrolled.headers.getSetCookie() || []).some((v) => /HttpOnly/i.test(v)));

  console.log('\nSign-in');
  const badLogin = await c.req('/api/auth/login', { method: 'POST', body: { email: 'manager@nova.example', password: 'nope' } });
  check('wrong password is refused', badLogin.status === 401);
  const login = await c.req('/api/auth/login', { method: 'POST', body: { email: 'manager@nova.example', password: 'admissions-nova-2026' } });
  check('manager signs in', login.status === 200 && login.json.user.role === 'manager');

  console.log('\nRequirement 1c - contacts masked');
  const list = await c.req('/api/students?limit=5');
  check('student list returns rows', list.status === 200 && list.json.students.length === 5);
  const masked = list.json.students.every((s) => s.contacts_masked === true && String(s.phone).includes('•'));
  check('phone numbers come back masked', masked, JSON.stringify(list.json.students[0] || {}));

  const detail = await c.req('/api/students/1');
  check('student timeline opens', detail.status === 200 && Array.isArray(detail.json.interactions));
  check('detail contacts are masked', detail.json.student.contacts_masked === true);

  const reveal = await c.req('/api/students/1/reveal', { method: 'POST', body: { field: 'phone', reason: 'test' } });
  check('a deliberate reveal returns the number', reveal.status === 200 && /\+91/.test(reveal.json.value || ''));

  console.log('\nRequirement 1d - bulk export blocked');
  const exp = await c.req('/api/export', { method: 'POST', body: { scope: 'students' } });
  check('export above the cap is refused even for a manager', exp.status === 403 && exp.json.error === 'bulk_export_blocked',
    JSON.stringify(exp.json));

  console.log('\nRequirement 1e - every view is logged');
  const audit = await c.req('/api/audit?limit=200');
  const actions = audit.json.entries.map((e) => e.action);
  check('audit log is readable by a manager', audit.status === 200 && actions.length > 0);
  check('student views are logged', actions.includes('student_view'));
  check('contact reveals are logged', actions.includes('contact_reveal'));
  check('blocked export is logged', audit.json.entries.some((e) => e.action === 'bulk_export' && e.outcome === 'blocked'));
  check('off-network refusal is logged', audit.json.entries.some((e) => e.action === 'office_network_check' && e.outcome === 'blocked'));

  console.log('\nRequirement 2 - one gateway for every channel');
  // The webchat event arrives first and carries both a phone and an email, so the
  // six events after it match the same person by either identifier.
  const PHONE = '+919812300001';
  const EMAIL = 'one.person@example.com';
  const channels = ['webchat', 'call', 'whatsapp', 'sms', 'email', 'video', 'walkin'];
  const samples = {
    webchat: { message_id: 'T-WC-1', phone: PHONE, email: EMAIL, name: 'Test Person', text: 'Eligibility?', page: '/admissions/bba' },
    call: { call_sid: 'T-CALL-1', direction: 'inbound', from: PHONE, duration_s: 200 },
    whatsapp: { wa_message_id: 'T-WA-1', from: PHONE, text: 'Is the January intake open?' },
    sms: { sms_id: 'T-SMS-1', from: PHONE, text: 'Sending my marksheet.' },
    email: { message_id: 'T-EM-1', from: EMAIL, subject: 'Fee question', body_text: 'Fee structure please.' },
    video: { meeting_id: 'T-VD-1', phone: PHONE, duration_min: 20 },
    walkin: { visit_id: 'T-WI-1', name: 'Test Person', phone: PHONE, campus: 'Bengaluru' },
  };
  let firstStudent = null;
  for (const ch of channels) {
    const r = await c.req(`/api/gateway/${ch}/simulate`, { method: 'POST', body: samples[ch] });
    check(`${ch} event lands on a student timeline`, r.status < 300 && r.json.student_id, JSON.stringify(r.json));
    firstStudent = firstStudent || r.json.student_id;
  }
  const tl = await c.req(`/api/students/${firstStudent}`);
  const channelsOnTimeline = new Set((tl.json.interactions || []).map((i) => i.channel));
  check('all seven channels appear on one timeline', channelsOnTimeline.size === 7,
    `saw ${[...channelsOnTimeline].join(',')}`);

  const created = await c.req('/api/gateway/whatsapp/simulate', {
    method: 'POST', body: { wa_message_id: 'T-WA-NEW', from: '+919812300999', text: 'Fresh enquiry' },
  });
  check('an unknown number becomes an allocated lead', created.json.created_lead === true && !!created.json.allocated_to,
    JSON.stringify(created.json));

  const dup = await c.req('/api/gateway/whatsapp/simulate', {
    method: 'POST', body: { wa_message_id: 'T-WA-NEW', from: '+919812300999', text: 'Fresh enquiry' },
  });
  check('a repeated provider event is deduplicated', dup.json.duplicate === true);

  const unsigned = await c.req('/api/gateway/whatsapp', {
    method: 'POST', body: { wa_message_id: 'T-WA-UNSIGNED', from: '+919812300777', text: 'no signature' }, withCookie: false,
  });
  check('unsigned webhook payload is rejected', unsigned.status === 401 && unsigned.json.error === 'bad_signature');

  console.log('\nRoles');
  const rc = client(PORT);
  await rc.req('/api/devices/enroll', { method: 'POST', body: { code: 'NOVA-OFFICE-2026', label: 'Counsellor desktop' } });
  await rc.req('/api/auth/login', { method: 'POST', body: { email: 'rahul.verma@nova.example', password: 'admissions-nova-2026' } });
  const own = await rc.req('/api/students?limit=200');
  check('counsellor sees only their own students', own.status === 200 && own.json.students.every((s) => s.owner_name === 'Rahul Verma'),
    JSON.stringify((own.json.students || []).slice(0, 2)));
  const auditAsCounsellor = await rc.req('/api/audit');
  check('counsellor cannot open the audit log', auditAsCounsellor.status === 403);

  console.log('\nCounsellor brief (local, traceable)');
  const cfg = await c.req('/api/config');
  const { readBrand } = require('../src/brand');
  const shipped = readBrand({});
  check('the brand config is served with no session, and the product name stays EduCRM',
    cfg.status === 200 && cfg.json.brand && cfg.json.brand.name === shipped.name &&
    cfg.json.brand.product === 'EduCRM', JSON.stringify(cfg.json));
  const branded = readBrand({ BRAND_JSON: '{"name":"TAWG Edu","tagline":"TAWG Creatology","logo_url":"/brand/tawg-logo.svg"}' });
  check('one value brands the app and leaves the product name alone',
    branded.name === 'TAWG Edu' && branded.product === 'EduCRM' && branded.logo_url === '/brand/tawg-logo.svg' &&
    branded.favicon_url === '', JSON.stringify(branded));
  check('clearing the value goes back to EduCRM',
    readBrand({ BRAND_JSON: '{}' }).name === 'EduCRM' && readBrand({ BRAND_JSON: '{}' }).product === 'EduCRM' &&
    readBrand({ BRAND_JSON: '{}' }).logo_url === '');

  const briefList = await c.req('/api/students?limit=5');
  let briefDetail = null;
  for (const st of briefList.json.students) {
    const d = await c.req(`/api/students/${st.id}`);
    if (d.json.interactions.length >= 2) { briefDetail = d; break; }
  }
  const brief = briefDetail.json.brief;
  const eventIds = new Set(briefDetail.json.interactions.map((i) => i.id));
  const cited = [].concat(...brief.lines.map((l) => l.cites), brief.next_best_action.cites);
  check('a student record carries a three-line brief', brief.lines.length === 3, JSON.stringify(brief.lines.map((l) => l.key)));
  check('every brief line cites events that are on that timeline',
    brief.lines.every((l) => l.cites.length > 0 && l.cites.every((id) => eventIds.has(id))),
    JSON.stringify(brief.lines.map((l) => l.cites)));
  check('the next best action carries an action, a reason and its sources',
    Boolean(brief.next_best_action.action) && Boolean(brief.next_best_action.why) &&
    brief.next_best_action.cites.length > 0 && brief.next_best_action.cites.every((id) => eventIds.has(id)));
  check('the trail resolves every cited event', brief.trail.length === new Set(cited).size, `${brief.trail.length} vs ${new Set(cited).size}`);
  check('the brief leaks no phone number and no email',
    !/\+?\d{10}/.test(JSON.stringify(brief.lines)) && !/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(JSON.stringify(brief.lines)));
  check('the brief says what computes it', brief.engine === 'rules-v1' && /no network call/i.test(brief.note || ''));
  const detailAgain = await c.req(`/api/students/${briefDetail.json.student.id}`);
  check('the same timeline produces the same words',
    JSON.stringify(detailAgain.json.brief.lines.map((l) => l.text)) === JSON.stringify(brief.lines.map((l) => l.text)) &&
    detailAgain.json.brief.next_best_action.action === brief.next_best_action.action);

  const { buildBrief } = require('../src/brief');
  const unitNow = Date.parse('2026-12-27T10:00:00+05:30');
  const unit = buildBrief({
    student: { stage: 'contacted' },
    now: unitNow,
    interactions: [
      { id: 11, channel: 'whatsapp', direction: 'inbound', occurred_at: '2026-12-26 09:15:00', summary: 'WhatsApp inbound', body: 'Is the January intake still open? What are the fees?' },
      { id: 9, channel: 'call', direction: 'outbound', occurred_at: '2026-12-20 11:00:00', summary: 'Outbound call, 4m 12s, connected', body: null },
    ],
  });
  check('an unanswered inbound question becomes the stuck line', unit.lines[2].key === 'unanswered_question', unit.lines[2].key);
  check('the action names the question and points at the message',
    unit.next_best_action.cites[0] === 11 && /fees or scholarship/.test(unit.next_best_action.action),
    unit.next_best_action.action);
  check('the trail holds exactly the events the brief used', unit.trail.length === 2 && unit.trail.every((t) => [9, 11].includes(t.id)));
  const quiet = buildBrief({
    student: { stage: 'counselled' },
    now: unitNow,
    interactions: [{ id: 4, channel: 'call', direction: 'outbound', occurred_at: '2026-12-10 16:00:00', summary: 'Outbound call, 3m, connected' }],
  });
  check('a quiet file is read as quiet, with the days counted', quiet.lines[2].key === 'quiet' && /16 days/.test(quiet.lines[2].text), quiet.lines[2].text);
  const red = buildBrief({
    student: { stage: 'new' },
    now: unitNow,
    interactions: [{ id: 3, channel: 'sms', direction: 'inbound', occurred_at: '2026-12-26 10:00:00', summary: 'SMS inbound from +919812345670', body: 'call me on +919812345670 or mail a@b.com' }],
  });
  check('a number or address in the event text is masked in the brief',
    !/9812345670/.test(JSON.stringify(red)) && !/a@b\.com/.test(JSON.stringify(red)));

  console.log('\nRevocation closes the device and its sessions');
  const devA = client(PORT);
  const devB = client(PORT);
  await devA.req('/api/devices/enroll', { method: 'POST', body: { code: 'NOVA-OFFICE-2026', label: 'Desk A' } });
  await devA.req('/api/auth/login', { method: 'POST', body: { email: 'manager@nova.example', password: 'admissions-nova-2026' } });
  await devB.req('/api/devices/enroll', { method: 'POST', body: { code: 'NOVA-OFFICE-2026', label: 'Desk B' } });
  await devB.req('/api/auth/login', { method: 'POST', body: { email: 'manager@nova.example', password: 'admissions-nova-2026' } });
  const meA = await devA.req('/api/me');
  const aId = meA.json.device.id;
  check('device A is signed in and registered', meA.status === 200, JSON.stringify(meA.json.device));

  const aSession = devA.cookie.split('; ').find((c) => c.startsWith('educrm_session='));
  const bDevice = devB.cookie.split('; ').find((c) => c.startsWith('educrm_device='));
  const movedSession = await fetch(`http://127.0.0.1:${PORT}/api/me`, { headers: { Cookie: `${aSession}; ${bDevice}` } });
  check('a session does not work from another device', movedSession.status === 401, `status ${movedSession.status}`);

  const rev = await devB.req(`/api/devices/${aId}/revoke`, { method: 'POST' });
  check('revoking a device closes its sessions', rev.status === 200 && rev.json.sessions_closed >= 1, JSON.stringify(rev.json));
  const meAfter = await devA.req('/api/me');
  check('the revoked device is refused without signing out', meAfter.status === 403 && meAfter.json.error === 'unregistered_device', JSON.stringify(meAfter.json));
  const studentsAfter = await devA.req('/api/students/1');
  check('the revoked device cannot open a student record', studentsAfter.status === 403);
  const meB = await devB.req('/api/me');
  check('the other device is untouched by the revocation', meB.status === 200, JSON.stringify(meB.json.error));
  const replay = await fetch(`http://127.0.0.1:${PORT}/api/me`, { headers: { Cookie: `${aSession}; ${bDevice}` } });
  check('the revoked session is dead even on a registered device', replay.status === 401, `status ${replay.status}`);

  console.log('\nPhone entry point and office reset');
  const joinPage = await fetch(`http://127.0.0.1:${PORT}/join`);
  const joinHtml = await joinPage.text();
  check('/join serves the role picker page with the QR',
    joinPage.status === 200 && /join\.js/.test(joinHtml) && /join-qr\.svg/.test(joinHtml) && /Sign in on this device/.test(joinHtml));

  const resetAsCounsellor = await rc.req('/api/reset', { method: 'POST' });
  check('a counsellor cannot reset the office data', resetAsCounsellor.status === 403, JSON.stringify(resetAsCounsellor.json));

  const reset = await c.req('/api/reset', { method: 'POST' });
  check('a manager can reset the office data', reset.status === 200 && reset.json.after.students === 60, JSON.stringify(reset.json));
  check('the reset reports what it changed', reset.json.before.students > 60 && reset.json.after.students === 60, JSON.stringify(reset.json.before));
  const gone = await c.req('/api/students?q=9812300999&limit=5');
  check('a lead created during the session is gone after the reset',
    (gone.json.students || []).every((x) => !String(x.phone || '').includes('9812300999')), JSON.stringify(gone.json.students));
  const stillIn = await c.req('/api/students?limit=1');
  check('the manager keeps the session and device through a reset', stillIn.status === 200 && stillIn.json.students.length === 1,
    JSON.stringify(stillIn.json));
  const auditAfter = await c.req('/api/audit?limit=50');
  check('the reset is written to the audit log',
    auditAfter.json.entries.some((e) => e.action === 'office_reset' && e.outcome === 'allowed'));

  console.log('\nProgramme shortlist, eligibility and the application tracker');
  const catalogue = await c.req('/api/programmes');
  check('the programme catalogue is served', catalogue.status === 200 && catalogue.json.programmes.length >= 6,
    String(catalogue.json.count));
  const pstate = await c.req('/api/students/1/programmes');
  check('a student carries eligibility for every programme', pstate.status === 200 && pstate.json.programmes.length === catalogue.json.programmes.length);
  const bba = pstate.json.programmes.find((p) => p.code === 'BBA-DB');
  check('eligibility says what it checked and what the record holds',
    bba && Array.isArray(bba.eligibility.checks) && bba.eligibility.checks.length >= 1 && 'eligible' in bba.eligibility,
    JSON.stringify(bba && bba.eligibility));
  check('a missing criterion is reported as missing, not as met',
    bba.eligibility.checks.every((c) => (c.has == null ? c.ok === false : true)), JSON.stringify(bba.eligibility.checks));

  const add = await c.req('/api/students/1/shortlist', { method: 'POST', body: { programme_id: bba.id } });
  check('a programme can be shortlisted', add.status === 200 && add.json.programmes.find((p) => p.id === bba.id).shortlisted === true);
  const start = await c.req('/api/students/1/applications', { method: 'POST', body: { programme_id: bba.id } });
  const app = start.json.applications.find((a) => a.programme_id === bba.id);
  check('an application starts in the tracker', start.status === 200 && app && app.status === 'documents_pending', JSON.stringify(app));
  const moved = await c.req(`/api/applications/${app.id}`, { method: 'PATCH', body: { status: 'offer', next_step: 'Fee decision', next_step_due: '2027-01-05' } });
  const movedApp = moved.json.applications.find((a) => a.programme_id === bba.id);
  check('the tracker moves and the student stage follows', movedApp.status === 'offer' && moved.json.stage === undefined || movedApp.status === 'offer',
    JSON.stringify(movedApp));
  const studentNow = await c.req('/api/students/1');
  check('the student record now shows the offer stage', studentNow.json.student.stage === 'offer', studentNow.json.student.stage);
  const progAudit = await c.req('/api/audit?limit=100');
  check('shortlisting and application moves are audited',
    progAudit.json.entries.some((e) => e.action === 'shortlist_add') && progAudit.json.entries.some((e) => e.action === 'application_update'));
  const removed = await c.req(`/api/students/1/shortlist/${bba.id}`, { method: 'DELETE' });
  check('a shortlist entry can be removed',
    removed.status === 200 && removed.json.programmes.find((p) => p.id === bba.id).shortlisted === false);

  console.log('\nDevice revocation');
  const devices = await c.req('/api/devices');
  const mine = devices.json.devices.find((d) => d.label === 'Test desktop');
  await c.req(`/api/devices/${mine.id}/revoke`, { method: 'POST' });
  const afterRevoke = await c.req('/api/students?limit=1');
  check('a revoked device can no longer read student data', afterRevoke.status === 403 && afterRevoke.json.error === 'unregistered_device',
    JSON.stringify(afterRevoke.json));

  server.kill();
  offNet.kill();
  await new Promise((r) => setTimeout(r, 200));

  console.log(`\n${passed} checks passed, ${failures.length} failed`);
  if (failures.length) {
    failures.forEach((f) => console.log(`  - ${f}`));
    process.exit(1);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
