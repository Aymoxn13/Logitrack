/* ============================================================
   LogiTrack — Shared Data Store & Utilities  v3
   ============================================================ */

// ── User Registry ────────────────────────────────────────────
// `manager` = username of this account's direct manager.
// `seesAll`  = can view every request (Logistics Manager only).
const USER_REGISTRY = {
  'Logistic':           { password: 'Logistic',           role: 'coordinator',  dept: 'Logistics',   display: 'Logistics Coordinator', manager: 'Logistics_Manager' },
  'Logistics_Manager':  { password: 'Logistics_Manager',  role: 'dept_manager', dept: 'Logistics',   display: 'Logistics Manager',     manager: null, seesAll: true },
  'IT_Manager':         { password: 'IT_Manager',         role: 'dept_manager', dept: 'IT',          display: 'IT Manager',            manager: null },
  'IT_Tech':            { password: 'IT_Tech',            role: 'requester',    dept: 'IT',          display: 'IT Technician',         manager: 'IT_Manager' },
  'Procurement_Manager':{ password: 'Procurement_Manager',role: 'dept_manager', dept: 'Procurement', display: 'Procurement Manager',   manager: null },
  'Procurement_Eng':    { password: 'Procurement_Eng',    role: 'requester',    dept: 'Procurement', display: 'Procurement Engineer',  manager: 'Procurement_Manager' },
  'Safety_Manager':     { password: 'Safety_Manager',     role: 'dept_manager', dept: 'Safety',      display: 'Safety Manager',        manager: null },
  'Safety_Officer':     { password: 'Safety_Officer',     role: 'safety',       dept: 'Safety',      display: 'Safety Officer',        manager: 'Safety_Manager' },
  'General_Manager':    { password: 'General_Manager',    role: 'dept_manager', dept: 'General',     display: 'General Manager',       manager: null },
  'User':               { password: 'User',               role: 'requester',    dept: 'General',     display: 'General User',          manager: 'General_Manager' },
};

function managerOf(username) { return (USER_REGISTRY[username] || {}).manager || null; }

// ── Approval cycle definition ────────────────────────────────
// Each status means "currently waiting for this role to act"
// Flow: submitted → awaiting_manager → awaiting_safety → awaiting_logistics → approved → finished → archived
const APPROVAL_FLOW = ['awaiting_manager', 'awaiting_safety', 'awaiting_logistics', 'approved'];

// ── Auth ─────────────────────────────────────────────────────
function getUser() {
  // Only the username is trusted from the session; role/dept always come from the registry.
  const username = sessionStorage.getItem('logi_user') || '';
  const reg = USER_REGISTRY[username];
  if (!reg) return { username: '', role: '', dept: '', display: '' };
  return { username, role: reg.role, dept: reg.dept, display: reg.display };
}

function requireAuth() {
  const u = getUser();
  if (!u.username) window.location.href = 'index.html';
  return u;
}

function logout() {
  sessionStorage.clear();
  window.location.href = 'index.html';
}

// ── Role helpers ─────────────────────────────────────────────
function isCoordinator(u)  { return u.role === 'coordinator'; }
function isDeptManager(u)  { return u.role === 'dept_manager'; }
function isSafety(u)       { return u.role === 'safety'; }
function isRequester(u)    { return u.role === 'requester'; }

// Request type: 'internal' (stays inside the plant: Manager -> Safety only) or
// 'external' (Manager -> Safety -> Logistics). Missing type = external.
function isInternal(r) { return r.type === 'internal'; }

// Who handles the Safety step. Normally a Safety Officer (never on their own request);
// if the requester is itself a Safety Officer, that officer's manager handles it.
function safetyReviewer(u, r) {
  const rq = USER_REGISTRY[r.requester] || {};
  if (rq.role === 'safety') return managerOf(r.requester) === u.username;
  return u.role === 'safety' && r.requester !== u.username;
}
// Who handles the Logistics step (external only). If the requester is the Logistics
// Coordinator, the Logistics Manager handles it instead.
function logisticsReviewer(u, r) {
  if (r.requester === 'Logistic') return u.username === 'Logistics_Manager';
  return u.role === 'coordinator';
}

// Who can currently act on a request
function canActOn(u, r) {
  if (r.status === 'awaiting_manager')   return u.role === 'dept_manager' && managerOf(r.requester) === u.username;
  if (r.status === 'awaiting_safety')    return safetyReviewer(u, r);
  if (r.status === 'awaiting_logistics') return !isInternal(r) && logisticsReviewer(u, r);
  if (r.status === 'inspection')         return safetyReviewer(u, r);
  return false;
}

