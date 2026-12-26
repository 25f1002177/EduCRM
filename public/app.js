'use strict';

const state = {
  user: null, view: 'dashboard', students: [], metrics: null,
  audit: [], devices: [], openStudent: null, channels: ['call','whatsapp','sms','email','webchat','video','walkin'],
};

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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
async function boot() {
  try {
    const me = await api('/api/me');
    state.user = me.user;
    $('#gate').classList.add('hidden');
    $('#shell').classList.remove('hidden');
    $('#user-line').textContent = `${me.user.name} · ${me.user.role.replace('_', ' ')}`;
    $('#device-line').textContent = `Device: ${me.device.label}`;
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
        <h2>Student data is closed outside the office</h2>
        <p>This request did not come from the office network, so EduCRM will not show any student record.
           Connect to the office network (or the office VPN) and reload.</p>
        <p class="small muted">Ranges allowed: see <code>OFFICE_CIDRS</code> in the server environment.</p>
      </div>`;
    return;
  }
  if (mode === 'enroll') {
    gate.innerHTML = `
      <div class="gate-card">
        <h2>Register this device</h2>
        <p>Only registered office devices can open student data. This device is on the office network but is not registered yet.</p>
        <form id="enroll-form">
          <div class="field"><label>Device label</label><input name="label" placeholder="Reception desktop 2" required /></div>
          <div class="field"><label>Registration code</label><input name="code" placeholder="From the IT desk" required /></div>
          <button class="btn" type="submit">Register device</button>
        </form>
        <p class="small muted mt-md">The code is printed in the server console at start-up (DEVICE_ENROLL_CODE).</p>
      </div>`;
    $('#enroll-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        await api('/api/devices/enroll', { method: 'POST', body: { label: f.get('label'), code: f.get('code') } });
        boot();
      } catch (err) { toast(err.message, true); }
    });
    return;
  }
  gate.innerHTML = `
    <div class="gate-card">
      <h2>Sign in</h2>
      <p>EduCRM admissions. Every view of a student record is logged against your name and this device.</p>
      <form id="login-form">
        <div class="field"><label>Work email</label><input name="email" type="email" autocomplete="username" required /></div>
        <div class="field"><label>Password</label><input name="password" type="password" autocomplete="current-password" required /></div>
        <button class="btn" type="submit">Sign in</button>
      </form>
      <p class="small muted mt-md">Demo accounts use the password <code>nova-demo-2026</code> (seeded, synthetic data).</p>
    </div>`;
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

function showView(name) {
  state.view = name;
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  document.querySelectorAll('.view').forEach((v) => v.classList.add('hidden'));
  $(`#view-${name}`).classList.remove('hidden');
  const [title, sub] = TITLES[name];
  $('#view-title').textContent = title;
  $('#view-sub').textContent = sub;
  if (name === 'dashboard') loadDashboard();
  if (name === 'leads') loadLeads();
  if (name === 'pipeline') loadPipeline();
  if (name === 'audit') loadAudit();
  if (name === 'devices') loadDevices();
}

async function loadDashboard() {
  const el = $('#view-dashboard');
  el.innerHTML = '<div class="panel muted">Loading…</div>';
  try {
    const m = await api('/api/metrics');
    state.metrics = m;
    const total = m.by_stage.reduce((a, r) => a + r.n, 0);
    const maxChannel = Math.max(1, ...m.by_channel.map((r) => r.n));
    const stageOrder = ['new','contacted','counselled','application','offer','enrolled','lost'];
    const maxStage = Math.max(1, ...m.by_stage.map((r) => r.n));
    el.innerHTML = `
      <div class="cards">
        <div class="card"><div class="k">Students in the CRM</div><div class="v">${total}</div></div>
        <div class="card"><div class="k">Interactions on timelines</div><div class="v">${m.interactions}</div></div>
        <div class="card"><div class="k">Blocked actions</div><div class="v">${m.blocked_actions}</div></div>
        <div class="card"><div class="k">Contact reveals</div><div class="v">${m.contact_reveals}</div></div>
      </div>
      <div class="two-col">
        <div class="panel">
          <h2>Channel mix</h2>
          <div class="bars">
            ${m.by_channel.map((r) => `
              <div class="bar-row">
                <span class="chip ${esc(r.channel)}">${esc(r.channel)}</span>
                <div class="bar-track"><div class="bar-fill" data-w="${Math.round((r.n / maxChannel) * 100)}"></div></div>
                <span class="muted">${r.n}</span>
              </div>`).join('')}
          </div>
        </div>
        <div class="panel">
          <h2>Pipeline</h2>
          <div class="bars">
            ${stageOrder.map((stage) => {
              const row = m.by_stage.find((r) => r.stage === stage) || { n: 0 };
              return `<div class="bar-row">
                <span>${stage}</span>
                <div class="bar-track"><div class="bar-fill" data-w="${Math.round((row.n / maxStage) * 100)}"></div></div>
                <span class="muted">${row.n}</span>
              </div>`;
            }).join('')}
          </div>
        </div>
      </div>
      <div class="panel">
        <h2>Push a channel event through the gateway</h2>
        <p class="small muted">This posts a signed payload to <code>/api/gateway/&lt;channel&gt;</code>. A number that is not in the CRM creates a lead and allocates it to the counsellor with the most room.</p>
        <div class="row">
          <select id="sim-channel">${state.channels.map((c) => `<option>${c}</option>`).join('')}</select>
          <button class="btn" id="sim-send">Send sample event</button>
        </div>
        <div class="field mt-sm">
          <label>Payload</label>
          <textarea id="sim-payload" spellcheck="false"></textarea>
        </div>
      </div>`;
    el.querySelectorAll('.bar-fill').forEach((b) => { b.style.width = `${b.dataset.w}%`; });
    const samples = {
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
      const payload = JSON.parse(JSON.stringify(samples[ch]));
      const stamp = new Date().toISOString();
      Object.keys(payload).forEach((k) => {
        if (payload[k] === '' || /_id$|_sid$/.test(k)) payload[k] = payload[k] || `demo-${ch}-${Date.now()}`;
      });
      if ('timestamp' in payload) payload.timestamp = stamp;
      if ('started_at' in payload) payload.started_at = stamp;
      $('#sim-payload').value = JSON.stringify(payload, null, 2);
    };
    $('#sim-channel').addEventListener('change', fill);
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
  el.innerHTML = '<div class="panel muted">Loading…</div>';
  try {
    const data = await api('/api/leads');
    el.innerHTML = `
      <div class="panel">
        <h2>${data.count} open leads</h2>
        <table>
          <thead><tr><th>Name</th><th>City</th><th>Programme</th><th>Owner</th><th>Source</th><th>Created</th></tr></thead>
          <tbody>
            ${data.leads.map((s) => `
              <tr data-id="${s.id}">
                <td><strong>${esc(s.name)}</strong></td>
                <td>${esc(s.city || '—')}</td>
                <td>${esc(s.programme || '—')}</td>
                <td>${esc(s.owner_name || 'Unassigned')}</td>
                <td><span class="chip ${esc(s.source_channel || '')}">${esc(s.source_channel || '—')}</span></td>
                <td class="muted">${esc(s.created_at)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
    el.querySelectorAll('tbody tr').forEach((tr) => tr.addEventListener('click', () => openStudent(tr.dataset.id)));
  } catch (err) { el.innerHTML = `<div class="panel">${esc(err.message)}</div>`; }
}

async function loadPipeline() {
  const el = $('#view-pipeline');
  el.innerHTML = '<div class="panel muted">Loading…</div>';
  try {
    const data = await api('/api/students?limit=200');
    state.students = data.students;
    const stages = ['new','contacted','counselled','application','offer','enrolled','lost'];
    el.innerHTML = `<div class="board">
      ${stages.map((stage) => {
        const rows = data.students.filter((s) => s.stage === stage);
        return `<div class="col">
          <h3>${stage}<span>${rows.length}</span></h3>
          ${rows.map((s) => `<div class="mini" data-id="${s.id}">
            <strong>${esc(s.name)}</strong>
            <span class="muted small">${esc(s.city || '')}${s.programme ? ' · ' + esc(s.programme) : ''}</span><br />
            <span class="muted small">${esc(s.owner_name || 'Unassigned')}</span>
          </div>`).join('')}
        </div>`;
      }).join('')}
    </div>`;
    el.querySelectorAll('.mini').forEach((n) => n.addEventListener('click', () => openStudent(n.dataset.id)));
  } catch (err) { el.innerHTML = `<div class="panel">${esc(err.message)}</div>`; }
}

async function loadAudit() {
  const el = $('#view-audit');
  el.innerHTML = '<div class="panel muted">Loading…</div>';
  try {
    const data = await api('/api/audit?limit=200');
    el.innerHTML = `
      <div class="panel">
        <h2>${data.entries.length} most recent entries</h2>
        <table>
          <thead><tr><th>Time</th><th>Who</th><th>Action</th><th>Record</th><th>Result</th><th>Device / IP</th></tr></thead>
          <tbody>
            ${data.entries.map((e) => `<tr>
              <td class="muted">${esc(e.ts)}</td>
              <td>${esc(e.actor_email || '—')}</td>
              <td>${esc(e.action)}</td>
              <td>${esc(e.entity || '')}${e.entity_id ? ' #' + esc(e.entity_id) : ''}</td>
              <td>${e.outcome === 'blocked' ? '<span class="chip blocked">blocked</span>' : 'allowed'}</td>
              <td class="muted small">${esc((e.device_fingerprint || '').slice(0, 10))} · ${esc(e.ip || '')}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  } catch (err) {
    el.innerHTML = `<div class="panel">${esc(err.message === 'Your role cannot open this view.' ? 'Only team leads and managers can open the audit log.' : err.message)}</div>`;
  }
}

async function loadDevices() {
  const el = $('#view-devices');
  el.innerHTML = '<div class="panel muted">Loading…</div>';
  try {
    const data = await api('/api/devices');
    el.innerHTML = `
      <div class="panel">
        <h2>${data.devices.length} devices</h2>
        <table>
          <thead><tr><th>Label</th><th>Fingerprint</th><th>Status</th><th>Registered</th><th>Last seen</th><th></th></tr></thead>
          <tbody>
            ${data.devices.map((d) => `<tr>
              <td>${esc(d.label)}</td>
              <td class="muted small">${esc(d.fingerprint)}</td>
              <td>${esc(d.status)}</td>
              <td class="muted">${esc(d.registered_at)}</td>
              <td class="muted">${esc(d.last_seen_at || '—')}</td>
              <td>${d.status === 'active' ? `<button class="ghost" data-revoke="${d.id}">Revoke</button>` : ''}</td>
            </tr>`).join('')}
          </tbody>
        </table>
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
  drawer.innerHTML = '<p class="muted">Loading…</p>';
  try {
    const data = await api(`/api/students/${id}`);
    const s = data.student;
    state.openStudent = s;
    const stages = ['new','contacted','counselled','application','offer','enrolled','lost'];
    drawer.innerHTML = `
      <button class="ghost close" id="drawer-close">Close</button>
      <h2>${esc(s.name)}</h2>
      <p class="muted small">#${s.id} · ${esc(s.city || 'city not set')} · ${esc(s.programme || 'programme not set')} · owner ${esc(s.owner_name || 'unassigned')}</p>

      <div class="panel mt-md">
        <h2>Contact</h2>
        <div class="row mb-sm">
          <span>Phone</span><strong id="phone-val">${esc(s.phone || '—')}</strong>
          <button class="reveal" data-reveal="phone">Reveal</button>
        </div>
        <div class="row">
          <span>Email</span><strong id="email-val">${esc(s.email || '—')}</strong>
          <button class="reveal" data-reveal="email">Reveal</button>
        </div>
        <p class="small muted mt-sm">Contacts stay masked by default. A reveal is written to the audit log with your name and this device.</p>
      </div>

      <div class="panel">
        <h2>Stage</h2>
        <select id="stage-select">${stages.map((st) => `<option value="${st}"${st === s.stage ? ' selected' : ''}>${st}</option>`).join('')}</select>
      </div>

      <div class="panel">
        <h2>Timeline · ${data.interactions.length} events</h2>
        <div class="timeline">
          ${data.interactions.map((i) => `<div class="tl-item">
            <div class="when">${esc(i.occurred_at)} · <span class="chip ${esc(i.channel)}">${esc(i.channel)}</span> ${esc(i.direction)}</div>
            <div class="what">${esc(i.summary)}${i.body ? ` — <span class="muted">${esc(i.body)}</span>` : ''}</div>
          </div>`).join('')}
        </div>
      </div>

      <div class="panel">
        <h2>Message the student</h2>
        <div class="field">
          <select id="msg-channel">${state.channels.map((c) => `<option>${c}</option>`).join('')}</select>
        </div>
        <div class="field"><textarea id="msg-body" placeholder="What do you want to send?"></textarea></div>
        <button class="btn" id="msg-send">Send</button>
        <p class="small muted mt-note">Demo transport: the message is recorded on the timeline through the same gateway; no real provider is called.</p>
      </div>

      <div class="panel">
        <h2>Add a note</h2>
        <div class="field"><textarea id="note-body" placeholder="Internal note"></textarea></div>
        <button class="btn secondary" id="note-save">Save note</button>
        ${data.notes.map((n) => `<div class="tl-item mt-sm">
          <div class="when">${esc(n.created_at)} · ${esc(n.user_name || '')}</div>
          <div class="what">${esc(n.body)}</div>
        </div>`).join('')}
      </div>`;
    $('#drawer-close').addEventListener('click', () => drawer.classList.add('hidden'));
    drawer.querySelectorAll('[data-reveal]').forEach((b) => b.addEventListener('click', async () => {
      const field = b.dataset.reveal;
      try {
        const r = await api(`/api/students/${s.id}/reveal`, { method: 'POST', body: { field, reason: 'counselling call' } });
        $(`#${field}-val`).textContent = r.value || '—';
        b.remove();
        toast(`Contact revealed and logged.`);
      } catch (err) { toast(err.message, true); }
    }));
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
  boot();
});
