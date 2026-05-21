// app.js — Museum Capture Tool
// State machine: sessions → gallery → case_id → case_photo → obj_count → obj_photos → order → done
import { DB } from './db.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────
let _uid = Date.now();
const uid  = () => `${++_uid}`;
const pad3 = n => String(n).padStart(3, '0');
const qs   = s => document.querySelector(s);
const el   = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };

// ─── State ────────────────────────────────────────────────────────────────────
let state = {
  screen: 'sessions',    // sessions | gallery | case_id | case_photo | obj_count | obj_photos | order | done
  sessions: [],          // list of saved session summaries
  session: null,         // active session object
  caseIdx: null,         // index of current case being edited
  objIdx: null,          // index of current object being edited
  tab: 'summary',        // done screen tabs
  toast: null,
  _toastTimer: null,
};

// Session shape:
// { id, galleryId, galleryDesc, galleryPhoto:__ref__|null, createdAt, updatedAt,
//   cases: [{ id, desc, photo, objCount, objects:[{id,photo,labelPhoto,gender,notes}] }],
//   caseOrder: [indices] }

// ─── Autosave ─────────────────────────────────────────────────────────────────
async function autosave() {
  if (!state.session) return;
  state.session.updatedAt = new Date().toISOString();
  await DB.saveSession(state.session);
}

async function savePhoto(key, photoData) {
  if (!state.session) return;
  await DB.savePhoto(state.session.id, key, photoData);
}

// ─── Toast ────────────────────────────────────────────────────────────────────
function toast(msg, isError = false) {
  if (state._toastTimer) clearTimeout(state._toastTimer);
  state.toast = { msg, isError };
  render();
  state._toastTimer = setTimeout(() => { state.toast = null; render(); }, 2800);
}

// ─── Navigation ───────────────────────────────────────────────────────────────
function goto(screen, opts = {}) {
  state.screen = screen;
  if (opts.caseIdx !== undefined) state.caseIdx = opts.caseIdx;
  if (opts.objIdx  !== undefined) state.objIdx  = opts.objIdx;
  if (opts.tab     !== undefined) state.tab     = opts.tab;
  render();
}

// ─── Sessions screen ──────────────────────────────────────────────────────────
async function loadSessions() {
  state.sessions = await DB.getAllSessions();
  state.sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  render();
}

async function newSession() {
  const session = {
    id: uid(),
    galleryId: '',
    galleryDesc: '',
    galleryPhoto: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    cases: [],
    caseOrder: [],
  };
  state.session = session;
  await DB.saveSession(session);
  goto('gallery');
}

async function openSession(id) {
  const session = await DB.getSession(id);
  if (!session) { toast('Session not found', true); return; }
  state.session = session;
  // Restore photos for current view on demand
  goto('order');
}

async function deleteSession(id) {
  if (!confirm('Delete this session? This cannot be undone.')) return;
  await DB.deleteSession(id);
  await loadSessions();
}

// ─── Gallery screen ───────────────────────────────────────────────────────────
async function setGalleryField(field, value) {
  state.session[field] = value;
  await autosave();
}

async function setGalleryPhoto(photoData) {
  state.session.galleryPhoto = photoData ? '__ref__' : null;
  await autosave();
  if (photoData) await savePhoto('gallery', photoData);
  render();
}

// ─── Case screens ─────────────────────────────────────────────────────────────
async function addCase(caseId, desc) {
  const c = { id: caseId, desc, photo: null, objCount: 1, objects: [] };
  state.session.cases.push(c);
  const idx = state.session.cases.length - 1;
  state.session.caseOrder = state.session.cases.map((_, i) => i);
  await autosave();
  goto('case_photo', { caseIdx: idx });
}

async function setCaseField(idx, field, value) {
  state.session.cases[idx][field] = value;
  await autosave();
}

async function setCasePhoto(idx, photoData) {
  state.session.cases[idx].photo = photoData ? '__ref__' : null;
  await autosave();
  if (photoData) await savePhoto(`case_${idx}`, photoData);
  render();
}

async function setObjCount(caseIdx, count) {
  const c = state.session.cases[caseIdx];
  c.objCount = count;
  // Grow or shrink objects array
  while (c.objects.length < count) c.objects.push({ id: uid(), photo: null, labelPhoto: null, gender: null, notes: '' });
  while (c.objects.length > count) c.objects.pop();
  await autosave();
  render();
}

async function setObjPhoto(caseIdx, objIdx, field, photoData) {
  state.session.cases[caseIdx].objects[objIdx][field] = photoData ? '__ref__' : null;
  await autosave();
  const key = field === 'photo' ? `case_${caseIdx}_obj_${objIdx}` : `case_${caseIdx}_obj_${objIdx}_label`;
  if (photoData) await savePhoto(key, photoData);
  render();
}

async function setObjGender(caseIdx, objIdx, gender) {
  state.session.cases[caseIdx].objects[objIdx].gender = gender;
  await autosave();
  render();
}

async function setObjNotes(caseIdx, objIdx, notes) {
  state.session.cases[caseIdx].objects[objIdx].notes = notes;
  await autosave();
}

