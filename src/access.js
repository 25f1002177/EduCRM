'use strict';
const fs = require('fs');
const path = require('path');
const { db, audit } = require('./db');
const { inCidr, hmac, safeEqual, token } = require('./util');

const OFFICE_CIDRS = (process.env.OFFICE_CIDRS ||
  '127.0.0.1/32,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16').split(',').map((s) => s.trim()).filter(Boolean);

const DEVICE_ENROLL_CODE = process.env.DEVICE_ENROLL_CODE || 'NOVA-OFFICE-2026';

function deviceSecret() {
  if (process.env.DEVICE_SECRET) return process.env.DEVICE_SECRET;
  const dir = path.join(__dirname, '..', 'data');
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, 'device-secret');
  if (!fs.existsSync(p)) fs.writeFileSync(p, token(32), { mode: 0o600 });
  return fs.readFileSync(p, 'utf8').trim();
}
const DEVICE_SECRET = deviceSecret();

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function clientIp(req) {
  const raw = (req.socket && req.socket.remoteAddress) || '';
  return raw.replace('::ffff:', '');
}

// Public demo deployments set DEMO_OPEN_NETWORK=1 so a reviewer anywhere can open the app.
// The control itself is unchanged and its blocked state is shown at /blocked.
const DEMO_OPEN_NETWORK = process.env.DEMO_OPEN_NETWORK === '1';

function isOfficeIp(ip) {
  if (DEMO_OPEN_NETWORK) return true;
  // IPv6 loopback is the same machine as 127.0.0.1.
  const normalised = ip === '::1' ? '127.0.0.1' : ip;
  return OFFICE_CIDRS.some((cidr) => inCidr(normalised, cidr));
}

function signDevice(deviceId) {
  return hmac(DEVICE_SECRET, String(deviceId));
}

function setDeviceCookie(res, deviceId) {
  const value = `${deviceId}.${signDevice(deviceId)}`;
  res.setHeader('Set-Cookie', `educrm_device=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`);
}

function currentDevice(req) {
  const raw = parseCookies(req).educrm_device;
  if (!raw) return null;
  const [id, sig] = raw.split('.');
  if (!id || !sig) return null;
  if (!safeEqual(sig, signDevice(id))) return null;
  const device = db.prepare(`SELECT * FROM devices WHERE id = ? AND status = 'active'`).get(Number(id));
  if (!device) return null;
  db.prepare(`UPDATE devices SET last_seen_at = datetime('now') WHERE id = ?`).run(device.id);
  return device;
}

// Gate 1: the request must come from the office network.
function requireOffice(req, res, next) {
  const ip = clientIp(req);
  if (isOfficeIp(ip)) return next();
  audit({
    actor_id: req.user ? req.user.id : null,
    actor_email: req.user ? req.user.email : null,
    action: 'office_network_check',
    entity: 'request',
    entity_id: req.originalUrl,
    outcome: 'blocked',
    ip,
    meta: { reason: 'outside_office_network' },
  });
  return res.status(403).json({
    error: 'off_network',
    message: 'Student data opens only on the office network. Connect to the office network and reload.',
  });
}

// Gate 2: the request must come from a registered office device.
function requireDevice(req, res, next) {
  const device = currentDevice(req);
  if (device) {
    req.device = device;
    return next();
  }
  const ip = clientIp(req);
  audit({
    actor_id: req.user ? req.user.id : null,
    actor_email: req.user ? req.user.email : null,
    action: 'device_check',
    entity: 'request',
    entity_id: req.originalUrl,
    outcome: 'blocked',
    ip,
    meta: { reason: 'unregistered_device' },
  });
  return res.status(403).json({
    error: 'unregistered_device',
    message: 'This device is not registered for student data. Register it on the office network to continue.',
    enroll: true,
  });
}

function requireSession(req, res, next) {
  const sid = parseCookies(req).educrm_session;
  if (!sid) return res.status(401).json({ error: 'not_signed_in' });
  const row = db.prepare(
    `SELECT s.id AS session_id, s.device_id, s.expires_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
  ).get(sid);
  if (!row) return res.status(401).json({ error: 'not_signed_in' });
  // A session belongs to the device that created it. Presenting it from another
  // machine, or after that machine is revoked, does not authenticate.
  if (req.device && row.device_id !== req.device.id) {
    audit({
      actor_id: row.id, actor_email: row.email, action: 'session_device_mismatch', entity: 'session',
      entity_id: row.session_id, outcome: 'blocked', ip: clientIp(req),
      device_fingerprint: req.device.fingerprint, meta: { session_device: row.device_id, request_device: req.device.id },
    });
    return res.status(401).json({ error: 'session_device_mismatch', message: 'This session was created on another device.' });
  }
  if (new Date(row.expires_at + 'Z').getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
    return res.status(401).json({ error: 'session_expired' });
  }
  req.sessionId = row.session_id;
  req.user = {
    id: row.id, name: row.name, email: row.email, role: row.role, team_id: row.team_id, capacity: row.capacity,
  };
  return next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'not_signed_in' });
    if (!roles.includes(req.user.role)) {
      audit({
        actor_id: req.user.id, actor_email: req.user.email, action: 'role_check',
        entity: 'request', entity_id: req.originalUrl, outcome: 'blocked',
        ip: clientIp(req), device_fingerprint: req.device ? req.device.fingerprint : null,
        meta: { required: roles, actual: req.user.role },
      });
      return res.status(403).json({ error: 'forbidden_role', message: 'Your role cannot open this view.' });
    }
    return next();
  };
}

// Every read of student data lands here.
function logView(req, action, entity, entityId, extra) {
  audit({
    actor_id: req.user ? req.user.id : null,
    actor_email: req.user ? req.user.email : null,
    action,
    entity,
    entity_id: entityId,
    outcome: 'allowed',
    ip: clientIp(req),
    device_fingerprint: req.device ? req.device.fingerprint : null,
    meta: extra,
  });
}

module.exports = {
  OFFICE_CIDRS, DEVICE_ENROLL_CODE, DEMO_OPEN_NETWORK, parseCookies, clientIp, isOfficeIp,
  setDeviceCookie, currentDevice, requireOffice, requireDevice, requireSession, requireRole, logView,
};
