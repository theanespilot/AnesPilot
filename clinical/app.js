// AnesPilot Clinical: Firebase layer. The app below talks to `S.db`, `S.assets` and `S.dl`;
// these small adapters give them the same shape on top of Firebase Auth, Firestore and Storage.
import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, initializeAuth, inMemoryPersistence, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, updatePassword, reauthenticateWithCredential, EmailAuthProvider } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, getDoc, getDocs, setDoc, deleteDoc,
  onSnapshot, writeBatch } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { getStorage, ref, uploadBytes, getDownloadURL, deleteObject } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js';
import { firebaseConfig, COORDINATORS, STUDENT_DOMAIN } from '/clinical/firebase-config.js?v=4';

const BASE = '/clinical/';
const ROLE = document.documentElement.dataset.role === 'coordinator' ? 'coordinator' : 'student';
const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
let F;
try { F = initializeFirestore(fbApp, {localCache: persistentLocalCache({tabManager: persistentMultipleTabManager()})}); }
catch (e) { F = initializeFirestore(fbApp, {}); }
const ST = getStorage(fbApp);

const wrapDoc = s => ({id: s.id, exists: s.exists(), data: () => s.data(), metadata: s.metadata});
const wrapQ = q => ({docs: q.docs.map(d => ({id: d.id, exists: true, data: () => d.data()}))});
const FDB = {
  collection: p => ({
    get: async () => wrapQ(await getDocs(collection(F, p))),
    onSnapshot: (cb, err) => onSnapshot(collection(F, p), q => cb(wrapQ(q)), err)
  }),
  doc: p => ({
    get: async () => wrapDoc(await getDoc(doc(F, p))),
    set: d => setDoc(doc(F, p), JSON.parse(JSON.stringify(d))),
    delete: () => deleteDoc(doc(F, p)),
    onSnapshot: (cb, err) => onSnapshot(doc(F, p), s => cb(wrapDoc(s)), err)
  })
};
const COORD_EMAILS = COORDINATORS.map(c => c.email.toLowerCase());
const isCoordinator = u => !!u && !!u.email && COORD_EMAILS.includes(u.email.toLowerCase());
const coordName = u => COORDINATORS.find(c => c.email.toLowerCase() === String(u?.email || '').toLowerCase())?.name || 'Coordinator';
/* Students sign in with a student ID and a 6-digit PIN. Each ID + PIN pair is its own internal account,
   so the coordinator can create accounts without anyone needing an email address. */
const normId = v => String(v || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
const studentEmail = (id, pin) => `s-${normId(id).toLowerCase()}-${pin}@${STUDENT_DOMAIN}`;
const studentPw = (id, pin) => `wmc:${normId(id)}:${pin}`;
const newPin = () => { const a = new Uint32Array(1); crypto.getRandomValues(a); return String(a[0] % 1000000).padStart(6, '0'); };
let enrollAuth = null;
async function enrollStudent(id, pin){
  // A second, in-memory Firebase instance creates the student's account without signing the coordinator out.
  if (!enrollAuth) { const app2 = getApps().find(a => a.name === 'enroll') || initializeApp(firebaseConfig, 'enroll'); try { enrollAuth = initializeAuth(app2, {persistence: inMemoryPersistence}); } catch (e) { enrollAuth = getAuth(app2); } }
  let cred;
  try { cred = await createUserWithEmailAndPassword(enrollAuth, studentEmail(id, pin), studentPw(id, pin)); }
  catch (e) { if (e?.code !== 'auth/email-already-in-use') throw e; cred = await signInWithEmailAndPassword(enrollAuth, studentEmail(id, pin), studentPw(id, pin)); }
  const uid = cred.user.uid; await signOut(enrollAuth).catch(() => {}); return uid;
}
const safeName = n => String(n || 'file').replace(/[^\w.\- ]+/g, '_').slice(0, 80);
const FB = {
  auth, F,
  url: path => getDownloadURL(ref(ST, path)),
  signOut: () => signOut(auth),
  assets: (uid, folderFor) => ({
    upload: async (file, opts = {}) => {
      const path = `${folderFor()}/${Date.now().toString(36)}-${safeName(file.name)}`;
      await uploadBytes(ref(ST, path), file, {contentType: opts.type || file.type});
      return {id: path};
    },
    delete: path => deleteObject(ref(ST, path))
  }),
  dl: {
    save: async ({filename, data}) => {
      const type = /\.ics$/i.test(filename) ? 'text/calendar' : undefined;
      const blob = data instanceof Blob ? data : new Blob([data], type ? {type} : {});
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
      document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
      return {status: 'saved'};
    }
  },
  importBatch: async (ops) => {
    for (let i = 0; i < ops.length; i += 400) {
      const b = writeBatch(F);
      for (const o of ops.slice(i, i + 400)) b.set(doc(F, o.path), o.data);
      await b.commit();
    }
  }
};


const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = n => String(n).padStart(2, '0');
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; };
const parseD = s => { const [y,m,d] = String(s).split('-').map(Number); return new Date(y, (m||1)-1, d||1); };
const isoOf = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const addDays = (s, n) => { const d = parseD(s); d.setDate(d.getDate()+n); return isoOf(d); };
const daysTo = s => Math.round((parseD(s) - parseD(todayISO())) / 864e5);
const fmt = s => s ? parseD(s).toLocaleDateString(undefined, {weekday:'short', month:'short', day:'numeric', year: parseD(s).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined}) : '';
const when = days => days === 0 ? 'on start day' : days < 0 ? `${-days} days after start` : days % 30 === 0 && days >= 30 ? `${days/30} month${days>30?'s':''} before start` : days % 7 === 0 ? `${days/7} week${days>7?'s':''} before start` : `${days} days before start`;
const rel = s => { const n = daysTo(s); return n === 0 ? 'due today' : n === 1 ? 'due tomorrow' : n > 0 ? `due in ${n} days` : `${-n} day${n===-1?'':'s'} overdue`; };
const STATES = {AZ:'Arizona',CA:'California',CO:'Colorado',ID:'Idaho',NV:'Nevada',NM:'New Mexico',TX:'Texas',UT:'Utah',WA:'Washington'};
const OK_TYPES = ['application/pdf','image/jpeg','image/png','image/webp','image/gif'];

function inline(s){
  return s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
   .replace(/(https:\/\/[^\s<]+?)([.,;)]?)(?=\s|$|<)/g, (m, u, p) => `<a href="${u}" target="_blank" rel="noopener">${u.replace(/^https:\/\/(www\.)?/,'')}</a>${p}`)
   .replace(/(^|[\s(])([\w.+-]+@[\w-]+\.[\w.-]+\w)/g, '$1<a href="mailto:$2">$2</a>');
}
function md(t){
  if (!t) return '';
  let out = '', ul = false;
  for (const l of esc(t).split('\n')) {
    if (/^\s*- /.test(l)) { if (!ul) { out += '<ul>'; ul = true; } out += '<li>' + inline(l.replace(/^\s*- /,'')) + '</li>'; }
    else { if (ul) { out += '</ul>'; ul = false; } if (l.trim()) out += '<p>' + inline(l) + '</p>'; }
  }
  return out + (ul ? '</ul>' : '');
}
const lines = a => (a||[]).map(x => `<li>${inline(esc(x))}</li>`).join('');
let toastT;
function toast(msg){ let t = $('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role','status'); document.body.append(t); } t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 3200); }
const ico = {
 home:'<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
 rot:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
 cred:'<path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z"/><path d="M9 12l2 2 4-4"/>',
 sites:'<path d="M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
 more:'<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
 people:'<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.3-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5c2 .6 3.3 2.4 3.8 5.5"/>',
 review:'<path d="M4 4h16v12H8l-4 4z"/><path d="M8 9l2.5 2.5L16 7"/>'};
