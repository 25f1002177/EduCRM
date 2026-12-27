'use strict';

const state = {
  user: null, view: 'dashboard', students: [], metrics: null,
  audit: [], devices: [], openStudent: null,
  channels: ['call', 'whatsapp', 'sms', 'email', 'webchat', 'video', 'walkin'],
  sim: 'call',
};

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Inline icon sprite, so nothing is loaded from outside the office.
function ic(name, cls) {
  return `<svg class="ic${cls ? ` ${cls}` : ''}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}
const CHANNEL_ICON = {
  call: 'phone', whatsapp: 'whatsapp', sms: 'sms', email: 'mail',
  webchat: 'chat', video: 'video', walkin: 'walkin',
};
function initials(name) {
  return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error((data && (data.message || data.error)) || `HTTP ${res.status}`);
    err.code = data && data.error;
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function toast(msg, bad) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = `toast${bad ? ' bad' : ''}`;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 6000);
}

// ------------------------------------------------------------------ boot
// Branding: one config value on the server (BRAND_JSON, see src/brand.js).
// These are the shipped defaults, so the app looks the same until it is set.
let brand = { name: 'EduCRM', product: 'EduCRM', tagline: "NOVA '26 · TAWG", logo_url: '', mark_url: '', favicon_url: '' };

function applyBrand(b) {
  if (!b) return;
  brand = { ...brand, ...b };
  document.title = brand.name === brand.product ? `${brand.product} · admissions` : `${brand.product} · ${brand.name}`;
  // Sidebar header: the brand's wordmark when one is configured, otherwise the letter tile.
  const sidebarMark = document.querySelector('.sidebar .brand-mark');
  if (sidebarMark) {
    if (brand.logo_url) {
      if (sidebarMark.tagName !== 'IMG') {
        const img = document.createElement('img');
        img.className = 'brand-mark brand-logo';
        img.alt = brand.name;
        sidebarMark.replaceWith(img);
      }
      document.querySelector('.brand-logo').src = brand.logo_url;
    } else if (sidebarMark.tagName !== 'IMG') {
      sidebarMark.textContent = (brand.product || brand.name).slice(0, 1).toUpperCase();
    }
  }
  const sideName = document.querySelector('.brand-name');
  if (sideName) sideName.textContent = brand.name;
  const tagline = document.querySelector('.brand-tagline');
  if (tagline) tagline.textContent = brand.tagline;
  // Sign-in card: square mark, product heading, brand line underneath.
  const gateMark = document.querySelector('.gate-mark');
  if (gateMark && brand.mark_url && document.querySelector('.gate-title')) {
    gateMark.textContent = '';
    gateMark.classList.add('brand-img');
    gateMark.style.backgroundImage = `url("${brand.mark_url}")`;
  }
  const gateTitle = document.querySelector('.gate-title');
  if (gateTitle) gateTitle.textContent = `Sign in to ${brand.product}`;
  const gateBrand = document.querySelector('.gate-brand');
  if (gateBrand) {
    const line = brand.name === brand.product ? '' : `${brand.name} · ${brand.tagline}`;
    gateBrand.textContent = line;
    gateBrand.classList.toggle('hidden', !line);
  }
  if (brand.favicon_url) {
    let link = document.querySelector('link[rel="icon"]');
    if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.appendChild(link); }
    link.href = brand.favicon_url;
  }
}

async function loadBrand() {
  try {
    const cfg = await api('/api/config');
    if (cfg && cfg.brand) applyBrand(cfg.brand);
  } catch (err) { /* the shipped defaults stay */ }
}

async function boot() {
  await loadBrand();
  try {
    const me = await api('/api/me');
    state.user = me.user;
    $('#gate').classList.add('hidden');
    $('#shell').classList.remove('hidden');
    $('#user-name').textContent = me.user.name;
    $('#user-role').textContent = me.user.role.replace('_', ' ');
    $('#user-initials').textContent = initials(me.user.name);
    $('#device-line').textContent = me.device.label;
    showView(state.view);
  } catch (err) {
    $('#shell').classList.add('hidden');
    if (err.code === 'off_network') return renderGate('off_network');
    if (err.code === 'unregistered_device') return renderGate('enroll');
    return renderGate('login');
  }
}

function renderGate(mode) {
  const gate = $('#gate');
  gate.classList.remove('hidden');
  if (mode === 'off_network') {
    gate.innerHTML = `
      <div class="gate-card">
        <div class="gate-mark">${ic('shield', 'lg')}</div>
        <h2>Student data is closed outside the office</h2>
        <p>This request did not come from the office network, so EduCRM will not show any student
           record. Connect to the office network or the office VPN and reload.</p>
        <div class="gate-note">${ic('wifi-off', 'sm')}<span>The allowed ranges are set by <code>OFFICE_CIDRS</code> on the server. Every refusal is written to the audit log with the IP address.</span></div>
        <button class="btn block" id="gate-retry">${ic('refresh', 'sm')} Try again</button>
      </div>`;
    applyBrand(brand);
    $('#gate-retry').addEventListener('click', () => location.reload());
    return;
  }
  if (mode === 'enroll') {
    gate.innerHTML = `
      <div class="gate-card">
        <div class="gate-mark">${ic('monitor', 'lg')}</div>
        <h2>Register this device</h2>
        <p class="gate-brand small muted hidden"></p>
        <p>Only registered office devices can open student data. This device is on the office network but is not registered yet.</p>
        <form id="enroll-form">
          <div class="field"><label>Device label</label><input name="label" placeholder="Reception desktop 2" required /></div>
          <div class="field"><label>Registration code</label><input name="code" placeholder="From the IT desk" required /></div>
          <button class="btn block" type="submit">${ic('check', 'sm')} Register device</button>
        </form>
        <p class="small muted mt-md">The code is printed in the server console at start-up (<code>DEVICE_ENROLL_CODE</code>).</p>
      </div>`;
    $('#enroll-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        await api('/api/devices/enroll', { method: 'POST', body: { label: f.get('label'), code: f.get('code') } });
        boot();
      } catch (err) { toast(err.message, true); }
    });
    applyBrand(brand);
    return;
  }
  gate.innerHTML = `
    <div class="gate-card">
      <div class="gate-mark">E</div>
      <h2 class="gate-title">Sign in to ${brand.product}</h2>
      <p class="gate-brand small muted${brand.name === brand.product ? ' hidden' : ''}">${brand.name === brand.product ? '' : `${brand.name} · ${brand.tagline}`}</p>
      <p>Admissions counselling. Every view of a student record is logged against your name and this device.</p>
      <form id="login-form">
        <div class="field"><label>Work email</label><input name="email" type="email" autocomplete="username" placeholder="you@institute.example" required /></div>
        <div class="field"><label>Password</label><input name="password" type="password" autocomplete="current-password" required /></div>
        <button class="btn block" type="submit">${ic('login', 'sm')} Sign in</button>
      </form>
      <div class="gate-note mt-md">${ic('lock', 'sm')}<span>Sign-in for the NOVA review uses <code>admissions-nova-2026</code>.</span></div>
      <a class="link" href="/join">Sign in on your phone</a>
      <a class="link" href="/blocked">See the off-network screen a home counsellor gets</a>
    </div>`;
  applyBrand(brand);
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api('/api/auth/login', { method: 'POST', body: { email: f.get('email'), password: f.get('password') } });
      boot();
    } catch (err) { toast(err.message, true); }
  });
}

// ------------------------------------------------------------------ views
const TITLES = {
  dashboard: ['Dashboard', 'Every channel in one place, and only on the office network.'],
  leads: ['Leads', 'New enquiries, already with a counsellor.'],
  pipeline: ['Counselling pipeline', 'One board for the whole counselling journey.'],
  audit: ['Audit log', 'Who opened what, from which device.'],
  devices: ['Devices', 'Registered office devices that may open student data.'],
};
const STAGES = ['new', 'contacted', 'counselled', 'application', 'offer', 'enrolled', 'lost'];
const APP_STAGES = ['documents_pending', 'submitted', 'interview', 'offer', 'admitted', 'withdrawn'];

function eligChip(p) {
  if (p.eligibility.eligible) return '<span class="elig ok">Eligible</span>';
  return `<span class="elig no">${esc(p.eligibility.missing.join(' · ') || 'Not eligible')}</span>`;
}

function programmeCard(p) {
  const app = p.application;
  return `<div class="prog" data-prog="${p.id}">
    <div class="prog-top">
      <div><strong>${esc(p.name)}</strong>
        <div class="small muted">${esc(p.level)} · ${p.duration_months} months · intake ${esc(p.intakes)}</div></div>
      ${eligChip(p)}
    </div>
    <div class="checks">${p.eligibility.checks.map((c) => `<span class="check ${c.ok ? 'ok' : 'no'}">${esc(c.label)}: needs ${esc(c.need)}, ${c.has == null ? 'not on file' : `has ${esc(c.has)}`}</span>`).join('')}</div>
    ${app ? `<div class="app-track">
        <select class="app-status" data-app="${app.id}">${APP_STAGES.map((st) => `<option value="${st}"${st === app.status ? ' selected' : ''}>${st.replace(/_/g, ' ')}</option>`).join('')}</select>
        <input class="app-next" data-app="${app.id}" value="${esc(app.next_step || '')}" placeholder="Next step" />
        <input class="app-due" type="date" data-app="${app.id}" value="${esc(app.next_step_due || '')}" />
        <span class="small muted">moved ${esc(String(app.updated_at || '').slice(0, 10))}</span>
      </div>` : `<button class="ghost" data-start="${p.id}">${ic('send', 'sm')} Start an application</button>`}
    <button class="link" data-unshortlist="${p.id}">Remove from shortlist</button>
  </div>`;
}

function programmesSection(pg) {
  if (!pg) return '';
  const rest = pg.programmes.filter((p) => !p.shortlisted);
  return `<div class="section programmes" id="programmes">
    <div class="panel-head"><h3>Programmes</h3><span class="pill count">${pg.shortlist.length} shortlisted</span></div>
    ${pg.shortlist.length ? pg.shortlist.map(programmeCard).join('')
      : '<p class="small muted">Nothing shortlisted yet. Add a programme to start the application.</p>'}
    <button class="ghost" id="add-programme">${ic('check', 'sm')} Add a programme</button>
    <div id="programme-picker" class="hidden">
      ${rest.length ? rest.map((p) => `<button class="pick" data-pick="${p.id}">
        <span>${esc(p.name)}</span>
        <span class="small muted">${p.eligibility.eligible ? 'eligible' : esc(p.eligibility.missing.join(' · '))}</span>
      </button>`).join('') : '<p class="small muted">Every programme is shortlisted.</p>'}
    </div>
  </div>`;
}
const SKELETON = `<div class="cards sk-cards">
  <div class="card sk"><div class="sk-bar w40"></div><div class="sk-bar tall w55"></div><div class="sk-bar w35"></div></div>
  <div class="card sk"><div class="sk-bar w40"></div><div class="sk-bar tall w55"></div><div class="sk-bar w35"></div></div>
  <div class="card sk"><div class="sk-bar w40"></div><div class="sk-bar tall w55"></div><div class="sk-bar w35"></div></div>
  <div class="card sk"><div class="sk-bar w40"></div><div class="sk-bar tall w55"></div><div class="sk-bar w35"></div></div>
</div>
<div class="panel sk"><div class="sk-bar w30"></div><div class="sk-bar"></div><div class="sk-bar w80"></div><div class="sk-bar w70"></div><div class="sk-bar w60"></div></div>`;

function showView(name) {
  state.view = name;
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  document.querySelectorAll('.view').forEach((v) => v.classList.add('hidden'));
  $(`#view-${name}`).classList.remove('hidden');
  const [title, sub] = TITLES[name];
  $('#view-title').textContent = title;
  $('#view-sub').textContent = sub;
  const gs = $('#global-search');
  if (gs && document.activeElement !== gs) gs.value = '';
  if (name === 'dashboard') loadDashboard();
  if (name === 'leads') loadLeads();
  if (name === 'pipeline') loadPipeline();
  if (name === 'audit') loadAudit();
  if (name === 'devices') loadDevices();
}

