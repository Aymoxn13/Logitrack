/* ============================================================
   LogiTrack — Shared Data Store & Utilities  v5
   ============================================================ */
const CONFIG      = window.LOGI_CONFIG || {};
const CAMERA_ONLY = !!CONFIG.cameraOnly;

// ── User Registry ────────────────────────────────────────────
// manager : direct manager (approves this account's requests)
// scope   : 'all' = sees every request; 'external' = sees every EXTERNAL request
const USER_REGISTRY = {
  'Logistic':            { password:'Logistic',            role:'coordinator',  dept:'Logistics',   display:'Logistics Coordinator', manager:'Logistics_Manager', scope:'external' },
  'Logistics_Manager':   { password:'Logistics_Manager',   role:'dept_manager', dept:'Logistics',   display:'Logistics Manager',     manager:'General_Manager',   scope:'external' },
  'IT_Manager':          { password:'IT_Manager',          role:'dept_manager', dept:'IT',          display:'IT Manager',            manager:'General_Manager' },
  'IT_Tech':             { password:'IT_Tech',             role:'requester',    dept:'IT',          display:'IT Technician',         manager:'IT_Manager' },
  'Procurement_Manager': { password:'Procurement_Manager', role:'dept_manager', dept:'Procurement', display:'Procurement Manager',   manager:'General_Manager' },
  'Procurement_Eng':     { password:'Procurement_Eng',     role:'requester',    dept:'Procurement', display:'Procurement Engineer',  manager:'Procurement_Manager' },
  'Safety_Manager':      { password:'Safety_Manager',      role:'dept_manager', dept:'Safety',      display:'Safety Manager',        manager:'General_Manager',   scope:'all' },
  'Safety_Officer':      { password:'Safety_Officer',      role:'safety',       dept:'Safety',      display:'Safety Officer',        manager:'Safety_Manager' },
  'General_Manager':     { password:'General_Manager',     role:'dept_manager', dept:'General',     display:'General Manager',       manager:null,                scope:'all' },
  'User':                { password:'User',                role:'requester',    dept:'General',     display:'General User',          manager:'General_Manager' },
  'Security_Manager':    { password:'Security_Manager',    role:'dept_manager', dept:'Security',    display:'Security Manager',      manager:'General_Manager',   scope:'all' },
  'Gate_Officer_1':      { password:'Gate_Officer_1',      role:'gate',         dept:'Security',    display:'Gate Officer 1',        manager:'Security_Manager' },
  'Gate_Officer_2':      { password:'Gate_Officer_2',      role:'gate',         dept:'Security',    display:'Gate Officer 2',        manager:'Security_Manager' },
};

function managerOf(username) { return (USER_REGISTRY[username] || {}).manager || null; }

// ── Helpers ──────────────────────────────────────────────────
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function isInternal(r) { return r.type === 'internal'; }
// External requests are inside the company by default; "outside" = leaves / arrives from outside the company
function isOutside(r) { return r.type === 'external' && (r.outside !== undefined ? !!r.outside : !!r.direction); }
function typeLabel(r) {
  if (isInternal(r)) return 'Internal';
  if (!isOutside(r)) return 'External';
  return 'External · Outside company · ' + (r.direction === 'in' ? 'Coming in' : 'Leaving');
}
function typeChip(r) {
  if (isInternal(r)) return 'Internal';
  if (!isOutside(r)) return 'External';
  return r.direction === 'in' ? 'Outside · In' : 'Outside · Out';
}

// ── Auth ─────────────────────────────────────────────────────
function getUser() {
  const username = sessionStorage.getItem('logi_user') || '';
  const reg = USER_REGISTRY[username];
  if (!reg) return { username:'', role:'', dept:'', display:'' };
  return { username, role: reg.role, dept: reg.dept, display: reg.display };
}
function requireAuth() {
  const u = getUser();
  if (!u.username) { window.location.href = 'index.html'; return u; }
  if (u.role === 'gate') {
    const page = location.pathname.split('/').pop() || 'index.html';
    if (!['gate.html','finished.html'].includes(page)) window.location.href = 'gate.html';
  }
  return u;
}
function logout() { sessionStorage.clear(); window.location.href = 'index.html'; }

function canCreate(u) { return u.role !== 'gate'; }
function canLinkFrom(u, r) {
  return canCreate(u) && ['approved','finished','archived'].includes(r.status) && canSee(u, r);
}