async function moveCaseOrder(from, to) {
  const order = [...state.session.caseOrder];
  const [item] = order.splice(from, 1);
  order.splice(to, 0, item);
  state.session.caseOrder = order;
  await autosave();
  render();
}

// ─── Object completeness ──────────────────────────────────────────────────────
function objComplete(obj) {
  return obj.photo && obj.labelPhoto && obj.gender;
}
function caseComplete(c) {
  return c.photo && c.objects.length > 0 && c.objects.every(objComplete);
}

// ─── Photo helper: load from DB ───────────────────────────────────────────────
const _photoCache = {};
async function getPhotoUrl(key) {
  if (_photoCache[key]) return _photoCache[key];
  const rec = await DB.getPhoto(state.session.id, key);
  if (rec) { _photoCache[key] = rec.dataUrl; return rec.dataUrl; }
  return null;
}

// ─── Photo capture component ──────────────────────────────────────────────────
function photoZone(container, photoRef, onCapture, onClear) {
  container.innerHTML = '';
  const zone = el('div', `photo-zone${photoRef ? ' captured' : ''}`);

  if (photoRef) {
    // Show spinner then load
    const img = el('img');
    img.alt = 'capture';
    img.src = '';
    const spinner = el('div', 'spinner');
    zone.appendChild(spinner);
    zone.appendChild(img);
    // Load from cache/DB
    (async () => {
      const url = _photoCache[photoRef] || null;
      if (url) { img.src = url; spinner.remove(); }
      // else already have dataUrl stored in cache keyed by arbitrary key
      // For simplicity, onCapture passes dataUrl which we cache
    })();

    const retake = el('button', 'photo-retake', '↺ Retake');
    retake.onclick = e => { e.stopPropagation(); onClear(); };
    const check = el('div', 'photo-check', '✓');
    zone.appendChild(retake);
    zone.appendChild(check);
  } else {
    zone.innerHTML = `<div class="photo-icon">📷</div>
      <div class="photo-prompt">Tap to photograph</div>
      <div class="photo-hint">Opens camera</div>`;
  }

  const input = el('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.setAttribute('capture', 'environment');

  input.onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    const dataUrl = await compressImage(file, 1400, 0.82);
    _photoCache[`_latest_${Date.now()}`] = dataUrl; // temp
    onCapture({ dataUrl, name: file.name, type: 'image/jpeg' }, dataUrl);
    zone.className = 'photo-zone captured';
    const img = zone.querySelector('img') || el('img');
    img.src = dataUrl;
    img.alt = 'capture';
    if (!zone.contains(img)) zone.appendChild(img);
    const spinner = zone.querySelector('.spinner');
    if (spinner) spinner.remove();
    const retake = zone.querySelector('.photo-retake') || el('button', 'photo-retake', '↺ Retake');
    retake.onclick = e2 => { e2.stopPropagation(); onClear(); };
    if (!zone.contains(retake)) zone.appendChild(retake);
    const check = zone.querySelector('.photo-check') || el('div', 'photo-check', '✓');
    if (!zone.contains(check)) zone.appendChild(check);
  };

  zone.onclick = () => input.click();
  zone.appendChild(input);
  container.appendChild(zone);

  // If we have a photo ref, try to load and show it
  if (photoRef && _photoCache[photoRef]) {
    const img = zone.querySelector('img');
    if (img) img.src = _photoCache[photoRef];
    const spinner = zone.querySelector('.spinner');
    if (spinner) spinner.remove();
  }
}

// ─── Image compression ────────────────────────────────────────────────────────
function compressImage(file, maxDim, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      let w = img.width, h = img.height;
      if (w > maxDim || h > maxDim) {
        if (w > h) { h = Math.round(h * maxDim / w); w = maxDim; }
        else       { w = Math.round(w * maxDim / h); h = maxDim; }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = reject;
    img.src = url;
  });
}

// ─── Breadcrumb ───────────────────────────────────────────────────────────────
function breadcrumb(parts) {
  const bc = qs('.breadcrumb');
  if (!bc) return;
  bc.innerHTML = parts.map((p, i) =>
    i < parts.length - 1
      ? `<span>${p}</span><span class="bc-sep">›</span>`
      : `<span class="bc-cur">${p}</span>`
  ).join('');
}

function setBadge(text) {
  const b = qs('.header-badge');
  if (b) b.textContent = text;
}

function setProgress(pct) {
  const f = qs('.progress-fill');
  if (f) f.style.width = pct + '%';
}

// ─── Render ───────────────────────────────────────────────────────────────────
function render() {
  const app = qs('#app');

  // Toast
  let toastEl = qs('.toast');
  if (state.toast) {
    if (!toastEl) { toastEl = el('div', `toast${state.toast.isError ? ' error' : ''}`); app.appendChild(toastEl); }
    toastEl.textContent = state.toast.msg;
    toastEl.className = `toast${state.toast.isError ? ' error' : ''}`;
  } else {
    if (toastEl) toastEl.remove();
  }

  // Header badge
  const s = state.session;
  if (s) setBadge(s.galleryId || 'New Session');

  // Route
  switch (state.screen) {
    case 'sessions':   renderSessions(); break;
    case 'gallery':    renderGallery(); break;
    case 'case_id':    renderCaseId(); break;
    case 'case_photo': renderCasePhoto(); break;
    case 'obj_count':  renderObjCount(); break;
    case 'obj_photos': renderObjPhotos(); break;
    case 'order':      renderOrder(); break;
    case 'done':       renderDone(); break;
  }
}