const svg = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ico[k]}</svg>`;

/* ---------------- state ---------------- */
const S = {db:null, user:null, assets:null, dl:null, uid:null, admin:false, mode:'student', ready:false,
  sites:{}, base:[], guides:[], forms:[], exemptions:[], notes:{}, home:null, drafts:{}, roster:[], people:{}, studs:{},
  my:{profile:null, assigns:[], files:[], checks:{}, reviews:{}}, loaded:{}};
const subs = [];

/* ---------------- data helpers ---------------- */
const snapData = s => s && s.exists ? {...s.data()} : null;
async function getCol(path){ try { const q = await S.db.collection(path).get(); return q.docs.map(d => ({id:d.id, ...d.data()})); } catch(e){ return []; } }
async function save(path, data){ await S.db.doc(path).set(data); }
async function del(path){ await S.db.doc(path).delete(); }
const siteList = () => Object.values(S.sites).sort((a,b) => (a.state+a.city).localeCompare(b.state+b.city));
const stepOf = (siteId, stepId) => (S.sites[siteId]?.steps || []).find(s => s.id === stepId);
const fileHref = f => /^https:\/\//.test(f) ? f : BASE + 'files/' + f.split('/').map(encodeURIComponent).join('/');

/* status of one item for a student dataset */
function statusOf(d, key, it){
  const rev = d.reviews[key], files = d.files.filter(f => f.key === key), chk = d.checks[key];
  const last = Math.max(0, ...files.map(f => f.at || 0), chk?.done ? (chk.at || 0) : 0);
  if (it && it.who === 'a') return rev?.status === 'done' || rev?.status === 'approved' ? 'done' : 'angela';
  if (rev?.status === 'approved') return 'approved';
  if (rev?.status === 'revision' && last <= (rev.at || 0)) return 'revision';
  if (files.length) return 'submitted';
  if (chk?.done) return it && it.upload ? 'submitted' : 'done';
  if (it && it.due && daysTo(it.due) < 0) return 'overdue';
  return 'todo';
}
const DONE = new Set(['approved','done','submitted']);
const LABEL = {approved:['ok','Approved'], done:['ok','Done'], submitted:['info','Submitted'], revision:['warn','Needs changes'], overdue:['bad','Overdue'], todo:['','To do'], angela:['','Angela']};
const chip = st => `<span class="chip ${LABEL[st][0]}">${LABEL[st][1]}</span>`;

function progress(d, a){
  const its = (a.items||[]).filter(i => i.who !== 'a');
  const done = its.filter(i => DONE.has(statusOf(d, a.id+'__'+i.stepId, i))).length;
  return {done, total: its.length, pct: its.length ? Math.round(done/its.length*100) : 0};
}

/* alerts for a student dataset */
function alertsFor(d){
  const out = [];
  const seen = d.profile?.seen || {};
  for (const a of d.assigns) {
    const site = S.sites[a.siteId];
    if (!seen[a.id]) out.push({k:'new', cls:'', aid:a.id, t:`New clinical assignment: ${site?.name || 'clinical site'}`, s:`${site ? site.city + ', ' + site.state + ' · ' : ''}starts ${fmt(a.start)}`});
    for (const it of a.items||[]) {
      if (it.who === 'a') continue;
      const st = statusOf(d, a.id+'__'+it.stepId, it);
      if (st === 'overdue') out.push({k:'due', cls:'bad', aid:a.id, t:it.title, s:`${rel(it.due)} · ${site?.name||''}`});
      else if (st === 'revision') out.push({k:'rev', cls:'warn', aid:a.id, t:`Changes requested: ${it.title}`, s:d.reviews[a.id+'__'+it.stepId]?.note || ''});
      else if (st === 'todo' && it.due && daysTo(it.due) <= 14) out.push({k:'soon', cls:'', aid:a.id, t:it.title, s:`${rel(it.due)} (${fmt(it.due)}) · ${site?.name||''}`});
    }
  }
  for (const b of S.base) {
    const c = d.checks['base__'+b.id]; const r = d.reviews['base__'+b.id];
    if (c?.expires && daysTo(c.expires) <= 30) out.push({k:'exp', cls: daysTo(c.expires) < 0 ? 'bad' : 'warn', t:`${b.title} ${daysTo(c.expires) < 0 ? 'expired' : 'expires soon'}`, s:fmt(c.expires)});
    if (r?.status === 'revision') { const files = d.files.filter(f => f.key === 'base__'+b.id); if (Math.max(0, ...files.map(f=>f.at||0)) <= (r.at||0)) out.push({k:'rev', cls:'warn', t:`Changes requested: ${b.title}`, s:r.note||''}); }
  }
  const order = {bad:0, warn:1, '':2};
  return out.sort((x,y) => order[x.cls]-order[y.cls]);
}

/* ---------------- routing + shell ---------------- */
const NAV_S = [['home','Home','home'],['rotation','My rotation','rot'],['credentials','Credentials','cred'],['sites','Sites','sites'],['more','More','more']];
const NAV_A = [['home','Dashboard','home'],['students','Students','people'],['review','Review','review'],['sites','Sites','sites'],['more','More','more']];
const route = () => (location.hash || '#home').slice(1);
function shell(){
  const nav = S.mode === 'admin' ? NAV_A : NAV_S, r = route();
  const cur = k => r === k || r.startsWith(k + '-') || (k === 'sites' && r.startsWith('site-')) || (k === 'students' && r.startsWith('student-')) || (k === 'more' && ['prefs','exemptions','forms','guides','content','alerts','edit'].some(x => r.startsWith(x)));
  $('#tabs').innerHTML = nav.map(([k,l]) => `<a href="#${k}" ${cur(k)?'aria-current="page"':''}>${l}</a>`).join('');
  $('#btm').innerHTML = nav.map(([k,l,i]) => `<a href="#${k}" ${cur(k)?'aria-current="page"':''}>${svg(i)}<span>${l}</span></a>`).join('');
  $('#who').innerHTML = (S.admin ? `<span>${S.mode === 'admin' ? 'Coordinator view' : 'Student preview'}</span><button type="button" data-act="mode">${S.mode === 'admin' ? 'Preview as student' : 'Back to coordinator'}</button>` : '') + '<button type="button" data-act="signout">Sign out</button>';
  const n = S.mode === 'admin' ? reviewQueue().length : alertsFor(S.my).length;
  const b = $('#bellN'); b.hidden = !n; b.textContent = n > 99 ? '99+' : n;
}
let renderQ = false;
function render(force){
  if (!S.ready) return;
  const r = route();
  const ae = document.activeElement;
  if (!force && ae && $('#app').contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) { shell(); return; }
  if (!force && /^(edit|content|assign)/.test(r) && render.last === r) { shell(); return; }
  if (renderQ) return; renderQ = true;
  requestAnimationFrame(() => {
    renderQ = false; shell();
    const y = window.scrollY, same = render.last === r;
    $('#app').innerHTML = view(r);
    render.last = r;
    if (!same) window.scrollTo(0, 0); else window.scrollTo(0, y);
  });
}
function view(r){
  if (S.mode === 'student' && !S.loaded.profile) return '<div class="empty"><h2>Loading your checklist…</h2></div>';
  if (S.mode === 'student' && !S.my.profile && !['sites','forms','guides','more'].some(x => r.startsWith(x)) && !r.startsWith('site-')) return vJoin();
  const [k, ...rest] = r.split('-'); const id = rest.join('-');
  if (S.mode === 'admin') {
    if (k === 'home') return vAdminHome();
    if (k === 'students') return vStudents();
    if (k === 'student') return vStudent(id);
    if (k === 'review') return vReview();
    if (k === 'assign') return vAssignForm(id);
    if (k === 'edit') return vEditSite(id);
    if (k === 'content') return vContent(id);
    if (k === 'prefs') return vPrefsSummary();
  } else {
    if (k === 'home') return vHome();
    if (k === 'rotation') return vRotation(id);
    if (k === 'credentials') return vCreds();
    if (k === 'prefs') return vPrefs();
    if (k === 'exemptions') return vExempt();
  }
  if (k === 'sites') return vSites();
  if (k === 'site') return vSite(id);
  if (k === 'forms') return vForms();
  if (k === 'guides') return vGuides(id);
  if (k === 'alerts') return S.mode === 'admin' ? vReview() : vAlerts();
  if (k === 'more') return vMore();
  return vHome();
}
window.addEventListener('hashchange', () => render(true));

/* ---------------- shared bits ---------------- */
function fileRow(f, uid, canDel){
  const label = esc(f.name || 'file');
  const open = f.asset ? `<button type="button" class="lnk" data-act="openfile" data-path="${esc(f.asset)}">${label}</button>` : `<button type="button" class="lnk" data-act="openblob" data-uid="${esc(uid)}" data-fid="${esc(f.id)}">${label}</button>`;
  return `<div class="file">📄 ${open}<span class="muted sm">${f.at ? new Date(f.at).toLocaleDateString() : ''}</span>${canDel ? `<button type="button" class="btn sm ghost" data-act="rmfile" data-fid="${esc(f.id)}" aria-label="Remove ${label}">Remove</button>` : ''}</div>`;
}
function uploader(key, label){
  return `<label class="btn sm up">${label || 'Upload'}<input type="file" data-upload="${esc(key)}" accept="application/pdf,image/*" multiple></label>`;
}
function docLinks(docs){
  if (!docs?.length) return '';
  return `<div class="files">${docs.map(d => `<div class="file">📎 ${d.file.startsWith('asset:') ? `<button type="button" class="lnk" data-act="openfile" data-path="${esc(d.file.slice(6))}">${esc(d.label)}</button>` : `<a href="${esc(fileHref(d.file))}" target="_blank" rel="noopener">${esc(d.label)}</a>`}${S.dl && !d.file.startsWith('asset:') && !/\.doc$/.test(d.file) ? `<button type="button" class="btn sm ghost" data-act="savefile" data-file="${esc(d.file)}">Save</button>` : ''}</div>`).join('')}</div>`;
}
function siteInfo(s, opts = {}){
  const sec = (t, body) => body ? `<div class="card"><h2>${t}</h2>${body}</div>` : '';
  return [
   s.badge?.length ? sec('Badge', `<ul class="prose">${lines(s.badge)}</ul>`) : '',
   sec('Housing', `<ul class="prose">${lines(s.housing)}</ul>`),
   sec('Cases at this site', `<ul class="prose">${lines(s.cases)}</ul>`),
   s.parking?.length ? sec('Parking', `<ul class="prose">${lines(s.parking)}</ul>`) : '',
   ...(s.extra||[]).map(x => sec(esc(x.title), `<ul class="prose">${lines(x.items)}</ul>`)),
   s.docs?.length ? sec('Forms and documents', docLinks(s.docs)) : '',
   S.mode === 'admin' && !opts.noNote ? siteNoteBox(s.id, 'Site notes') : ''
  ].join('');
}
/* coordinator-only notes: a draft lives in S.drafts until saved, so live updates don't wipe what's being typed */
function noteBox(key, saved, title, hint, rows){
  const v = S.drafts[key] ?? saved ?? '', dirty = key in S.drafts && S.drafts[key] !== (saved ?? '');
  return `<div class="card notebox"><h2>${title}</h2><textarea data-draft="${esc(key)}" rows="${rows||5}" placeholder="Type notes here…" aria-label="${esc(title)}">${esc(v)}</textarea>
   <div class="row" style="margin-top:8px"><button class="btn sm pri" type="button" data-act="savedraft" data-key="${esc(key)}">Save notes</button><span class="sm muted" data-dirty="${esc(key)}">${dirty ? 'Unsaved changes' : esc(hint || '')}</span></div></div>`;
}
const siteNoteBox = (siteId, title) => noteBox('site:' + siteId, S.notes[siteId], title, 'Only coordinators see this. The same note shows on the site page and in every assignment to this site.');
function licenseChip(s){ return s.anyState ? '<span class="chip">Any-state RN license</span>' : s.compact ? '<span class="chip info">Compact RN license OK</span>' : `<span class="chip warn">${esc(STATES[s.state]||s.state)} RN license required</span>`; }

/* ---------------- student: join ---------------- */
function vJoin(){
  return `<div class="card empty"><h2>Student preview</h2><p>This view shows what students see. Your coordinator account has no student record, so checklists and uploads are empty here. You can still browse <a href="#sites">sites</a>, <a href="#forms">forms</a> and <a href="#guides">guides</a>.</p></div>`;
}

/* ---------------- student: home ---------------- */
function vHome(){
  const d = S.my, al = alertsFor(d);
  const upcoming = d.assigns.filter(a => !a.end || daysTo(a.end) >= 0).sort((a,b) => a.start.localeCompare(b.start));
  const cur = upcoming[0];
  let next = null;
  for (const a of upcoming) for (const it of a.items||[]) { if (it.who === 'a') continue; const st = statusOf(d, a.id+'__'+it.stepId, it); if (!DONE.has(st) && it.due && (!next || it.due < next.it.due)) next = {a, it, st}; }
  const pr = cur ? progress(d, cur) : null, site = cur && S.sites[cur.siteId];
  const C = 2*Math.PI*40, off = pr ? C*(1-pr.pct/100) : C;
  return `<section class="hero"><div><span class="pill">${esc(d.profile?.name || 'Student')}</span>
    <h1>${site ? esc(site.name) : 'No site assigned yet'}</h1>
    <p class="lead">${site ? `${esc(site.city)}, ${esc(site.state)} · ${fmt(cur.start)}${cur.end ? ' – ' + fmt(cur.end) : ''}` : 'Send Angela your site preferences. You\'ll be notified here when you\'re assigned.'}</p>
    <div class="row" style="margin-top:12px">${cur ? `<a class="btn pri" href="#rotation-${esc(cur.id)}">Open checklist</a>` : `<a class="btn pri" href="#prefs">Rank site preferences</a>`}<button class="btn" type="button" data-act="ics">Add deadlines to calendar</button></div></div>
   <div class="next">${pr ? `<svg class="ring" viewBox="0 0 96 96" role="img" aria-label="${pr.pct}% complete"><circle cx="48" cy="48" r="40" fill="none" stroke="rgba(255,255,255,.14)" stroke-width="9"/><circle cx="48" cy="48" r="40" fill="none" stroke="#2FC1E8" stroke-width="9" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${off}" transform="rotate(-90 48 48)"/><text x="48" y="54" text-anchor="middle" fill="#fff" font-size="20" font-weight="700" font-family="Poppins,sans-serif">${pr.pct}%</text></svg>` : '<div></div>'}
    <div>${next ? `<div class="lbl">Next deadline</div><div class="big">${daysTo(next.it.due) < 0 ? 'Overdue' : daysTo(next.it.due) === 0 ? 'Today' : daysTo(next.it.due) + ' days'}</div><div style="color:#fff;font-weight:600;margin-top:6px">${esc(next.it.title)}</div><div class="lbl">${fmt(next.it.due)}</div>` : pr ? `<div class="lbl">Checklist</div><div class="big">${pr.done}/${pr.total}</div><div class="lbl">items submitted</div>` : `<div class="lbl">Nothing due</div><div style="color:#fff">You're all caught up.</div>`}</div></div></section>
  ${al.slice(0,6).map(banner).join('')}${al.length > 6 ? `<p><a href="#alerts">See all ${al.length} alerts</a></p>` : ''}
  <div class="grid">
   <a class="sitecard" href="#credentials"><h3>General credentials</h3><p class="c">Licenses, BLS/ACLS/PALS, immunizations, TB, N95 fit test, malpractice and more.</p>${baseProgress(d)}</a>
   <a class="sitecard" href="#prefs"><h3>Site preferences</h3><p class="c">${d.profile?.prefs?.list?.length ? `${d.profile.prefs.list.length} ranked · sent ${new Date(d.profile.prefs.at).toLocaleDateString()}` : 'Rank where you\'d like to go next.'}</p></a>
   <a class="sitecard" href="#exemptions"><h3>Exemption forms</h3><p class="c">Download, fill out and send exemption or waiver forms to Angela.</p></a>
   <a class="sitecard" href="#forms"><h3>ACP and daily evaluation</h3><p class="c">Download the care plan, daily eval and other program forms.</p></a>
  </div>
  ${d.assigns.length > 1 ? `<div class="card"><h2>All assignments</h2>${d.assigns.map(a => `<p><a href="#rotation-${esc(a.id)}">${esc(S.sites[a.siteId]?.name || 'Site')}</a> <span class="muted sm">${fmt(a.start)}</span></p>`).join('')}</div>` : ''}`;
}
function banner(a){
  return `<div class="banner ${a.cls}"><div class="sp"><b>${esc(a.t)}</b><span class="sm">${esc(a.s)}</span></div>${a.k === 'new' ? `<a class="btn sm" href="#rotation-${esc(a.aid)}" data-act="seen" data-aid="${esc(a.aid)}">View</a>` : a.aid ? `<a class="btn sm ghost" href="#rotation-${esc(a.aid)}">Open</a>` : `<a class="btn sm ghost" href="#credentials">Open</a>`}</div>`;
}
function baseProgress(d){
  const n = S.base.length, done = S.base.filter(b => DONE.has(statusOf(d, 'base__'+b.id, {upload:true}))).length;
  return `<div class="bar" style="margin-top:8px"><i style="width:${n ? done/n*100 : 0}%"></i></div><p class="sm muted">${done} of ${n} on file</p>`;
}

/* ---------------- checklist rendering ---------------- */
function checklist(d, a, uid, editable){
  const items = [...(a.items||[])].sort((x,y) => (x.due||'').localeCompare(y.due||''));
  let html = '', lastPhase = null;
  for (const it of items) {
    const key = a.id+'__'+it.stepId, st = statusOf(d, key, it), step = stepOf(a.siteId, it.stepId);
    const detail = step?.detail ?? it.detail ?? '';
    const phase = it.due ? new Date(parseD(it.due)).toLocaleDateString(undefined,{month:'long', year:'numeric'}) : 'Anytime';
    if (phase !== lastPhase) { html += `<div class="phase">${esc(phase)}</div>`; lastPhase = phase; }
    const files = d.files.filter(f => f.key === key), rev = d.reviews[key];
    const isA = it.who === 'a';
    const tickCls = st === 'approved' || st === 'done' ? 'on' : st === 'submitted' ? 'sub' : st === 'revision' ? 'rev' : isA ? 'ang' : '';
    const tick = isA ? `<button type="button" class="tick ${tickCls}" ${S.mode==='admin'?`data-act="adone" data-uid="${esc(uid)}" data-key="${esc(key)}"`:'disabled'} aria-label="${st==='done'?'Done':'Angela handles this'}">${st==='done'?'✓':'A'}</button>`
      : `<button type="button" class="tick ${tickCls}" ${editable && !it.upload ? `data-act="check" data-key="${esc(key)}"` : 'disabled'} aria-label="${LABEL[st][1]}">${tickCls ? '✓' : ''}</button>`;
    html += `<div class="item">${tick}<div>
     <div class="t">${esc(it.title)}</div>
     <div class="meta">${isA ? '<span class="chip">Angela handles this</span>' : ''}${chip(st)}${it.due ? `<span class="chip">${fmt(it.due)} · ${rel(it.due).replace('due ','')}</span>` : ''}${it.upload ? '<span class="chip">Upload required</span>' : ''}</div>
     ${rev?.status === 'revision' && st === 'revision' && rev.note ? `<div class="revnote">Angela: ${esc(rev.note)}</div>` : ''}
     ${detail ? `<details ${st==='todo'||st==='overdue'||st==='revision'?'open':''}><summary>How to do this</summary><div class="prose sm">${md(detail)}</div></details>` : ''}
     ${files.length ? `<div class="files">${files.map(f => fileRow(f, uid, editable)).join('')}</div>` : ''}
     ${editable && !isA ? `<div class="row" style="margin-top:6px">${it.upload ? uploader(key, files.length ? 'Upload another' : 'Upload document') : `<button type="button" class="btn sm" data-act="check" data-key="${esc(key)}">${d.checks[key]?.done ? 'Mark not done' : 'Mark done'}</button>`}</div>` : ''}
     ${S.mode === 'admin' && !isA ? reviewCtl(uid, key, st) : ''}
    </div></div>`;
  }
  return html || '<p class="muted">No items on this assignment.</p>';
}
function reviewCtl(uid, key, st){
  return `<div class="row" style="margin-top:8px"><button type="button" class="btn sm" data-act="approve" data-uid="${esc(uid)}" data-key="${esc(key)}" ${st==='approved'?'disabled':''}>Approve</button><button type="button" class="btn sm ghost" data-act="revise" data-uid="${esc(uid)}" data-key="${esc(key)}">Request changes</button>${st==='approved'||st==='revision' ? `<button type="button" class="btn sm ghost" data-act="unreview" data-uid="${esc(uid)}" data-key="${esc(key)}">Clear review</button>` : ''}</div>`;
}

/* ---------------- student: rotation ---------------- */
function vRotation(id){
  const d = S.my;
  const a = d.assigns.find(x => x.id === id) || [...d.assigns].sort((x,y) => (x.start||'').localeCompare(y.start||'')).find(x => !x.end || daysTo(x.end) >= 0) || d.assigns[0];
  if (!a) return `<h1>My rotation</h1><div class="card empty"><h2>No clinical site assigned yet</h2><p>When Angela assigns your site, your checklist, deadlines, housing and site guide appear here.</p><a class="btn pri" href="#prefs">Rank site preferences</a></div>`;
  if (!(d.profile?.seen||{})[a.id]) markSeen(a.id);
  const s = S.sites[a.siteId] || {name:'Site removed', city:'', state:'', steps:[]}, pr = progress(d, a);
  return `<p class="sm"><a href="#home">Home</a></p><h1>${esc(s.name)}</h1>
   <div class="row" style="margin-bottom:14px"><span class="chip">${esc(s.city)}, ${esc(s.state)}</span><span class="chip info">${fmt(a.start)}${a.end ? ' – ' + fmt(a.end) : ''}</span>${licenseChip(s)}</div>
   ${a.note ? `<div class="banner"><div><b>Note from Angela</b><span class="sm">${esc(a.note)}</span></div></div>` : ''}
   <div class="card"><div class="row"><h2 class="sp" style="margin:0">Credentialing checklist</h2><span class="sm muted">${pr.done} of ${pr.total} submitted</span></div>
    <div class="bar" style="margin:10px 0 4px"><i style="width:${pr.pct}%"></i></div>
    <p class="sm muted">Upload PDFs or photos (JPG/PNG). Save Word files as PDF first. Uploads go straight to Angela for review.</p>
    ${checklist(d, a, S.uid, true)}</div>
   <div class="card"><div class="row"><div class="sp"><h2 style="margin:0">General credentials</h2><p class="sm muted">Every site also expects your general file to be current.</p></div><a class="btn sm" href="#credentials">Open</a></div></div>
   ${siteInfo(s)}`;
}
const seenSent = new Set();
async function markSeen(aid){
  const p = S.my.profile; if (!p || seenSent.has(aid)) return; seenSent.add(aid);
  const seen = {...(p.seen||{}), [aid]: true};
  try { await save('people/'+S.uid, {...p, seen}); } catch(e){}
}

/* ---------------- student: credentials ---------------- */
function credList(d, uid, editable){
  return S.base.map(b => {
    const key = 'base__'+b.id, st = statusOf(d, key, {upload:true}), files = d.files.filter(f => f.key === key), c = d.checks[key] || {}, rev = d.reviews[key];
    const exp = c.expires ? `<span class="chip ${daysTo(c.expires) < 0 ? 'bad' : daysTo(c.expires) <= 30 ? 'warn' : ''}">Expires ${fmt(c.expires)}</span>` : '';
    return `<div class="item"><button type="button" class="tick ${st==='approved'?'on':st==='submitted'?'sub':st==='revision'?'rev':''}" disabled aria-label="${LABEL[st][1]}">${['approved','submitted'].includes(st)?'✓':''}</button><div>
     <div class="t">${esc(b.title)}</div><div class="meta">${chip(st)}<span class="chip">${esc(b.freq||'')}</span>${exp}</div>
     ${st==='revision' && rev?.note ? `<div class="revnote">Angela: ${esc(rev.note)}</div>` : ''}
     <details><summary>Requirements</summary><div class="prose sm">${md(b.detail)}</div></details>
     ${files.length ? `<div class="files">${files.map(f => fileRow(f, uid, editable)).join('')}</div>` : ''}
     ${editable ? `<div class="row" style="margin-top:6px">${uploader(key, files.length ? 'Upload another' : 'Upload')}<label class="f" style="grid-template-columns:auto 170px;align-items:center;gap:8px">Expires<input type="date" data-exp="${esc(key)}" value="${esc(c.expires||'')}"></label></div>` : ''}
     ${S.mode === 'admin' ? reviewCtl(uid, key, st) : ''}</div></div>`;
  }).join('');
}
function vCreds(){
  return `<h1>General credentials</h1><p class="muted">Keep these on file and current for every rotation. Add expiration dates and you'll be alerted 30 days before anything lapses.</p>
   <div class="card">${baseProgress(S.my)}${credList(S.my, S.uid, true)}</div>`;
}

/* ---------------- student: preferences ---------------- */
function vPrefs(){
  const p = S.my.profile?.prefs || {list:[], note:''}, opts = siteList().filter(s => s.status !== 'on hold');
  const sel = i => `<select name="p${i}"><option value="">—</option>${opts.map(s => `<option value="${esc(s.id)}" ${p.list[i]===s.id?'selected':''}>${esc(s.city)}, ${esc(s.state)}: ${esc(s.name)}</option>`).join('')}</select>`;
  return `<h1>Site preferences</h1><p class="muted">Rank up to five sites. Angela sees your list as soon as you save it.</p>
   <form class="card" data-form="prefs" style="max-width:720px">${[0,1,2,3,4].map(i => `<div class="rank"><b>${i+1}</b>${sel(i)}</div>`).join('')}
   <label class="f">Notes for Angela (case needs, family, housing, dates)<textarea name="note">${esc(p.note||'')}</textarea></label>
   <div class="row" style="margin-top:12px"><button class="btn pri" type="submit">Send to Angela</button>${p.at ? `<span class="sm muted">Last sent ${new Date(p.at).toLocaleString()}</span>` : ''}</div></form>`;
}

/* ---------------- student: exemptions ---------------- */
function vExempt(){
  const d = S.my;
  return `<h1>Exemption and waiver forms</h1><p class="muted">Download the form, fill it out and sign it, then upload it here. It goes directly to Angela.</p>
   ${S.exemptions.map(e => { const key = 'ex__'+e.id, files = d.files.filter(f => f.key === key), st = files.length ? statusOf(d, key, {upload:true}) : null, rev = d.reviews[key];
    return `<div class="card"><div class="row"><h2 class="sp" style="margin:0">${esc(e.title)}</h2>${st ? chip(st) : ''}</div><div class="prose sm">${md(e.detail)}</div>
     ${e.file ? docLinks([{label:'Download blank form', file:e.file}]) : ''}
     ${st==='revision' && rev?.note ? `<div class="revnote">Angela: ${esc(rev.note)}</div>` : ''}
     ${files.length ? `<div class="files">${files.map(f => fileRow(f, S.uid, true)).join('')}</div>` : ''}
     <div class="row">${uploader(key, 'Upload completed form')}</div></div>`; }).join('') || '<div class="card empty">No exemption forms yet.</div>'}`;
}

/* ---------------- alerts ---------------- */
function vAlerts(){
  const al = alertsFor(S.my);
  return `<h1>Alerts</h1><div class="row" style="margin-bottom:14px"><button class="btn" type="button" data-act="ics">Add all deadlines to my calendar</button>${'Notification' in window ? `<button class="btn ghost" type="button" data-act="notif">Turn on browser alerts</button>` : ''}</div>
   <p class="sm muted">Calendar reminders arrive 1 week and 1 day before each deadline on your iPhone, iPad or Mac, even when this app is closed.</p>
   ${al.map(banner).join('') || '<div class="card empty">Nothing needs your attention.</div>'}`;
}

/* ---------------- sites ---------------- */
function vSites(){
  const q = (S.siteQ||'').toLowerCase();
  const list = siteList().filter(s => !q || (s.name+s.city+s.state+(STATES[s.state]||'')+(s.cases||[]).join(' ')).toLowerCase().includes(q));
  const groups = {}; for (const s of list) (groups[s.state] ||= []).push(s);
  return `<div class="row"><h1 class="sp">Clinical sites</h1>${S.mode==='admin' ? '<button class="btn pri" type="button" data-act="newsite">Add site</button>' : ''}</div>
   <input type="search" placeholder="Search by city, hospital, state or case type" value="${esc(S.siteQ||'')}" data-act="siteq" style="margin-bottom:16px" aria-label="Search sites">
   ${Object.keys(groups).sort().map(st => `<h2 style="margin-top:18px">${esc(STATES[st]||st)}</h2><div class="sec">${groups[st].map(s => `<a class="sitecard" href="#site-${esc(s.id)}"><div class="row"><h3 class="sp" style="margin:0">${esc(s.city)}</h3>${s.status==='on hold'?'<span class="chip warn">On hold</span>':''}</div><div>${esc(s.name)}</div><p class="c">${esc((s.cases||[]).slice(0,2).join(' · '))}</p>${licenseChip(s)}</a>`).join('')}</div>`).join('') || '<div class="card empty">No sites match.</div>'}`;
}
function vSite(id){
  const s = S.sites[id]; if (!s) return `<div class="card empty"><h2>Site not found</h2><a href="#sites">All sites</a></div>`;
  const steps = [...(s.steps||[])].sort((a,b) => b.days - a.days);
  let ph = null;
  return `<p class="sm"><a href="#sites">All sites</a></p><div class="row"><h1 class="sp">${esc(s.name)}</h1>${S.mode==='admin' ? `<a class="btn" href="#edit-${esc(s.id)}">Edit site</a>` : ''}</div>
   <div class="row" style="margin-bottom:14px"><span class="chip">${esc(s.city)}, ${esc(STATES[s.state]||s.state)}</span>${s.status==='on hold'?'<span class="chip warn">On hold</span>':'<span class="chip ok">Active</span>'}${licenseChip(s)}${s.updated?`<span class="chip">Updated ${esc(s.updated)}</span>`:''}</div>
   <div class="card"><h2>Credentialing guide</h2><p class="sm muted">All general credentialing items must be on file and current. Steps marked Angela are done by the DNP-NA office.</p>
    ${steps.map(st => { const p = when(st.days); const h = p !== ph ? `<div class="phase">${esc(p[0].toUpperCase()+p.slice(1))}</div>` : ''; ph = p;
      return h + `<div class="item"><span class="tick ${st.who==='a'?'ang':''}" aria-hidden="true">${st.who==='a'?'A':''}</span><div><div class="t">${esc(st.title)}</div><div class="meta">${st.who==='a'?'<span class="chip">Angela</span>':''}${st.upload?'<span class="chip">Upload</span>':''}</div>${st.detail?`<div class="prose sm">${md(st.detail)}</div>`:''}</div></div>`; }).join('')}</div>
   ${siteInfo(s)}`;
}

/* ---------------- forms + guides + more ---------------- */
function vForms(){
  return `<h1>Forms</h1><p class="muted">Download the ACP, daily evaluation and other program forms.</p>${S.mode==='admin' ? '<p><a class="btn" href="#content-forms">Edit forms</a></p>' : ''}
   ${S.forms.map(g => `<div class="card"><h2>${esc(g.group)}</h2>${docLinks(g.items)}</div>`).join('')}`;
}
function vGuides(id){
  const g = S.guides.find(x => x.id === id);
  if (g) return `<p class="sm"><a href="#guides">All guides</a></p><h1>${esc(g.title)}</h1><p class="muted">${esc(g.summary||'')}</p>${(g.blocks||[]).map(b => `<div class="card"><h2>${esc(b.h)}</h2><ul class="prose">${lines(b.list)}</ul></div>`).join('')}`;
  return `<h1>Guides</h1><p class="muted">Program documents written out so you don't need to download them.</p>${S.mode==='admin' ? '<p><a class="btn" href="#content-guides">Edit guides</a></p>' : ''}<div class="grid">${S.guides.map(g => `<a class="sitecard" href="#guides-${esc(g.id)}"><h3>${esc(g.title)}</h3><p class="c">${esc(g.summary||'')}</p></a>`).join('')}</div>`;
}
function vMore(){
  const L = (h,t,s) => `<a class="sitecard" href="#${h}"><h3>${t}</h3><p class="c">${s}</p></a>`;
  const stu = [L('prefs','Site preferences','Rank where you\'d like to go.'), L('exemptions','Exemption forms','Upload waivers and exemptions to Angela.'), L('alerts','Alerts','Deadlines, changes requested and new assignments.')];
  const adm = [L('prefs','Preferences summary','Every student\'s ranked sites.'), L('content-base','Edit general credentials','The base checklist every student keeps.'), L('content-guides','Edit guides','Orientation, guidelines and credentialing guides.'), L('content-forms','Edit forms','ACP, daily eval and other downloads.'), L('content-exemptions','Edit exemption forms','Forms students can submit.')];
  return `<h1>More</h1><div class="grid">${(S.mode==='admin'?adm:stu).join('')}${L('forms','Forms','ACP, daily evaluation, objectives, handbook.')}${L('guides','Guides','Clinical guidelines, orientation, credentialing.')}</div>
   ${S.admin ? `<div class="card" style="margin-top:16px"><div class="row"><div class="sp"><h2 style="margin:0">Your coordinator code</h2><p class="sm muted">Signed in as ${esc(coordName(auth.currentUser))}.</p></div><button class="btn" type="button" data-act="chgcode">Change my code</button></div></div>` : ''}`;
}

