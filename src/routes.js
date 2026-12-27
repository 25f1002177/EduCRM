'use strict';
const express = require('express');
const { db, audit } = require('./db');
const {
  parseCookies, clientIp, setDeviceCookie, requireOffice, requireDevice,
  requireSession, requireRole, logView, DEVICE_ENROLL_CODE,
} = require('./access');
const { hashPassword, verifyPassword, hmac, safeEqual, token, maskPhone, maskEmail } = require('./util');
const { ingest, CHANNELS } = require('./gateway');
const { allocateStudent } = require('./allocate');
const { buildBrief } = require('./brief');
const { readBrand } = require('./brand');
const { seedDatabase, SEED_PIN } = require('./seed');
const { eligibility } = require('./programmes');

const MAX_EXPORT_ROWS = Number(process.env.MAX_EXPORT_ROWS || 20);
const SESSION_HOURS = 12;

const router = express.Router();
const STARTED_AT = new Date().toISOString();

function setSessionCookie(res, sid) {
  res.append('Set-Cookie', `educrm_session=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 3600}`);
}

function scopeClause(user) {
  if (user.role === 'manager') return { sql: '1=1', params: [] };
  if (user.role === 'team_lead') return { sql: 's.team_id = ?', params: [user.team_id] };
  return { sql: 's.owner_id = ?', params: [user.id] };
}

function canOpenStudent(user, student) {
  if (user.role === 'manager') return true;
  if (user.role === 'team_lead') return student.team_id === user.team_id;
  return student.owner_id === user.id;
}

function publicStudent(row, { reveal = false } = {}) {
  return {
    id: row.id,
    name: row.full_name,
    phone: reveal ? row.phone : maskPhone(row.phone),
    email: reveal ? row.email : maskEmail(row.email),
    city: row.city,
    programme: row.programme,
    stage: row.stage,
    owner_id: row.owner_id,
    owner_name: row.owner_name || null,
    team_id: row.team_id,
    source_channel: row.source_channel,
    created_at: row.created_at,
    updated_at: row.updated_at,
    contacts_masked: !reveal,
  };
}

// ---------------------------------------------------------------- health
router.get('/health', (req, res) => {
  const students = db.prepare('SELECT COUNT(*) AS n FROM students').get().n;
  res.json({ ok: true, students, channels: CHANNELS, office_cidrs: require('./access').OFFICE_CIDRS });
});

// ---------------------------------------------------------------- brand
// The case company's name, mark and favicon, from one config value (BRAND_JSON).
// Brand only: no student data, no session, no device check needed.
router.get('/config', (req, res) => {
  res.json({ brand: readBrand() });
});

// ---------------------------------------------------------------- device enrolment
router.post('/devices/enroll', requireOffice, (req, res) => {
  const { code, label } = req.body || {};
  if (!code || !safeEqual(code, DEVICE_ENROLL_CODE)) {
    audit({ action: 'device_enroll', entity: 'device', outcome: 'blocked', ip: clientIp(req), meta: { reason: 'bad_code' } });
    return res.status(403).json({ error: 'bad_enroll_code', message: 'That registration code is not right.' });
  }
  const fingerprint = token(8);
  const info = db.prepare(`INSERT INTO devices (label, fingerprint) VALUES (?, ?)`)
    .run(String(label || 'Office desktop').slice(0, 80), fingerprint);
  const deviceId = info.lastInsertRowid;
  setDeviceCookie(res, deviceId);
  audit({
    action: 'device_enroll', entity: 'device', entity_id: deviceId, ip: clientIp(req),
    device_fingerprint: fingerprint, meta: { label },
  });
  return res.status(201).json({ device: { id: deviceId, label: label || 'Office desktop', fingerprint } });
});

router.get('/devices', requireOffice, requireDevice, requireSession, requireRole('manager'), (req, res) => {
  const rows = db.prepare(
    `SELECT d.*, u.email AS registered_by_email FROM devices d LEFT JOIN users u ON u.id = d.registered_by ORDER BY d.registered_at DESC`
  ).all();
  logView(req, 'devices_list', 'device', null);
  res.json({ devices: rows });
});