// Can a user SEE a request at all
//  - Requester: own requests; Manager: requests of direct underlings
//  - Logistics Coordinator + Logistics Manager: all EXTERNAL requests only
//    (internal requests are none of their business, unless it is their own / their underling's)
//  - Safety Officer: requests that already passed the manager step
//  - REJECTED: only requester, requester's manager, and (external only) Logistic + Logistics Manager
function canSee(u, r) {
  const reg = USER_REGISTRY[u.username];
  if (!reg) return false;
  const full    = !isInternal(r) && (!!reg.seesAll || reg.role === 'coordinator');
  const isOwner = r.requester === u.username;
  const isMgr   = managerOf(r.requester) === u.username;

  if (r.status === 'rejected') return full || isOwner || isMgr;
  if (full || isOwner || isMgr) return true;
  if (reg.role === 'safety') return !!(r.cycle && r.cycle.manager);
  return false;
}

// ── Local storage data layer ─────────────────────────────────
function getData(key, fallback) {
  try {
    const v = localStorage.getItem('logi_' + key);
    return v ? JSON.parse(v) : fallback;
  } catch { return fallback; }
}
function setData(key, val) { localStorage.setItem('logi_' + key, JSON.stringify(val)); }

// ── Request store ─────────────────────────────────────────────
function getRequests() {
  let reqs = getData('requests_v4', null);
  if (!reqs) {
    reqs = generateSeedData();
    setData('requests_v4', reqs);
  }
  return reqs;
}
function saveRequests(reqs) { setData('requests_v4', reqs); }

function nextId() {
  const reqs = getRequests();
  return reqs.reduce((m, r) => Math.max(m, r.id), 1000) + 1;
}

function generateSeedData() {
  const now = Date.now();
  const d = 86400000;
  return [
    {
      id: 1001, type: 'internal', subject: 'Move Server Rack to Data Center',
      from: 'IT Storage Room', to: 'Data Center B2',
      dept: 'IT', requester: 'IT_Tech',
      status: 'awaiting_manager',
      cycle: { manager: null, safety: null, logistics: null },
      created: now - 2*d, documents: [{name:'server-move-plan.pdf', size:'210 KB'}],
      notes: '', history: [{ by:'IT_Tech', at: now - 2*d, action:'Submitted request' }]
    },
    {
      id: 1002, type: 'internal', subject: 'Transfer Lab Equipment – Block 7',
      from: 'Lab Storage', to: 'Main Laboratory',
      dept: 'IT', requester: 'IT_Tech',
      status: 'awaiting_safety',
      cycle: { manager: { by:'IT_Manager', at: now - 1*d, note:'Approved by IT Manager' }, safety: null, logistics: null },
      created: now - 5*d, documents: [{name:'lab-transfer.pdf', size:'95 KB'}],
      notes: '', history: [
        { by:'IT_Tech', at: now - 5*d, action:'Submitted request' },
        { by:'IT_Manager', at: now - 1*d, action:'Manager approved' }
      ]
    },
    {
      id: 1003, type: 'external', subject: 'Deliver Procurement Supplies to Warehouse',
      from: 'Procurement Store', to: 'Warehouse C',
      dept: 'Procurement', requester: 'Procurement_Eng',
      status: 'awaiting_logistics',
      cycle: {
        manager: { by:'Procurement_Manager', at: now - 8*d, note:'Approved' },
        safety:  { by:'Safety_Officer', at: now - 3*d, note:'Cleared – no hazards' },
        logistics: null
      },
      created: now - 10*d, documents: [{name:'procurement-list.pdf', size:'180 KB'}, {name:'supplier-doc.pdf', size:'75 KB'}],
      notes: '', history: [
        { by:'Procurement_Eng', at: now - 10*d, action:'Submitted request' },
        { by:'Procurement_Manager', at: now - 8*d, action:'Manager approved' },
        { by:'Safety_Officer', at: now - 3*d, action:'Safety approved' }
      ]
    },
    {
      id: 1004, type: 'external', subject: 'Move Office Chairs – Admin Block',
      from: 'Storage Unit 4', to: 'Admin Building Floor 2',
      dept: 'General', requester: 'User',
      status: 'approved',
      cycle: {
        manager: { by:'General_Manager', at: now - 18*d, note:'Approved' },
        safety:  { by:'Safety_Officer', at: now - 16*d, note:'No safety issues' },
        logistics: { by:'Logistic', at: now - 14*d, note:'Approved and scheduled' }
      },
      created: now - 20*d, documents: [{name:'move-request-form.pdf', size:'60 KB'}],
      notes: 'Fully approved, pending execution.',
      history: [
        { by:'User', at: now - 20*d, action:'Submitted request' },
        { by:'General_Manager', at: now - 18*d, action:'Manager approved' },
        { by:'Safety_Officer', at: now - 16*d, action:'Safety approved' },
        { by:'Logistic', at: now - 14*d, action:'Logistics approved' }
      ]
    },
    {
      id: 1005, type: 'external', subject: 'Archive 2024 Procurement Records',
      from: 'Procurement Office', to: 'Document Archive',
      dept: 'Procurement', requester: 'Procurement_Eng',
      status: 'finished',
      cycle: {
        manager: { by:'Procurement_Manager', at: now - 35*d, note:'OK' },
        safety:  { by:'Safety_Officer', at: now - 33*d, note:'Cleared' },
        logistics: { by:'Logistic', at: now - 30*d, note:'Accepted' }
      },
      created: now - 40*d, documents: [{name:'archive-2024.pdf', size:'340 KB'}],
      notes: 'Completed.',
      history: [
        { by:'Procurement_Eng', at: now - 40*d, action:'Submitted request' },
        { by:'Procurement_Manager', at: now - 35*d, action:'Manager approved' },
        { by:'Safety_Officer', at: now - 33*d, action:'Safety approved' },
        { by:'Logistic', at: now - 30*d, action:'Logistics approved' },
        { by:'Logistic', at: now - 28*d, action:'Marked as finished' }
      ]
    },
    {
      id: 1007, type: 'internal', subject: 'Relocate Fire Extinguishers – Unit 3',
      from: 'Safety Store', to: 'Unit 3',
      dept: 'Safety', requester: 'Safety_Officer',
      status: 'awaiting_manager',
      cycle: { manager: null, safety: null, logistics: null },
      created: now - 1*d, documents: [{name:'extinguishers.pdf', size:'40 KB'}],
      notes: '', history: [{ by:'Safety_Officer', at: now - 1*d, action:'Submitted request' }]
    },
    {
      id: 1008, type: 'external', subject: 'Ship Pallets to Cairo Depot',
      from: 'Warehouse A', to: 'Cairo Depot',
      dept: 'Logistics', requester: 'Logistic',
      status: 'awaiting_manager',
      cycle: { manager: null, safety: null, logistics: null },
      created: now - 1*d, documents: [{name:'pallets.pdf', size:'70 KB'}],
      notes: '', history: [{ by:'Logistic', at: now - 1*d, action:'Submitted request' }]
    },
    {
      id: 1006, type: 'external', subject: 'Move Spare Pumps – Rejected Sample',
      from: 'Procurement Store', to: 'Warehouse A',
      dept: 'Procurement', requester: 'Procurement_Eng',
      status: 'rejected',
      cycle: { manager: null, safety: null, logistics: null },
      created: now - 4*d, documents: [{name:'pumps.pdf', size:'50 KB'}],
      notes: '[Rejected by Procurement_Manager]: Incomplete documentation',
      rejectionReason: 'Incomplete documentation', rejectedBy: 'Procurement_Manager',
      history: [
        { by:'Procurement_Eng', at: now - 4*d, action:'Submitted request' },
        { by:'Procurement_Manager', at: now - 3*d, action:'Rejected: Incomplete documentation' }
      ]
    },
  ];
}

