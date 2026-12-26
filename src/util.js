'use strict';
const crypto = require('crypto');

function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(password, s, 64).toString('hex');
  return `scrypt$${s}$${h}`;
}

function verifyPassword(password, stored) {
  const [scheme, salt, expected] = String(stored).split('$');
  if (scheme !== 'scrypt' || !salt || !expected) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const want = Buffer.from(expected, 'hex');
  return actual.length === want.length && crypto.timingSafeEqual(actual, want);
}

function hmac(secret, payload) {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

function token(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

// Contact masking: the number never leaves the office in clear form.
function maskPhone(phone) {
  if (!phone) return null;
  const digits = String(phone).replace(/[^\d+]/g, '');
  if (digits.length <= 4) return '•'.repeat(digits.length);
  const head = digits.slice(0, 4);
  const tail = digits.slice(-3);
  return `${head}${'•'.repeat(Math.max(3, digits.length - 7))}${tail}`;
}

function maskEmail(email) {
  if (!email) return null;
  const [user, domain] = String(email).split('@');
  if (!domain) return '•••';
  const visible = user.slice(0, 2);
  return `${visible}${'•'.repeat(Math.max(3, user.length - 2))}@${domain}`;
}

function ipToLong(ip) {
  const parts = String(ip).replace('::ffff:', '').split('.');
  if (parts.length !== 4) return null;
  return parts.reduce((acc, p) => (acc << 8) + Number(p), 0) >>> 0;
}

function inCidr(ip, cidr) {
  const [net, bitsRaw] = String(cidr).split('/');
  const bits = Number(bitsRaw == null ? 32 : bitsRaw);
  const a = ipToLong(ip);
  const b = ipToLong(net);
  if (a === null || b === null) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (a & mask) === (b & mask);
}

module.exports = { hashPassword, verifyPassword, hmac, safeEqual, token, maskPhone, maskEmail, inCidr };