/* ---------------- admin: dashboard ---------------- */
function studRows(){ return S.roster.map(r => ({r, uid: r.uid || null, d: r.uid && S.studs[r.uid]})); }
function reviewQueue(){
  const out = [];
  for (const {r, uid, d} of studRows()) {
    if (!d) continue;
    const keys = new Set(d.files.map(f => f.key));
    for (const key of keys) {
      const rev = d.reviews[key], last = Math.max(...d.files.filter(f => f.key === key).map(f => f.at||0));
      if (rev && (rev.status === 'approved' || rev.status === 'revision') && (rev.at||0) >= last) continue;
      out.push({r, uid, d, key, last});
    }
  }
  return out.sort((a,b) => b.last - a.last);
}
function labelFor(d, key){
  if (key.startsWith('base__')) return S.base.find(b => 'base__'+b.id === key)?.title || 'General credential';
  if (key.startsWith('ex__')) return 'Exemption: ' + (S.exemptions.find(e => 'ex__'+e.id === key)?.title || 'form');
  const [aid, stepId] = key.split('__'); const a = d.assigns.find(x => x.id === aid);
  return (a?.items||[]).find(i => i.stepId === stepId)?.title || 'Checklist item';
}
function vAdminHome(){
  const rows = studRows(), q = reviewQueue();
  let overdue = 0, active = 0;
  for (const {d} of rows) if (d) for (const a of d.assigns) { if (!a.end || daysTo(a.end) >= 0) active++; for (const it of a.items||[]) if (it.who !== 'a' && statusOf(d, a.id+'__'+it.stepId, it) === 'overdue') overdue++; }
  const joined = rows.filter(x => x.uid && S.people[x.uid]).length;
  return `<section class="hero"><div><span class="pill">Coordinator</span><h1>${q.length ? `${q.length} submission${q.length>1?'s':''} to review` : 'All caught up'}</h1><p class="lead">${rows.length} students on the roster · ${joined} signed in · ${active} active assignment${active===1?'':'s'}</p>
    <div class="row" style="margin-top:12px"><a class="btn pri" href="#review">Review submissions</a><a class="btn" href="#students">Students</a></div></div>
    <div class="next"><div class="big" style="color:${overdue?'#F07186':'#fff'}">${overdue}</div><div><div style="color:#fff;font-weight:600">overdue items</div><div class="lbl">across all students</div></div></div></section>
   ${noteBox('home', S.home?.text, 'My notes', S.home?.at ? 'Last saved ' + new Date(S.home.at).toLocaleString() : 'Private to coordinators.', 6)}
   ${!Object.keys(S.sites).length ? `<div class="card"><h2>Load the starter content</h2><p class="muted">No clinical sites yet. Choose the <b>clinical-starter-content.json</b> file to load all sites, credentialing checklists, guides, forms and your private notes.</p><label class="btn pri up">Choose starter file<input type="file" data-import="1" accept="application/json,.json"></label></div>` : ''}
   ${q.length ? `<div class="card"><h2>Latest submissions</h2>${q.slice(0,8).map(x => `<p><a href="#student-${esc(x.r.id)}">${esc(x.r.name)}</a> · ${esc(labelFor(x.d, x.key))} <span class="muted sm">${new Date(x.last).toLocaleString()}</span></p>`).join('')}</div>` : ''}
   <div class="card"><div class="row"><h2 class="sp" style="margin:0">Students</h2><a class="btn sm" href="#students">Manage roster</a></div>${rosterTable(rows)}</div>`;
}
function rosterTable(rows){
  if (!rows.length) return '<p class="muted">No students yet. Add your class in Students.</p>';
  return `<div class="scroll"><table class="stack"><thead><tr><th>Student</th><th>Status</th><th>Current site</th><th>Progress</th><th>Overdue</th></tr></thead><tbody>${rows.map(({r, uid, d}) => {
    const a = d && [...d.assigns].sort((x,y) => x.start.localeCompare(y.start)).find(x => !x.end || daysTo(x.end) >= 0);
    const pr = a ? progress(d, a) : null; let od = 0;
    if (d) for (const x of d.assigns) for (const it of x.items||[]) if (it.who !== 'a' && statusOf(d, x.id+'__'+it.stepId, it) === 'overdue') od++;
    return `<tr><td><a href="#student-${esc(r.id)}">${esc(r.name)}</a><div class="sm muted">${esc(r.cohort||'')}</div></td><td>${!uid ? '<span class="chip warn">Old invite: re-add</span>' : S.people[uid] ? '<span class="chip ok">Signed in</span>' : '<span class="chip">Not signed in yet</span>'}</td><td>${a ? esc(S.sites[a.siteId]?.city || '') + ' · ' + fmt(a.start) : '<span class="muted">—</span>'}</td><td>${pr ? `<div class="bar" style="min-width:90px"><i style="width:${pr.pct}%"></i></div><span class="sm muted">${pr.done}/${pr.total}</span>` : ''}</td><td>${od ? `<span class="chip bad">${od}</span>` : ''}</td></tr>`; }).join('')}</tbody></table></div>`;
}
function vStudents(){
  return `<h1>Students</h1>
   <form class="card" data-form="addstudent"><h2>Add a student</h2><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))">
    <label class="f">Full name<input type="text" name="name" required></label><label class="f">Student ID<input type="text" name="sid" required autocomplete="off" inputmode="text"></label><label class="f">Class / cohort<input type="text" name="cohort" placeholder="Class of 2027"></label></div>
    <div class="row" style="margin-top:12px"><button class="btn pri" type="submit">Add student and make PIN</button><span class="sm muted">The app makes a 6-digit PIN. Give the student their ID and PIN; that's all they need to sign in.</span></div></form>
   <div class="card">${rosterTable(studRows())}</div>
   <p class="sm muted">Students sign in at <b>anespilot.com/clinical</b> with their student ID and PIN. Open a student to see their PIN again.</p>`;
}
function vStudent(id){
  const r = S.roster.find(x => x.id === id); if (!r) return '<div class="card empty">Student not found.</div>';
  const uid = r.uid || null, d = uid && S.studs[uid], p = uid && S.people[uid];
  if (uid && !d) loadStudent(uid);
  const prefs = p?.prefs;
  return `<p class="sm"><a href="#students">Students</a></p><div class="row"><h1 class="sp">${esc(r.name)}</h1>${uid ? `<a class="btn pri" href="#assign-${esc(r.id)}">Assign a site</a>` : ''}<button class="btn danger sm" type="button" data-act="rmstudent" data-rid="${esc(r.id)}">Remove</button></div>
   <div class="row" style="margin-bottom:14px">${!uid ? '<span class="chip warn">Added with an old invite code</span>' : p ? '<span class="chip ok">Signed in</span>' : '<span class="chip">Not signed in yet</span>'}${r.studentId ? `<span class="chip">Student ID <b>${esc(r.studentId)}</b></span><span class="chip">PIN <b>${esc(r.pin)}</b></span>` : ''}${r.cohort ? `<span class="chip">${esc(r.cohort)}</span>` : ''}</div>
   ${!uid ? `<div class="banner warn"><div><b>This student was added before sign-in changed</b><span class="sm">Remove them and add them again with their student ID to make a PIN.</span></div></div>` : !p ? `<div class="banner"><div><b>${esc(r.name)} hasn't signed in yet</b><span class="sm">Give them the link anespilot.com/clinical, student ID ${esc(r.studentId)} and PIN ${esc(r.pin)}. You can assign a site now; it'll be waiting when they sign in.</span></div></div>` : ''}
   ${prefs?.list?.length ? `<div class="card"><h2>Site preferences</h2><ol>${prefs.list.map(s => `<li>${esc(S.sites[s] ? S.sites[s].city + ': ' + S.sites[s].name : s)}</li>`).join('')}</ol>${prefs.note ? `<p class="sm"><b>Note:</b> ${esc(prefs.note)}</p>` : ''}<p class="sm muted">Sent ${new Date(prefs.at).toLocaleString()}</p></div>` : uid ? '<div class="card"><h2>Site preferences</h2><p class="muted">Not sent yet.</p></div>' : ''}
   ${d ? d.assigns.map(a => { const s = S.sites[a.siteId] || {name:'Site removed'}; const pr = progress(d, a);
     return `<div class="card"><div class="row"><div class="sp"><h2 style="margin:0">${esc(s.name)}</h2><span class="sm muted">${fmt(a.start)}${a.end ? ' – ' + fmt(a.end) : ''} · ${pr.done}/${pr.total} submitted</span></div><a class="btn sm" href="#assign-${esc(r.id)}-${esc(a.id)}">Edit dates</a><button class="btn sm danger" type="button" data-act="rmassign" data-uid="${esc(uid)}" data-aid="${esc(a.id)}">Delete</button></div>
       <div class="bar" style="margin:10px 0"><i style="width:${pr.pct}%"></i></div>${checklist(d, a, uid, false)}</div>${S.sites[a.siteId] ? siteNoteBox(a.siteId, 'Site notes: ' + esc(s.city || s.name)) : ''}`; }).join('') : ''}
   ${d ? `<div class="card"><h2>General credentials</h2>${credList(d, uid, false)}</div>` : ''}
   ${d ? (() => { const ex = d.files.filter(f => f.key.startsWith('ex__')); return ex.length ? `<div class="card"><h2>Exemption forms</h2>${[...new Set(ex.map(f => f.key))].map(k => `<h3>${esc(labelFor(d,k))}</h3>${chip(statusOf(d,k,{upload:true}))}<div class="files">${ex.filter(f => f.key===k).map(f => fileRow(f, uid, false)).join('')}</div>${reviewCtl(uid, k, statusOf(d,k,{upload:true}))}`).join('<hr style="border:0;border-top:1px solid var(--line);margin:14px 0">')}</div>` : ''; })() : ''}`;
}
function vReview(){
  const q = reviewQueue();
  return `<h1>Review submissions</h1><p class="muted">Newest first. Approve or request changes; the student sees your note right away.</p><button class="btn sm" type="button" data-act="refresh" style="margin-bottom:12px">Refresh</button>
   ${q.map(x => { const st = statusOf(x.d, x.key, {upload:true});
     return `<div class="card"><div class="row"><div class="sp"><h3 style="margin:0">${esc(labelFor(x.d, x.key))}</h3><span class="sm"><a href="#student-${esc(x.r.id)}">${esc(x.r.name)}</a> · ${new Date(x.last).toLocaleString()}</span></div>${chip(st)}</div>
      <div class="files">${x.d.files.filter(f => f.key === x.key).map(f => fileRow(f, x.uid, false)).join('')}</div>${reviewCtl(x.uid, x.key, st)}</div>`; }).join('') || '<div class="card empty">Nothing waiting for review.</div>'}`;
}
function vPrefsSummary(){
  const rows = studRows().filter(x => x.uid && S.people[x.uid]?.prefs?.list?.length);
  const tally = {}; for (const x of rows) S.people[x.uid].prefs.list.forEach((s,i) => { (tally[s] ||= [0,0,0,0,0])[i]++; });
  return `<h1>Preferences summary</h1>
   <div class="card"><h2>By student</h2>${rows.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Student</th><th>1st</th><th>2nd</th><th>3rd</th><th>4th</th><th>5th</th><th>Note</th></tr></thead><tbody>${rows.map(x => { const p = S.people[x.uid].prefs; return `<tr><td><a href="#student-${esc(x.r.id)}">${esc(x.r.name)}</a></td>${[0,1,2,3,4].map(i => `<td>${esc(S.sites[p.list[i]]?.city || '')}</td>`).join('')}<td class="sm">${esc(p.note||'')}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="muted">No preferences sent yet.</p>'}</div>
   <div class="card"><h2>By site</h2>${Object.keys(tally).length ? `<div class="scroll"><table><thead><tr><th>Site</th><th>1st</th><th>2nd</th><th>3rd</th><th>4th</th><th>5th</th></tr></thead><tbody>${Object.entries(tally).sort((a,b) => b[1][0]-a[1][0]).map(([s,t]) => `<tr><td>${esc(S.sites[s] ? S.sites[s].city + ': ' + S.sites[s].name : s)}</td>${t.map(n => `<td>${n||''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="muted">—</p>'}</div>`;
}

/* ---------------- admin: assign ---------------- */
function vAssignForm(id){
  const [ridv, aid] = id.split('-');
  const r = S.roster.find(x => x.id === ridv); if (!r) return '<div class="card empty">Student not found.</div>';
  const uid = r.uid || null, d = uid && S.studs[uid];
  const a = aid && d ? d.assigns.find(x => x.id === aid) : null;
  const f = S.af && S.af.rid === ridv && S.af.aid === (aid||'') ? S.af : (S.af = {rid:ridv, aid:aid||'', siteId:a?.siteId||'', start:a?.start||'', end:a?.end||'', note:a?.note||'', items:a ? a.items.map(i => ({...i, on:true})) : []});
  const s = S.sites[f.siteId];
  if (s && !f.items.length && f.start) f.items = s.steps.map(st => ({stepId:st.id, title:st.title, who:st.who, upload:!!st.upload, due:addDays(f.start, -st.days), on:true}));
  return `<p class="sm"><a href="#student-${esc(r.id)}">${esc(r.name)}</a></p><h1>${a ? 'Edit assignment' : 'Assign a clinical site'}</h1>
   <div class="card" data-form="assign"><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr))">
    <label class="f">Clinical site<select data-af="siteId" ${a?'disabled':''}><option value="">Choose a site…</option>${siteList().map(x => `<option value="${esc(x.id)}" ${x.id===f.siteId?'selected':''}>${esc(x.city)}, ${esc(x.state)}: ${esc(x.name)}${x.status==='on hold'?' (on hold)':''}</option>`).join('')}</select></label>
    <label class="f">Start date<input type="date" data-af="start" value="${esc(f.start)}"></label>
    <label class="f">End date<input type="date" data-af="end" value="${esc(f.end)}"></label></div>
    <label class="f" style="margin-top:12px">Note to the student (optional)<input type="text" data-af="note" value="${esc(f.note)}"></label>
    ${s && f.start ? `<h2 style="margin-top:20px">Deadlines</h2><p class="sm muted">Each due date starts from the site's timing. Change any date, untick items that don't apply, or add your own.</p>
     <div class="scroll"><table class="stack"><thead><tr><th>Include</th><th>Item</th><th>Who</th><th>Due</th></tr></thead><tbody>${f.items.map((it,i) => `<tr><td><input type="checkbox" data-afi="${i}" data-k="on" ${it.on?'checked':''} aria-label="Include ${esc(it.title)}" style="width:22px;height:22px"></td><td>${it.stepId.startsWith('c-') ? `<input type="text" data-afi="${i}" data-k="title" value="${esc(it.title)}">` : esc(it.title)}</td><td>${it.who==='a'?'Angela':'Student'}${it.upload?' · upload':''}</td><td><input type="date" data-afi="${i}" data-k="due" value="${esc(it.due||'')}"></td></tr>`).join('')}</tbody></table></div>
     <div class="row" style="margin-top:10px"><button class="btn sm" type="button" data-act="afadd">Add custom item</button>${a ? `<button class="btn sm ghost" type="button" data-act="afreset">Recalculate dates from start</button>` : ''}</div>` : '<p class="muted" style="margin-top:14px">Choose a site and a start date to build the checklist.</p>'}
    <div class="row" style="margin-top:18px"><button class="btn pri" type="button" data-act="afsave" ${s && f.start && uid ? '' : 'disabled'}>${a ? 'Save changes' : 'Assign and notify student'}</button><a class="btn ghost" href="#student-${esc(r.id)}">Cancel</a></div></div>
   ${s ? siteNoteBox(s.id, 'Site notes: ' + esc(s.city || s.name)) : ''}`;
}

/* ---------------- admin: edit site ---------------- */
function vEditSite(id){
  const isNew = id === 'new';
  if (!S.es || S.es.key !== id) S.es = {key:id, s: isNew ? {id:'', name:'', city:'', state:'UT', status:'active', compact:true, anyState:false, licenseLead:42, updated:'', steps:[], cases:[], housing:[], badge:[], parking:[], extra:[], docs:[]} : JSON.parse(JSON.stringify(S.sites[id] || {})), note: S.notes[id] || ''};
  const s = S.es.s; if (!isNew && !S.sites[id]) return '<div class="card empty">Site not found.</div>';
  const ta = (k, lab) => `<label class="f">${lab} <span class="muted">(one per line)</span><textarea data-es="${k}" data-list="1">${esc((s[k]||[]).join('\n'))}</textarea></label>`;
  return `<p class="sm"><a href="#site-${esc(id)}">${isNew ? 'Sites' : esc(s.name)}</a></p><h1>${isNew ? 'Add a site' : 'Edit site'}</h1>
   <div class="card"><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))">
    <label class="f">Hospital name<input type="text" data-es="name" value="${esc(s.name)}"></label><label class="f">City<input type="text" data-es="city" value="${esc(s.city)}"></label>
    <label class="f">State<select data-es="state">${Object.entries(STATES).map(([k,v]) => `<option value="${k}" ${s.state===k?'selected':''}>${v}</option>`).join('')}</select></label>
    <label class="f">Status<select data-es="status"><option value="active" ${s.status!=='on hold'?'selected':''}>Active</option><option value="on hold" ${s.status==='on hold'?'selected':''}>On hold</option></select></label>
    <label class="f">Last updated<input type="text" data-es="updated" value="${esc(s.updated||'')}" placeholder="December 2026"></label></div>
    <h3 style="margin-top:16px">RN license</h3><p class="sm muted">Every site requires an active RN license; the first checklist item enforces it.</p>
    <div class="row"><label class="chk"><input type="radio" name="lic" data-es="lic" value="compact" ${s.compact && !s.anyState?'checked':''}>Compact or state license</label><label class="chk"><input type="radio" name="lic" data-es="lic" value="state" ${!s.compact && !s.anyState?'checked':''}>State license only (not compact)</label><label class="chk"><input type="radio" name="lic" data-es="lic" value="any" ${s.anyState?'checked':''}>Any state (VA)</label></div></div>
   <div class="card"><h2>Credentialing steps</h2><p class="sm muted">Timing is days before the start date (negative = after start). Angela uses it as the default due date when assigning.</p>
    ${(s.steps||[]).map((st,i) => `<div class="steped"><div class="g"><label class="f">Step<input type="text" data-st="${i}" data-k="title" value="${esc(st.title)}"></label><label class="f">Days before start<input type="number" data-st="${i}" data-k="days" value="${esc(st.days)}"></label>
     <label class="f">Who<select data-st="${i}" data-k="who"><option value="s" ${st.who!=='a'?'selected':''}>Student</option><option value="a" ${st.who==='a'?'selected':''}>Angela</option></select></label><label class="chk"><input type="checkbox" data-st="${i}" data-k="upload" ${st.upload?'checked':''}>Upload required</label></div>
     <label class="f">Instructions <span class="muted">(lines starting "- " become bullets; **bold**)</span><textarea data-st="${i}" data-k="detail">${esc(st.detail||'')}</textarea></label>
     <div class="row"><button class="btn sm ghost" type="button" data-act="stmove" data-i="${i}" data-d="-1" ${i?'':'disabled'}>Move up</button><button class="btn sm ghost" type="button" data-act="stmove" data-i="${i}" data-d="1">Move down</button><span class="sp"></span>${st.required ? '<span class="chip">Required license step</span>' : `<button class="btn sm danger" type="button" data-act="strm" data-i="${i}">Remove step</button>`}</div></div>`).join('')}
    <button class="btn" type="button" data-act="stadd">Add step</button></div>
   <div class="card"><h2>Site information</h2><div style="display:grid;gap:12px">${ta('cases','Cases available')}${ta('housing','Housing')}${ta('badge','Badge')}${ta('parking','Parking')}</div></div>
   <div class="card"><h2>Forms and documents</h2>${(s.docs||[]).map((d,i) => `<div class="row" style="margin-bottom:8px"><input type="text" data-doc="${i}" value="${esc(d.label)}" style="flex:1 1 220px" aria-label="Document label">${d.file.startsWith('asset:') ? `<button type="button" class="btn sm ghost" data-act="openfile" data-path="${esc(d.file.slice(6))}">Open</button>` : `<a class="sm" href="${esc(fileHref(d.file))}" target="_blank" rel="noopener">Open</a>`}<button class="btn sm danger" type="button" data-act="docrm" data-i="${i}">Remove</button></div>`).join('')}
    ${S.assets ? `<label class="btn sm up">Upload a PDF or image<input type="file" data-docup="1" accept="application/pdf,image/*"></label>` : ''}<p class="sm muted">Add a link instead:</p><div class="row"><input type="text" id="doclab" placeholder="Label" style="flex:1 1 160px"><input type="text" id="docurl" placeholder="https://…" style="flex:2 1 220px"><button class="btn sm" type="button" data-act="docurl">Add link</button></div></div>
   <div class="card" style="border-style:dashed"><h2>Notes for Angela</h2><textarea data-es="__note">${esc(S.es.note)}</textarea><p class="sm muted">Only coordinators can read this.</p></div>
   <div class="row"><button class="btn pri" type="button" data-act="savesite">Save site</button><a class="btn ghost" href="#${isNew?'sites':'site-'+esc(id)}">Cancel</a><span class="sp"></span>${isNew ? '' : '<button class="btn danger" type="button" data-act="rmsite">Delete site</button>'}</div>`;
}

/* ---------------- admin: content editors ---------------- */
function vContent(which){
  if (!S.ce || S.ce.which !== which) S.ce = {which, data: JSON.parse(JSON.stringify(which === 'base' ? S.base : which === 'guides' ? S.guides : which === 'forms' ? S.forms : S.exemptions))};
  const D = S.ce.data, t = {base:'General credentials', guides:'Guides', forms:'Forms', exemptions:'Exemption forms'}[which] || '';
  let body = '';
  if (which === 'base') body = D.map((b,i) => `<div class="steped"><div class="g"><label class="f">Item<input type="text" data-ce="${i}" data-k="title" value="${esc(b.title)}"></label><label class="f">How often<input type="text" data-ce="${i}" data-k="freq" value="${esc(b.freq||'')}"></label></div><label class="f">Requirements<textarea data-ce="${i}" data-k="detail">${esc(b.detail)}</textarea></label><div class="row"><span class="sp"></span><button class="btn sm danger" type="button" data-act="cerm" data-i="${i}">Remove</button></div></div>`).join('') + '<button class="btn" type="button" data-act="ceadd">Add item</button>';
  if (which === 'exemptions') body = D.map((b,i) => `<div class="steped"><label class="f">Title<input type="text" data-ce="${i}" data-k="title" value="${esc(b.title)}"></label><label class="f">Instructions<textarea data-ce="${i}" data-k="detail">${esc(b.detail)}</textarea></label><div class="row">${b.file ? (b.file.startsWith('asset:') ? `<button type="button" class="btn sm ghost" data-act="openfile" data-path="${esc(b.file.slice(6))}">Current form</button>` : `<a class="sm" href="${esc(fileHref(b.file))}" target="_blank" rel="noopener">Current form</a>`) : '<span class="sm muted">No blank form attached</span>'}${S.assets ? `<label class="btn sm up">Attach PDF<input type="file" data-ceup="${i}" accept="application/pdf,image/*"></label>` : ''}<span class="sp"></span><button class="btn sm danger" type="button" data-act="cerm" data-i="${i}">Remove</button></div></div>`).join('') + '<button class="btn" type="button" data-act="ceadd">Add exemption form</button>';
  if (which === 'guides') body = D.map((g,i) => `<div class="steped"><div class="g"><label class="f">Guide title<input type="text" data-ce="${i}" data-k="title" value="${esc(g.title)}"></label><label class="f">Summary<input type="text" data-ce="${i}" data-k="summary" value="${esc(g.summary||'')}"></label></div>
    ${(g.blocks||[]).map((b,j) => `<label class="f">Section heading<input type="text" data-ceb="${i}.${j}" data-k="h" value="${esc(b.h)}"></label><label class="f">Points <span class="muted">(one per line)</span><textarea data-ceb="${i}.${j}" data-k="list" style="min-height:140px">${esc((b.list||[]).join('\n'))}</textarea></label>`).join('')}
    <div class="row"><button class="btn sm" type="button" data-act="ceblock" data-i="${i}">Add section</button><span class="sp"></span><button class="btn sm danger" type="button" data-act="cerm" data-i="${i}">Remove guide</button></div></div>`).join('') + '<button class="btn" type="button" data-act="ceadd">Add guide</button>';
  if (which === 'forms') body = D.map((g,i) => `<div class="steped"><label class="f">Group<input type="text" data-ce="${i}" data-k="group" value="${esc(g.group)}"></label>${(g.items||[]).map((it,j) => `<div class="row"><input type="text" data-cei="${i}.${j}" value="${esc(it.label)}" style="flex:1 1 220px" aria-label="Form label">${it.file.startsWith('asset:') ? `<button type="button" class="btn sm ghost" data-act="openfile" data-path="${esc(it.file.slice(6))}">Open</button>` : `<a class="sm" href="${esc(fileHref(it.file))}" target="_blank" rel="noopener">Open</a>`}<button class="btn sm danger" type="button" data-act="ceirm" data-i="${i}.${j}">Remove</button></div>`).join('')}
    <div class="row">${S.assets ? `<label class="btn sm up">Upload form<input type="file" data-ceup="${i}" accept="application/pdf,image/*"></label>` : ''}<span class="sp"></span><button class="btn sm danger" type="button" data-act="cerm" data-i="${i}">Remove group</button></div></div>`).join('') + '<button class="btn" type="button" data-act="ceadd">Add group</button>';
  return `<p class="sm"><a href="#more">More</a></p><h1>Edit ${t.toLowerCase()}</h1><div class="card">${body}</div><div class="row"><button class="btn pri" type="button" data-act="cesave">Save</button><a class="btn ghost" href="#more">Cancel</a></div>`;
}

/* ---------------- uploads ---------------- */
async function toAccepted(file){
  if (OK_TYPES.includes(file.type)) return file;
  if (file.type.startsWith('image/') || /\.(heic|heif)$/i.test(file.name)) {
    try { const bmp = await createImageBitmap(file); const c = document.createElement('canvas'); const k = Math.min(1, 2400/Math.max(bmp.width,bmp.height)); c.width = bmp.width*k; c.height = bmp.height*k; c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);
      const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .85)); return new File([b], file.name.replace(/\.\w+$/,'') + '.jpg', {type:'image/jpeg'}); } catch(e) {}
  }
  if (/\.pdf$/i.test(file.name)) return new File([file], file.name, {type:'application/pdf'});
  throw new Error(`${file.name}: please upload a PDF or a photo (JPG/PNG). Save Word files as PDF first.`);
}
async function storeFile(file, key){
  const f = await toAccepted(file), id = rid(), meta = {key, name:f.name, type:f.type, size:f.size, at:Date.now()};
  let done = false;
  if (S.assets) { try { const r = await S.assets.upload(f, {type:f.type}); meta.asset = r.id; done = true; } catch(e) { if (!['not_granted','capability_disabled','capability_removed','upstream_error'].includes(e?.code)) throw new Error(e?.message || 'Upload failed'); } }
  if (!done) {
    if (f.size > 8e6) throw new Error(`${f.name} is over 8 MB. Please upload a smaller file.`);
    const b64 = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(f); });
    const CH = 240000, n = Math.ceil(b64.length/CH);
    for (let i = 0; i < n; i++) await save(`people/${S.uid}/blobs/${id}-${i}`, {d: b64.slice(i*CH, (i+1)*CH)});
    meta.chunks = n;
  }
  await save(`people/${S.uid}/files/${id}`, meta);
}
async function openBlob(uid, fid){
  const d = uid === S.uid ? S.my : S.studs[uid]; const f = d?.files.find(x => x.id === fid); if (!f) return;
  toast('Opening…');
  try {
    let s = ''; for (let i = 0; i < f.chunks; i++) { const q = await S.db.doc(`people/${uid}/blobs/${fid}-${i}`).get(); s += q.data().d; }
    const bin = atob(s), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const blob = new Blob([u8], {type:f.type}), url = URL.createObjectURL(blob);
    modal(`<div class="row"><h2 class="sp" style="margin:0">${esc(f.name)}</h2>${S.dl ? '<button class="btn sm" type="button" id="mSave">Save</button>' : ''}<button class="btn sm ghost" type="button" data-act="close">Close</button></div>${f.type.startsWith('image/') ? `<img src="${url}" alt="${esc(f.name)}" style="width:100%;margin-top:12px;border-radius:10px">` : `<iframe src="${url}" title="${esc(f.name)}" style="width:100%;height:70vh;border:0;margin-top:12px"></iframe>`}`);
    const b = $('#mSave'); if (b) b.onclick = () => S.dl.save({filename:f.name, data:blob}).catch(()=>{});
  } catch(e) { toast('Could not open this file.'); }
}
function modal(html){ $('#layer').innerHTML = `<div class="modal" data-act="close"><div class="box" role="dialog" aria-modal="true">${html}</div></div>`; }