// ─── Screen: Sessions ─────────────────────────────────────────────────────────
function renderSessions() {
  breadcrumb(['Sessions']);
  setProgress(0);
  setBadge('');

  const screen = el('div', 'screen');

  const tag = el('div', 'step-tag');
  tag.innerHTML = `<div class="step-num">⊞</div><span class="step-label">Museum Capture</span>`;
  screen.appendChild(tag);

  const title = el('div', 'step-title', 'Sessions');
  screen.appendChild(title);

  if (state.sessions.length === 0) {
    const empty = el('div', 'empty');
    empty.innerHTML = `<div class="empty-icon">🏛</div>
      <div class="empty-title">No sessions yet</div>
      <div class="empty-text">Start a new session for each museum visit or gallery.</div>`;
    screen.appendChild(empty);
  } else {
    const list = el('div', 'sessions-list');
    state.sessions.forEach(s => {
      const card = el('div', 'session-card');
      const totalObjs = (s.cases || []).reduce((a, c) => a + (c.objects || []).length, 0);
      const date = new Date(s.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      card.innerHTML = `
        <div class="session-name">${s.galleryId || 'Unnamed Gallery'}</div>
        <div class="session-meta">${date} · ${(s.cases||[]).length} cases · ${totalObjs} objects</div>
        ${s.galleryDesc ? `<div class="session-meta" style="margin-top:4px;font-style:italic">${s.galleryDesc.slice(0,80)}${s.galleryDesc.length>80?'…':''}</div>` : ''}
        <div class="session-stats">
          <button class="btn btn-secondary" style="padding:6px 10px;font-size:9px;width:auto" data-open="${s.id}">Open →</button>
          <button class="btn btn-danger" style="padding:6px 10px;font-size:9px;width:auto" data-del="${s.id}">Delete</button>
        </div>`;
      list.appendChild(card);
    });
    screen.appendChild(list);
  }

  screen.appendChild(el('hr'));
  const newBtn = el('button', 'btn btn-primary', '+ New Session');
  newBtn.onclick = newSession;
  screen.appendChild(newBtn);

  swapScreen(screen);

  // Wire events after DOM insertion
  qs('.sessions-list')?.querySelectorAll('[data-open]').forEach(b => {
    b.onclick = e => { e.stopPropagation(); openSession(b.dataset.open); };
  });
  qs('.sessions-list')?.querySelectorAll('[data-del]').forEach(b => {
    b.onclick = e => { e.stopPropagation(); deleteSession(b.dataset.del); };
  });
}

// ─── Screen: Gallery ──────────────────────────────────────────────────────────
function renderGallery() {
  breadcrumb(['Sessions', 'Gallery Setup']);
  setProgress(5);

  const s = state.session;
  const screen = el('div', 'screen');

  screen.innerHTML = `
    <div class="step-tag"><div class="step-num">0</div><span class="step-label">Step 0 — Gallery</span></div>
    <div class="step-title">Gallery Setup</div>
    <p class="step-hint">Record the gallery reference, a brief description, and an overview photograph.</p>
    <div class="field">
      <label>Gallery ID / Reference</label>
      <input type="text" id="gid" placeholder="e.g. G-04, East Wing, Room 12" value="${esc(s.galleryId)}">
    </div>
    <div class="field">
      <label>Description</label>
      <textarea id="gdesc" placeholder="Brief description of the gallery and its collection focus…">${esc(s.galleryDesc)}</textarea>
    </div>
    <div class="field"><label>Gallery Photograph</label><div id="gphoto-zone"></div></div>
    <div class="btn-row">
      <button class="btn btn-secondary" id="back-sessions">← Sessions</button>
      <button class="btn btn-primary" id="gallery-next" ${s.galleryId ? '' : 'disabled'}>Begin Recording →</button>
    </div>`;

  swapScreen(screen);

  photoZone(
    qs('#gphoto-zone'),
    s.galleryPhoto,
    (photoData, dataUrl) => { _photoCache['gallery'] = dataUrl; setGalleryPhoto(photoData); },
    () => setGalleryPhoto(null)
  );

  qs('#gid').oninput = e => {
    setGalleryField('galleryId', e.target.value);
    qs('#gallery-next').disabled = !e.target.value.trim();
    setBadge(e.target.value || 'New Session');
  };
  qs('#gdesc').oninput = e => setGalleryField('galleryDesc', e.target.value);
  qs('#back-sessions').onclick = () => goto('sessions');
  qs('#gallery-next').onclick = () => {
    if (s.cases.length > 0) goto('case_id');
    else goto('case_id');
  };
}

// ─── Screen: Case ID ──────────────────────────────────────────────────────────
function renderCaseId() {
  const s = state.session;
  const caseNum = s.cases.length + 1;
  breadcrumb(['Sessions', s.galleryId || '—', `Case ${pad3(caseNum)}`]);
  setProgress(15);

  const screen = el('div', 'screen');
  screen.innerHTML = `
    <div class="step-tag"><div class="step-num">1</div><span class="step-label">Step 1 — Display Case</span></div>
    <div class="step-title">Case ${pad3(caseNum)}</div>
    <p class="step-hint">Assign a reference ID to this display case and note its contents or theme.</p>
    <div class="field">
      <label>Case ID / Reference</label>
      <input type="text" id="cid" placeholder="e.g. DC-${pad3(caseNum)}, Case A">
    </div>
    <div class="field">
      <label>Brief Description</label>
      <textarea id="cdesc" placeholder="e.g. Surgical instruments, 19th century…"></textarea>
    </div>
    <div class="btn-row">
      <button class="btn btn-secondary" id="back-gallery">← Gallery</button>
      <button class="btn btn-primary" id="case-next" disabled>Next: Photograph →</button>
    </div>`;

  if (s.cases.length > 0) {
    const divider = el('hr');
    screen.appendChild(divider);
    const skip = el('button', 'btn btn-secondary', '→ Review Case Order');
    skip.onclick = () => goto('order');
    screen.appendChild(skip);
  }

  swapScreen(screen);

  qs('#cid').oninput = e => {
    qs('#case-next').disabled = !e.target.value.trim();
  };
  qs('#back-gallery').onclick = () => goto('gallery');
  qs('#case-next').onclick = () => {
    const id = qs('#cid').value.trim();
    const desc = qs('#cdesc').value.trim();
    addCase(id, desc);
  };
}

// ─── Screen: Case Photo ───────────────────────────────────────────────────────
function renderCasePhoto() {
  const s = state.session;
  const c = s.cases[state.caseIdx];
  breadcrumb(['Sessions', s.galleryId || '—', c.id, 'Overview Photo']);
  setProgress(25);

  const screen = el('div', 'screen');
  screen.innerHTML = `
    <div class="step-tag"><div class="step-num">2</div><span class="step-label">Step 2 — Case Overview</span></div>
    <div class="step-title">${esc(c.id)}</div>
    <p class="step-hint">Capture an overview photograph of the entire display case.</p>
    <div class="field"><label>Display Case Photograph</label><div id="cphoto-zone"></div></div>
    <div class="btn-row">
      <button class="btn btn-secondary" id="back-caseid">← Case ID</button>
      <button class="btn btn-primary" id="cphoto-next" ${c.photo ? '' : 'disabled'}>Next: Count Objects →</button>
    </div>`;

  swapScreen(screen);

  const photoKey = `case_${state.caseIdx}`;
  photoZone(
    qs('#cphoto-zone'),
    c.photo,
    (photoData, dataUrl) => {
      _photoCache[photoKey] = dataUrl;
      setCasePhoto(state.caseIdx, photoData);
      qs('#cphoto-next').disabled = false;
    },
    () => { setCasePhoto(state.caseIdx, null); qs('#cphoto-next').disabled = true; }
  );
  if (c.photo && _photoCache[photoKey]) {
    const img = qs('#cphoto-zone img');
    if (img) img.src = _photoCache[photoKey];
  }

  qs('#back-caseid').onclick = () => goto('case_id');
  qs('#cphoto-next').onclick = () => goto('obj_count', { caseIdx: state.caseIdx });
}

// ─── Screen: Object Count ─────────────────────────────────────────────────────
function renderObjCount() {
  const s = state.session;
  const c = s.cases[state.caseIdx];
  const count = c.objCount || 1;
  breadcrumb(['Sessions', s.galleryId || '—', c.id, 'Object Count']);
  setProgress(35);

  const screen = el('div', 'screen');
  screen.innerHTML = `
    <div class="step-tag"><div class="step-num">3</div><span class="step-label">Step 3 — Object Count</span></div>
    <div class="step-title">${esc(c.id)}</div>
    <p class="step-hint">How many objects are present in this display case?</p>
    <div class="stepper">
      <button class="stepper-btn" id="count-dec" ${count <= 1 ? 'disabled' : ''}>−</button>
      <div class="stepper-val" id="count-val">${count}</div>
      <button class="stepper-btn" id="count-inc">+</button>
    </div>
    <p style="font-size:11px;color:#888;text-align:center">${count} object${count !== 1 ? 's' : ''} in this case</p>
    <div class="btn-row">
      <button class="btn btn-secondary" id="back-cphoto">← Case Photo</button>
      <button class="btn btn-primary" id="count-next">Begin Photographing →</button>
    </div>`;

  swapScreen(screen);

  let cur = count;
  const update = n => {
    cur = Math.max(1, Math.min(99, n));
    qs('#count-val').textContent = cur;
    qs('#count-dec').disabled = cur <= 1;
    qs('#count-next').previousSibling; // rerender label
    setObjCount(state.caseIdx, cur);
  };
  qs('#count-dec').onclick = () => update(cur - 1);
  qs('#count-inc').onclick = () => update(cur + 1);
  qs('#back-cphoto').onclick = () => goto('case_photo', { caseIdx: state.caseIdx });
  qs('#count-next').onclick = () => goto('obj_photos', { caseIdx: state.caseIdx, objIdx: 0 });
}

// ─── Screen: Object Photos ────────────────────────────────────────────────────
function renderObjPhotos() {
  const s = state.session;
  const c = s.cases[state.caseIdx];
  const objIdx = state.objIdx;
  const obj = c.objects[objIdx];
  const total = c.objects.length;
  const isLast = objIdx === total - 1;
  const complete = objComplete(obj);

  breadcrumb(['Sessions', s.galleryId || '—', c.id, `Object ${pad3(objIdx + 1)}`]);
  setProgress(40 + Math.round((objIdx / total) * 40));

  const screen = el('div', 'screen');
  screen.innerHTML = `
    <div class="step-tag"><div class="step-num">4–6</div><span class="step-label">Steps 4–6 — Object ${pad3(objIdx+1)} of ${pad3(total)}</span></div>
    <div class="step-title">${esc(c.id)} — Object ${pad3(objIdx + 1)}</div>
    <div id="obj-nav" class="obj-nav"></div>
    <div class="field"><label>Object Photograph</label><div id="obj-photo-zone"></div></div>
    <div class="field"><label>Label Photograph</label><div id="label-photo-zone"></div></div>
    <div class="field">
      <label>Classify Object</label>
      <div class="gender-grid">
        <div class="gender-btn${obj.gender==='male'?' sel-male':''}" data-g="male"><span class="gender-icon">♂</span>Male</div>
        <div class="gender-btn${obj.gender==='female'?' sel-female':''}" data-g="female"><span class="gender-icon">♀</span>Female</div>
        <div class="gender-btn${obj.gender==='agnostic'?' sel-agnostic':''}" data-g="agnostic"><span class="gender-icon">◎</span>Agnostic</div>
      </div>
    </div>
    <button class="notes-toggle" id="notes-toggle">${obj.notes ? '▾ Notes' : '+ Add note'}</button>
    <div id="notes-field" style="display:${obj.notes?'block':'none'}">
      <div class="field">
        <label>Notes</label>
        <textarea id="obj-notes" placeholder="Optional observations…">${esc(obj.notes||'')}</textarea>
      </div>
    </div>
    <div class="btn-row">
      <button class="btn btn-secondary" id="obj-back">${objIdx > 0 ? '← Prev' : '← Count'}</button>
      <button class="btn btn-primary" id="obj-next" ${complete ? '' : 'disabled'}>${isLast ? 'Review Order →' : 'Next Object →'}</button>
    </div>`;

  swapScreen(screen);

  // Nav dots
  const nav = qs('#obj-nav');
  c.objects.forEach((o, i) => {
    const dot = el('div', `obj-dot${i===objIdx?' active':''}${objComplete(o)&&i!==objIdx?' done':''}`, pad3(i+1));
    dot.onclick = () => goto('obj_photos', { caseIdx: state.caseIdx, objIdx: i });
    nav.appendChild(dot);
  });

  // Object photo
  const objPhotoKey = `case_${state.caseIdx}_obj_${objIdx}`;
  photoZone(
    qs('#obj-photo-zone'),
    obj.photo,
    (photoData, dataUrl) => {
      _photoCache[objPhotoKey] = dataUrl;
      setObjPhoto(state.caseIdx, objIdx, 'photo', photoData);
      checkNextBtn();
    },
    () => { setObjPhoto(state.caseIdx, objIdx, 'photo', null); checkNextBtn(); }
  );
  if (obj.photo && _photoCache[objPhotoKey]) {
    const img = qs('#obj-photo-zone img');
    if (img) img.src = _photoCache[objPhotoKey];
  }

  // Label photo
  const labelPhotoKey = `case_${state.caseIdx}_obj_${objIdx}_label`;
  photoZone(
    qs('#label-photo-zone'),
    obj.labelPhoto,
    (photoData, dataUrl) => {
      _photoCache[labelPhotoKey] = dataUrl;
      setObjPhoto(state.caseIdx, objIdx, 'labelPhoto', photoData);
      checkNextBtn();
    },
    () => { setObjPhoto(state.caseIdx, objIdx, 'labelPhoto', null); checkNextBtn(); }
  );
  if (obj.labelPhoto && _photoCache[labelPhotoKey]) {
    const img = qs('#label-photo-zone img');
    if (img) img.src = _photoCache[labelPhotoKey];
  }

  function checkNextBtn() {
    const o = state.session.cases[state.caseIdx].objects[state.objIdx];
    qs('#obj-next').disabled = !objComplete(o);
  }

  // Gender
  qs('.gender-grid').onclick = e => {
    const btn = e.target.closest('[data-g]');
    if (!btn) return;
    setObjGender(state.caseIdx, objIdx, btn.dataset.g);
    qs('.gender-grid').querySelectorAll('.gender-btn').forEach(b => {
      b.className = `gender-btn${b.dataset.g === btn.dataset.g ? ` sel-${btn.dataset.g}` : ''}`;
    });
    checkNextBtn();
  };

  // Notes
  qs('#notes-toggle').onclick = () => {
    const field = qs('#notes-field');
    const visible = field.style.display !== 'none';
    field.style.display = visible ? 'none' : 'block';
    qs('#notes-toggle').textContent = visible ? '+ Add note' : '▾ Notes';
  };
  qs('#obj-notes').oninput = e => setObjNotes(state.caseIdx, objIdx, e.target.value);

  // Nav
  qs('#obj-back').onclick = () => {
    if (objIdx > 0) goto('obj_photos', { caseIdx: state.caseIdx, objIdx: objIdx - 1 });
    else goto('obj_count', { caseIdx: state.caseIdx });
  };
  qs('#obj-next').onclick = () => {
    if (isLast) goto('order');
    else goto('obj_photos', { caseIdx: state.caseIdx, objIdx: objIdx + 1 });
  };
}

// ─── Screen: Order ────────────────────────────────────────────────────────────
function renderOrder() {
  const s = state.session;
  breadcrumb(['Sessions', s.galleryId || '—', 'Case Order']);
  setProgress(85);

  const order = s.caseOrder.length === s.cases.length
    ? s.caseOrder
    : s.cases.map((_, i) => i);

  const screen = el('div', 'screen');

  const incomplete = s.cases.filter(c => !caseComplete(c));

  screen.innerHTML = `
    <div class="step-tag"><div class="step-num">7</div><span class="step-label">Step 7 — Case Order</span></div>
    <div class="step-title">Arrange Cases</div>
    <p class="step-hint">Set the spatial order of cases as they appear in the gallery. Use arrows to reorder.</p>
    ${incomplete.length > 0 ? `<div class="incomplete-banner">⚠ ${incomplete.length} case${incomplete.length>1?'s':''} incomplete: ${incomplete.map(c=>c.id).join(', ')}</div>` : ''}
    <div class="case-list" id="case-order-list"></div>
    <hr>
    <button class="btn btn-secondary" id="add-case">+ Add Another Case</button>
    <button class="btn btn-primary" id="order-done">Complete Session →</button>`;

  swapScreen(screen);

  const list = qs('#case-order-list');
  order.forEach((ci, pos) => {
    const c = s.cases[ci];
    const m = c.objects.filter(o => o.gender === 'male').length;
    const f = c.objects.filter(o => o.gender === 'female').length;
    const a = c.objects.filter(o => o.gender === 'agnostic').length;
    const inc = c.objects.filter(o => !objComplete(o)).length;

    const card = el('div', 'case-card');
    card.innerHTML = `
      <div class="case-order">${pos + 1}</div>
      <div class="case-info">
        <div class="case-name">${esc(c.id)}</div>
        ${c.desc ? `<div class="case-desc">${esc(c.desc)}</div>` : ''}
        <div class="case-pills">
          ${m > 0 ? `<span class="pill pill-m">♂ ${m}</span>` : ''}
          ${f > 0 ? `<span class="pill pill-f">♀ ${f}</span>` : ''}
          ${a > 0 ? `<span class="pill pill-a">◎ ${a}</span>` : ''}
          ${inc > 0 ? `<span class="pill pill-i">⚠ ${inc}</span>` : ''}
        </div>
      </div>
      <div class="case-arrows">
        <button data-up="${pos}" ${pos === 0 ? 'disabled' : ''}>↑</button>
        <button data-dn="${pos}" ${pos === order.length - 1 ? 'disabled' : ''}>↓</button>
      </div>`;

    // Edit case button on tap
    card.querySelector('.case-info').onclick = () => {
      goto('obj_photos', { caseIdx: ci, objIdx: 0 });
    };

    list.appendChild(card);
  });

  list.onclick = e => {
    const up = e.target.dataset.up;
    const dn = e.target.dataset.dn;
    if (up !== undefined) moveCaseOrder(parseInt(up), parseInt(up) - 1);
    if (dn !== undefined) moveCaseOrder(parseInt(dn), parseInt(dn) + 1);
  };

  qs('#add-case').onclick = () => goto('case_id');
  qs('#order-done').onclick = () => goto('done', { tab: 'summary' });
}

// ─── Screen: Done ─────────────────────────────────────────────────────────────
function renderDone() {
  const s = state.session;
  breadcrumb(['Sessions', s.galleryId || '—', 'Complete']);
  setProgress(100);

  const totalObjs = s.cases.reduce((a, c) => a + c.objects.length, 0);
  const byGender = { male: 0, female: 0, agnostic: 0 };
  s.cases.forEach(c => c.objects.forEach(o => { if (o.gender) byGender[o.gender]++; }));
  const totalPhotos = (s.galleryPhoto ? 1 : 0) +
    s.cases.reduce((a, c) => a + (c.photo ? 1 : 0) + c.objects.reduce((b, o) => b + (o.photo?1:0) + (o.labelPhoto?1:0), 0), 0);

  const screen = el('div', 'screen');
  screen.innerHTML = `
    <div class="tabs">
      <button class="tab${state.tab==='summary'?' active':''}" data-tab="summary">Summary</button>
      <button class="tab${state.tab==='structure'?' active':''}" data-tab="structure">Structure</button>
      <button class="tab${state.tab==='export'?' active':''}" data-tab="export">Export</button>
    </div>`;

  // Tab content container
  const tabContent = el('div');
  tabContent.style.cssText = 'padding:0;display:contents';

  if (state.tab === 'summary') {
    tabContent.innerHTML = `
      <div class="step-tag" style="margin-top:0"><div class="step-num">✓</div><span class="step-label">Session Complete</span></div>
      <div class="step-title">${esc(s.galleryId)}</div>
      ${s.galleryDesc ? `<p class="step-hint">${esc(s.galleryDesc)}</p>` : ''}
      <div class="stats-grid">
        <div class="stat-box"><div class="stat-num">${s.cases.length}</div><div class="stat-lbl">Cases</div></div>
        <div class="stat-box"><div class="stat-num">${totalObjs}</div><div class="stat-lbl">Objects</div></div>
        <div class="stat-box"><div class="stat-num">${totalPhotos}</div><div class="stat-lbl">Photos</div></div>
        <div class="stat-box"><div class="stat-num">${Object.values(byGender).reduce((a,b)=>a+b,0)}</div><div class="stat-lbl">Classified</div></div>
      </div>
      <div style="display:flex;gap:8px">
        ${[['male','♂',byGender.male,'--male'],['female','♀',byGender.female,'--female'],['agnostic','◎',byGender.agnostic,'--agnostic']].map(([k,icon,n,v])=>`
        <div style="flex:1;background:var(--paper);border:1px solid var(--border);border-radius:4px;padding:12px;text-align:center">
          <div style="font-size:22px">${icon}</div>
          <div style="font-family:'Playfair Display',serif;font-size:28px">${n}</div>
          <div style="font-size:9px;letter-spacing:0.15em;text-transform:uppercase;color:#888;margin-top:2px">${k}</div>
        </div>`).join('')}
      </div>
      <button class="btn btn-secondary" id="back-order">← Edit Order</button>`;
  } else if (state.tab === 'structure') {
    tabContent.innerHTML = `
      <div class="step-tag" style="margin-top:0"><div class="step-num">⊞</div><span class="step-label">Folder Structure</span></div>
      <div class="step-title">Export Preview</div>
      <p class="step-hint">Files will be named to mirror this structure. Your ZIP will contain this layout.</p>
      <div class="tree" id="tree-view"></div>`;
  } else {
    tabContent.innerHTML = `
      <div class="step-tag" style="margin-top:0"><div class="step-num">↓</div><span class="step-label">Export</span></div>
      <div class="step-title">Download Data</div>
      <p class="step-hint">Downloads a ZIP file containing all photographs in a structured folder hierarchy, plus a JSON manifest. Requires internet for JSZip library if not cached.</p>
      <button class="btn btn-primary" id="export-btn">⬇ Download ZIP</button>
      <button class="btn btn-secondary" id="export-json">⬇ JSON Manifest Only</button>
      <hr>
      <button class="btn btn-secondary" id="new-session-btn">+ New Session</button>`;
  }

  screen.appendChild(tabContent);
  swapScreen(screen);

  // Render tree if needed
  if (state.tab === 'structure') {
    const treeEl = qs('#tree-view');
    if (treeEl) treeEl.innerHTML = buildTreeHTML(s);
  }

  // Tab switching
  screen.querySelectorAll('.tab').forEach(t => {
    t.onclick = () => goto('done', { tab: t.dataset.tab });
  });

  const backOrder = qs('#back-order'); if (backOrder) backOrder.onclick = () => goto('order');
  const exportBtn = qs('#export-btn'); if (exportBtn) exportBtn.onclick = () => exportZip(s);
  const exportJson2 = qs('#export-json'); if (exportJson2) exportJson2.onclick = () => exportJson(s);
  const newSessBtn = qs('#new-session-btn'); if (newSessBtn) newSessBtn.onclick = () => { state.session = null; loadSessions(); goto('sessions'); };
}

// ─── Tree builder ─────────────────────────────────────────────────────────────
function buildTreeHTML(s) {
  const gallerySlug = slug(s.galleryId || 'gallery');
  const lines = [];
  lines.push(`<span class="folder">📁 ${gallerySlug}/</span>`);
  lines.push(`   <span class="file">📷 gallery_photo.jpg</span>`);
  lines.push(`   <span class="file">📄 manifest.json</span>`);

  const order = s.caseOrder.length === s.cases.length ? s.caseOrder : s.cases.map((_,i)=>i);
  order.forEach((ci, pos) => {
    const c = s.cases[ci];
    const caseSlug = `${pad3(pos+1)}_${slug(c.id)}`;
    lines.push(`   <span class="folder">📁 ${caseSlug}/</span>`);
    lines.push(`      <span class="file">📷 case_overview.jpg</span>`);
    const buckets = { male: [], female: [], agnostic: [] };
    c.objects.forEach(o => { if (o.gender) buckets[o.gender].push(o); else buckets.agnostic.push(o); });
    [['male','♂'],['female','♀'],['agnostic','◎']].forEach(([g, icon]) => {
      if (!buckets[g].length) return;
      lines.push(`      <span class="folder">📁 ${icon}_${g}_objects/</span>`);
      buckets[g].forEach((o, oi) => {
        lines.push(`         <span class="folder">📁 object_${pad3(oi+1)}/</span>`);
        lines.push(`            <span class="file">📷 object_photo.jpg</span>`);
        lines.push(`            <span class="file">📷 label_photo.jpg</span>`);
        if (o.notes) lines.push(`            <span class="file">📄 notes.txt</span>`);
      });
    });
  });
  return lines.join('\n');
}

// ─── Export ───────────────────────────────────────────────────────────────────
async function exportJson(s) {
  const manifest = buildManifest(s);
  const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
  downloadBlob(blob, `${slug(s.galleryId || 'session')}_manifest.json`);
  toast('Manifest downloaded');
}

async function exportZip(s) {
  const btn = qs('#export-btn');
  if (btn) { btn.textContent = 'Preparing ZIP…'; btn.disabled = true; }

  try {
    const JSZip = window.JSZip;
    if (!JSZip) throw new Error('JSZip not loaded. Check internet connection and retry.');
    const zip = new JSZip();
    const gallerySlug = slug(s.galleryId || 'gallery');
    const root = zip.folder(gallerySlug);

    // Manifest
    root.file('manifest.json', JSON.stringify(buildManifest(s), null, 2));

    // Gallery photo
    if (s.galleryPhoto) {
      const ph = await DB.getPhoto(s.id, 'gallery');
      if (ph) root.file('gallery_photo.jpg', dataUrlToBlob(ph.dataUrl));
    }

    const order = s.caseOrder.length === s.cases.length ? s.caseOrder : s.cases.map((_,i)=>i);

    for (let pos = 0; pos < order.length; pos++) {
      const ci = order[pos];
      const c = s.cases[ci];
      const caseFolder = root.folder(`${pad3(pos+1)}_${slug(c.id)}`);

      if (c.photo) {
        const ph = await DB.getPhoto(s.id, `case_${ci}`);
        if (ph) caseFolder.file('case_overview.jpg', dataUrlToBlob(ph.dataUrl));
      }

      const buckets = { male: [], female: [], agnostic: [] };
      c.objects.forEach(o => { const g = o.gender || 'agnostic'; if (!buckets[g]) buckets[g]=[]; buckets[g].push({ o, origIdx: c.objects.indexOf(o) }); });

      for (const [g, items] of Object.entries(buckets)) {
        if (!items.length) continue;
        const gFolder = caseFolder.folder(`${g}_objects`);
        for (let oi = 0; oi < items.length; oi++) {
          const { o, origIdx } = items[oi];
          const oFolder = gFolder.folder(`object_${pad3(oi+1)}`);
          if (o.photo) {
            const ph = await DB.getPhoto(s.id, `case_${ci}_obj_${origIdx}`);
            if (ph) oFolder.file('object_photo.jpg', dataUrlToBlob(ph.dataUrl));
          }
          if (o.labelPhoto) {
            const ph = await DB.getPhoto(s.id, `case_${ci}_obj_${origIdx}_label`);
            if (ph) oFolder.file('label_photo.jpg', dataUrlToBlob(ph.dataUrl));
          }
          if (o.notes) oFolder.file('notes.txt', o.notes);
        }
      }
    }

    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 } });
    downloadBlob(blob, `${gallerySlug}_capture.zip`);
    toast('ZIP downloaded ✓');
  } catch (err) {
    toast(err.message, true);
  } finally {
    if (btn) { btn.textContent = '⬇ Download ZIP'; btn.disabled = false; }
  }
}

