'use strict';
(function () {
  const REVIEW_PASSWORD = 'admissions-nova-2026';
  const ROLES = [
    { name: 'Meera Raghavan', role: 'Manager', email: 'manager@nova.example' },
    { name: 'Arjun Sethi', role: 'Team lead · North', email: 'arjun.sethi@nova.example' },
    { name: 'Rahul Verma', role: 'Counsellor · North', email: 'rahul.verma@nova.example' },
    { name: 'Divya Nair', role: 'Counsellor · South', email: 'divya.nair@nova.example' },
  ];
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const initials = (n) => n.split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase();

  async function call(path, opts = {}) {
    const res = await fetch(path, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'content-type': 'application/json' } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.message || data.error || 'Request failed');
      err.code = data.code || data.error;
      throw err;
    }
    return data;
  }

  function renderRoles() {
    $('#join-title').textContent = 'Sign in on this device';
    $('#join-lede').textContent = 'Pick the role you are signing in as. Each one opens the view that role is allowed to see.';
    $('#join-steps').innerHTML = '<div class="role-list">' + ROLES.map((r) => (
      '<button class="role-btn" data-email="' + esc(r.email) + '">'
      + '<span class="av">' + esc(initials(r.name)) + '</span>'
      + '<span><span class="nm">' + esc(r.name) + '</span><br><span class="rl">' + esc(r.role) + '</span></span>'
      + '</button>'
    )).join('') + '</div>';
    $('#join-note').textContent = 'The review sign-in password for these accounts is ' + REVIEW_PASSWORD
      + '. Every view of a student record is logged against the account and this device.';
    $('#join-steps').querySelectorAll('.role-btn').forEach((b) => {
      b.addEventListener('click', async () => {
        const buttons = Array.from($('#join-steps').querySelectorAll('.role-btn'));
        buttons.forEach((x) => { x.disabled = true; });
        try {
          await call('/api/auth/login', { method: 'POST', body: { email: b.dataset.email, password: REVIEW_PASSWORD } });
          location.replace('/');
        } catch (err) {
          buttons.forEach((x) => { x.disabled = false; });
          $('#join-note').textContent = err.message;
        }
      });
    });
  }

  function renderEnrol() {
    $('#join-title').textContent = 'Register this device';
    $('#join-lede').textContent = 'This device is on the office network but is not registered yet. Register it, then pick a role.';
    $('#join-steps').innerHTML = '<form id="enrol-form" class="join-form">'
      + '<div class="field"><label>Device label</label><input name="label" placeholder="Reception desktop 2" required /></div>'
      + '<div class="field"><label>Registration code</label><input name="code" placeholder="From the IT desk" required /></div>'
      + '<button class="btn block" type="submit">Register device</button></form>';
    $('#join-note').textContent = 'The code is printed in the server console at start-up (DEVICE_ENROLL_CODE).';
    $('#enrol-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        await call('/api/devices/enroll', { method: 'POST', body: { label: f.get('label'), code: f.get('code') } });
        renderRoles();
      } catch (err) { $('#join-note').textContent = err.message; }
    });
  }

  function renderClosed() {
    $('#join-title').textContent = 'Student data is closed outside the office';
    $('#join-lede').textContent = 'This request did not come from the office network, so EduCRM will not show any student record. Connect to the office network or the office VPN and reload.';
    $('#join-steps').innerHTML = '<button class="btn block" id="join-retry">Try again</button>';
    $('#join-retry').addEventListener('click', () => location.reload());
  }

  async function boot() {
    try {
      const cfg = await call('/api/config');
      if (cfg && cfg.brand) {
        if (cfg.brand.mark_url) $('#brand-mark').src = cfg.brand.mark_url;
        if (cfg.brand.logo_url) $('#brand-word').src = cfg.brand.logo_url;
        if (cfg.brand.name) $('#brand-word').alt = cfg.brand.name;
        if (cfg.brand.tagline) $('#brand-sub').textContent = cfg.brand.name + ' · ' + cfg.brand.tagline;
      }
    } catch (err) { /* the shipped defaults stay */ }
    try {
      await call('/api/me');
      location.replace('/');
      return;
    } catch (err) {
      if (err.code === 'off_network') return renderClosed();
      if (err.code === 'unregistered_device') return renderEnrol();
      return renderRoles();
    }
  }
  boot();
}());