/* ---------------- calendar ---------------- */
async function exportICS(){
  const ev = [], st = s => s.replace(/-/g,''), escI = s => String(s).replace(/([,;\\])/g,'\\$1').replace(/\n/g,'\\n');
  for (const a of S.my.assigns) { const site = S.sites[a.siteId]?.name || 'Clinical site';
    for (const it of a.items||[]) { if (it.who === 'a' || !it.due) continue; if (DONE.has(statusOf(S.my, a.id+'__'+it.stepId, it))) continue;
      ev.push(['BEGIN:VEVENT',`UID:${a.id}-${it.stepId}@wmclinical`,`DTSTAMP:${new Date().toISOString().replace(/[-:]/g,'').slice(0,15)}Z`,`DTSTART;VALUE=DATE:${st(it.due)}`,`DTEND;VALUE=DATE:${st(addDays(it.due,1))}`,`SUMMARY:${escI('Due: ' + it.title)}`,`DESCRIPTION:${escI(site + ' credentialing (WM Clinical Pilot)')}`,'BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:Clinical credentialing due in 1 week','TRIGGER:-P7D','END:VALARM','BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:Clinical credentialing due tomorrow','TRIGGER:-PT15H','END:VALARM','END:VEVENT'].join('\r\n')); }
    if (a.start) ev.push(['BEGIN:VEVENT',`UID:${a.id}-start@wmclinical`,`DTSTAMP:${new Date().toISOString().replace(/[-:]/g,'').slice(0,15)}Z`,`DTSTART;VALUE=DATE:${st(a.start)}`,`DTEND;VALUE=DATE:${st(addDays(a.start,1))}`,`SUMMARY:${escI('Rotation starts: ' + site)}`,'END:VEVENT'].join('\r\n'));
  }
  if (!ev.length) return toast('No open deadlines to add.');
  if (!S.dl) return toast('Calendar export is not available in this view.');
  try { await S.dl.save({filename:'clinical-deadlines.ics', data:['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//WM Clinical Pilot//EN','CALSCALE:GREGORIAN',...ev,'END:VCALENDAR'].join('\r\n')}); toast('Open the file to add the deadlines to your calendar.'); }
  catch(e) { if (e?.code !== 'declined') toast('Could not save the calendar file.'); }
}

