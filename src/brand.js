'use strict';
// Branding lives behind ONE value, in this order:
//   1. the BRAND_JSON environment variable;
//   2. a brand.json file at the repo root, if the host cannot set env vars;
//   3. the defaults below, which are the product as it shipped (EduCRM).
//
// Set the value and the login card, the sidebar header, the page title and the
// favicon all follow; clear it and the app goes back to EduCRM. Nothing else in
// the code knows the brand.
//
//   BRAND_JSON={"name":"<brand>","product":"<product name>","tagline":"<line>",
//               "logo_url":"/brand/logo.svg","mark_url":"/brand/mark.svg",
//               "favicon_url":"/brand/favicon.svg"}
//
// logo_url, mark_url and favicon_url must be same-origin paths or data: URLs:
// the app's Content-Security-Policy allows images from 'self' and data: only,
// because it loads nothing from outside the office network.

const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  name: 'EduCRM',          // brand shown in the sidebar, beside the mark
  product: 'EduCRM',       // product name used in the page title and the sign-in heading
  tagline: "NOVA '26 · TAWG",
  logo_url: '',            // wordmark for the sidebar header
  mark_url: '',            // square mark for the sign-in card
  favicon_url: '',
};

const FIELDS = Object.keys(DEFAULTS);
const BRAND_FILE = path.join(__dirname, '..', 'brand.json');

function clean(parsed) {
  const brand = { ...DEFAULTS };
  if (!parsed || typeof parsed !== 'object') return brand;
  FIELDS.forEach((key) => {
    if (typeof parsed[key] === 'string' && parsed[key].trim()) brand[key] = parsed[key].trim();
  });
  return brand;
}

function readBrand(env = process.env) {
  const raw = env.BRAND_JSON;
  if (raw && raw.trim()) {
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch (err) { parsed = null; }
    return clean(parsed);
  }
  try {
    if (fs.existsSync(BRAND_FILE)) return clean(JSON.parse(fs.readFileSync(BRAND_FILE, 'utf8')));
  } catch (err) { /* fall through to the defaults */ }
  return { ...DEFAULTS };
}

module.exports = { readBrand, DEFAULTS };
