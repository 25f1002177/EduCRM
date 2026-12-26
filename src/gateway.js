'use strict';
const { db } = require('./db');
const { allocateStudent } = require('./allocate');

const CHANNELS = ['call', 'whatsapp', 'sms', 'email', 'webchat', 'video', 'walkin'];

function phoneKey(phone) {
  if (!phone) return null;
  const digits = String(phone).replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits || null;
}

function at(value) {
  if (!value) return new Date().toISOString();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

// One adapter per channel. Each turns a provider payload into the same shape,
// so everything downstream sees a single kind of event.
const adapters = {
  call(p) {
    const dir = p.direction === 'outbound' ? 'outbound' : 'inbound';
    const dur = Number(p.duration_s || 0);
    return {
      external_id: p.call_sid || p.id,
      occurred_at: at(p.started_at || p.timestamp),
      direction: dir,
      contact: { phone: dir === 'inbound' ? p.from : p.to, name: p.contact_name },
      summary: dir === 'inbound'
        ? `Inbound call, ${fmtDur(dur)}${p.agent_ext ? `, to ext ${p.agent_ext}` : ''}`
        : `Outbound call, ${fmtDur(dur)}${p.outcome ? `, ${p.outcome}` : ''}`,
      body: p.transcript_summary || p.notes || null,
      meta: { provider: p.provider || 'telephony', recording: p.recording_url || null, duration_s: dur },
    };
  },
  whatsapp(p) {
    return {
      external_id: p.wa_message_id || p.id,
      occurred_at: at(p.timestamp),
      direction: p.direction === 'outbound' ? 'outbound' : 'inbound',
      contact: { phone: p.from || p.wa_id, name: p.contact_name },
      summary: p.media_type ? `WhatsApp ${p.media_type}` : 'WhatsApp message',
      body: p.text || null,
      meta: { provider: 'whatsapp_business', template: p.template || null },
    };
  },
  sms(p) {
    return {
      external_id: p.sms_id || p.id,
      occurred_at: at(p.timestamp),
      direction: p.direction === 'outbound' ? 'outbound' : 'inbound',
      contact: { phone: p.from || p.to, name: p.contact_name },
      summary: 'SMS',
      body: p.text || null,
      meta: { provider: p.provider || 'sms_gateway', sender_id: p.sender_id || null },
    };
  },
  email(p) {
    return {
      external_id: p.message_id || p.id,
      occurred_at: at(p.timestamp || p.date),
      direction: p.direction === 'outbound' ? 'outbound' : 'inbound',
      contact: { email: p.direction === 'outbound' ? p.to : p.from, name: p.contact_name },
      summary: p.subject ? `Email: ${p.subject}` : 'Email',
      body: p.body_text || p.snippet || null,
      meta: { provider: p.provider || 'mailbox', thread_id: p.thread_id || null },
    };
  },
  webchat(p) {
    return {
      external_id: p.message_id || p.id,
      occurred_at: at(p.timestamp),
      direction: p.direction === 'outbound' ? 'outbound' : 'inbound',
      contact: { phone: p.phone, email: p.email, name: p.name },
      summary: p.page ? `Web chat on ${p.page}` : 'Web chat',
      body: p.text || null,
      meta: { provider: 'webchat', session_id: p.session_id || null, page: p.page || null },
    };
  },
  video(p) {
    return {
      external_id: p.meeting_id || p.id,
      occurred_at: at(p.started_at || p.timestamp),
      direction: 'outbound',
      contact: { phone: p.phone, email: p.email, name: p.contact_name },
      summary: `Video counselling session${p.duration_min ? `, ${p.duration_min} min` : ''}`,
      body: p.notes || null,
      meta: { provider: p.provider || 'video', meeting_id: p.meeting_id || null, attended: p.attended !== false },
    };
  },
  walkin(p) {
    return {
      external_id: p.visit_id || p.id,
      occurred_at: at(p.timestamp),
      direction: 'inbound',
      contact: { phone: p.phone, email: p.email, name: p.name },
      summary: `Walk-in at ${p.campus || 'office'}${p.purpose ? `, ${p.purpose}` : ''}`,
      body: p.notes || null,
      meta: { provider: 'front_desk', host: p.host || null, campus: p.campus || null },
    };
  },
};

function fmtDur(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function findStudent(contact) {
  const key = phoneKey(contact.phone);
  if (key) {
    const byPhone = db.prepare(`SELECT * FROM students WHERE replace(replace(phone,' ',''),'-','') LIKE ?`).get(`%${key}`);
    if (byPhone) return byPhone;
  }
  if (contact.email) {
    const byEmail = db.prepare(`SELECT * FROM students WHERE lower(email) = lower(?)`).get(contact.email);
    if (byEmail) return byEmail;
  }
  return null;
}

function maskedHandle(contact) {
  if (contact.phone) {
    const digits = String(contact.phone).replace(/\D/g, '');
    const tail = digits.slice(-3);
    const head = digits.slice(-10, -7);
    return `+${digits.slice(0, digits.length - 10)}${head}\u2022\u2022\u2022\u2022${tail}`.replace('+', '+');
  }
  if (contact.email) {
    const [user, domain] = String(contact.email).split('@');
    return `${user.slice(0, 2)}\u2022\u2022\u2022@${domain || ''}`;
  }
  return 'channel contact';
}

function createLead(normalised) {
  const info = db.prepare(
    `INSERT INTO students (full_name, phone, email, source_channel, stage) VALUES (?, ?, ?, ?, 'new')`
  ).run(
    normalised.contact.name || `Lead ${maskedHandle(normalised.contact)}`,
    normalised.contact.phone || null,
    normalised.contact.email || null,
    normalised.channel,
  );
  const id = info.lastInsertRowid;
  const owner = allocateStudent(id, 'first_contact_round_robin');
  return { student: db.prepare('SELECT * FROM students WHERE id = ?').get(id), owner };
}

function ingest(channel, payload, opts = {}) {
  if (!CHANNELS.includes(channel)) {
    return { ok: false, status: 400, error: 'unknown_channel', channels: CHANNELS };
  }
  const normalised = adapters[channel](payload || {});

  const existingEvent = normalised.external_id
    ? db.prepare(`SELECT * FROM channel_events WHERE channel = ? AND external_id = ?`).get(channel, normalised.external_id)
    : null;

  if (existingEvent) {
    const prior = db.prepare(`SELECT * FROM interactions WHERE event_id = ?`).get(existingEvent.id);
    return { ok: true, status: 200, duplicate: true, student_id: prior ? prior.student_id : null };
  }

  const eventInfo = db.prepare(
    `INSERT INTO channel_events (channel, external_id, signature_ok, payload, status) VALUES (?, ?, ?, ?, 'accepted')`
  ).run(
    channel,
    normalised.external_id || null,
    opts.signature_ok ? 1 : 0,
    JSON.stringify(payload || {}),
  );

  let student = findStudent(normalised.contact);
  let owner = null;
  if (!student) {
    const created = createLead(normalised);
    student = created.student;
    owner = created.owner;
  }

  const interactionInfo = db.prepare(
    `INSERT INTO interactions (student_id, channel, direction, occurred_at, summary, body, external_id, user_id, event_id, meta)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    student.id, channel, normalised.direction, normalised.occurred_at,
    normalised.summary, normalised.body, normalised.external_id || null,
    opts.user_id || null, eventInfo.lastInsertRowid, JSON.stringify(normalised.meta || {}),
  );

  // An inbound reply from a new lead moves them off "new" automatically.
  if (normalised.direction === 'inbound' && student.stage === 'new') {
    db.prepare(`UPDATE students SET stage = 'contacted', updated_at = datetime('now') WHERE id = ?`).run(student.id);
  } else {
    db.prepare(`UPDATE students SET updated_at = datetime('now') WHERE id = ?`).run(student.id);
  }

  return {
    ok: true,
    status: 201,
    student_id: student.id,
    interaction_id: interactionInfo.lastInsertRowid,
    channel,
    allocated_to: owner ? owner.name : null,
    created_lead: Boolean(owner),
  };
}

module.exports = { CHANNELS, adapters, ingest, phoneKey, findStudent };