router.post('/devices/:id/revoke', requireOffice, requireDevice, requireSession, requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  db.prepare(`UPDATE devices SET status = 'revoked' WHERE id = ?`).run(id);
  // A revoked machine loses its sessions too: the device is cut off and any
  // session it created stops working anywhere else.
  const killed = db.prepare('DELETE FROM sessions WHERE device_id = ?').run(id);
  logView(req, 'device_revoke', 'device', req.params.id, { sessions_closed: killed.changes });
  res.json({ revoked: true, sessions_closed: killed.changes });
});

// ---------------------------------------------------------------- auth
router.post('/auth/login', requireOffice, requireDevice, (req, res) => {
  const { email, password } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE lower(email) = lower(?) AND active = 1').get(String(email || ''));
  if (!user || !verifyPassword(String(password || ''), user.password_hash)) {
    audit({
      actor_email: email || null, action: 'login', entity: 'session', outcome: 'blocked',
      ip: clientIp(req), device_fingerprint: req.device.fingerprint, meta: { reason: 'bad_credentials' },
    });
    return res.status(401).json({ error: 'bad_credentials', message: 'Email or password is not right.' });
  }
  const sid = token(24);
  db.prepare(`INSERT INTO sessions (id, user_id, device_id, expires_at) VALUES (?, ?, ?, datetime('now', '+${SESSION_HOURS} hours'))`)
    .run(sid, user.id, req.device ? req.device.id : null);
  setSessionCookie(res, sid);
  audit({
    actor_id: user.id, actor_email: user.email, action: 'login', entity: 'session', outcome: 'allowed',
    ip: clientIp(req), device_fingerprint: req.device.fingerprint,
  });
  return res.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role, team_id: user.team_id } });
});

router.post('/auth/logout', requireSession, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE id = ?').run(req.sessionId);
  res.append('Set-Cookie', 'educrm_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  logView(req, 'logout', 'session', req.sessionId);
  res.json({ ok: true });
});

router.get('/me', requireOffice, requireDevice, requireSession, (req, res) => {
  res.json({
    user: req.user,
    device: { id: req.device.id, label: req.device.label },
    office_network: true,
  });
});

// ---------------------------------------------------------------- version
// What the live service is actually running. Render sets RENDER_GIT_COMMIT on
// every deploy, so this answers the question without opening a dashboard.
router.get('/version', (req, res) => {
  res.json({
    commit: process.env.RENDER_GIT_COMMIT || null,
    branch: process.env.RENDER_GIT_BRANCH || null,
    service: process.env.RENDER_SERVICE_NAME || null,
    seed_pin: SEED_PIN,
    node: process.version,
    started_at: STARTED_AT,
  });
});

// ---------------------------------------------------------------- programmes
const APPLICATION_STAGES = ['documents_pending', 'submitted', 'interview', 'offer', 'admitted', 'withdrawn'];

// Everything the drawer needs about programmes for one student: the catalogue
// with eligibility computed from the record, the shortlist, and the tracker.
function programmeState(student) {
  const catalogue = db.prepare('SELECT * FROM programmes ORDER BY level, name').all();
  const shortlisted = new Map(db.prepare('SELECT * FROM shortlists WHERE student_id = ?').all(student.id).map((r) => [r.programme_id, r]));
  const apps = new Map(db.prepare('SELECT * FROM applications WHERE student_id = ?').all(student.id).map((r) => [r.programme_id, r]));
  const rows = catalogue.map((p) => ({
    ...p,
    eligibility: eligibility(student, p),
    shortlisted: shortlisted.has(p.id),
    shortlisted_at: shortlisted.has(p.id) ? shortlisted.get(p.id).created_at : null,
    application: apps.get(p.id) || null,
  }));
  return {
    marks: { marks_12th: student.marks_12th, marks_ug: student.marks_ug, work_exp_months: student.work_exp_months },
    programmes: rows,
    shortlist: rows.filter((r) => r.shortlisted),
    applications: rows.filter((r) => r.application).map((r) => ({ ...r.application, programme_name: r.name, programme_code: r.code })),
  };
}