// ── Gate confirmation rules ──────────────────────────────────
// Inside the company (internal or external): exit gate then entry gate, by two DIFFERENT officers.
// Outside the company, leaving: exit only.  Coming in: entry only.
function requiredGates(r) {
  if (!isOutside(r)) return ['exit','entry'];          // moves inside the company: two gates
  return r.direction === 'in' ? ['entry'] : ['exit'];  // outside the company: only the gate it uses
}
function gatePending(r) {
  const g = r.gate || {};
  return requiredGates(r).filter(k => !g[k]);
}
// Which confirmation (if any) this gate officer can perform right now
function gateAction(u, r) {
  if (u.role !== 'gate' || r.status !== 'approved') return null;
  const pending = gatePending(r);
  if (!pending.length) return null;
  const g = r.gate || {};
  if (Object.values(g).some(c => c && c.by === u.username)) return null;   // different officer required
  return pending[0];
}

// ── Who acts / who sees ──────────────────────────────────────
// Safety step: a Safety Officer (never on own request). If the requester is a
// Safety Officer, that officer's manager handles it.
function safetyReviewer(u, r) {
  const rq = USER_REGISTRY[r.requester] || {};
  if (rq.role === 'safety') return managerOf(r.requester) === u.username;
  return u.role === 'safety' && r.requester !== u.username;
}
// Logistics step (external only). If requester is the Coordinator, the Logistics Manager handles it.
function logisticsReviewer(u, r) {
  if (r.requester === 'Logistic') return u.username === 'Logistics_Manager';
  return u.role === 'coordinator';
}
function canActOn(u, r) {
  if (r.status === 'awaiting_manager')   return u.role === 'dept_manager' && managerOf(r.requester) === u.username;
  if (r.status === 'awaiting_safety')    return safetyReviewer(u, r);
  if (r.status === 'awaiting_logistics') return !isInternal(r) && logisticsReviewer(u, r);
  if (r.status === 'inspection')         return safetyReviewer(u, r);
  if (r.status === 'awaiting_extra') {
    const x = r.extra || {};
    if (!x.replied && u.username === r.requester) return true;               // requester always answers first
    if (x.needApproval && !x.approvalDone && u.username === x.approver) return true;
    return false;
  }
  return false;
}

// Visibility rules
//  - Requester: own. Manager: direct underlings.
//  - scope 'all' (General Manager, Safety Manager): everything
//  - scope 'external' (Logistics Coordinator + Manager): external requests only
//  - Safety Officer: requests that already passed the manager step
//  - Gate Officer: approved requests awaiting the gate + ones they confirmed
//  - REJECTED: requester, requester's manager, and the 'external' scope accounts (external only)
function canSee(u, r) {
  const reg = USER_REGISTRY[u.username];
  if (!reg) return false;
  const internal = isInternal(r);
  const extScope = reg.scope === 'external' && !internal;
  const full     = reg.scope === 'all' || extScope;
  const isOwner  = r.requester === u.username;
  const isMgr    = managerOf(r.requester) === u.username;
  const isExtraApprover = !!(r.extra && r.extra.approver === u.username);

  if (reg.role === 'gate') {
    if (r.status === 'rejected') return false;
    if (r.status === 'approved') return true;
    return Object.values(r.gate || {}).some(c => c && c.by === u.username);
  }
  if (r.status === 'rejected') return extScope || isOwner || isMgr;
  if (full || isOwner || isMgr || isExtraApprover) return true;
  if (reg.role === 'safety') return !!(r.cycle && r.cycle.manager);
  return false;
}

// ── Data layer: Firebase Firestore (shared) or localStorage (demo) ──
let MODE = 'local';
let CLOUD_ERROR = '';
let _cache = [];
let _remote = {};
let _db = null;
const LOCAL_KEY = 'logi_requests_v5';

function stable(o) {
  if (Array.isArray(o)) return '[' + o.map(stable).join(',') + ']';
  if (o && typeof o === 'object') return '{' + Object.keys(o).sort().map(k => JSON.stringify(k) + ':' + stable(o[k])).join(',') + '}';
  return JSON.stringify(o === undefined ? null : o);
}
function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('Cannot load ' + src));
    document.head.appendChild(s);
  });
}

