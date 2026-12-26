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

  const server = boot(PORT, { DB_PATH: DB });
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