/* ---------------- events ---------------- */
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const act = el.dataset.act, D = el.dataset;
  if (act === 'close') { if (e.target === el || el.tagName === 'BUTTON') $('#layer').innerHTML = ''; return; }
  if (['siteq'].includes(act)) return;
  if (act !== 'seen' && el.tagName === 'A') return;
  try {
    if (act === 'go') { location.hash = D.to; return; }
    if (act === 'mode') { S.mode = S.mode === 'admin' ? 'student' : 'admin'; if (S.mode === 'student') startMine(); location.hash = 'home'; render(true); return; }
    if (act === 'seen') { markSeen(D.aid); return; }
    if (act === 'ics') return exportICS();
    if (act === 'notif') { try { const p = await Notification.requestPermission(); toast(p === 'granted' ? 'Browser alerts on while the app is open.' : 'Alerts were not allowed here. Use the calendar file instead.'); } catch(_) { toast('Browser alerts are not available here. Use the calendar file instead.'); } return; }
    if (act === 'check') { const c = S.my.checks[D.key]; await save(`people/${S.uid}/checks/${D.key}`, {...(c||{}), done: !c?.done, at: Date.now()}); return; }
    if (act === 'rmfile') { const f = S.my.files.find(x => x.id === D.fid); if (!f) return; await del(`people/${S.uid}/files/${f.id}`); if (f.asset && S.assets) S.assets.delete(f.asset).catch(()=>{}); if (f.chunks) for (let i = 0; i < f.chunks; i++) del(`people/${S.uid}/blobs/${f.id}-${i}`).catch(()=>{}); toast('Removed'); return; }
    if (act === 'openblob') return openBlob(D.uid, D.fid);
    if (act === 'openfile') { const w = window.open('', '_blank'); try { const u = await FB.url(D.path); if (w) w.location = u; else location.href = u; } catch(_) { if (w) w.close(); toast('Could not open this file.'); } return; }
    if (act === 'signout') { await FB.signOut(); location.reload(); return; }
    if (act === 'savefile') { const r = await fetch(fileHref(D.file)); const b = await r.blob(); await S.dl.save({filename: decodeURIComponent(D.file.split('/').pop()), data:b}).catch(()=>{}); return; }
    if (act === 'refresh') { await loadAll(); render(true); toast('Updated'); return; }
    if (act === 'approve' || act === 'unreview' || act === 'adone') {
      const path = `review/${D.uid}/items/${D.key}`;
      if (act === 'unreview') await del(path);
      else if (act === 'adone') { const cur = S.studs[D.uid]?.reviews[D.key]; if (cur?.status === 'done') await del(path); else await save(path, {status:'done', at:Date.now()}); }
      else await save(path, {status:'approved', at:Date.now()});
      await loadStudent(D.uid); render(true); toast(act === 'approve' ? 'Approved' : 'Updated'); return;
    }
    if (act === 'revise') {
      modal(`<h2>Request changes</h2><p class="sm muted">The student sees this note on the item.</p><textarea id="revNote" placeholder="What needs to change?"></textarea><div class="row" style="margin-top:12px"><button class="btn pri" type="button" id="revGo">Send</button><button class="btn ghost" type="button" data-act="close">Cancel</button></div>`);
      $('#revNote').focus();
      $('#revGo').onclick = async () => { await save(`review/${D.uid}/items/${D.key}`, {status:'revision', note: $('#revNote').value.trim(), at:Date.now()}); $('#layer').innerHTML = ''; await loadStudent(D.uid); render(true); toast('Sent to student'); };
      return;
    }
    if (act === 'rmstudent') { if (!await confirmBox('Remove this student? They will no longer be able to sign in. Their uploads stay stored.')) return; const rr = S.roster.find(x => x.id === D.rid); await del('roster/' + D.rid); if (rr?.uid) await del('members/' + rr.uid).catch(()=>{}); location.hash = 'students'; return; }
    if (act === 'savedraft') {
      const k = D.key; if (!(k in S.drafts)) return toast('No changes to save.');
      const val = String(S.drafts[k]).replace(/\s+$/, '');
      if (k === 'home') { const doc = {text: val, at: Date.now()}; await save('admin/home', doc); S.home = doc; }
      else if (k.startsWith('site:')) { const sid = k.slice(5), notes = {...S.notes}; if (val.trim()) notes[sid] = val; else delete notes[sid]; await save('admin/notes', {notes}); S.notes = notes; }
      delete S.drafts[k]; toast('Notes saved'); render(true); return;
    }
    if (act === 'chgcode') {
      modal(`<h2>Change my code</h2><div style="display:grid;gap:10px"><label class="f">Current code<input type="password" id="ccOld" autocomplete="current-password"></label><label class="f">New code (at least 8 characters)<input type="password" id="ccNew" autocomplete="new-password"></label><label class="f">New code again<input type="password" id="ccNew2" autocomplete="new-password"></label></div><div class="row" style="margin-top:12px"><button class="btn pri" type="button" id="ccGo">Change code</button><button class="btn ghost" type="button" data-act="close">Cancel</button></div>`);
      $('#ccGo').onclick = async () => {
        const o = $('#ccOld').value, n = $('#ccNew').value;
        if (n.length < 8) return toast('Use at least 8 characters.'); if (n !== $('#ccNew2').value) return toast('The new codes don\'t match.');
        try { await reauthenticateWithCredential(auth.currentUser, EmailAuthProvider.credential(auth.currentUser.email, o)); await updatePassword(auth.currentUser, n); $('#layer').innerHTML = ''; toast('Code changed. Use the new code next time.'); }
        catch (err) { toast(err?.code === 'auth/invalid-credential' || err?.code === 'auth/wrong-password' ? 'The current code is incorrect.' : authErr(err)); }
      };
      return;
    }
    if (act === 'rmassign') { if (!await confirmBox('Delete this assignment and its deadlines? Uploaded files stay in the student\'s record.')) return; await del(`assign/${D.uid}/list/${D.aid}`); await loadStudent(D.uid); render(true); return; }
    /* assignment form */
    if (act === 'afadd') { S.af.items.push({stepId:'c-'+rid(), title:'New item', who:'s', upload:true, due:S.af.start, on:true}); render(true); return; }
    if (act === 'afreset') { const s = S.sites[S.af.siteId]; S.af.items = S.af.items.map(it => { const st = s?.steps.find(x => x.id === it.stepId); return st ? {...it, due:addDays(S.af.start, -st.days)} : it; }); render(true); return; }
    if (act === 'afsave') {
      const f = S.af, r = S.roster.find(x => x.id === f.rid), uid = r?.uid; if (!uid) return toast('Re-add this student with their student ID first.');
      const aid = f.aid || rid(), old = f.aid && S.studs[uid]?.assigns.find(x => x.id === f.aid);
      const doc = {id:aid, siteId:f.siteId, start:f.start, end:f.end||'', note:f.note||'', createdAt: old?.createdAt || Date.now(), updatedAt: Date.now(),
        items: f.items.filter(i => i.on).map(({on, ...i}) => { const st = stepOf(f.siteId, i.stepId); return st ? {...i, title: st.title} : {...i, detail: i.detail || ''}; })};
      await save(`assign/${uid}/list/${aid}`, doc); S.af = null; await loadStudent(uid); toast(old ? 'Assignment updated' : 'Assigned. The student will see it the next time they open the app.'); location.hash = 'student-' + f.rid; return;
    }
    /* site editor */
    const s = S.es?.s;
    if (act === 'newsite') { location.hash = 'edit-new'; return; }
    if (act === 'stadd') { s.steps.push({id:(s.id||'site')+'-'+rid(), days:30, who:'s', title:'New step', detail:'', upload:false}); render(true); return; }
    if (act === 'strm') { s.steps.splice(+D.i, 1); render(true); return; }
    if (act === 'stmove') { const i = +D.i, j = i + +D.d; if (j < 0 || j >= s.steps.length) return; [s.steps[i], s.steps[j]] = [s.steps[j], s.steps[i]]; render(true); return; }
    if (act === 'docrm') { s.docs.splice(+D.i, 1); render(true); return; }
    if (act === 'docurl') { const l = $('#doclab').value.trim(), u = $('#docurl').value.trim(); if (!/^https:\/\//.test(u)) return toast('Links must start with https://'); s.docs.push({label:l||u, file:u}); render(true); return; }
    if (act === 'savesite') {
      if (!s.name || !s.city) return toast('Add a hospital name and city.');
      const isNew = S.es.key === 'new';
      if (isNew) { s.id = (s.city+'-'+s.state).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'') + '-' + rid().slice(-4); s.steps.forEach(st => st.id = st.id.replace(/^site-/, s.id+'-')); }
      const lic = s.steps.find(st => st.required);
      const st8 = STATES[s.state] || s.state;
      const licT = s.anyState ? 'Active RN license (any state)' : s.compact ? `Active RN license: multistate (compact) or ${st8} license` : `${st8} RN license (required: ${st8} is not a compact state)`;
      if (lic) lic.title = licT; else s.steps.unshift({id:s.id+'-rn', days:s.compact?42:90, who:'s', title:licT, detail:'Upload license verification showing full name, expiration date and multistate status.', upload:true, required:true});
      await save('sites/' + s.id, s);
      const notes = {...S.notes}; if (S.es.note.trim()) notes[s.id] = S.es.note.trim(); else delete notes[s.id];
      await save('admin/notes', {notes}); S.notes = notes; S.es = null;
      toast('Site saved'); location.hash = 'site-' + s.id; return;
    }
    if (act === 'rmsite') { if (!await confirmBox('Delete this site for everyone? Existing assignments keep their dates but lose the site guide.')) return; await del('sites/' + s.id); S.es = null; location.hash = 'sites'; return; }
    /* content editor */
    const C = S.ce;
    if (act === 'ceadd') { const w = C.which; C.data.push(w==='base'?{id:rid(),title:'New item',detail:'',freq:''}:w==='guides'?{id:rid(),title:'New guide',summary:'',blocks:[{h:'Section',list:[]}]}:w==='forms'?{group:'New group',items:[]}:{id:rid(),title:'New form',file:'',detail:''}); render(true); return; }
    if (act === 'cerm') { C.data.splice(+D.i, 1); render(true); return; }
    if (act === 'ceblock') { C.data[+D.i].blocks.push({h:'Section', list:[]}); render(true); return; }
    if (act === 'ceirm') { const [i,j] = D.i.split('.').map(Number); C.data[i].items.splice(j,1); render(true); return; }
    if (act === 'cesave') { const w = C.which; await save('content/' + w, {items: C.data}); S[w] = C.data; S.ce = null; toast('Saved'); location.hash = w === 'forms' ? 'forms' : w === 'guides' ? 'guides' : 'more'; return; }
  } catch(err) { console.error(err); toast(err?.message?.length < 140 ? err.message : 'Something went wrong. Please try again.'); }
});
function confirmBox(msg){ return new Promise(res => { modal(`<p>${esc(msg)}</p><div class="row" style="margin-top:12px"><button class="btn danger" type="button" id="cYes">Yes, continue</button><button class="btn ghost" type="button" id="cNo">Cancel</button></div>`); $('#cYes').onclick = () => { $('#layer').innerHTML=''; res(true); }; $('#cNo').onclick = () => { $('#layer').innerHTML=''; res(false); }; }); }