async function initData() {
  const fb = CONFIG.firebase;
  if (fb && fb.projectId) {
    try {
      await loadScript('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
      await loadScript('https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-compat.js');
      firebase.initializeApp(fb);
      _db = firebase.firestore();
      const col = _db.collection('requests');
      const snap = await col.get();
      if (snap.empty) {
        const seed = generateSeedData();
        const batch = _db.batch();
        seed.forEach(r => batch.set(col.doc(String(r.id)), JSON.parse(JSON.stringify(r))));
        await batch.commit();
        _cache = seed;
      } else {
        _cache = snap.docs.map(d => d.data());
      }
      _cache.forEach(r => { _remote[r.id] = stable(JSON.parse(JSON.stringify(r))); });
      col.onSnapshot(s => {
        let changed = false;
        s.docChanges().forEach(ch => {
          const d = ch.doc.data(), id = d.id;
          if (ch.type === 'removed') { _cache = _cache.filter(x => x.id !== id); delete _remote[id]; changed = true; return; }
          const st = stable(d);
          if (_remote[id] === st) return;
          const i = _cache.findIndex(x => x.id === id);
          if (i >= 0) _cache[i] = d; else _cache.push(d);
          _remote[id] = st; changed = true;
        });
        if (changed && typeof window.onRemoteChange === 'function') window.onRemoteChange();
      });
      MODE = 'cloud';
      return;
    } catch (e) {
      console.error(e);
      CLOUD_ERROR = (e && (e.code || e.message)) || 'unknown error';
      MODE = 'local';
    }
  }
  try { _cache = JSON.parse(localStorage.getItem(LOCAL_KEY)) || null; } catch { _cache = null; }
  if (!_cache) { _cache = generateSeedData(); localStorage.setItem(LOCAL_KEY, JSON.stringify(_cache)); }
}

function getRequests() { return _cache; }
function saveRequests(reqs) {
  _cache = reqs;
  if (MODE === 'local') { localStorage.setItem(LOCAL_KEY, JSON.stringify(_cache)); return; }
  _cache.forEach(r => {
    const clean = JSON.parse(JSON.stringify(r));
    const st = stable(clean);
    if (_remote[r.id] !== st) {
      _remote[r.id] = st;
      _db.collection('requests').doc(String(r.id)).set(clean)
        .catch(e => { delete _remote[r.id]; toast('Sync failed: ' + e.message, 'error'); });
    }
  });
}
function nextId() { return _cache.reduce((m, r) => Math.max(m, r.id), 1000) + 1; }

function generateSeedData() {
  const now = Date.now(), d = 86400000;
  const cyc = (m, s, l) => ({
    manager:   m ? { by:m, at: now - 9*d, note:'Approved' } : null,
    safety:    s ? { by:s, at: now - 8*d, note:'Cleared' }  : null,
    logistics: l ? { by:l, at: now - 7*d, note:'Approved' } : null });
  return [
    { id:1001, type:'internal', subject:'Move Server Rack to Data Center', from:'IT Storage Room', to:'Data Center B2',
      dept:'IT', requester:'IT_Tech', status:'awaiting_manager', cycle:cyc(), created:now-2*d,
      documents:[{name:'server-move-plan.pdf', size:'210 KB'}], notes:'', serial:'', gate:null,
      history:[{by:'IT_Tech', at:now-2*d, action:'Submitted request'}] },
    { id:1002, type:'internal', subject:'Transfer Lab Equipment – Block 7', from:'Lab Storage', to:'Main Laboratory',
      dept:'IT', requester:'IT_Tech', status:'awaiting_safety', cycle:cyc('IT_Manager'), created:now-5*d,
      documents:[{name:'lab-transfer.pdf', size:'95 KB'}], notes:'', serial:'', gate:null,
      history:[{by:'IT_Tech', at:now-5*d, action:'Submitted request'},{by:'IT_Manager', at:now-1*d, action:'Manager approved'}] },
    { id:1003, type:'external', outside:true, direction:'out', subject:'Deliver Procurement Supplies to Supplier', from:'Procurement Store', to:'Supplier Warehouse (outside)',
      dept:'Procurement', requester:'Procurement_Eng', status:'awaiting_logistics', cycle:cyc('Procurement_Manager','Safety_Officer'), created:now-10*d,
      documents:[{name:'procurement-list.pdf', size:'180 KB'}], notes:'', serial:'', gate:null,
      history:[{by:'Procurement_Eng', at:now-10*d, action:'Submitted request'},{by:'Procurement_Manager', at:now-8*d, action:'Manager approved'},{by:'Safety_Officer', at:now-3*d, action:'Safety approved'}] },
    { id:1004, type:'external', outside:true, direction:'out', subject:'Send Office Chairs to Branch Office', from:'Storage Unit 4', to:'Branch Office (outside)',
      dept:'General', requester:'User', status:'approved', cycle:cyc('General_Manager','Safety_Officer','Logistic'), created:now-20*d,
      documents:[{name:'move-request-form.pdf', size:'60 KB'}], notes:'Fully approved, waiting at the gate.', serial:'', gate:null,
      history:[{by:'User', at:now-20*d, action:'Submitted request'},{by:'General_Manager', at:now-18*d, action:'Manager approved'},{by:'Safety_Officer', at:now-16*d, action:'Safety approved'},{by:'Logistic', at:now-14*d, action:'Logistics approved'}] },
    { id:1005, type:'external', outside:true, direction:'out', subject:'Archive 2024 Procurement Records', from:'Procurement Office', to:'Document Archive (outside)',
      dept:'Procurement', requester:'Procurement_Eng', status:'finished', cycle:cyc('Procurement_Manager','Safety_Officer','Logistic'), created:now-40*d,
      documents:[{name:'archive-2024.pdf', size:'340 KB'}], notes:'Completed.', serial:'',
      gate:{ exit:{ by:'Gate_Officer_1', at:now-28*d, photo:null } },
      history:[{by:'Procurement_Eng', at:now-40*d, action:'Submitted request'},{by:'Gate_Officer_1', at:now-28*d, action:'Exit confirmed at gate — movement completed'}] },
    { id:1006, type:'external', outside:true, direction:'out', subject:'Move Spare Pumps – Rejected Sample', from:'Procurement Store', to:'Warehouse A',
      dept:'Procurement', requester:'Procurement_Eng', status:'rejected', cycle:cyc(), created:now-4*d,
      documents:[{name:'pumps.pdf', size:'50 KB'}], notes:'[Rejected by Procurement_Manager]: Incomplete documentation',
      rejectionReason:'Incomplete documentation', rejectedBy:'Procurement_Manager', serial:'', gate:null,
      history:[{by:'Procurement_Eng', at:now-4*d, action:'Submitted request'},{by:'Procurement_Manager', at:now-3*d, action:'Rejected: Incomplete documentation'}] },
    { id:1007, type:'internal', subject:'Relocate Fire Extinguishers – Unit 3', from:'Safety Store', to:'Unit 3',
      dept:'Safety', requester:'Safety_Officer', status:'awaiting_manager', cycle:cyc(), created:now-1*d,
      documents:[{name:'extinguishers.pdf', size:'40 KB'}], notes:'', serial:'', gate:null,
      history:[{by:'Safety_Officer', at:now-1*d, action:'Submitted request'}] },
    { id:1008, type:'external', outside:true, direction:'out', subject:'Ship Pallets to Cairo Depot', from:'Warehouse A', to:'Cairo Depot (outside)',
      dept:'Logistics', requester:'Logistic', status:'awaiting_manager', cycle:cyc(), created:now-1*d,
      documents:[{name:'pallets.pdf', size:'70 KB'}], notes:'', serial:'', gate:null,
      history:[{by:'Logistic', at:now-1*d, action:'Submitted request'}] },
    { id:1009, type:'internal', parentId:1005, subject:'Follow-up: Return Procurement Records', from:'Document Archive', to:'Procurement Office',
      dept:'Procurement', requester:'Procurement_Eng', status:'awaiting_manager', cycle:cyc(), created:now-1*d,
      documents:[{name:'return-note.pdf', size:'30 KB'}], notes:'', serial:'', gate:null,
      history:[{by:'Procurement_Eng', at:now-1*d, action:'Submitted request (linked to #1005)'}] },
    { id:1011, type:'external', outside:true, direction:'in', subject:'Receive Spare Parts from Overseas Supplier', from:'Customs Warehouse (outside)', to:'Green Zone Store',
      dept:'General', requester:'User', status:'awaiting_extra', cycle:cyc('General_Manager','Safety_Officer'), created:now-2*d,
      documents:[{name:'packing-list.pdf', size:'80 KB'}], notes:'', serial:'', gate:null,
      extra:{ by:'Logistic', at:now-1*d, note:'Please attach the customs release form and get Safety Manager sign-off.', needDocs:true, needApproval:true, approver:'Safety_Manager', replied:false, approvalDone:false },
      history:[{by:'User', at:now-2*d, action:'Submitted request'},{by:'General_Manager', at:now-2*d, action:'Manager approved'},{by:'Safety_Officer', at:now-2*d, action:'Safety approved — forwarded to Logistics'},{by:'Logistic', at:now-1*d, action:'Extra info requested: documents + approval'}] },
    { id:1010, type:'internal', subject:'Move Laptop – IT Storage to Data Center B2', from:'IT Storage Room', to:'Data Center B2',
      dept:'IT', requester:'IT_Tech', status:'approved', cycle:cyc('IT_Manager','Safety_Officer'), created:now-3*d,
      documents:[{name:'laptop-form.pdf', size:'25 KB'}], notes:'', serial:'SN-48213', gate:null,
      history:[{by:'IT_Tech', at:now-3*d, action:'Submitted request'},{by:'IT_Manager', at:now-2*d, action:'Manager approved'},{by:'Safety_Officer', at:now-1*d, action:'Safety approved — internal request fully approved'}] },
  ];
}

// ── Status label / badges ────────────────────────────────────
function statusLabel(status, viewerRole) {
  const map = {
    'awaiting_manager':   { requester:'Pending Approval' },
    'awaiting_safety':    { requester:'Pending Safety Review' },
    'awaiting_logistics': { requester:'Pending Logistics' },
    'awaiting_extra':     { requester:'Extra Info Requested' },
    'inspection':         { requester:'Under Inspection' },
    'approved':           { requester:'Approved · At Gate' },
    'rejected':           { requester:'Rejected' },
    'finished':           { requester:'Completed' },
    'archived':           { requester:'Archived' },
  };
  const entry = map[status];
  return entry ? entry.requester : status;
}
const STATUS_BADGE_CLASS = {
  'awaiting_manager':'badge-pending','awaiting_safety':'badge-pending','awaiting_logistics':'badge-pending','awaiting_extra':'badge-upload',
  'inspection':'badge-upload','approved':'badge-approved','rejected':'badge-rejected','finished':'badge-finished','archived':'badge-archived',
};
function statusBadge(status, viewerRole) {
  return `<span class="badge ${STATUS_BADGE_CLASS[status] || 'badge-pending'}">${statusLabel(status, viewerRole)}</span>`;
}

function cycleStepHTML(r) {
  let steps = [
    { label:'Manager',   status: r.status === 'awaiting_manager' ? 'active' : (r.cycle?.manager ? 'done' : 'pending') },
    { label:'Safety',    status: r.status === 'awaiting_safety' || r.status === 'inspection' ? 'active' : (r.cycle?.safety ? 'done' : (r.cycle?.manager ? 'pending' : 'locked')) },
    { label:'Logistics', status: r.status === 'awaiting_logistics' || r.status === 'awaiting_extra' ? 'active' : (r.cycle?.logistics ? 'done' : (r.cycle?.safety ? 'pending' : 'locked')) },
  ];
  if (isInternal(r)) steps = steps.slice(0, 2);
  steps = steps.concat([{ label:'Gate', status: r.status === 'approved' ? 'active' : (['finished','archived'].includes(r.status) ? 'done' : 'locked') }]);
  return steps.map((s, i) => `
    <div class="cycle-step ${s.status}"><div class="cs-num">${i+1}</div><div class="cs-label">${s.label}</div></div>
    ${i < steps.length-1 ? '<div class="cycle-arrow">→</div>' : ''}`).join('');
}

// ── Linked requests + gate confirmation blocks (shared by views) ──
const LBL = 'font-size:10px;color:var(--text-muted);letter-spacing:2px;text-transform:uppercase;display:block;margin-bottom:6px';

function linkedHTML(r) {
  const u = getUser(), all = getRequests();
  const parent = r.parentId ? all.find(x => x.id === r.parentId) : null;
  const kids = all.filter(x => x.parentId === r.id && canSee(u, x));
  if (!parent && !kids.length) return '';
  let h = `<div style="margin-bottom:16px"><span style="${LBL}">Linked Requests</span>`;
  if (parent) {
    if (canSee(u, parent))
      h += `<a class="link-chip" onclick="openView(${parent.id}, ${r.id})">&#x21A9; Original: #${parent.id} — ${esc(parent.subject)} <small>(${esc(parent.from)} → ${esc(parent.to)})</small></a>`;
    else
      h += `<span class="link-chip disabled">&#x21A9; Original: #${parent.id} — restricted</span>`;
  }
  kids.forEach(k => { h += `<a class="link-chip" onclick="openView(${k.id}, ${r.id})">&#x21AA; Follow-up: #${k.id} — ${esc(k.subject)} ${statusBadge(k.status)}</a>`; });
  return h + '</div>';
}

function gateHTML(r) {
  if (!['approved','finished','archived'].includes(r.status)) return '';
  const g = r.gate || {};
  const rows = requiredGates(r).map(k => {
    const name = k === 'exit' ? 'Exit' : 'Entry';
    const c = g[k];
    if (!c) return `<div class="gate-row">⏳ ${name} confirmation pending</div>`;
    return `<div class="gate-row done">✔ ${name} confirmed by <b>${c.by}</b> · ${fmtDate(c.at)}
      ${c.photo ? `<img class="gate-thumb" src="${c.photo}" onclick="showPhoto(this.src)" alt="gate photo">` : ''}</div>`;
  }).join('');
  return `<div style="margin-bottom:16px"><span style="${LBL}">Gate Confirmations</span>${rows}</div>`;
}

function extraHTML(r) {
  const x = r.extra; if (!x) return '';
  const ap = USER_REGISTRY[x.approver];
  const st = ok => ok ? '<span style="color:var(--accent-green)">&#x2714; done</span>' : '<span style="color:var(--accent-orange)">&#x23F3; waiting</span>';
  return `<div style="margin-bottom:16px"><span style="${LBL}">Extra Information Requested by ${esc(x.by)}</span>
    <div class="gate-row" style="white-space:pre-wrap">${esc(x.note)}</div>
    <div class="gate-row">&#x1F4AC; Reply${x.needDocs ? ' + documents' : ''} from ${esc(r.requester)}: ${st(x.replied)}${x.reply ? '<div style="margin-top:6px;white-space:pre-wrap;color:var(--text-primary)">' + esc(x.reply) + '</div>' : ''}</div>
    ${x.needApproval ? `<div class="gate-row">&#x270D;&#xFE0F; Extra approval from ${esc(ap ? ap.display : x.approver)}: ${st(x.approvalDone)}</div>` : ''}</div>`;
}

function detailBodyHTML(r) {
  const f = (l, v, full) => `<div${full ? ' style="grid-column:1/-1"' : ''}><label style="${LBL}">${l}</label><span style="font-size:13px;white-space:pre-wrap">${v}</span></div>`;
  const mgr = managerOf(r.requester);
  const hist = (r.history || []).map(h =>
    `<div class="history-item"><div class="history-dot"></div><div><div class="history-by">${esc(h.by)}</div><div class="history-act">${esc(h.action)}</div></div><div class="history-time">${fmtDate(h.at)}</div></div>`
  ).reverse().join('');
  return `
    <div class="detail-2col">
      <div><label style="${LBL}">Status</label>${statusBadge(r.status)}</div>
      ${f('Type', typeLabel(r))}
      ${f('Department', esc(r.dept || '—'))}
      ${f('Requester', esc(r.requester) + (mgr ? ' <small style="color:var(--text-muted)">(mgr: ' + esc(mgr) + ')</small>' : ''))}
      ${f('From', esc(r.from))}
      ${f('To', esc(r.to))}
      ${f('Serial Number', r.serial ? esc(r.serial) : '<span style="color:var(--text-muted)">—</span>')}
      ${f('Submitted', fmtDate(r.created))}
      ${f('Notes &amp; Clarifications', esc(r.notes) || '—', true)}
    </div>
    ${linkedHTML(r)}
    ${extraHTML(r)}
    ${gateHTML(r)}
    ${r.documents && r.documents.length ? `<div style="margin-bottom:16px"><span style="${LBL}">Documents</span><div style="display:flex;flex-wrap:wrap;gap:8px">${r.documents.map(d => `<span class="doc-chip">&#x1F4C4; ${d.extra ? '<b>[extra]</b> ' : ''}${esc(d.name)} <small style="color:var(--text-muted)">${esc(d.size)}</small></span>`).join('')}</div></div>` : ''}
    ${hist ? `<div><span style="${LBL}">Approval History</span><div class="history-list">${hist}</div></div>` : ''}`;
}

function startFollowup(id) {
  const m = document.getElementById('ltViewModal'); if (m) m.classList.remove('open');
  if (typeof openNewReq === 'function') openNewReq({ parentId: id });
  else window.location.href = 'pending.html?followup=' + id;
}

// Generic read-only view (pages with actions, like pending.html, define their own openView)
function openView(id, fromId) {
  const u = getUser();
  const r = getRequests().find(x => x.id === id);
  if (!r || !canSee(u, r)) return;
  let m = document.getElementById('ltViewModal');
  if (!m) {
    m = document.createElement('div');
    m.className = 'modal-backdrop'; m.id = 'ltViewModal';
    m.innerHTML = `<div class="modal" style="width:680px"><div class="modal-header"><div class="modal-title" id="ltvTitle"></div><button class="modal-close" onclick="document.getElementById('ltViewModal').classList.remove('open')">&#x2715;</button></div><div class="cycle-track" id="ltvCycle"></div><div class="modal-body" id="ltvBody"></div><div class="modal-footer" id="ltvFooter"></div></div>`;
    m.addEventListener('click', e => { if (e.target === m) m.classList.remove('open'); });
    document.body.appendChild(m);
  }
  document.getElementById('ltvTitle').textContent = 'Request #' + r.id;
  document.getElementById('ltvCycle').innerHTML = cycleStepHTML(r);
  document.getElementById('ltvBody').innerHTML = detailBodyHTML(r);
  let fb = '';
  if (fromId) fb += `<button class="btn btn-secondary" onclick="openView(${fromId})">&#x2190; Back to #${fromId}</button>`;
  fb += `<button class="btn btn-secondary" onclick="document.getElementById('ltViewModal').classList.remove('open')">Close</button>`;
  if (canLinkFrom(u, r)) fb += `<button class="btn btn-orange" onclick="startFollowup(${r.id})">&#x21AA; Create Follow-up</button>`;
  document.getElementById('ltvFooter').innerHTML = fb;
  m.classList.add('open');
}

function showPhoto(src) {
  const o = document.createElement('div');
  o.className = 'photo-overlay';
  o.innerHTML = `<img src="${src}" alt="photo">`;
  o.onclick = () => o.remove();
  document.body.appendChild(o);
}

function compressImage(file, maxDim = 900, q = 0.6) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onerror = rej;
    fr.onload = () => {
      const img = new Image();
      img.onerror = rej;
      img.onload = () => {
        const sc = Math.min(1, maxDim / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL('image/jpeg', q));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

// ── Date helpers ─────────────────────────────────────────────
function fmtDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' }) + ' ' + d.toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit' });
}
function fmtDateShort(ts) { return new Date(ts).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' }); }

// ── Sidebar / badges / toast ─────────────────────────────────
function setNavActive(page) {
  document.querySelectorAll('.nav-item').forEach(el => el.classList.toggle('active', el.dataset.page === page));
}
function refreshBadges() {
  const u = getUser();
  const reqs = getRequests().filter(r => canSee(u, r));
  const myAction = u.role === 'gate' ? reqs.filter(r => gateAction(u, r)).length : reqs.filter(r => canActOn(u, r)).length;
  const penBadge = document.getElementById('badge-pending');
  const actBadge = document.getElementById('badge-action');
  if (penBadge) penBadge.textContent = reqs.filter(r => !['finished','archived','rejected'].includes(r.status)).length;
  if (actBadge) actBadge.textContent = myAction;
}
function toast(msg, type = '') {
  let c = document.querySelector('.toast-container');
  if (!c) { c = document.createElement('div'); c.className = 'toast-container'; document.body.appendChild(c); }
  const t = document.createElement('div');
  t.className = 'toast ' + type; t.textContent = msg;
  c.appendChild(t);
  setTimeout(() => t.remove(), 3500);
}
function toggleMenu() {
  const s = document.getElementById('sidebar'), o = document.getElementById('sbOverlay');
  if (s) s.classList.toggle('open');
  if (o) o.classList.toggle('show');
}

function renderSidebar(activePage) {
  const u = requireAuth();
  const isGate = u.role === 'gate';
  const showAction = ['coordinator','dept_manager','safety'].includes(u.role);
  const roleLabel = { coordinator:'Coordinator', dept_manager:'Manager', safety:'Safety Officer', requester:'User', gate:'Gate Officer' }[u.role] || u.role;
  const avatarColor = { coordinator:'coord', dept_manager:'manager', safety:'safety', requester:'', gate:'safety' }[u.role] || '';
  const nav = isGate ? `
      <div class="nav-section-label">Gate</div>
      <a class="nav-item" data-page="gate" href="gate.html"><span class="icon">&#x1F6AA;</span> Gate Confirmations <span class="nav-badge" id="badge-action">0</span></a>
      <a class="nav-item" data-page="finished" href="finished.html"><span class="icon">&#x2705;</span> Completed</a>` : `
      <div class="nav-section-label">Main</div>
      <a class="nav-item" data-page="dashboard" href="dashboard.html"><span class="icon">&#x1F4CA;</span> Dashboard</a>
      <div class="nav-section-label">Requests</div>
      <a class="nav-item" data-page="pending" href="pending.html"><span class="icon">&#x1F550;</span> ${u.role === 'requester' ? 'My Requests' : 'All Requests'} <span class="nav-badge orange" id="badge-pending">0</span></a>
      ${showAction ? `<a class="nav-item" data-page="action" href="pending.html?filter=action"><span class="icon">&#x270D;&#xFE0F;</span> Needs My Action <span class="nav-badge" id="badge-action">0</span></a>` : ''}
      <a class="nav-item" data-page="finished" href="finished.html"><span class="icon">&#x2705;</span> Finished</a>
      <a class="nav-item" data-page="archive" href="archive.html"><span class="icon">&#x1F5C2;&#xFE0F;</span> Archive</a>`;
  return `
  <button class="menu-btn" onclick="toggleMenu()" aria-label="Menu">&#x2630;</button>
  <div class="sidebar-overlay" id="sbOverlay" onclick="toggleMenu()"></div>
  <div class="sidebar" id="sidebar">
    <div class="sidebar-logo">
      <div class="icon">&#x1F69A;</div>
      <div><div class="name">LogiTrack</div><div class="sub">Logistics Mgmt</div></div>
    </div>
    <nav class="sidebar-nav">${nav}</nav>
    <div class="sidebar-footer">
      <div class="user-chip">
        <div class="user-avatar ${avatarColor}">${u.username[0].toUpperCase()}</div>
        <div class="user-info"><div class="uname">${u.display || u.username}</div><div class="urole">${u.dept} &middot; ${roleLabel}</div></div>
      </div>
      <div class="mode-tag" style="${CLOUD_ERROR ? 'color:var(--accent-orange)' : ''}">${MODE === 'cloud' ? '&#x2601; Cloud sync on' : (CLOUD_ERROR ? '&#x26A0; Cloud sync FAILED (' + esc(CLOUD_ERROR) + ') — using this browser only' : '&#x1F4BE; Demo: this browser only')}</div>
      <button class="btn-logout" onclick="logout()">&#x21A0; Logout</button>
    </div>
  </div>`;
}

// ── Phone: label table cells so rows become cards ────────────
function labelTables() {
  document.querySelectorAll('table.data-table').forEach(t => {
    const heads = [...t.querySelectorAll('thead th')].map(h => h.textContent.trim());
    t.querySelectorAll('tbody tr').forEach(tr => {
      [...tr.children].forEach((td, i) => {
        if (!td.hasAttribute('colspan') && !td.dataset.label) td.dataset.label = heads[i] || '';
      });
    });
  });
}

// ── Page bootstrap: load data first, then run the page's app script ──
if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', async () => {
    const apps = document.querySelectorAll('script[type="text/lt-app"]');
    if (!apps.length) return;
    const ld = document.createElement('div');
    ld.className = 'lt-loading'; ld.textContent = 'Loading…';
    document.body.appendChild(ld);
    await initData();
    ld.remove();
    if (CLOUD_ERROR) setTimeout(() => toast('Cloud sync failed: ' + CLOUD_ERROR + '. Data is NOT shared between devices.', 'error'), 600);
    apps.forEach(el => {
      const s = document.createElement('script');
      s.textContent = el.textContent;
      document.body.appendChild(s);
    });
    labelTables();
    document.querySelectorAll('table.data-table tbody').forEach(tb =>
      new MutationObserver(labelTables).observe(tb, { childList: true }));
  });
}