async function loadDashboard() {
  const el = $('#view-dashboard');
  el.innerHTML = SKELETON;
  try {
    const m = await api('/api/metrics');
    state.metrics = m;
    const total = m.by_stage.reduce((a, r) => a + r.n, 0);
    const maxChannel = Math.max(1, ...m.by_channel.map((r) => r.n));
    const maxStage = Math.max(1, ...m.by_stage.map((r) => r.n));
    el.innerHTML = `
      <div class="cards">
        <div class="card"><div class="k">${ic('users', 'sm')} Students in the CRM</div><div class="v">${total}</div><div class="hint">across every channel</div></div>
        <div class="card"><div class="k">${ic('chat', 'sm')} Interactions on timelines</div><div class="v">${m.interactions}</div><div class="hint">all seven channels</div></div>
        <div class="card"><div class="k">${ic('shield', 'sm')} Blocked actions</div><div class="v">${m.blocked_actions}</div><div class="hint">refused and logged</div></div>
        <div class="card"><div class="k">${ic('eye', 'sm')} Contact reveals</div><div class="v">${m.contact_reveals}</div><div class="hint">each one audited</div></div>
      </div>
      <div class="two-col">
        <div class="panel">
          <div class="panel-head"><h2>Channel mix</h2><span class="pill count">${m.by_channel.length} channels</span></div>
          <div class="bars">
            ${m.by_channel.map((r) => `
              <div class="bar-row">
                <span class="chip ${esc(r.channel)}">${ic(CHANNEL_ICON[r.channel] || 'chat', 'sm')}${esc(r.channel)}</span>
                <div class="bar-track"><div class="bar-fill" data-w="${Math.round((r.n / maxChannel) * 100)}"></div></div>
                <span class="num">${r.n}</span>
              </div>`).join('')}
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>Pipeline</h2><span class="pill count">${total} students</span></div>
          <div class="bars">
            ${STAGES.map((stage) => {
              const row = m.by_stage.find((r) => r.stage === stage) || { n: 0 };
              return `<div class="bar-row">
                <span>${stage}</span>
                <div class="bar-track"><div class="bar-fill" data-w="${Math.round((row.n / maxStage) * 100)}"></div></div>
                <span class="num">${row.n}</span>
              </div>`;
            }).join('')}
          </div>
        </div>
      </div>
      <div class="panel">
        <div class="panel-head"><h2>Push a channel event through the gateway</h2><span class="pill count">live gateway</span></div>
        <p class="small muted">Posts a signed payload to <code>/api/gateway/&lt;channel&gt;</code>. A number that is not in the CRM creates a lead and allocates it to the counsellor with the most room.</p>
        <div class="row">
          <select id="sim-channel">${state.channels.map((c) => `<option${c === state.sim ? ' selected' : ''}>${c}</option>`).join('')}</select>
          <button class="btn" id="sim-send">${ic('send', 'sm')} Push event</button>
        </div>
        <div class="field mt-sm">
          <label>Payload</label>
          <textarea id="sim-payload" spellcheck="false"></textarea>
        </div>
      </div>`;
    el.querySelectorAll('.bar-fill').forEach((b) => { b.style.width = `${b.dataset.w}%`; });
    if (state.user && state.user.role === 'manager') {
      const controls = document.createElement('div');
      controls.className = 'panel';
      controls.innerHTML = `
        <div class="panel-head"><h2>Office controls</h2><span class="pill count">manager</span></div>
        <p class="small muted">Puts the office data back to the state it starts in: 60 students with their timelines and the lead queue. People, devices and the audit log are left alone.</p>
        <button class="btn ghost" id="reset-data">${ic('refresh', 'sm')} Reset the office data</button>`;
      el.appendChild(controls);
      controls.querySelector('#reset-data').addEventListener('click', async () => {
        const btn = controls.querySelector('#reset-data');
        btn.disabled = true;
        try {
          const r = await api('/api/reset', { method: 'POST' });
          toast(`Office data reset: ${r.after.students} students, ${r.after.interactions} interactions.`);
          await loadDashboard();
        } catch (err) {
          btn.disabled = false;
          toast(err.message, true);
        }
      });
    }

    const payloads = {
      call: { call_sid: '', direction: 'inbound', from: '+919812345670', duration_s: 252, agent_ext: '204', transcript_summary: 'Asked about BBA fees, hostel and the January intake.' },
      whatsapp: { wa_message_id: '', from: '+919812345670', text: 'Is the application deadline still open for the January intake?', timestamp: '' },
      sms: { sms_id: '', from: '+919812345670', text: 'Sending my 12th marksheet now.', timestamp: '' },
      email: { message_id: '', from: 'prospect@example.com', subject: 'Question about the MBA analytics fee', body_text: 'Could you share the fee structure and whether there is a scholarship for working professionals?', timestamp: '' },
      webchat: { message_id: '', session_id: '', name: 'Website visitor', phone: '+919812345670', page: '/admissions/bba', text: 'What are the eligibility criteria for BBA Digital Business?', timestamp: '' },
      video: { meeting_id: '', contact_name: 'Prospect', phone: '+919812345670', duration_min: 22, notes: 'Walked through the curriculum and scholarship options.', started_at: '' },
      walkin: { visit_id: '', name: 'Walk-in enquiry', phone: '+919812345670', campus: 'Bengaluru', purpose: 'Programme enquiry', notes: 'Came with a parent, wants hostel details.', timestamp: '' },
    };
    const fill = () => {
      const ch = $('#sim-channel').value;
      const payload = JSON.parse(JSON.stringify(payloads[ch]));
      const stamp = new Date().toISOString();
      Object.keys(payload).forEach((k) => {
        if (payload[k] === '' || /_id$|_sid$/.test(k)) payload[k] = payload[k] || `${ch}-${Date.now()}`;
      });
      if ('timestamp' in payload) payload.timestamp = stamp;
      if ('started_at' in payload) payload.started_at = stamp;
      $('#sim-payload').value = JSON.stringify(payload, null, 2);
    };
    $('#sim-channel').addEventListener('change', () => { state.sim = $('#sim-channel').value; fill(); });
    fill();
    $('#sim-send').addEventListener('click', async () => {
      const ch = $('#sim-channel').value;
      let payload;
      try { payload = JSON.parse($('#sim-payload').value); } catch (e) { return toast('That payload is not valid JSON.', true); }
      try {
        const r = await api(`/api/gateway/${ch}/simulate`, { method: 'POST', body: payload });
        toast(r.created_lead
          ? `New lead created and allocated to ${r.allocated_to || 'the unassigned pool'}.`
          : `Event added to student #${r.student_id}.`);
        loadDashboard();
      } catch (err) { toast(err.message, true); }
    });
  } catch (err) {
    el.innerHTML = `<div class="panel">${esc(err.message)}</div>`;
  }
}

