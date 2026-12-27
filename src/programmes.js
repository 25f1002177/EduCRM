'use strict';
// The programme catalogue and the eligibility rules that sit behind the
// shortlist, the application tracker and the eligibility view.
//
// Eligibility is computed from what the student record holds: 12th marks, UG
// marks and months of work experience. A criterion that is not on file is not
// treated as met, it is shown as missing, so a counsellor never tells a student
// they qualify on a document nobody has seen.

const CATALOGUE = [
  {
    code: 'BBA-DB', name: 'BBA Digital Business', level: 'Undergraduate', school: 'School of Business',
    duration_months: 36, fee_total: 645000, min_12th_pct: 60, min_ug_pct: null, min_work_exp_months: null,
    entrance_exam: 'TAWG Aptitude Test', intakes: 'January, July', seats: 120,
  },
  {
    code: 'MBA-BA', name: 'MBA Business Analytics', level: 'Postgraduate', school: 'School of Business',
    duration_months: 24, fee_total: 980000, min_12th_pct: null, min_ug_pct: 50, min_work_exp_months: 24,
    entrance_exam: 'CAT / MAT / TAWG Test', intakes: 'July', seats: 60,
  },
  {
    code: 'BCOM-FT', name: 'BCom (Hons) Fintech', level: 'Undergraduate', school: 'School of Finance',
    duration_months: 36, fee_total: 420000, min_12th_pct: 55, min_ug_pct: null, min_work_exp_months: null,
    entrance_exam: 'TAWG Aptitude Test', intakes: 'July', seats: 90,
  },
  {
    code: 'BSC-DS', name: 'BSc Data Science', level: 'Undergraduate', school: 'School of Computing',
    duration_months: 36, fee_total: 510000, min_12th_pct: 65, min_ug_pct: null, min_work_exp_months: null,
    entrance_exam: 'TAWG Aptitude Test with maths paper', intakes: 'July', seats: 60,
  },
  {
    code: 'MA-PSY', name: 'MA Applied Psychology', level: 'Postgraduate', school: 'School of Liberal Arts',
    duration_months: 24, fee_total: 360000, min_12th_pct: null, min_ug_pct: 55, min_work_exp_months: null,
    entrance_exam: 'TAWG interview', intakes: 'January, July', seats: 40,
  },
  {
    code: 'PGDM-MKT', name: 'PG Diploma Digital Marketing', level: 'Postgraduate diploma', school: 'School of Business',
    duration_months: 12, fee_total: 240000, min_12th_pct: null, min_ug_pct: 45, min_work_exp_months: null,
    entrance_exam: 'None, portfolio reviewed', intakes: 'January, April, July, October', seats: 80,
  },
];

function pct(v) { return v == null ? null : Number(v); }

function eligibility(student, programme) {
  const checks = [];
  const add = (key, label, need, has, ok, note) => checks.push({ key, label, need, has, ok, note: note || null });

  if (programme.min_12th_pct != null) {
    const has = pct(student.marks_12th);
    add('marks_12th', 'Class 12 marks', `${programme.min_12th_pct}%`, has == null ? null : `${has}%`,
      has != null && has >= programme.min_12th_pct, has == null ? 'not on the student record yet' : null);
  }
  if (programme.min_ug_pct != null) {
    const has = pct(student.marks_ug);
    add('marks_ug', 'Undergraduate marks', `${programme.min_ug_pct}%`, has == null ? null : `${has}%`,
      has != null && has >= programme.min_ug_pct, has == null ? 'not on the student record yet' : null);
  }
  if (programme.min_work_exp_months != null) {
    const has = student.work_exp_months == null ? 0 : Number(student.work_exp_months);
    add('work_exp', 'Work experience', `${Math.round(programme.min_work_exp_months / 12 * 10) / 10} years`,
      has >= 12 ? `${Math.round(has / 12 * 10) / 10} years` : `${has} months`, has >= programme.min_work_exp_months);
  }
  const missing = checks.filter((c) => !c.ok).map((c) => (c.has == null ? c.label + ' not on file' : c.label));
  return {
    eligible: checks.every((c) => c.ok),
    checks,
    missing,
    entrance_exam: programme.entrance_exam,
    intakes: programme.intakes,
  };
}

function seedProgrammes(db) {
  const insert = db.prepare(`INSERT OR IGNORE INTO programmes
    (code, name, level, school, duration_months, fee_total, min_12th_pct, min_ug_pct, min_work_exp_months, entrance_exam, intakes, seats)
    VALUES (@code, @name, @level, @school, @duration_months, @fee_total, @min_12th_pct, @min_ug_pct, @min_work_exp_months, @entrance_exam, @intakes, @seats)`);
  const tx = db.transaction((rows) => rows.forEach((p) => insert.run(p)));
  tx(CATALOGUE);
  return db.prepare('SELECT COUNT(*) AS n FROM programmes').get().n;
}

module.exports = { CATALOGUE, eligibility, seedProgrammes };
