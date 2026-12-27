'use strict';
// Synthetic data only. No real student, counsellor or institute records are used.
const { db, migrate } = require('./db');
const { hashPassword } = require('./util');

let seed = 20261228;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
function pick(arr) { return arr[Math.floor(rnd() * arr.length)]; }
function int(min, max) { return min + Math.floor(rnd() * (max - min + 1)); }

const PASSWORD = 'admissions-nova-2026';

const FIRST = ['Aarav','Isha','Rohan','Meera','Kabir','Ananya','Vikram','Sanya','Dev','Nisha','Arjun','Tara','Nikhil','Riya','Aditya','Kavya','Manav','Pooja','Siddharth','Neha','Yash','Shreya','Omkar','Lakshmi','Farhan','Zoya','Karthik','Anjali','Varun','Bhavna','Rohit','Sneha','Aman','Divya','Harish','Preeti','Naveen','Ira','Sahil','Trisha','Mohit','Aparna','Rahul','Nandini','Vivek','Sakshi','Ajay','Ritika','Suresh','Maya','Tanmay','Gauri','Akhil','Pallavi','Sanjay','Kritika','Deepak','Aishwarya','Girish','Rhea'];
const LAST = ['Sharma','Iyer','Patel','Nair','Reddy','Ghosh','Mehta','Kulkarni','Singh','Bose','Menon','Chawla','Rao','Joshi','Dutta','Pillai','Verma','Shetty','Khan','Banerjee','Kapoor','Mishra','Desai','Sethi','Bhatt','Chopra'];
const CITIES = ['Bengaluru','Mumbai','Delhi','Hyderabad','Chennai','Kolkata','Pune','Ahmedabad','Kochi','Jaipur','Lucknow','Indore'];
const PROGRAMMES = ['BBA Digital Business','MBA','B.Tech CSE','B.Com Hons','BSc Data Science','MBA Analytics'];
const STAGE_MIX = [
  ['new', 9], ['contacted', 12], ['counselled', 14], ['application', 10],
  ['offer', 6], ['enrolled', 5], ['lost', 4],
];

function pickStage() {
  const total = STAGE_MIX.reduce((a, [, n]) => a + n, 0);
  let r = rnd() * total;
  for (const [stage, n] of STAGE_MIX) { if ((r -= n) <= 0) return stage; }
  return 'new';
}