async function loadLeads() {
  const el = $('#view-leads');
  el.innerHTML = SKELETON;
  try {
    const data = await api('/api/leads');
    el.innerHTML = `
      <div class="panel">
        <div class="panel-head"><h2>Open leads</h2><span class="pill count">${data.count}</span></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Student</th><th>Programme</th><th>Owner</th><th>Source</th><th>Created</th></tr></thead>
            <tbody>
              ${data.leads.map((s) => `
                <tr data-id="${s.id}">
                  <td data-label="Student"><div class="row">
                    <span class="avatar">${esc(initials(s.name))}</span>
                    <span><span class="name">${esc(s.name)}</span><br /><span class="row-sub">${esc(s.city || 'city not set')}</span></span>
                  </div></td>
                  <td data-label="Programme">${esc(s.programme || '—')}</td>
                  <td data-label="Owner">${esc(s.owner_name || 'Unassigned')}</td>
                  <td data-label="Source"><span class="chip ${esc(s.source_channel || '')}">${ic(CHANNEL_ICON[s.source_channel] || 'chat', 'sm')}${esc(s.source_channel || '—')}</span></td>
                  <td data-label="Created" class="row-sub">${esc(s.created_at)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
    el.querySelectorAll('tbody tr').forEach((tr) => tr.addEventListener('click', () => openStudent(tr.dataset.id)));
  } catch (err) { el.innerHTML = `<div class="panel">${esc(err.message)}</div>`; }
}

async function loadPipeline() {
  const el = $('#view-pipeline');
  el.innerHTML = SKELETON;
  try {
    const data = await api('/api/students?limit=200');
    state.students = data.students;
    el.innerHTML = `<div class="board">
      ${STAGES.map((stage) => {
        const rows = data.students.filter((s) => s.stage === stage);
        return `<div class="col">
          <div class="col-head"><span>${stage}</span><span class="pill count">${rows.length}</span></div>
          ${rows.map((s) => `<div class="mini" data-id="${s.id}">
            <div class="who">${esc(s.name)}</div>
            <div class="meta">${esc(s.city || '')}${s.programme ? ' · ' + esc(s.programme) : ''}</div>
            <div class="own"><span class="avatar">${esc(initials(s.owner_name || '?'))}</span>${esc(s.owner_name || 'Unassigned')}</div>
          </div>`).join('')}
        </div>`;
      }).join('')}
    </div>`;
    el.querySelectorAll('.mini').forEach((n) => n.addEventListener('click', () => openStudent(n.dataset.id)));
  } catch (err) { el.innerHTML = `<div class="panel">${esc(err.message)}</div>`; }
}

async function loadAudit() {
  const el = $('#view-audit');
  el.innerHTML = SKELETON;
  try {
    const data = await api('/api/audit?limit=200');
    el.innerHTML = `
      <div class="panel">
        <div class="panel-head"><h2>Most recent entries</h2><span class="pill count">${data.entries.length}</span></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Time</th><th>Who</th><th>Action</th><th>Record</th><th>Result</th><th>Device / IP</th></tr></thead>
            <tbody>
              ${data.entries.map((e) => `<tr>
                <td data-label="Time" class="row-sub">${esc(e.ts)}</td>
                <td data-label="Who">${esc(e.actor_email || '—')}</td>
                <td data-label="Action">${esc(e.action)}</td>
                <td data-label="Record">${esc(e.entity || '')}${e.entity_id ? ' #' + esc(e.entity_id) : ''}</td>
                <td data-label="Result">${e.outcome === 'blocked'
                  ? `<span class="pill blocked">${ic('x', 'sm')} blocked</span>`
                  : `<span class="pill ok">${ic('check', 'sm')} allowed</span>`}</td>
                <td data-label="Device / IP" class="mono muted">${esc((e.device_fingerprint || '').slice(0, 10))} · ${esc(e.ip || '')}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  } catch (err) {
    el.innerHTML = `<div class="panel">${esc(err.message === 'Your role cannot open this view.' ? 'Only team leads and managers can open the audit log.' : err.message)}</div>`;
  }
}

async function loadDevices() {
  const el = $('#view-devices');
  el.innerHTML = SKELETON;
  try {
    const data = await api('/api/devices');
    el.innerHTML = `
      <div class="panel">
        <div class="panel-head"><h2>Registered devices</h2><span class="pill count">${data.devices.length}</span></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Label</th><th>Fingerprint</th><th>Status</th><th>Registered</th><th>Last seen</th><th></th></tr></thead>
            <tbody>
              ${data.devices.map((d) => `<tr>
                <td data-label="Label"><span class="name">${esc(d.label)}</span></td>
                <td data-label="Fingerprint" class="mono muted">${esc(d.fingerprint)}</td>
                <td data-label="Status">${d.status === 'active'
                  ? '<span class="pill ok">active</span>' : '<span class="pill blocked">revoked</span>'}</td>
                <td data-label="Registered" class="row-sub">${esc(d.registered_at)}</td>
                <td data-label="Last seen" class="row-sub">${esc(d.last_seen_at || '—')}</td>
                <td>${d.status === 'active' ? `<button class="ghost" data-revoke="${d.id}">Revoke</button>` : ''}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
    el.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      await api(`/api/devices/${b.dataset.revoke}/revoke`, { method: 'POST' });
      toast('Device revoked. It can no longer open student data.');
      loadDevices();
    }));
  } catch (err) {
    el.innerHTML = `<div class="panel">${esc(err.message === 'Your role cannot open this view.' ? 'Only managers can manage devices.' : err.message)}</div>`;
  }
}