function buildManifest(s) {
  return {
    capturedAt: s.updatedAt,
    gallery: { id: s.galleryId, description: s.galleryDesc },
    caseOrder: s.caseOrder,
    cases: s.cases.map((c, ci) => ({
      index: ci,
      id: c.id,
      description: c.desc,
      hasOverviewPhoto: !!c.photo,
      objects: c.objects.map((o, oi) => ({
        index: oi,
        id: o.id,
        gender: o.gender,
        notes: o.notes || '',
        hasObjectPhoto: !!o.photo,
        hasLabelPhoto: !!o.labelPhoto,
      }))
    }))
  };
}

function dataUrlToBlob(dataUrl) {
  const [header, data] = dataUrl.split(',');
  const mime = header.match(/:(.*?);/)[1];
  const binary = atob(data);
  const arr = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) arr[i] = binary.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function slug(str) {
  return (str || '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').toLowerCase() || 'item';
}

function esc(str) {
  return (str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ─── DOM swap ─────────────────────────────────────────────────────────────────
function swapScreen(newScreen) {
  const app = qs('#app');
  const old = app.querySelector('.screen');
  if (old) old.remove();
  // Insert after .progress
  const progress = app.querySelector('.progress');
  if (progress && progress.nextSibling) {
    app.insertBefore(newScreen, progress.nextSibling);
  } else {
    app.appendChild(newScreen);
  }
}

// ─── Init ─────────────────────────────────────────────────────────────────────
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(e => console.warn('SW:', e));
}

await loadSessions();