function isoDaysAgo(days, hour) {
  const d = new Date(Date.now() - days * 86400000);
  d.setHours(hour, int(0, 59), 0, 0);
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

function seedDatabase(opts = {}) {
  migrate();
  const reset = opts.reset || process.argv.includes('--reset');
  // keepPeople: re-seed the office data but leave the people, devices and
  // sessions alone, so a signed-in manager can reset the demo without being
  // thrown back to the enrolment screen.
  const keepPeople = Boolean(opts.keepPeople);
  if (reset) {
    const tables = keepPeople
      ? ['interactions', 'channel_events', 'notes', 'allocation_log', 'students']
      : ['interactions', 'channel_events', 'notes', 'allocation_log', 'audit_log', 'sessions', 'students', 'devices', 'users', 'teams'];
    for (const t of tables) db.prepare(`DELETE FROM ${t}`).run();
    if (keepPeople) {
      db.prepare(`DELETE FROM sqlite_sequence WHERE name IN ('students','interactions','notes','channel_events','allocation_log')`).run();
    } else {
      db.prepare(`DELETE FROM sqlite_sequence`).run();
    }
  }
  if (db.prepare('SELECT COUNT(*) AS n FROM students').get().n > 0 && !reset) {
    console.log('Seed skipped: database already has students.');
    return false;
  }

  const hash = hashPassword(PASSWORD);
  const team = (name) => {
    if (keepPeople) {
      const row = db.prepare('SELECT id FROM teams WHERE name = ?').get(name);
      if (row) return row.id;
    }
    return db.prepare(`INSERT INTO teams (name) VALUES (?)`).run(name).lastInsertRowid;
  };
  const north = team('North');
  const south = team('South');

  const addUser = (name, email, role, teamId, capacity) => {
    if (keepPeople) {
      const row = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (row) return row.id;
    }
    return db.prepare(
      `INSERT INTO users (name, email, password_hash, role, team_id, capacity) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(name, email, hash, role, teamId, capacity).lastInsertRowid;
  };

  addUser('Meera Raghavan', 'manager@nova.example', 'manager', null, 999);
  addUser('Arjun Sethi', 'arjun.sethi@nova.example', 'team_lead', north, 60);
  addUser('Fatima Sheikh', 'fatima.sheikh@nova.example', 'team_lead', south, 60);
  const counsellors = [
    addUser('Rahul Verma', 'rahul.verma@nova.example', 'counsellor', north, 40),
    addUser('Sneha Iyer', 'sneha.iyer@nova.example', 'counsellor', north, 40),
    addUser('Karan Bose', 'karan.bose@nova.example', 'counsellor', north, 40),
    addUser('Divya Nair', 'divya.nair@nova.example', 'counsellor', south, 40),
    addUser('Imran Qureshi', 'imran.qureshi@nova.example', 'counsellor', south, 40),
    addUser('Priya Menon', 'priya.menon@nova.example', 'counsellor', south, 40),
  ];

  const insertStudent = db.prepare(
    `INSERT INTO students (full_name, phone, email, city, programme, stage, owner_id, team_id, source_channel, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertInteraction = db.prepare(
    `INSERT INTO interactions (student_id, channel, direction, occurred_at, summary, body, meta)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const insertNote = db.prepare(`INSERT INTO notes (student_id, user_id, body, created_at) VALUES (?, ?, ?, ?)`);

  const CHANNEL_LINES = {
    call: ['Inbound call, 4m 12s', 'Outbound call, 6m 03s, connected', 'Missed call, called back in 8 min'],
    whatsapp: ['WhatsApp message', 'WhatsApp document shared', 'WhatsApp voice note'],
    sms: ['SMS reminder', 'SMS confirmation'],
    email: ['Email: Fee structure and scholarship options', 'Email: Application checklist', 'Email: Campus visit details'],
    webchat: ['Web chat on /admissions/bba', 'Web chat on /admissions/mba'],
    video: ['Video counselling session, 22 min', 'Video counselling session, 15 min'],
    walkin: ['Walk-in at Bengaluru office, programme enquiry', 'Walk-in at Mumbai office, document submission'],
  };
  const CHANNELS = Object.keys(CHANNEL_LINES);

  for (let i = 0; i < 60; i += 1) {
    const name = `${FIRST[i % FIRST.length]} ${pick(LAST)}`;
    const phone = `+9198${String(10000000 + int(0, 8999999)).slice(0, 8)}`;
    const email = `${name.toLowerCase().replace(/[^a-z]+/g, '.')}${int(10, 99)}@example.com`;
    const stage = pickStage();
    const teamId = rnd() < 0.5 ? north : south;
    const teamCounsellors = counsellors.filter((_, idx) => (teamId === north ? idx < 3 : idx >= 3));
    const owner = stage === 'new' && rnd() < 0.35 ? null : pick(teamCounsellors);
    const created = isoDaysAgo(int(1, 30), int(9, 18));
    const source = pick(CHANNELS);
    const info = insertStudent.run(
      name, phone, email, pick(CITIES), pick(PROGRAMMES), stage, owner, teamId, source, created,
      isoDaysAgo(int(0, 2), int(10, 19)),
    );
    const studentId = info.lastInsertRowid;
    const events = int(3, 9);
    for (let e = 0; e < events; e += 1) {
      const channel = pick(CHANNELS);
      insertInteraction.run(
        studentId, channel, rnd() < 0.6 ? 'inbound' : 'outbound',
        isoDaysAgo(int(0, 28), int(9, 20)),
        pick(CHANNEL_LINES[channel]),
        channel === 'webchat' ? 'Asked about eligibility and the next intake date.' : null,
        JSON.stringify({ provider: 'seed', simulated: true }),
      );
    }
    if (owner && rnd() < 0.5) {
      insertNote.run(studentId, owner, pick([
        'Wants the scholarship breakdown before deciding.',
        'Parent joining the next call.',
        'Needs hostel details, will confirm by Friday.',
        'Comparing with two other colleges, fee is the deciding factor.',
      ]), isoDaysAgo(int(0, 10), int(11, 18)));
    }
  }

  db.prepare(`INSERT INTO audit_log (action, entity, outcome, meta) VALUES ('seed', 'database', 'allowed', ?)`)
    .run(JSON.stringify({ students: 60, synthetic: true }));

  console.log(`Seeded: ${db.prepare('SELECT COUNT(*) AS n FROM students').get().n} students, ` +
    `${db.prepare('SELECT COUNT(*) AS n FROM interactions').get().n} interactions, ` +
    `${db.prepare('SELECT COUNT(*) AS n FROM users').get().n} users.`);
  console.log(`Sign-in password for every seeded account: ${PASSWORD}`);
  return true;
}

module.exports = { seedDatabase, PASSWORD };

if (require.main === module) {
  seedDatabase();
}