document.addEventListener('input', e => {
  const t = e.target, D = t.dataset;
  if (D.act === 'siteq') { S.siteQ = t.value; const pos = t.selectionStart; render(true); requestAnimationFrame(() => { const i = document.querySelector('[data-act=siteq]'); if (i) { i.focus(); i.setSelectionRange(pos,pos); } }); return; }
  if (D.draft !== undefined) { S.drafts[D.draft] = t.value; document.querySelectorAll('[data-draft]').forEach(x => { if (x !== t && x.dataset.draft === D.draft) x.value = t.value; }); document.querySelectorAll('[data-dirty]').forEach(x => { if (x.dataset.dirty === D.draft) x.textContent = 'Unsaved changes'; }); return; }
  if (D.es && S.es) { if (D.es === '__note') S.es.note = t.value; else if (D.list) S.es.s[D.es] = t.value.split('\n').map(x => x.trim()).filter(Boolean); else if (D.es !== 'lic') S.es.s[D.es] = t.value; }
  if (D.st && S.es) { const st = S.es.s.steps[+D.st]; st[D.k] = D.k === 'days' ? Number(t.value) : t.type === 'checkbox' ? t.checked : t.value; }
  if (D.doc && S.es) S.es.s.docs[+D.doc].label = t.value;
  if (D.ce && S.ce) S.ce.data[+D.ce][D.k] = t.value;
  if (D.ceb && S.ce) { const [i,j] = D.ceb.split('.').map(Number); S.ce.data[i].blocks[j][D.k] = D.k === 'list' ? t.value.split('\n').map(x => x.trim()).filter(Boolean) : t.value; }
  if (D.cei && S.ce) { const [i,j] = D.cei.split('.').map(Number); S.ce.data[i].items[j].label = t.value; }
  if (D.afi && S.af) { const it = S.af.items[+D.afi]; it[D.k] = t.type === 'checkbox' ? t.checked : t.value; }
});
document.addEventListener('change', async e => {
  const t = e.target, D = t.dataset;
  try {
    if (D.af && S.af) { S.af[D.af] = t.value; if (D.af === 'siteId' || (D.af === 'start' && !S.af.aid)) S.af.items = []; render(true); return; }
    if (D.es === 'lic' && S.es) { S.es.s.compact = t.value === 'compact'; S.es.s.anyState = t.value === 'any'; return; }
    if (D.st && S.es && t.type === 'checkbox') { S.es.s.steps[+D.st].upload = t.checked; return; }
    if (D.exp) { const c = S.my.checks[D.exp] || {}; await save(`people/${S.uid}/checks/${D.exp}`, {...c, expires: t.value, at: c.at || 0}); toast('Expiration saved'); return; }
    if (D.upload && t.files?.length) {
      const files = [...t.files]; t.disabled = true; toast(`Uploading ${files.length} file${files.length>1?'s':''}…`);
      for (const f of files) await storeFile(f, D.upload);
      toast('Uploaded. Angela will review it.'); return;
    }
    if (D.import && t.files?.length) { await importStarter(t.files[0]); return; }
    if ((D.docup || D.ceup !== undefined) && t.files?.length) {
      const f = await toAccepted(t.files[0]); toast('Uploading…'); const r = await S.assets.upload(f, {type:f.type});
      if (D.docup) { S.es.s.docs.push({label: f.name.replace(/\.\w+$/,''), file:'asset:'+r.id}); }
      else { const i = +D.ceup, it = S.ce.data[i]; if (S.ce.which === 'forms') it.items.push({label:f.name.replace(/\.\w+$/,''), file:'asset:'+r.id}); else it.file = 'asset:'+r.id; }
      toast('Attached. Remember to save.'); render(true); return;
    }
  } catch(err) { console.error(err); toast(err?.message || 'Upload failed'); t.disabled = false; }
});
document.addEventListener('submit', async e => {
  const f = e.target, kind = f.dataset.form; if (!kind) return; e.preventDefault();
  const v = Object.fromEntries(new FormData(f));
  try {
    if (kind === 'prefs') {
      const list = [0,1,2,3,4].map(i => v['p'+i]).filter(Boolean).filter((x,i,a) => a.indexOf(x) === i);
      await save('people/' + S.uid, {...S.my.profile, prefs:{list, note:String(v.note||'').trim(), at:Date.now()}}); toast('Sent to Angela'); return;
    }
    if (kind === 'addstudent') {
      const name = String(v.name).trim(), sidRaw = String(v.sid || '').trim(), sid = normId(sidRaw);
      if (!name || sid.length < 3) return toast('Enter the student\'s name and student ID.');
      if (S.roster.some(x => x.studentId && normId(x.studentId) === sid)) return toast('A student with that ID is already on the roster.');
      const btn = f.querySelector('button[type=submit]'); btn.disabled = true; toast('Adding student…');
      try {
        const pin = newPin(), uid = await enrollStudent(sid, pin), id = rid();
        await save('members/' + uid, {rid: id, name, studentId: sid, at: Date.now()});
        await save('roster/' + id, {id, name, studentId: sid, pin, uid, cohort: String(v.cohort||'').trim(), createdAt: Date.now()});
        f.reset();
        modal(`<h2>${esc(name)} is added</h2><p>Give them these to sign in at <b>anespilot.com/clinical</b>:</p><div class="card" style="margin:10px 0"><p style="margin:0">Student ID: <b>${esc(sid)}</b></p><p style="margin:0">PIN: <b style="font-size:1.3em;letter-spacing:.1em">${pin}</b></p></div><p class="sm muted">You can see this PIN again any time on the student's page.</p><div class="row"><button class="btn pri" type="button" data-act="close">Done</button></div>`);
      } finally { btn.disabled = false; }
      return;
    }
  } catch(err) { console.error(err); toast(err?.message || 'Could not save. Check your connection.'); }
});