// ── Status label — role-aware ─────────────────────────────────
function statusLabel(status, viewerRole) {
  const map = {
    'awaiting_manager':   { requester: 'Pending Approval',   manager: 'Needs Your Approval', safety: 'Awaiting Manager', coordinator: 'Awaiting Manager' },
    'awaiting_safety':    { requester: 'Pending Safety Review', safety: 'Needs Your Review',  manager: 'With Safety', coordinator: 'Awaiting Safety' },
    'awaiting_logistics': { requester: 'Pending Logistics',   coordinator: 'Needs Your Approval', safety: 'With Logistics', manager: 'With Logistics' },
    'inspection':         { requester: 'Under Inspection',    safety: 'Inspection Requested', coordinator: 'Under Inspection', manager: 'Under Inspection' },
    'approved':           { requester: 'Approved',            coordinator: 'Approved',          safety: 'Approved', manager: 'Approved' },
    'rejected':           { requester: 'Rejected',            coordinator: 'Rejected',          safety: 'Rejected', manager: 'Rejected' },
    'finished':           { requester: 'Completed',           coordinator: 'Finished',          safety: 'Finished', manager: 'Finished' },
    'archived':           { requester: 'Archived',            coordinator: 'Archived',          safety: 'Archived', manager: 'Archived' },
  };
  const entry = map[status];
  if (!entry) return status;
  return entry[viewerRole] || entry['requester'] || status;
}

const STATUS_BADGE_CLASS = {
  'awaiting_manager':   'badge-pending',
  'awaiting_safety':    'badge-pending',
  'awaiting_logistics': 'badge-pending',
  'inspection':         'badge-upload',
  'approved':           'badge-approved',
  'rejected':           'badge-rejected',
  'finished':           'badge-finished',
  'archived':           'badge-archived',
};

function statusBadge(status, viewerRole) {
  const cls   = STATUS_BADGE_CLASS[status] || 'badge-pending';
  const label = statusLabel(status, viewerRole || 'requester');
  return `<span class="badge ${cls}">${label}</span>`;
}