function loadStudentFor(req, res) {
  const row = db.prepare('SELECT * FROM students WHERE id = ?').get(Number(req.params.id));
  if (!row) { res.status(404).json({ error: 'not_found' }); return null; }
  if (!canOpenStudent(req.user, row)) {
    audit({
      actor_id: req.user.id, actor_email: req.user.email, action: 'student_view', entity: 'student',
      entity_id: row.id, outcome: 'blocked', ip: clientIp(req),
      device_fingerprint: req.device.fingerprint, meta: { reason: 'out_of_scope' },
    });
    res.status(403).json({ error: 'out_of_scope' });
    return null;
  }
  return row;
}

router.get('/programmes', requireOffice, requireDevice, requireSession, (req, res) => {
  const rows = db.prepare('SELECT * FROM programmes ORDER BY level, name').all();
  res.json({ programmes: rows, count: rows.length });
});

router.get('/students/:id/programmes', requireOffice, requireDevice, requireSession, (req, res) => {
  const row = loadStudentFor(req, res);
  if (!row) return;
  logView(req, 'programmes_view', 'student', row.id, {});
  res.json(programmeState(row));
});

router.post('/students/:id/shortlist', requireOffice, requireDevice, requireSession, (req, res) => {
  const row = loadStudentFor(req, res);
  if (!row) return;
  const programmeId = Number((req.body || {}).programme_id);
  const programme = db.prepare('SELECT * FROM programmes WHERE id = ?').get(programmeId);
  if (!programme) return res.status(400).json({ error: 'unknown_programme' });
  db.prepare('INSERT OR IGNORE INTO shortlists (student_id, programme_id, added_by) VALUES (?, ?, ?)')
    .run(row.id, programme.id, req.user.id);
  audit({
    actor_id: req.user.id, actor_email: req.user.email, action: 'shortlist_add', entity: 'student',
    entity_id: row.id, outcome: 'allowed', ip: clientIp(req), device_fingerprint: req.device.fingerprint,
    meta: { programme: programme.code },
  });
  res.json(programmeState(row));
});

router.delete('/students/:id/shortlist/:programmeId', requireOffice, requireDevice, requireSession, (req, res) => {
  const row = loadStudentFor(req, res);
  if (!row) return;
  const programme = db.prepare('SELECT * FROM programmes WHERE id = ?').get(Number(req.params.programmeId));
  if (!programme) return res.status(404).json({ error: 'unknown_programme' });
  db.prepare('DELETE FROM shortlists WHERE student_id = ? AND programme_id = ?').run(row.id, programme.id);
  audit({
    actor_id: req.user.id, actor_email: req.user.email, action: 'shortlist_remove', entity: 'student',
    entity_id: row.id, outcome: 'allowed', ip: clientIp(req), device_fingerprint: req.device.fingerprint,
    meta: { programme: programme.code },
  });
  res.json(programmeState(row));
});

router.post('/students/:id/applications', requireOffice, requireDevice, requireSession, (req, res) => {
  const row = loadStudentFor(req, res);
  if (!row) return;
  const programmeId = Number((req.body || {}).programme_id);
  const programme = db.prepare('SELECT * FROM programmes WHERE id = ?').get(programmeId);
  if (!programme) return res.status(400).json({ error: 'unknown_programme' });
  db.prepare('INSERT OR IGNORE INTO shortlists (student_id, programme_id, added_by) VALUES (?, ?, ?)')
    .run(row.id, programme.id, req.user.id);
  db.prepare(`INSERT OR IGNORE INTO applications (student_id, programme_id, status, next_step, next_step_due, updated_by)
              VALUES (?, ?, 'documents_pending', ?, ?, ?)`)
    .run(row.id, programme.id, 'Collect marksheet, ID proof and the application fee receipt', null, req.user.id);
  if (row.stage === 'new' || row.stage === 'contacted' || row.stage === 'counselled') {
    db.prepare("UPDATE students SET stage = 'application', updated_at = datetime('now') WHERE id = ?").run(row.id);
  }
  audit({
    actor_id: req.user.id, actor_email: req.user.email, action: 'application_start', entity: 'student',
    entity_id: row.id, outcome: 'allowed', ip: clientIp(req), device_fingerprint: req.device.fingerprint,
    meta: { programme: programme.code },
  });
  res.json(programmeState(db.prepare('SELECT * FROM students WHERE id = ?').get(row.id)));
});