/* ---------------- loading ---------------- */
function listen(ref, cb){ try { const u = ref.onSnapshot(cb, err => console.warn(err)); subs.push(u); return u; } catch(e) { console.warn(e); } }
async function loadContent(){
  const [sites, cont] = await Promise.all([getCol('sites'), getCol('content')]);
  S.sites = Object.fromEntries(sites.map(s => [s.id, s]));
  for (const c of cont) if (['base','guides','forms','exemptions'].includes(c.id)) S[c.id] = c.items || [];
  listen(S.db.collection('sites'), q => { S.sites = Object.fromEntries(q.docs.map(d => [d.id, {id:d.id, ...d.data()}])); render(); });
  listen(S.db.collection('content'), q => { for (const d of q.docs) if (['base','guides','forms','exemptions'].includes(d.id)) S[d.id] = d.data().items || []; render(); });
}
let mineOn = false;
function startMine(){
  if (mineOn) return; mineOn = true; const u = S.uid;
  listen(S.db.doc('people/' + u), s => { const had = !!S.my.profile; S.my.profile = snapData(s); S.loaded.profile = true; if (!had && S.my.profile && route() === 'home') render(true); else render(); });
  listen(S.db.collection(`people/${u}/files`), q => { S.my.files = q.docs.map(d => ({id:d.id, ...d.data()})); render(); });
  listen(S.db.collection(`people/${u}/checks`), q => { S.my.checks = Object.fromEntries(q.docs.map(d => [d.id, d.data()])); render(); });
  listen(S.db.collection(`review/${u}/items`), q => { S.my.reviews = Object.fromEntries(q.docs.map(d => [d.id, d.data()])); render(); });
  listen(S.db.collection(`assign/${u}/list`), q => {
    const prev = new Set(S.my.assigns.map(a => a.id));
    S.my.assigns = q.docs.map(d => ({id:d.id, ...d.data()}));
    if (S.loaded.assign) for (const a of S.my.assigns) if (!prev.has(a.id)) { toast('New clinical assignment: ' + (S.sites[a.siteId]?.name || 'site')); try { if (Notification.permission === 'granted') new Notification('New clinical assignment', {body: S.sites[a.siteId]?.name || ''}); } catch(_){} }
    S.loaded.assign = true; render();
  });
}
async function loadStudent(uid){
  const [files, checks, reviews, assigns] = await Promise.all([getCol(`people/${uid}/files`), getCol(`people/${uid}/checks`), getCol(`review/${uid}/items`), getCol(`assign/${uid}/list`)]);
  S.studs[uid] = {profile:S.people[uid], files, checks:Object.fromEntries(checks.map(c => [c.id, c])), reviews:Object.fromEntries(reviews.map(r => [r.id, r])), assigns};
  render();
}
async function loadAll(){ await Promise.all(Object.keys(S.people).map(loadStudent)); }
async function startAdmin(){
  try { const n = await S.db.doc('admin/notes').get(); S.notes = snapData(n)?.notes || {}; } catch(e) {}
  try { S.home = snapData(await S.db.doc('admin/home').get()); } catch(e) {}
  listen(S.db.doc('admin/notes'), d => { S.notes = snapData(d)?.notes || {}; render(); });
  listen(S.db.doc('admin/home'), d => { S.home = snapData(d); render(); });
  listen(S.db.collection('roster'), q => { S.roster = q.docs.map(d => ({id:d.id, ...d.data()})).sort((a,b) => a.name.localeCompare(b.name)); for (const r of S.roster) if (r.uid && !S.studs[r.uid]) loadStudent(r.uid); render(); });
  listen(S.db.collection('people'), q => { const before = new Set(Object.keys(S.people)); S.people = Object.fromEntries(q.docs.map(d => [d.id, d.data()])); for (const u of Object.keys(S.people)) { if (!before.has(u) || S.studs[u]) loadStudent(u); } render(); });
  setInterval(() => { if (document.visibilityState === 'visible' && S.mode === 'admin') loadAll(); }, 90000);
}