// ------------------------------------------------------------------ student drawer
async function openStudent(id) {
  const drawer = $('#drawer');
  drawer.classList.remove('hidden');
  drawer.innerHTML = `<div class="sk-drawer">${'<div class="sk-bar"></div>'.repeat(6)}</div>`;
  try {
    const data = await api(`/api/students/${id}`);
    const s = data.student;
    const b = data.brief || null;
    state.openStudent = s;
    const briefHtml = b ? `
      <div class="section brief">
        <div class="brief-head">
          <h3>Brief</h3>
          <span class="brief-src">${ic('lock', 'sm')} built from this timeline · ${b.basis.events} events</span>
        </div>
        <ul class="brief-lines">
          ${b.lines.map((l) => `<li><button class="brief-line" data-cite="${l.cites.join(',')}">${esc(l.text)}</button></li>`).join('')}
        </ul>
        <div class="nba">
          <div class="nba-label">Next best action</div>
          <div class="nba-act">${esc(b.next_best_action.action)}</div>
          <div class="nba-why">Why: ${esc(b.next_best_action.why)}</div>
          <button class="brief-trace" data-cite="${b.next_best_action.cites.join(',')}">Show the events behind this</button>
          ${b.next_best_action.draft ? `<button class="btn secondary mt-sm" id="draft-reply">${ic('send', 'sm')} Draft the reply</button>` : ''}
        </div>
        <div class="brief-trail hidden" id="brief-trail"></div>
        <p class="note mt-sm">${esc(b.note)}</p>
      </div>` : '';
    drawer.innerHTML = `
      <div class="drawer-head">
        <div>
          <h2>${esc(s.name)}</h2>
          <p class="small muted">#${s.id} · ${esc(s.city || 'city not set')} · ${esc(s.programme || 'programme not set')}</p>
        </div>
        <button class="ghost close" id="drawer-close">${ic('x', 'sm')} Close</button>
      </div>

      ${briefHtml}

      <div class="section">
        <h3>Contact</h3>
        <div class="kv"><span class="k">Phone</span><span class="end"><span class="v mono" id="phone-val">${esc(s.phone || '—')}</span><button class="reveal" data-reveal="phone">Reveal</button></span></div>
        <div class="kv"><span class="k">Email</span><span class="end"><span class="v mono" id="email-val">${esc(s.email || '—')}</span><button class="reveal" data-reveal="email">Reveal</button></span></div>
        <p class="note mt-sm">${ic('lock', 'sm')} Contacts stay masked by default. A reveal is written to the audit log with your name and this device.</p>
      </div>

      <div class="section">
        <h3>Stage</h3>
        <select id="stage-select">${STAGES.map((st) => `<option value="${st}"${st === s.stage ? ' selected' : ''}>${st}</option>`).join('')}</select>
        <p class="small muted mt-note">Owner: ${esc(s.owner_name || 'unassigned')}</p>
      </div>

      ${programmesSection(data.programmes)}

      <div class="section">
        <h3>Timeline · ${data.interactions.length} events</h3>
        <div class="timeline">
          ${data.interactions.map((i) => `<div class="tl-item" id="ev-${i.id}" data-ev="${i.id}">
            <div class="tl-icon ${esc(i.channel)}">${ic(CHANNEL_ICON[i.channel] || 'chat', 'sm')}</div>
            <div>
              <div class="tl-when"><span class="chip ${esc(i.channel)}">${esc(i.channel)}</span> ${esc(i.direction)} · ${esc(i.occurred_at)}</div>
              <div class="tl-what">${esc(i.summary)}${i.body ? ` <span class="muted">— ${esc(i.body)}</span>` : ''}</div>
            </div>
          </div>`).join('')}
        </div>
      </div>

      <div class="section">
        <h3>Message the student</h3>
        <div class="field">
          <select id="msg-channel">${state.channels.map((c) => `<option>${c}</option>`).join('')}</select>
        </div>
        <div class="field"><textarea id="msg-body" placeholder="What do you want to send?"></textarea></div>
        <button class="btn" id="msg-send">${ic('send', 'sm')} Send</button>
        <p class="small muted mt-note">The message is recorded on the student's timeline through the office gateway, on the same channel as every other event.</p>
      </div>

      <div class="section">
        <h3>Add a note</h3>
        <div class="field"><textarea id="note-body" placeholder="Internal note"></textarea></div>
        <button class="btn secondary" id="note-save">Save note</button>
        ${data.notes.map((n) => `<div class="note mt-sm">
          <div class="small muted">${esc(n.created_at)} · ${esc(n.user_name || '')}</div>
          <div>${esc(n.body)}</div>
        </div>`).join('')}
      </div>`;
    $('#drawer-close').addEventListener('click', () => drawer.classList.add('hidden'));
    const trailBox = drawer.querySelector('#brief-trail');
    if (b && trailBox) {
      const trailRows = (ids) => ids.map((eid) => b.trail.find((t) => t.id === eid)).filter(Boolean)
        .map((t) => `<div class="trail-row">
            <div class="trail-meta"><span class="chip ${esc(t.channel)}">${esc(t.channel)}</span>
              <span class="muted small">#${t.id} · ${esc(t.direction)} · ${esc(t.occurred_at)}</span></div>
            <div class="trail-what">${esc(t.summary)}</div>
          </div>`).join('');
      const clearTrail = () => {
        trailBox.classList.add('hidden');
        drawer.querySelectorAll('.tl-item.cited').forEach((el) => el.classList.remove('cited'));
      };
      drawer.querySelectorAll('[data-cite]').forEach((btn) => btn.addEventListener('click', () => {
        const ids = (btn.dataset.cite || '').split(',').filter(Boolean).map(Number);
        clearTrail();
        if (!ids.length) return;
        trailBox.innerHTML = `<div class="trail-head">Built from ${ids.length} event${ids.length === 1 ? '' : 's'}</div>${trailRows(ids)}`;
        trailBox.classList.remove('hidden');
        ids.forEach((eid) => {
          const el = drawer.querySelector(`.tl-item[data-ev="${eid}"]`);
          if (el) el.classList.add('cited');
        });
        // Keep the trail and the first cited row on screen together: the trail
        // sits at the top of the drawer, the highlighted row lands below it.
        trailBox.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }));
    }
    drawer.querySelectorAll('[data-reveal]').forEach((b) => b.addEventListener('click', async () => {
      const field = b.dataset.reveal;
      try {
        const r = await api(`/api/students/${s.id}/reveal`, { method: 'POST', body: { field, reason: 'counselling call' } });
        $(`#${field}-val`).textContent = r.value || '—';
        b.remove();
        toast('Contact revealed and logged.');
      } catch (err) { toast(err.message, true); }
    }));
    const refreshDrawer = async () => {
      await openStudent(s.id);
      const el = document.querySelector('#programmes');
      if (el) el.scrollIntoView({ block: 'start' });
    };
    const draftBtn = drawer.querySelector('#draft-reply');
    if (draftBtn && b && b.next_best_action.draft) {
      draftBtn.addEventListener('click', () => {
        const sel = $('#msg-channel');
        if (sel) sel.value = 'whatsapp';
        const box = $('#msg-body');
        if (box) {
          box.value = b.next_best_action.draft;
          box.focus();
          box.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
        toast('Draft ready on WhatsApp. Edit it, then send.');
      });
    }
    const addProgramme = drawer.querySelector('#add-programme');
    if (addProgramme) {
      addProgramme.addEventListener('click', () => drawer.querySelector('#programme-picker').classList.toggle('hidden'));
      drawer.querySelectorAll('[data-pick]').forEach((el) => el.addEventListener('click', async () => {
        try {
          await api(`/api/students/${s.id}/shortlist`, { method: 'POST', body: { programme_id: Number(el.dataset.pick) } });
          toast('Added to the shortlist.');
          await refreshDrawer();
        } catch (err) { toast(err.message, true); }
      }));
      drawer.querySelectorAll('[data-unshortlist]').forEach((el) => el.addEventListener('click', async () => {
        try {
          await api(`/api/students/${s.id}/shortlist/${el.dataset.unshortlist}`, { method: 'DELETE' });
          await refreshDrawer();
        } catch (err) { toast(err.message, true); }
      }));
      drawer.querySelectorAll('[data-start]').forEach((el) => el.addEventListener('click', async () => {
        try {
          await api(`/api/students/${s.id}/applications`, { method: 'POST', body: { programme_id: Number(el.dataset.start) } });
          toast('Application started.');
          await refreshDrawer();
        } catch (err) { toast(err.message, true); }
      }));
      const patchApp = async (el, body) => {
        try {
          await api(`/api/applications/${el.dataset.app}`, { method: 'PATCH', body });
          await refreshDrawer();
        } catch (err) { toast(err.message, true); }
      };
      drawer.querySelectorAll('.app-status').forEach((el) => el.addEventListener('change', () => patchApp(el, { status: el.value })));
      drawer.querySelectorAll('.app-next').forEach((el) => el.addEventListener('change', () => patchApp(el, { next_step: el.value })));
      drawer.querySelectorAll('.app-due').forEach((el) => el.addEventListener('change', () => patchApp(el, { next_step_due: el.value })));
    }
    $('#stage-select').addEventListener('change', async (e) => {
      try {
        await api(`/api/students/${s.id}/stage`, { method: 'PATCH', body: { stage: e.target.value } });
        toast(`Stage set to ${e.target.value}.`);
      } catch (err) { toast(err.message, true); }
    });
    $('#msg-send').addEventListener('click', async () => {
      const body = $('#msg-body').value.trim();
      if (!body) return toast('Write the message first.', true);
      try {
        await api(`/api/students/${s.id}/message`, { method: 'POST', body: { channel: $('#msg-channel').value, body } });
        toast('Sent through the gateway and added to the timeline.');
        openStudent(s.id);
      } catch (err) { toast(err.message, true); }
    });
    $('#note-save').addEventListener('click', async () => {
      const body = $('#note-body').value.trim();
      if (!body) return;
      try {
        await api(`/api/students/${s.id}/notes`, { method: 'POST', body: { body } });
        openStudent(s.id);
      } catch (err) { toast(err.message, true); }
    });
  } catch (err) {
    drawer.innerHTML = `<p class="muted">${esc(err.message)}</p>`;
  }
}

// ------------------------------------------------------------------ wiring
document.addEventListener('DOMContentLoaded', () => {
  $('#nav').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-view]');
    if (btn) showView(btn.dataset.view);
  });
  $('#logout').addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
    location.reload();
  });
  $('#export-btn').addEventListener('click', async () => {
    try {
      const res = await fetch('/api/export', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'students' }), credentials: 'same-origin',
      });
      if (!res.ok) {
        const data = await res.json();
        return toast(data.message || 'Export blocked.', true);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'students.csv'; a.click();
      URL.revokeObjectURL(url);
      toast('Exported.');
    } catch (err) { toast(err.message, true); }
  });
  const search = $('#global-search');
  if (search) {
    search.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const q = search.value.trim();
      showView('leads');
      if (!q) return;
      api(`/api/students?q=${encodeURIComponent(q)}&limit=50`).then((r) => {
        if (r.students.length === 1) openStudent(r.students[0].id);
      }).catch(() => {});
    });
  }
  boot();
});
