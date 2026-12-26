'use strict';
const { db } = require('./db');

const OPEN_STAGES = ['new', 'contacted'];

function openLeadCount(userId) {
  const rows = db.prepare(
    `SELECT COUNT(*) AS n FROM students WHERE owner_id = ? AND stage IN ('new','contacted','counselled')`
  ).get(userId);
  return rows.n;
}

// Rule: keep every lead with a counsellor who still has room. Team first, then load, then least recently assigned.
function allocateStudent(studentId, policy = 'round_robin_team_capacity') {
  const student = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId);
  if (!student) return null;

  const candidates = db.prepare(
    `SELECT * FROM users WHERE role = 'counsellor' AND active = 1
       AND (team_id = ? OR ? IS NULL)`
  ).all(student.team_id, student.team_id);

  const pool = candidates.length ? candidates : db.prepare(
    `SELECT * FROM users WHERE role = 'counsellor' AND active = 1`
  ).all();

  const scored = pool
    .map((u) => ({ user: u, load: openLeadCount(u.id) }))
    .filter((c) => c.load < c.user.capacity)
    .sort((a, b) => (a.load - b.load) || String(a.user.last_assigned_at || '').localeCompare(String(b.user.last_assigned_at || '')));

  const chosen = scored[0];
  if (!chosen) {
    db.prepare(`INSERT INTO allocation_log (student_id, user_id, policy, reason) VALUES (?, NULL, ?, ?)`)
      .run(studentId, policy, 'no_counsellor_below_capacity');
    return null;
  }

  const teamId = chosen.user.team_id || student.team_id;
  db.prepare(`UPDATE students SET owner_id = ?, team_id = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(chosen.user.id, teamId, studentId);
  db.prepare(`UPDATE users SET last_assigned_at = datetime('now') WHERE id = ?`).run(chosen.user.id);
  db.prepare(`INSERT INTO allocation_log (student_id, user_id, policy, reason) VALUES (?, ?, ?, ?)`)
    .run(studentId, chosen.user.id, policy, `load_${chosen.load}_of_${chosen.user.capacity}`);
  return chosen.user;
}

module.exports = { allocateStudent, openLeadCount, OPEN_STAGES };