/* ---------------- sign-in ---------------- */
let authView = 'signin';
const pwStyle = 'style="width:100%;min-height:44px;font-size:16px;padding:9px 12px;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink)"';
function vAuth(msg){
  const coord = ROLE === 'coordinator';
  const head = `<section class="hero"><div><span class="pill">${coord ? 'Clinical coordinator' : 'Westminster DNP-NA'}</span><h1>${coord ? 'Coordinator sign-in' : 'AnesPilot Clinical'}</h1><p class="lead">${coord ? 'Manage your roster, assign clinical sites and review student credentialing.' : 'Your clinical assignments, credentialing checklists, deadlines and uploads in one place.'}</p></div></section>`;
  const note = msg ? `<div class="banner ${msg.cls||''}"><div><b>${esc(msg.t)}</b>${msg.s ? `<span class="sm">${esc(msg.s)}</span>` : ''}</div></div>` : '';
  let form = '';
  if (coord && authView === 'signin') form = `<form class="card" data-auth="coord" style="max-width:480px"><h2>Enter your code</h2><div style="display:grid;gap:12px">
     <label class="f">Coordinator code<input type="password" name="code" required autocomplete="current-password" ${pwStyle}></label>
     <button class="btn pri" type="submit">Sign in</button>
     <div class="row sm"><span class="muted">Forgot your code? Ask the site administrator to reset it.</span><span class="sp"></span><a href="#" data-authview="setup">First-time setup</a></div></div></form>`;
  if (coord && authView === 'setup') form = `<form class="card" data-auth="setup" style="max-width:480px"><h2>Set up a coordinator code</h2><div style="display:grid;gap:12px">
     <p class="sm muted" style="margin:0">Each person sets their code once. After that, they sign in with the code alone, and can change it under More.</p>
     <label class="f">Who is this code for?<select name="who">${COORDINATORS.map((c, i) => `<option value="${i}">${esc(c.name)}</option>`).join('')}</select></label>
     <label class="f">Choose a code (at least 8 characters)<input type="password" name="code" required minlength="8" autocomplete="new-password" ${pwStyle}></label>
     <label class="f">Type it again<input type="password" name="code2" required minlength="8" autocomplete="new-password" ${pwStyle}></label>
     <button class="btn pri" type="submit">Save code and sign in</button>
     <div class="row sm"><a href="#" data-authview="signin">Back to sign in</a></div></div></form>`;
  if (!coord) form = `<form class="card" data-auth="student" style="max-width:480px"><h2>Sign in</h2><div style="display:grid;gap:12px">
     <label class="f">Student ID<input type="text" name="sid" required autocomplete="username" autocapitalize="characters" spellcheck="false"></label>
     <label class="f">PIN<input type="password" name="pin" required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="current-password" ${pwStyle}></label>
     <button class="btn pri" type="submit">Sign in</button>
     <p class="sm muted" style="margin:0">Angela gives you your PIN. Don't have one, or forgot it? Ask Angela.</p></div></form>`;
  $('#tabs').innerHTML = ''; $('#btm').innerHTML = ''; $('#who').innerHTML = ''; $('#bell').hidden = true;
  $('#app').innerHTML = head + note + form;
}
const authErr = e => ({'auth/invalid-credential':'That code is incorrect.','auth/wrong-password':'That code is incorrect.','auth/user-not-found':'That code is incorrect.',
  'auth/email-already-in-use':'That code is already set up. Sign in with it instead.','auth/weak-password':'Use at least 8 characters.',
  'auth/operation-not-allowed':'Sign-in is turned off in Firebase (Authentication → Sign-in method → Email/Password).',
  'auth/network-request-failed':'No connection. Check your internet and try again.','auth/too-many-requests':'Too many tries. Wait a few minutes and try again.'}[e?.code] || 'Something went wrong. Please try again.');
document.addEventListener('click', e => { const a = e.target.closest('[data-authview]'); if (!a) return; e.preventDefault(); authView = a.dataset.authview; vAuth(); });
document.addEventListener('submit', async e => {
  const f = e.target, kind = f.dataset.auth; if (!kind) return; e.preventDefault();
  const v = Object.fromEntries(new FormData(f)), btn = f.querySelector('button[type=submit]'); btn.disabled = true;
  try {
    if (kind === 'coord') {
      let last;
      for (const c of COORDINATORS) { try { await signInWithEmailAndPassword(auth, c.email, String(v.code)); return; } catch (err) { last = err; if (err?.code === 'auth/too-many-requests' || err?.code === 'auth/network-request-failed') break; } }
      throw last;
    }
    if (kind === 'setup') {
      const c = COORDINATORS[+v.who]; if (!c) throw {};
      if (String(v.code).length < 8) { btn.disabled = false; return toast('Use at least 8 characters.'); }
      if (v.code !== v.code2) { btn.disabled = false; return toast('The two codes don\'t match.'); }
      try { await createUserWithEmailAndPassword(auth, c.email, String(v.code)); }
      catch (err) { if (err?.code === 'auth/email-already-in-use') { authView = 'signin'; vAuth({cls:'warn', t:`${c.name}'s code is already set up`, s:'Sign in with that code. To change it, sign in and go to More → Change my code.'}); return; } throw err; }
      return;
    }
    if (kind === 'student') {
      const sid = normId(v.sid), pin = String(v.pin).trim();
      if (sid.length < 3 || !/^\d{6}$/.test(pin)) { btn.disabled = false; return toast('Enter your student ID and 6-digit PIN.'); }
      try { await signInWithEmailAndPassword(auth, studentEmail(sid, pin), studentPw(sid, pin)); }
      catch (err) { if (['auth/invalid-credential','auth/wrong-password','auth/user-not-found','auth/invalid-email'].includes(err?.code)) { btn.disabled = false; return toast('Student ID or PIN is incorrect. Check with Angela.'); } throw err; }
    }
  } catch (err) { console.warn(err); toast(authErr(err)); btn.disabled = false; }
});

/* ---------------- starter content ---------------- */
async function importStarter(file){
  let d; try { d = JSON.parse(await file.text()); } catch(e) { return toast('That file is not the starter content file.'); }
  if (!Array.isArray(d.sites)) return toast('That file is not the starter content file.');
  if (!await confirmBox(`Load ${d.sites.length} sites, the general credentials, guides, forms and exemption forms? Existing sites with the same names are replaced.`)) return;
  const ops = d.sites.map(s => ({path: 'sites/' + s.id, data: s}));
  for (const k of ['base','guides','forms','exemptions']) if (d[k]) ops.push({path: 'content/' + k, data: {items: d[k]}});
  if (d.admin) ops.push({path: 'admin/notes', data: {notes: d.admin}});
  toast('Loading starter content…');
  await FB.importBatch(ops);
  S.notes = d.admin || S.notes; toast(`Loaded ${d.sites.length} sites.`); render(true);
}

/* ---------------- boot ---------------- */
let started = false;
const stop = (h, p) => { $('#app').innerHTML = `<div class="card empty"><h2>${h}</h2><p>${p}</p><button class="btn" type="button" data-act="signout">Sign out</button></div>`; };
onAuthStateChanged(auth, async user => {
  if (!user) { if (started) location.reload(); vAuth(); return; }
  if (started) return;
  S.db = FDB; S.uid = user.uid; S.dl = FB.dl;
  if (ROLE === 'coordinator') {
    if (!isCoordinator(user)) return stop('This isn\'t a coordinator account', 'Students sign in at <a href="/clinical/">anespilot.com/clinical</a>.');
  } else {
    if (isCoordinator(user)) return stop('This is a coordinator account', 'Coordinators use their own sign-in page.');
    let m = null;
    try { m = snapData(await S.db.doc('members/' + user.uid).get()); } catch (e) {}
    if (!m) return stop('Your access has been turned off', 'Ask Angela to add you again. She\'ll give you a new PIN.');
    try { const p = await S.db.doc('people/' + user.uid).get(); if (!p.exists) await save('people/' + user.uid, {name: m.name, studentId: m.studentId, joinedAt: Date.now(), seen: {}}); }
    catch (e) { console.error(e); return stop('Something went wrong signing you in', 'Reload the page to try again.'); }
  }
  started = true;
  $('#bell').hidden = false;
  $('#app').innerHTML = '<div class="empty"><h2>Opening your clinical binder…</h2></div>';
  S.assets = FB.assets(user.uid, () => S.mode === 'admin' ? 'forms' : 'students/' + S.uid);
  S.admin = ROLE === 'coordinator'; S.mode = S.admin ? 'admin' : 'student';
  try {
    await loadContent();
    if (S.admin) await startAdmin(); else startMine();
    S.ready = true; render(true);
  } catch (e) { console.error(e); $('#app').innerHTML = '<div class="card empty"><h2>Something went wrong loading the app</h2><p>Reload the page to try again.</p></div>'; }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') render(); });
});
