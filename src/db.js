'use strict';
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'educrm.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('counsellor','team_lead','manager')),
  team_id INTEGER REFERENCES teams(id),
  phone TEXT,
  capacity INTEGER NOT NULL DEFAULT 40,
  active INTEGER NOT NULL DEFAULT 1,
  last_assigned_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  fingerprint TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  registered_by INTEGER REFERENCES users(id),
  registered_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT
);

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  city TEXT,
  programme TEXT,
  stage TEXT NOT NULL DEFAULT 'new'
    CHECK (stage IN ('new','contacted','counselled','application','offer','enrolled','lost')),
  owner_id INTEGER REFERENCES users(id),
  team_id INTEGER REFERENCES teams(id),
  source_channel TEXT,
  consent INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_students_owner ON students(owner_id);
CREATE INDEX IF NOT EXISTS idx_students_stage ON students(stage);
CREATE UNIQUE INDEX IF NOT EXISTS idx_students_phone ON students(phone) WHERE phone IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_students_email ON students(email) WHERE email IS NOT NULL;

-- raw inbound events exactly as a provider delivered them
CREATE TABLE IF NOT EXISTS channel_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL,
  external_id TEXT,
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  signature_ok INTEGER NOT NULL DEFAULT 0,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'accepted',
  error TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_channel_events_ext ON channel_events(channel, external_id) WHERE external_id IS NOT NULL;

-- one normalised timeline row per contact event, whatever the channel
CREATE TABLE IF NOT EXISTS interactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  channel TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  occurred_at TEXT NOT NULL,
  summary TEXT NOT NULL,
  body TEXT,
  external_id TEXT,
  user_id INTEGER REFERENCES users(id),
  event_id INTEGER REFERENCES channel_events(id),
  meta TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_interactions_student ON interactions(student_id, occurred_at);

CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  user_id INTEGER REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS allocation_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  student_id INTEGER NOT NULL,
  user_id INTEGER,
  policy TEXT NOT NULL,
  reason TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  actor_id INTEGER,
  actor_email TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  outcome TEXT NOT NULL DEFAULT 'allowed',
  ip TEXT,
  device_fingerprint TEXT,
  meta TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts);

-- programme catalogue, per-student shortlist, and the application tracker
CREATE TABLE IF NOT EXISTS programmes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  level TEXT NOT NULL,
  school TEXT,
  duration_months INTEGER,
  fee_total INTEGER,
  min_12th_pct INTEGER,
  min_ug_pct INTEGER,
  min_work_exp_months INTEGER,
  entrance_exam TEXT,
  intakes TEXT,
  seats INTEGER
);

CREATE TABLE IF NOT EXISTS shortlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  programme_id INTEGER NOT NULL REFERENCES programmes(id),
  added_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (student_id, programme_id)
);

CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  programme_id INTEGER NOT NULL REFERENCES programmes(id),
  status TEXT NOT NULL DEFAULT 'documents_pending'
    CHECK (status IN ('documents_pending','submitted','interview','offer','admitted','withdrawn')),
  next_step TEXT,
  next_step_due TEXT,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (student_id, programme_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
`;

function migrate() {
  db.exec(SCHEMA);
  // Columns added after the first release, so a database created earlier keeps working.
  const cols = db.prepare('PRAGMA table_info(students)').all().map((c) => c.name);
  const sessionCols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
  if (!sessionCols.includes('device_id')) db.exec('ALTER TABLE sessions ADD COLUMN device_id INTEGER');
  const added = [['marks_12th', 'INTEGER'], ['marks_ug', 'INTEGER'], ['work_exp_months', 'INTEGER']];
  for (const [name, type] of added) {
    if (!cols.includes(name)) db.exec(`ALTER TABLE students ADD COLUMN ${name} ${type}`);
  }
}

function audit(entry) {
  db.prepare(`INSERT INTO audit_log (actor_id, actor_email, action, entity, entity_id, outcome, ip, device_fingerprint, meta)
              VALUES (@actor_id, @actor_email, @action, @entity, @entity_id, @outcome, @ip, @device_fingerprint, @meta)`)
    .run({
      actor_id: entry.actor_id || null,
      actor_email: entry.actor_email || null,
      action: entry.action,
      entity: entry.entity || null,
      entity_id: entry.entity_id != null ? String(entry.entity_id) : null,
      outcome: entry.outcome || 'allowed',
      ip: entry.ip || null,
      device_fingerprint: entry.device_fingerprint || null,
      meta: entry.meta ? JSON.stringify(entry.meta) : null,
    });
}

module.exports = { db, migrate, audit, DB_PATH };