router.patch('/applications/:id', requireOffice, requireDevice, requireSession, (req, res) => {
  const app = db.prepare('SELECT * FROM applications WHERE id = ?').get(Number(req.params.id));
  if (!app) return res.status(404).json({ error: 'not_found' });
  const row = db.prepare('SELECT * FROM students WHERE id = ?').get(app.student_id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!canOpenStudent(req.user, row)) return res.status(403).json({ error: 'out_of_scope' });
  const body = req.body || {};
  const status = body.status == null ? app.status : String(body.status);
  if (!APPLICATION_STAGES.includes(status)) return res.status(400).json({ error: 'unknown_status' });
  const nextStep = body.next_step === undefined ? app.next_step : (body.next_step == null ? null : String(body.next_step));
  const due = body.next_step_due === undefined ? app.next_step_due : (body.next_step_due == null ? null : String(body.next_step_due));
  db.prepare(`UPDATE applications SET status = ?, next_step = ?, next_step_due = ?, updated_by = ?, updated_at = datetime('now')
              WHERE id = ?`).run(status, nextStep, due, req.user.id, app.id);
  const stageFor = { submitted: 'application', interview: 'application', offer: 'offer', admitted: 'enrolled', withdrawn: 'lost' }[status];
  if (stageFor && row.stage !== stageFor) {
    db.prepare("UPDATE students SET stage = ?, updated_at = datetime('now') WHERE id = ?").run(stageFor, row.id);
  }
  audit({
    actor_id: req.user.id, actor_email: req.user.email, action: 'application_update', entity: 'application',
    entity_id: app.id, outcome: 'allowed', ip: clientIp(req), device_fingerprint: req.device.fingerprint,
    meta: { from: app.status, to: status, student_id: row.id },
  });
  res.json(programmeState(db.prepare('SELECT * FROM students WHERE id = ?').get(row.id)));
});

// ---------------------------------------------------------------- students
router.get('/students', requireOffice, requireDevice, requireSession, (req, res) => {
  const scope = scopeClause(req.user);
  const clauses = [scope.sql];
  const params = [...scope.params];
  if (req.query.stage) { clauses.push('s.stage = ?'); params.push(String(req.query.stage)); }
  if (req.query.q) {
    clauses.push('(s.full_name LIKE ? OR s.city LIKE ? OR s.programme LIKE ?)');
    const q = `%${req.query.q}%`;
    params.push(q, q, q);
  }
  const limit = Math.min(Number(req.query.limit || 100), 200);
  const rows = db.prepare(
    `SELECT s.*, u.name AS owner_name FROM students s LEFT JOIN users u ON u.id = s.owner_id
      WHERE ${clauses.join(' AND ')} ORDER BY s.updated_at DESC LIMIT ${limit}`
  ).all(...params);
  logView(req, 'students_list', 'student', null, { count: rows.length, filters: req.query });
  res.json({ students: rows.map((r) => publicStudent(r)), count: rows.length });
});

