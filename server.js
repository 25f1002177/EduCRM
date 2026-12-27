'use strict';
const path = require('path');
const express = require('express');
const { migrate, db } = require('./src/db');
const { router } = require('./src/routes');
const { OFFICE_CIDRS, DEVICE_ENROLL_CODE } = require('./src/access');

migrate();

if (db.prepare('SELECT COUNT(*) AS n FROM students').get().n === 0) {
  require('./src/seed').seedDatabase();
}

const app = express();
app.disable('x-powered-by');

app.use(express.json({
  limit: '1mb',
  verify: (req, res, buf) => { req.rawBody = buf.toString('utf8'); },
}));

// The app loads nothing from outside the office: no CDNs, no third-party scripts.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  next();
});

// A reviewer can always see the off-network screen, even on the open public demo.
app.get('/blocked', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'blocked.html'));
});

// The phone entry point: a QR, then a role picker, then the same gate as any device.
app.get('/join', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'join.html'));
});

app.use('/api', router);
app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html' }));

app.use((err, req, res, next) => {
  console.error('unhandled', err.message);
  res.status(500).json({ error: 'server_error' });
});

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, () => {
  console.log(`EduCRM on http://localhost:${PORT}`);
  console.log(`Office network ranges: ${OFFICE_CIDRS.join(', ')}${require('./src/access').DEMO_OPEN_NETWORK ? ' (DEMO_OPEN_NETWORK is on: every request is treated as inside)' : ''}`);
  console.log(`Device enrolment code: ${DEVICE_ENROLL_CODE}`);
});
