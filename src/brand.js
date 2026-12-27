'use strict';
// Branding for the case company lives behind ONE config value: BRAND_JSON.
//
// With BRAND_JSON unset the app renders exactly as it does today (EduCRM, the
// "E" mark, the NOVA '26 · TAWG line). Set it in the host environment and the
// login screen, the sidebar header, the page title and the favicon all follow,
// with no other code change:
//
//   BRAND_JSON={"name":"<company>","short":"<initials>","tagline":"<line>",
//               "logo_url":"/brand/logo.svg","favicon_url":"/brand/favicon.svg"}
//
// logo_url and favicon_url must be same-origin paths or data: URLs: the app's
// Content-Security-Policy allows images from 'self' and data: only, because it
// loads nothing from outside the office network.

const DEFAULTS = {
  name: 'EduCRM',
  short: 'E',
  tagline: "NOVA '26 · TAWG",
  logo_url: '',
  favicon_url: '',
};

function readBrand(env = process.env) {
  const raw = env.BRAND_JSON;
  if (!raw) return { ...DEFAULTS };
  let parsed = {};
  try { parsed = JSON.parse(raw) || {}; } catch (err) { parsed = {}; }
  const brand = { ...DEFAULTS };
  Object.keys(DEFAULTS).forEach((key) => {
    if (typeof parsed[key] === 'string' && parsed[key].trim()) brand[key] = parsed[key].trim();
  });
  return brand;
}

module.exports = { readBrand, DEFAULTS };