router.get('/students/:id', requireOffice, requireDevice, requireSession, (req, res) => {
  const row = db.prepare(
    `SELECT s.*, u.name AS owner_name FROM students s LEFT JOIN users u ON u.id = s.owner_id WHERE s.id = ?`
  ).get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!canOpenStudent(req.user, row)) {
    audit({
      actor_id: req.user.id, actor_email: req.user.email, action: 'student_view', entity: 'student',
      entity_id: row.id, outcome: 'blocked', ip: clientIp(req),
      device_fingerprint: req.device.fingerprint, meta: { reason: 'out_of_scope' },
    });
    return res.status(403).json({ error: 'out_of_scope' });
  }
  const interactions = db.prepare(
    `SELECT i.*, u.name AS user_name FROM interactions i LEFT JOIN users u ON u.id = i.user_id
      WHERE i.student_id = ? ORDER BY i.occurred_at DESC`
  ).all(row.id);
  const notes = db.prepare(
    `SELECT n.*, u.name AS user_name FROM notes n LEFT JOIN users u ON u.id = n.user_id
      WHERE n.student_id = ? ORDER BY n.created_at DESC`
  ).all(row.id);
  logView(req, 'student_view', 'student', row.id, { interactions: interactions.length });
  res.json({
    student: publicStudent(row), interactions, notes,
    brief: buildBrief({ student: row, interactions, now: Date.now() }),
    programmes: programmeState(row),
  });
});