// ── Cycle step label ─────────────────────────────────────────
function cycleStepHTML(r) {
  let steps = [
    { key: 'manager',   label: 'Manager',   status: r.status === 'awaiting_manager' ? 'active' : (r.cycle?.manager ? 'done' : 'pending') },
    { key: 'safety',    label: 'Safety',    status: r.status === 'awaiting_safety'  ? 'active' : (r.cycle?.safety  ? 'done' : (r.cycle?.manager ? 'pending' : 'locked')) },
    { key: 'logistics', label: 'Logistics', status: r.status === 'awaiting_logistics' ? 'active' : (r.cycle?.logistics ? 'done' : (r.cycle?.safety ? 'pending' : 'locked')) },
  ];
  if (r.type === 'internal') steps = steps.slice(0, 2);   // no Logistics step
  return steps.map((s, i) => `
    <div class="cycle-step ${s.status}">
      <div class="cs-num">${i+1}</div>
      <div class="cs-label">${s.label}</div>
    </div>
    ${i < steps.length-1 ? '<div class="cycle-arrow">→</div>' : ''}
  `).join('');
}

// ── Date helpers ─────────────────────────────────────────────
function fmtDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' })
       + ' ' + d.toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit' });
}
function fmtDateShort(ts) {
  return new Date(ts).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' });
}

// ── Sidebar ─────────────────────────────────────────────────
function setNavActive(page) {
  document.querySelectorAll('.nav-item').forEach(el => {
    el.classList.toggle('active', el.dataset.page === page);
  });
}

function refreshBadges() {
  const u = getUser();
  const reqs = getRequests().filter(r => canSee(u, r));
  let myAction = 0;
  reqs.forEach(r => { if (canActOn(u, r)) myAction++; });
  const penBadge = document.getElementById('badge-pending');
  const actBadge = document.getElementById('badge-action');
  if (penBadge) penBadge.textContent = reqs.filter(r => !['finished','archived','rejected'].includes(r.status)).length;
  if (actBadge) actBadge.textContent = myAction;
}

// ── Toast ─────────────────────────────────────────────────────
function toast(msg, type = '') {
  let c = document.querySelector('.toast-container');
  if (!c) { c = document.createElement('div'); c.className = 'toast-container'; document.body.appendChild(c); }
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.textContent = msg;
  c.appendChild(t);
  setTimeout(() => t.remove(), 3500);
}

// ── Sidebar HTML ─────────────────────────────────────────────
function renderSidebar(activePage) {
  const u = requireAuth();
  const showAction = ['coordinator','dept_manager','safety'].includes(u.role);
  const roleLabel = { coordinator:'Coordinator', dept_manager:'Dept. Manager', safety:'Safety Officer', requester:'User' }[u.role] || u.role;
  const avatarColor = { coordinator:'coord', dept_manager:'manager', safety:'safety', requester:'' }[u.role] || '';

  return `
  <div class="sidebar">
    <div class="sidebar-logo">
      <div class="icon">&#x1F69A;</div>
      <div>
        <div class="name">LogiTrack</div>
        <div class="sub">Logistics Mgmt</div>
      </div>
    </div>
    <nav class="sidebar-nav">
      <div class="nav-section-label">Main</div>
      <a class="nav-item" data-page="dashboard" href="dashboard.html">
        <span class="icon">&#x1F4CA;</span> Dashboard
      </a>
      <div class="nav-section-label">Requests</div>
      <a class="nav-item" data-page="pending" href="pending.html">
        <span class="icon">&#x1F550;</span> ${u.role === 'requester' ? 'My Requests' : 'All Requests'}
        <span class="nav-badge orange" id="badge-pending">0</span>
      </a>
      ${showAction ? `<a class="nav-item" data-page="action" href="pending.html?filter=action">
        <span class="icon">&#x270D;&#xFE0F;</span> Needs My Action
        <span class="nav-badge" id="badge-action">0</span>
      </a>` : ''}
      <a class="nav-item" data-page="finished" href="finished.html">
        <span class="icon">&#x2705;</span> Finished
      </a>
      <a class="nav-item" data-page="archive" href="archive.html">
        <span class="icon">&#x1F5C2;&#xFE0F;</span> Archive
      </a>
    </nav>
    <div class="sidebar-footer">
      <div class="user-chip">
        <div class="user-avatar ${avatarColor}">${u.username[0].toUpperCase()}</div>
        <div class="user-info">
          <div class="uname">${u.display || u.username}</div>
          <div class="urole">${u.dept} &middot; ${roleLabel}</div>
        </div>
      </div>
      <button class="btn-logout" onclick="logout()">&#x21A0; Logout</button>
    </div>
  </div>`;
}
