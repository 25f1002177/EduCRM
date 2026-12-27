'use strict';
// Synthetic data only. No real student, counsellor or institute records are used.
const { db, migrate } = require('./db');
const { hashPassword } = require('./util');
const { CATALOGUE, seedProgrammes, eligibility } = require('./programmes');

let seed = 20261228;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
function pick(arr) { return arr[Math.floor(rnd() * arr.length)]; }
function int(min, max) { return min + Math.floor(rnd() * (max - min + 1)); }

const PASSWORD = 'admissions-nova-2026';
// The seed every reset starts from. Exposed so the running app can say which
// data set it is serving.
const SEED_PIN = 20261228;

const FIRST = ['Aarav','Isha','Rohan','Meera','Kabir','Ananya','Vikram','Sanya','Dev','Nisha','Arjun','Tara','Nikhil','Riya','Aditya','Kavya','Manav','Pooja','Siddharth','Neha','Yash','Shreya','Omkar','Lakshmi','Farhan','Zoya','Karthik','Anjali','Varun','Bhavna','Rohit','Sneha','Aman','Divya','Harish','Preeti','Naveen','Ira','Sahil','Trisha','Mohit','Aparna','Rahul','Nandini','Vivek','Sakshi','Ajay','Ritika','Suresh','Maya','Tanmay','Gauri','Akhil','Pallavi','Sanjay','Kritika','Deepak','Aishwarya','Girish','Rhea'];
const LAST = ['Sharma','Iyer','Patel','Nair','Reddy','Ghosh','Mehta','Kulkarni','Singh','Bose','Menon','Chawla','Rao','Joshi','Dutta','Pillai','Verma','Shetty','Khan','Banerjee','Kapoor','Mishra','Desai','Sethi','Bhatt','Chopra'];
const CITIES = ['Bengaluru','Mumbai','Delhi','Hyderabad','Chennai','Kolkata','Pune','Ahmedabad','Kochi','Jaipur','Lucknow','Indore'];
const PROGRAMMES = CATALOGUE.map((p) => p.name);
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
  // Every reset starts from the same random state, so the office data a
  // reviewer sees is identical every time and a number said out loud stays true.
  seed = SEED_PIN;
  migrate();
  const reset = opts.reset || process.argv.includes('--reset');
  // keepPeople: re-seed the office data but leave the people, devices and
  // sessions alone, so a signed-in manager can reset the demo without being
  // thrown back to the enrolment screen.
  const keepPeople = Boolean(opts.keepPeople);
  if (reset) {
    const tables = keepPeople
      ? ['applications', 'shortlists', 'interactions', 'channel_events', 'notes', 'allocation_log', 'students']
      : ['applications', 'shortlists', 'interactions', 'channel_events', 'notes', 'allocation_log', 'audit_log', 'sessions', 'students', 'devices', 'users', 'teams'];
    for (const t of tables) db.prepare(`DELETE FROM ${t}`).run();
    if (keepPeople) {
      // Revoked machines are history, not office state: the audit log keeps the
      // revocation, so a reset clears the rows and leaves only devices in use.
      db.prepare("DELETE FROM devices WHERE status = 'revoked'").run();
      db.prepare(`DELETE FROM sqlite_sequence WHERE name IN ('students','interactions','notes','channel_events','allocation_log','shortlists','applications')`).run();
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

  seedProgrammes(db);
  const programmeRows = db.prepare('SELECT * FROM programmes').all();
  const programmeByCode = Object.fromEntries(programmeRows.map((p) => [p.code, p]));
  const codeByName = Object.fromEntries(programmeRows.map((p) => [p.name, p.code]));

  const insertStudent = db.prepare(
    `INSERT INTO students (full_name, phone, email, city, programme, stage, owner_id, team_id, source_channel, created_at, updated_at, marks_12th, marks_ug, work_exp_months)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
    const interest = pick(PROGRAMMES);
    const marks12 = int(48, 94);
    const postgraduate = /^(MBA|MA |PG )/.test(interest);
    const marksUg = postgraduate ? int(45, 86) : (rnd() < 0.5 ? int(45, 86) : null);
    const workExp = interest === 'MBA Business Analytics' ? int(6, 60) : (rnd() < 0.2 ? int(6, 48) : 0);
    const info = insertStudent.run(
      name, phone, email, pick(CITIES), interest, stage, owner, teamId, source, created,
      isoDaysAgo(int(0, 2), int(10, 19)), marks12, marksUg, workExp,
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
    // Shortlist and application tracker, in step with the stage the student is at.
    const primary = programmeByCode[codeByName[interest]] || programmeRows[0];
    const marks = { marks_12th: marks12, marks_ug: marksUg, work_exp_months: workExp };
    const openToThem = programmeRows.filter((p) => p.id !== primary.id && eligibility(marks, p).eligible);
    const second = openToThem.length ? openToThem[int(0, openToThem.length - 1)] : programmeRows.filter((p) => p.id !== primary.id)[0];
    const shortlisted = stage === 'application' || stage === 'offer' || stage === 'enrolled' ? [primary, second]
      : stage === 'counselled' ? [primary]
      : rnd() < 0.25 ? [primary] : [];
    for (const prog of shortlisted) {
      db.prepare('INSERT OR IGNORE INTO shortlists (student_id, programme_id, added_by, created_at) VALUES (?, ?, ?, ?)')
        .run(studentId, prog.id, owner, isoDaysAgo(int(2, 18), int(10, 17)));
    }
    const appStatus = { application: rnd() < 0.5 ? 'documents_pending' : 'submitted', offer: 'offer', enrolled: 'admitted' }[stage];
    if (appStatus) {
      const next = {
        documents_pending: ['Marksheet and ID pending from the student', 3],
        submitted: ['Application under review by the admissions office', 5],
        offer: ['Offer letter sent, waiting for the fee decision', 2],
        admitted: ['Fee receipt received, onboarding call booked', 7],
      }[appStatus];
      db.prepare(`INSERT OR IGNORE INTO applications (student_id, programme_id, status, next_step, next_step_due, updated_by, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(studentId, primary.id, appStatus, next[0], isoDaysAgo(-next[1], 17).slice(0, 10), owner, isoDaysAgo(int(0, 6), int(10, 18)));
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

module.exports = { seedDatabase, PASSWORD, SEED_PIN };

if (require.main === module) {
  seedDatabase();
}