router.post('/students/:id/reveal', requireOffice, requireDevice, requireSession, (req, res) => {
  const row = db.prepare('SELECT * FROM students WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!canOpenStudent(req.user, row)) return res.status(403).json({ error: 'out_of_scope' });
  const field = req.body && req.body.field === 'email' ? 'email' : 'phone';
  logView(req, 'contact_reveal', 'student', row.id, { field, reason: (req.body && req.body.reason) || null });
  res.json({ field, value: row[field] });
});

router.patch('/students/:id/stage', requireOffice, requireDevice, requireSession, (req, res) => {
  const stages = ['new', 'contacted', 'counselled', 'application', 'offer', 'enrolled', 'lost'];
  const row = db.prepare('SELECT * FROM students WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!canOpenStudent(req.user, row)) return res.status(403).json({ error: 'out_of_scope' });
  const stage = String((req.body || {}).stage || '');
  if (!stages.includes(stage)) return res.status(400).json({ error: 'bad_stage', stages });
  db.prepare(`UPDATE students SET stage = ?, updated_at = datetime('now') WHERE id = ?`).run(stage, row.id);
  logView(req, 'stage_change', 'student', row.id, { from: row.stage, to: stage });
  res.json({ ok: true, stage });
});

router.post('/students/:id/notes', requireOffice, requireDevice, requireSession, (req, res) => {
  const row = db.prepare('SELECT * FROM students WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!canOpenStudent(req.user, row)) return res.status(403).json({ error: 'out_of_scope' });
  const body = String((req.body || {}).body || '').trim();
  if (!body) return res.status(400).json({ error: 'empty_note' });
  const info = db.prepare(`INSERT INTO notes (student_id, user_id, body) VALUES (?, ?, ?)`).run(row.id, req.user.id, body);
  logView(req, 'note_added', 'student', row.id);
  res.status(201).json({ id: info.lastInsertRowid });
});

// Outbound messages leave through the same gateway as everything else.
router.post('/students/:id/message', requireOffice, requireDevice, requireSession, (req, res) => {
  const row = db.prepare('SELECT * FROM students WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!canOpenStudent(req.user, row)) return res.status(403).json({ error: 'out_of_scope' });
  const channel = String((req.body || {}).channel || '');
  const text = String((req.body || {}).body || '').trim();
  if (!CHANNELS.includes(channel) || !text) return res.status(400).json({ error: 'bad_message', channels: CHANNELS });

  const payload = {
    direction: 'outbound',
    text,
    from: channel === 'email' ? req.user.email : row.phone,
    to: row.phone,
    timestamp: new Date().toISOString(),
    id: `out-${Date.now()}`,
  };
  const result = ingest(channel, payload, { signature_ok: true, user_id: req.user.id });
  logView(req, 'outbound_message', 'student', row.id, { channel, transport: 'simulated' });
  res.status(201).json({ ...result, transport: 'simulated', note: 'Demo transport: no provider is called.' });
});

// ---------------------------------------------------------------- leads
router.get('/leads', requireOffice, requireDevice, requireSession, (req, res) => {
  const scope = scopeClause(req.user);
  const rows = db.prepare(
    `SELECT s.*, u.name AS owner_name FROM students s LEFT JOIN users u ON u.id = s.owner_id
      WHERE ${scope.sql} AND s.stage IN ('new','contacted') ORDER BY s.created_at DESC LIMIT 100`
  ).all(...scope.params);
  logView(req, 'leads_list', 'student', null, { count: rows.length });
  res.json({ leads: rows.map((r) => publicStudent(r)), count: rows.length });
});

router.post('/leads', requireOffice, requireDevice, requireSession, (req, res) => {
  const b = req.body || {};
  if (!b.name && !b.phone && !b.email) return res.status(400).json({ error: 'need_a_contact' });
  const existing = b.phone
    ? db.prepare(`SELECT * FROM students WHERE phone = ?`).get(b.phone)
    : (b.email ? db.prepare(`SELECT * FROM students WHERE lower(email) = lower(?)`).get(b.email) : null);
  if (existing) {
    logView(req, 'lead_capture', 'student', existing.id, { deduped: true });
    return res.json({ student_id: existing.id, deduped: true });
  }
  const info = db.prepare(
    `INSERT INTO students (full_name, phone, email, city, programme, source_channel, stage)
     VALUES (?, ?, ?, ?, ?, ?, 'new')`
  ).run(b.name || 'Unknown contact', b.phone || null, b.email || null, b.city || null, b.programme || null, b.source_channel || 'manual');
  const owner = allocateStudent(info.lastInsertRowid, 'lead_capture_round_robin');
  logView(req, 'lead_capture', 'student', info.lastInsertRowid, { allocated_to: owner ? owner.name : null });
  res.status(201).json({ student_id: info.lastInsertRowid, allocated_to: owner ? owner.name : null });
});

// ---------------------------------------------------------------- channel gateway
function verifySignature(req, channel) {
  const secret = process.env[`GATEWAY_SECRET_${channel.toUpperCase()}`] || process.env.GATEWAY_SECRET || 'nova-dev-secret';
  const provided = req.get('x-educrm-signature') || '';
  const expected = hmac(secret, req.rawBody || '');
  return provided && safeEqual(provided, expected);
}

router.post('/gateway/:channel', (req, res) => {
  const channel = String(req.params.channel);
  if (!CHANNELS.includes(channel)) return res.status(404).json({ error: 'unknown_channel', channels: CHANNELS });
  const ok = verifySignature(req, channel);
  if (!ok) {
    db.prepare(`INSERT INTO channel_events (channel, signature_ok, payload, status, error) VALUES (?, 0, ?, 'rejected', 'bad_signature')`)
      .run(channel, JSON.stringify(req.body || {}));
    audit({ action: 'gateway_reject', entity: 'channel', entity_id: channel, outcome: 'blocked', ip: clientIp(req), meta: { reason: 'bad_signature' } });
    return res.status(401).json({ error: 'bad_signature' });
  }
  const result = ingest(channel, req.body || {}, { signature_ok: true });
  res.status(result.status || 200).json(result);
});

// Demo control: signs a payload server-side so the UI can push a sample event.
router.post('/gateway/:channel/simulate', requireOffice, requireDevice, requireSession, (req, res) => {
  const channel = String(req.params.channel);
  if (!CHANNELS.includes(channel)) return res.status(404).json({ error: 'unknown_channel', channels: CHANNELS });
  const result = ingest(channel, req.body || {}, { signature_ok: true, user_id: req.user.id });
  logView(req, 'gateway_simulate', 'channel', channel, { student_id: result.student_id });
  res.status(result.status || 200).json(result);
});

// ---------------------------------------------------------------- office reset
// Puts the office data back to the state the app starts in, so a reviewer can
// run the demo twice. Manager only, on a registered device, on the office
// network, and written to the audit log like every other action.
router.post('/reset', requireOffice, requireDevice, requireSession, requireRole('manager'), (req, res) => {
  const before = {
    students: db.prepare('SELECT COUNT(*) AS n FROM students').get().n,
    interactions: db.prepare('SELECT COUNT(*) AS n FROM interactions').get().n,
  };
  seedDatabase({ reset: true, keepPeople: true });
  const after = {
    students: db.prepare('SELECT COUNT(*) AS n FROM students').get().n,
    interactions: db.prepare('SELECT COUNT(*) AS n FROM interactions').get().n,
  };
  audit({
    actor_id: req.user.id, actor_email: req.user.email, action: 'office_reset', entity: 'database',
    outcome: 'allowed', ip: clientIp(req), device_fingerprint: req.device.fingerprint, meta: { before, after },
  });
  res.json({ ok: true, before, after });
});

// ---------------------------------------------------------------- export control
router.post('/export', requireOffice, requireDevice, requireSession, (req, res) => {
  const scope = scopeClause(req.user);
  const count = db.prepare(`SELECT COUNT(*) AS n FROM students s WHERE ${scope.sql}`).get(...scope.params).n;
  const requested = String((req.body || {}).scope || 'students');
  if (req.user.role !== 'manager' || count > MAX_EXPORT_ROWS) {
    audit({
      actor_id: req.user.id, actor_email: req.user.email, action: 'bulk_export', entity: 'students',
      outcome: 'blocked', ip: clientIp(req), device_fingerprint: req.device.fingerprint,
      meta: { rows: count, requested, cap: MAX_EXPORT_ROWS, role: req.user.role },
    });
    const reason = req.user.role !== 'manager'
      ? 'Bulk export needs a manager.'
      : `${count} records is above the ${MAX_EXPORT_ROWS}-record cap for this office.`;
    return res.status(403).json({
      error: 'bulk_export_blocked',
      message: `Bulk export is blocked. ${reason} Open records one at a time instead.`,
      rows: count,
      cap: MAX_EXPORT_ROWS,
    });
  }
  const rows = db.prepare(
    `SELECT s.id, s.full_name, s.city, s.programme, s.stage, u.name AS owner
       FROM students s LEFT JOIN users u ON u.id = s.owner_id WHERE ${scope.sql}`
  ).all(...scope.params);
  logView(req, 'bulk_export', 'students', null, { rows: rows.length });
  const header = 'id,name,city,programme,stage,owner\n';
  const csv = rows.map((r) => [r.id, r.full_name, r.city, r.programme, r.stage, r.owner || '']
    .map((v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`).join(',')).join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="students.csv"');
  res.send(header + csv);
});

// ---------------------------------------------------------------- audit + metrics
router.get('/audit', requireOffice, requireDevice, requireSession, requireRole('manager', 'team_lead'), (req, res) => {
  const limit = Math.min(Number(req.query.limit || 100), 500);
  const rows = db.prepare(`SELECT * FROM audit_log ORDER BY id DESC LIMIT ${limit}`).all();
  logView(req, 'audit_view', 'audit_log', null, { count: rows.length });
  res.json({ entries: rows });
});

router.get('/metrics', requireOffice, requireDevice, requireSession, (req, res) => {
  const scope = scopeClause(req.user);
  const byStage = db.prepare(`SELECT s.stage, COUNT(*) AS n FROM students s WHERE ${scope.sql} GROUP BY s.stage`).all(...scope.params);
  const byChannel = db.prepare(
    `SELECT i.channel, COUNT(*) AS n FROM interactions i JOIN students s ON s.id = i.student_id WHERE ${scope.sql} GROUP BY i.channel ORDER BY n DESC`
  ).all(...scope.params);
  const blocked = db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE outcome = 'blocked'`).get().n;
  const reveals = db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'contact_reveal'`).get().n;
  const totalInteractions = db.prepare(
    `SELECT COUNT(*) AS n FROM interactions i JOIN students s ON s.id = i.student_id WHERE ${scope.sql}`
  ).get(...scope.params).n;
  logView(req, 'metrics_view', 'dashboard', null);
  res.json({ by_stage: byStage, by_channel: byChannel, blocked_actions: blocked, contact_reveals: reveals, interactions: totalInteractions });
});

module.exports = { router, MAX_EXPORT_ROWS };
