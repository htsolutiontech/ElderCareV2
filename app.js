/*!
 * BMElder Care 2.0 — ứng dụng chăm sóc sức khỏe người cao tuổi.
 * Giao diện chạy trên GitHub Pages; dữ liệu lưu trên máy chủ API riêng của đơn vị (thư mục server/).
 * Người dùng tự đăng ký bằng số điện thoại + mã PIN; Admin quản lý tài khoản, nhật ký truy cập, khóa/xóa;
 * Admin chỉ xem dữ liệu sức khỏe của người đã đồng ý chia sẻ.
 */
(() => {
'use strict';
const APP_VERSION = '2.5.0';

/* =========================================================
   1. TIỆN ÍCH
   ========================================================= */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const enc = new TextEncoder(), dec = new TextDecoder();
const rand = n => crypto.getRandomValues(new Uint8Array(n));
const uid = () => [...rand(8)].map(b => b.toString(16).padStart(2,'0')).join('');
const b64 = buf => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64u = buf => b64(buf).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unb64u = s => unb64(s.replace(/-/g,'+').replace(/_/g,'/') + '==='.slice((s.length + 3) % 4));
const strip = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/đ/g,'d').replace(/Đ/g,'D').toLowerCase();
const pad = n => String(n).padStart(2,'0');
const dayKey = d => d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate());
const todayKey = () => dayKey(new Date());
const fmtTime = iso => { const d = new Date(iso); return isNaN(d) ? '' : pad(d.getHours())+':'+pad(d.getMinutes())+' '+pad(d.getDate())+'/'+pad(d.getMonth()+1)+'/'+d.getFullYear(); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
function num(s){ const m = {nua:0.5, mot:1, hai:2, ba:3, bon:4, tu:4, nam:5}; return s in m ? m[s] : parseFloat(String(s).replace(',','.')); }
function toast(msg, ms = 2800){ const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms); }
function downloadJSON(name, obj){
  const blob = new Blob([JSON.stringify(obj, null, 2)], {type:'application/json'});
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  return blob;
}
function readJSONFile(file){
  return new Promise((res, rej) => {
    if (!file) return rej(new Error('Chưa chọn file'));
    if (file.size > 50 * 1024 * 1024) return rej(new Error('File quá lớn (> 50 MB)'));
    const r = new FileReader();
    r.onload = () => { try { res(JSON.parse(r.result)); } catch (e) { rej(new Error('File không phải JSON hợp lệ')); } };
    r.onerror = () => rej(r.error); r.readAsText(file);
  });
}
function loadScript(src, integrity){
  return new Promise((res, rej) => {
    const sc = document.createElement('script'); sc.src = src; sc.async = true;
    if (integrity) { sc.integrity = integrity; sc.crossOrigin = 'anonymous'; }
    sc.onload = res; sc.onerror = () => rej(new Error('Không tải được ' + src.split('/').slice(-3).join('/')));
    document.head.appendChild(sc);
  });
}
const LIBS = {
  tesseract: {src:'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js', sri:'sha384-2BQ3U3OdKOb0Uczxqr41I9UvZkzr4V9Hv8uSzMMZAlmhsFClvdZX5wi5fDCzG+tM'}
};

/* =========================================================
   2. LƯU TRỮ — IndexedDB (kv + records), dự phòng bộ nhớ
   ========================================================= */
const DB = (() => {
  let dbp = null, ok = ('indexedDB' in window);
  const memKV = new Map(), memRec = new Map();
  function open(){
    if (!ok) return Promise.reject(new Error('no-idb'));
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open('bmelder-care', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
        if (!d.objectStoreNames.contains('records')) { const s = d.createObjectStore('records', {keyPath:'id'}); s.createIndex('subject', 'subject'); }
      };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('IndexedDB blocked'));
    });
    return dbp;
  }
  function run(store, mode, fn){
    return open().then(db => new Promise((res, rej) => {
      const t = db.transaction(store, mode); const r = fn(t.objectStore(store));
      t.oncomplete = () => res(r && typeof r === 'object' && 'result' in r ? r.result : undefined);
      t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('abort'));
    }));
  }
  const fail = () => { if (ok) { ok = false; console.warn('IndexedDB không khả dụng — dùng bộ nhớ tạm'); } };
  return {
    get persistent(){ return ok; },
    async get(k){ try { return await run('kv','readonly', s => s.get(k)); } catch (e) { fail(); return memKV.get(k); } },
    async set(k, v){ try { await run('kv','readwrite', s => { s.put(v, k); }); } catch (e) { fail(); memKV.set(k, v); } },
    async del(k){ try { await run('kv','readwrite', s => { s.delete(k); }); } catch (e) { fail(); memKV.delete(k); } },
    async putRecords(arr){ if (!arr.length) return; try { await run('records','readwrite', s => { arr.forEach(x => s.put(x)); }); } catch (e) { fail(); arr.forEach(x => memRec.set(x.id, x)); } },
    async allRecords(){ try { return await run('records','readonly', s => s.getAll()); } catch (e) { fail(); return [...memRec.values()]; } },
    async recordsOf(subject){ try { return await run('records','readonly', s => s.index('subject').getAll(subject)); } catch (e) { fail(); return [...memRec.values()].filter(r => r.subject === subject); } },
    async allKeys(){ try { return await run('records','readonly', s => s.getAllKeys()); } catch (e) { fail(); return [...memRec.keys()]; } },
    async deleteRecords(ids){ try { await run('records','readwrite', s => { ids.forEach(id => s.delete(id)); }); } catch (e) { fail(); ids.forEach(id => memRec.delete(id)); } },
    async wipe(){ memKV.clear(); memRec.clear(); try { const db = await open(); db.close(); } catch (e) {} dbp = null; await new Promise(res => { try { const r = indexedDB.deleteDatabase('bmelder-care'); r.onsuccess = r.onerror = r.onblocked = () => res(); } catch (e) { res(); } }); }
  };
})();

/* =========================================================
   3. BỘ NHỚ ĐỆM TRÊN MÁY (mã hóa bằng khóa không xuất được của trình duyệt)
   Dùng để app vẫn nhắc thuốc khi mất mạng. Máy chủ là nơi lưu chính.
   ========================================================= */
const LC = {
  key:null,
  async getKey(){
    if (this.key) return this.key;
    let k = await DB.get('cachekey');
    if (!k) { k = await crypto.subtle.generateKey({name:'AES-GCM', length:256}, false, ['encrypt','decrypt']); await DB.set('cachekey', k); }
    return (this.key = k);
  },
  async lock(obj){ const iv = rand(12); const ct = await crypto.subtle.encrypt({name:'AES-GCM', iv}, await this.getKey(), enc.encode(JSON.stringify(obj))); return {iv:b64(iv), ct:b64(ct)}; },
  async unlock(b){ if (!b) return null; try { return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM', iv:unb64(b.iv)}, await this.getKey(), unb64(b.ct)))); } catch (e) { return null; } },
  async sha256hex(s){ const h = await crypto.subtle.digest('SHA-256', enc.encode(s)); return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2,'0')).join(''); }
};

/* =========================================================
   4. CẤU HÌNH, TRẠNG THÁI, KẾT NỐI MÁY CHỦ
   ========================================================= */
const DEFAULT_CFG = {
  appName:'BMElder Care', orgName:'', supportPhone:'', registrationOpen:true, demoMode:false, voiceRecognition:'browser',
  consentVersion:'BME-CONSENT-2026.11-v2', partners:[], minPinLength:6, ocr:{workerPath:null, corePath:null, langPath:null}
};
const FEATURES = {
  meds:{label:'Nhắc thuốc & nhập toa', ic:'💊', d:'Nhập toa bằng lời hoặc gõ, nghe nhắc giờ uống'},
  scan:{label:'Scan toa thuốc', ic:'📷', d:'Chụp toa giấy, máy đọc giúp'},
  vitals:{label:'Chỉ số sức khỏe', ic:'❤️', d:'Huyết áp, đường huyết, SpO2, nhiệt độ'},
  checkin:{label:'Hỏi thăm mỗi ngày', ic:'🗣️', d:'Trả lời vài câu hỏi ngắn'},
  homecare:{label:'Điều dưỡng tại nhà', ic:'🧑‍⚕️', d:'Lấy mẫu xét nghiệm, phục hồi chức năng'}
};
const SLOTS = {sang:'Sáng', trua:'Trưa', chieu:'Chiều', toi:'Tối', ngu:'Trước khi ngủ'};
const DEFAULT_TIMES = {sang:'07:00', trua:'11:30', chieu:'16:30', toi:'19:00', ngu:'21:00'};
const HSVC = {xn:'Lấy mẫu xét nghiệm tại nhà', vltl:'Vật lý trị liệu – phục hồi chức năng', dd:'Điều dưỡng tại nhà'};
const TERMS = ['bác','ông','bà','cô','chú','anh','chị'];
const REGIONS = {bac:'Miền Bắc', trung:'Miền Trung', nam:'Miền Nam'};
const S = {
  cfg:{...DEFAULT_CFG}, apiBase:'', route:'boot', me:null, token:null, st:null, stVersion:0, outbox:0, online:true, offline:false, reminderOpen:null,
  admin:{token:null, me:null, tab:'users', overview:null, users:null, q:'', status:'', logs:null, logF:{page:1}, view:null, draftCfg:null, idle:null},
  wake:null
};
const org = () => S.cfg.orgName || 'đơn vị quản lý';
const can = f => !!(S.me && S.st);
const term = () => (S.me && S.me.term) || 'bác';
const consentOf = () => (S.me && S.me.consent) || {};

/* Địa chỉ máy chủ API, theo thứ tự ưu tiên:
   1) ?api=… trên link (demo qua đường hầm) → nhớ trên máy;  2) config.json;  3) địa chỉ đã nhớ;  4) cùng nguồn (máy chủ phục vụ luôn giao diện). */
const API_KEY = 'bmelder-api';
const TRUSTED_TUNNEL = /\.(trycloudflare\.com|ngrok-free\.app|ngrok-free\.dev|ngrok\.app)$/i;
function cleanApi(u){
  try { const x = new URL(u); if (x.protocol !== 'https:' && !(x.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(x.hostname))) return ''; return x.origin + x.pathname.replace(/\/+$/, ''); } catch (e) { return ''; }
}
async function loadRepoConfig(){
  let cfgApi = '';
  try { const r = await fetch('config.json', {cache:'no-store'}); if (r.ok) { const c = await r.json(); cfgApi = cleanApi(String(c.apiBase || '')); if (c.ocr) S.cfg.ocr = {...S.cfg.ocr, ...c.ocr}; } } catch (e) {}
  const qp = new URLSearchParams(location.search).get('api');
  if (qp) {
    const a = cleanApi(qp);
    { const rest = new URLSearchParams(location.search); rest.delete('api'); const qs = rest.toString(); history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash); } // giữ các tham số khác (vd. mã mời người nhà)
    if (a) {
      let stored = ''; try { stored = localStorage.getItem(API_KEY) || ''; } catch (e) {}
      const host = new URL(a).hostname;
      const ok = a === stored || a === cfgApi || TRUSTED_TUNNEL.test(host) || ['localhost', '127.0.0.1'].includes(host)
        || await ask(`<h3>Kết nối máy chủ khác?</h3><p>Link này yêu cầu dùng máy chủ <b>${esc(host)}</b>. Chỉ đồng ý nếu link do chính đơn vị gửi.</p>`, 'Đồng ý', 'Không');
      if (ok) { try { localStorage.setItem(API_KEY, a); } catch (e) {} S.apiBase = a; S.apiSource = 'link'; return; }
    } else toast('Địa chỉ máy chủ trong link không hợp lệ');
  }
  if (cfgApi) { S.apiBase = cfgApi; S.apiSource = 'config'; return; }
  let stored = ''; try { stored = localStorage.getItem(API_KEY) || ''; } catch (e) {}
  if (stored) { S.apiBase = stored; S.apiSource = 'link'; return; }
  try { const r = await fetch(location.origin + '/api/health', {cache:'no-store'}); if (r.ok && (await r.json()).ok) { S.apiBase = location.origin; S.apiSource = 'same'; return; } } catch (e) {}
  S.apiBase = ''; S.apiSource = '';
}
function applySettings(s){
  if (!s) return;
  S.cfg = {...S.cfg, ...s, ocr:S.cfg.ocr, partners:Array.isArray(s.partners) ? s.partners : []};
  $('#brand').textContent = S.cfg.appName || 'BMElder Care';
  document.title = S.cfg.appName || 'BMElder Care';
}

/* --- Gọi API --- */
class ApiError extends Error {}
/* Hai kiểu máy chủ: (1) máy chủ Node (server/server.js) — REST chuẩn; (2) Google Apps Script (URL kết thúc bằng /exec) —
   mọi lệnh gửi dạng POST text/plain (tránh kiểm tra CORS preflight), mã phiên nằm trong thân yêu cầu. */
const isGas = () => /\/exec$/.test(S.apiBase);
async function api(method, path, body, token){
  if (!S.apiBase) { const e = new ApiError('Chưa cấu hình địa chỉ máy chủ (apiBase trong config.json).'); e.network = true; throw e; }
  const gas = isGas(), ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), gas ? 45000 : 20000);
  const tk = token === undefined ? S.token : token;
  let r, status, j = {};
  try {
    if (gas) {
      r = await fetch(S.apiBase, {method:'POST', headers:{'Content-Type':'text/plain;charset=utf-8'}, redirect:'follow', signal:ctl.signal, cache:'no-store', credentials:'omit', referrerPolicy:'no-referrer',
        body:JSON.stringify({m:method, p:path, t:tk || '', b:body === undefined ? null : body, ua:navigator.userAgent.slice(0, 200)})});
    } else {
      const h = {}; if (body !== undefined) h['Content-Type'] = 'application/json';
      if (/ngrok/.test(S.apiBase)) h['ngrok-skip-browser-warning'] = '1';
      if (tk) h.Authorization = 'Bearer ' + tk;
      r = await fetch(S.apiBase + path, {method, headers:h, body:body !== undefined ? JSON.stringify(body) : undefined, signal:ctl.signal, cache:'no-store', credentials:'omit', referrerPolicy:'no-referrer'});
    }
  } catch (e) { const err = new ApiError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.'); err.network = true; throw err; }
  finally { clearTimeout(timer); }
  setNet(true);
  if (gas) {
    let o = null; try { o = await r.json(); } catch (e) {}
    if (!o || typeof o.s !== 'number') { const err = new ApiError('Máy chủ Google Sheet trả lời không đúng. Kiểm tra lại URL /exec và quyền truy cập “Bất kỳ ai”.'); err.network = true; throw err; }
    if (o.csv !== undefined) return new Blob(['\ufeff' + o.csv], {type:'text/csv;charset=utf-8'});
    status = o.s; j = o.d || {};
  } else {
    if (/text\/csv/.test(r.headers.get('content-type') || '')) { if (!r.ok) throw new ApiError('Lỗi ' + r.status); return r.blob(); }
    status = r.status; try { j = await r.json(); } catch (e) {}
  }
  if (status < 200 || status >= 300) {
    const e = new ApiError(j.error || ('Lỗi máy chủ (' + status + ')')); e.status = status; e.data = j;
    if (tk && (j.code === 'expired' || j.code === 'locked') && !/\/auth\/(login|admin-login|register)$/.test(path)) setTimeout(() => sessionLost(e.message), 0);
    throw e;
  }
  return j;
}
function setNet(on){
  if (S.online === on) return;
  S.online = on;
  if (on) { S.offline = false; flushOutbox(); if (S.dirty) pushState(); }
  if (S.me && ['home'].includes(S.route)) render();
}
window.addEventListener('online', () => { flushOutbox(); if (S.dirty) pushState(); });

/* --- Phiên người dùng trên máy --- */
async function saveSession(token, remember){
  S.token = token;
  if (remember) { await DB.set('session', {token}); try { sessionStorage.removeItem('bmelder-session'); } catch (e) {} }
  else { await DB.del('session'); try { sessionStorage.setItem('bmelder-session', token); } catch (e) {} }
}
async function loadSessionToken(){
  const s = await DB.get('session'); if (s && s.token) return s.token;
  try { return sessionStorage.getItem('bmelder-session'); } catch (e) { return null; }
}
async function clearSession(){ S.token = null; await DB.del('session'); try { sessionStorage.removeItem('bmelder-session'); } catch (e) {} }
async function sessionLost(msg){
  if (!S.me && !S.admin.token) return;
  toast(msg || 'Phiên đăng nhập đã hết, xin đăng nhập lại', 4500);
  if (S.admin.token) return adminLogout(true);
  await clearSession(); await DB.del('cache'); resetUser(); go('login');
}

/* --- Trạng thái làm việc (lịch thuốc, chỉ số…) và bản ghi sự kiện --- */
async function cacheState(){ if (S.me && S.st) await DB.set('cache', await LC.lock({me:S.me, st:S.st, v:S.stVersion, dirty:!!S.dirty, settings:S.cfg, at:Date.now()})); }
function saveState(){ if (!S.me || !S.st) return Promise.resolve(); S.dirty = true; cacheState(); pushState(); return Promise.resolve(); }
async function pushState(){
  if (!S.me || !S.st) return;
  if (S.pushing) { S.pushAgain = true; return; }
  S.pushing = true;
  try {
    const r = await api('PUT', '/api/me/state', {data:S.st, baseVersion:S.stVersion});
    S.stVersion = r.version; S.dirty = false; await cacheState();
  } catch (e) {
    if (e.status === 409 && e.data && e.data.state) {
      S.st = upgradeState(e.data.state.data || {}); S.stVersion = e.data.state.version; S.dirty = false; await cacheState();
      toast('Dữ liệu vừa được cập nhật từ máy khác — đã tải bản mới nhất', 4500); render();
    } else if (e.network) { setNet(false); }
  } finally {
    S.pushing = false;
    if (S.pushAgain) { S.pushAgain = false; pushState(); }
  }
}
const obKey = () => 'outbox:' + (S.me ? S.me.code : '-');
async function saveRecord(type, data){
  if (!S.me) return;
  const rec = {id:uid(), type, ts:new Date().toISOString(), data};
  const box = (await DB.get(obKey())) || []; box.push(rec); await DB.set(obKey(), box.slice(-2000));
  S.outbox = box.length; flushOutbox();
  return rec;
}
async function flushOutbox(){
  if (!S.me || !S.token || S.flushing) return;
  S.flushing = true;
  try {
    for (;;) {
      const box = (await DB.get(obKey())) || []; S.outbox = box.length;
      if (!box.length) break;
      const batch = box.slice(0, 100);
      const r = await api('POST', '/api/me/records', {records:batch});
      const done = new Set(batch.map(x => x.id));
      const rest = ((await DB.get(obKey())) || []).filter(x => !done.has(x.id));
      await DB.set(obKey(), rest); S.outbox = rest.length;
      if (!r) break;
    }
  } catch (e) { if (e.network) setNet(false); }
  finally { S.flushing = false; if (S.route === 'home') updateSyncCard(); }
}
setInterval(() => { if (S.me && (S.outbox || S.dirty)) { flushOutbox(); if (S.dirty) pushState(); } }, 60000);

/* =========================================================
   5. GIỌNG NÓI (Web Speech API)
   ========================================================= */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let recog = null;
const DIALECT = [[/\brang\b/g,'sao'],[/\brua\b/g,'vay'],[/\bni\b/g,'nay'],[/\bkhong he\b/g,'khong'],[/\bhong\b/g,'khong'],[/\bhok\b/g,'khong'],[/\bdzay\b/g,'vay'],[/\bnhen\b/g,'nha'],[/\bco a\b/g,'co'],[/\bda co\b/g,'co'],[/\bda roi\b/g,'roi']];
function normalizeSpeech(t){ let s = ' ' + strip(t).replace(/[.,!?]/g,' ').replace(/\s+/g,' ') + ' '; for (const [re, rep] of DIALECT) s = s.replace(re, rep); return s.replace(/\s+/g,' ').trim(); }
function pickVoice(u){ try { const vs = speechSynthesis.getVoices().filter(v => (v.lang || '').toLowerCase().startsWith('vi')); if (vs.length) u.voice = vs[0]; } catch (e) {} }
function speak(text, onend){
  if (!('speechSynthesis' in window) || (S.st && S.st.tts === false)) { onend && onend(); return; }
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text); u.lang = 'vi-VN'; pickVoice(u);
    u.rate = (S.me && S.me.region === 'trung') ? 0.82 : 0.92; u.pitch = 0.95;
    let done = false; const fin = () => { if (!done) { done = true; onend && onend(); } };
    u.onend = fin; u.onerror = fin;
    speechSynthesis.speak(u);
  } catch (e) { onend && onend(); }
}
function listen(cb, prompt = 'Đang nghe…', force = false){
  if (!SR) return toast('Trình duyệt chưa hỗ trợ nhận dạng giọng nói — dùng nút bấm.');
  if (!force && !asrAllowed()) return toast('Nhận dạng giọng nói chưa được bật — dùng nút bấm.');
  try { recog && recog.abort(); } catch (e) {}
  recog = new SR(); recog.lang = 'vi-VN'; recog.interimResults = false; recog.maxAlternatives = 3;
  $('#listenText').textContent = prompt; $('#listening').classList.remove('hidden');
  recog.onresult = e => { const t = e.results[0][0].transcript; $('#listening').classList.add('hidden'); cb(t); };
  recog.onerror = e => { $('#listening').classList.add('hidden'); if (e.error !== 'aborted' && e.error !== 'no-speech') toast('Không nghe rõ (' + e.error + ').'); };
  recog.onend = () => $('#listening').classList.add('hidden');
  try { recog.start(); } catch (e) { $('#listening').classList.add('hidden'); }
}

async function handleUtterance(raw){
  const s = normalizeSpeech(raw), T = term();
  toast('🗣️ “' + raw + '”', 3500);
  if (S.reminderOpen && /(uong roi|da uong|\broi\b|xong|dong y)/.test(s)) return confirmDose('taken', 'giọng nói');
  if (S.reminderOpen && /(chut nua|lat nua|nhac lai|\bchua\b)/.test(s)) return confirmDose('snooze', 'giọng nói');
  let m;
  if ((m = s.match(/huyet ap\D*(\d{2,3})\D+(\d{2,3})(?:\D+(?:mach|nhip tim|nhip)\D*(\d{2,3}))?/))) { if (!can('vitals')) return deny(); return addVital({kind:'bp', sys:+m[1], dia:+m[2], pulse:m[3] ? +m[3] : null, source:'giọng nói'}); }
  if ((m = s.match(/duong huyet\D*(\d+(?:[.,]\d+)?)(?:\s*phay\s*(\d))?/))) { if (!can('vitals')) return deny(); const v = m[2] ? num(m[1] + '.' + m[2]) : num(m[1]); return addVital({kind:'glu', value:v, unit:v < 35 ? 'mmol/L' : 'mg/dL', source:'giọng nói'}); }
  if ((m = s.match(/(?:nhiet do|than nhiet|sot)\D*(\d{2})(?:[.,](\d)|\s*phay\s*(\d))?/))) { if (!can('vitals')) return deny(); return addVital({kind:'temp', value:num(m[1] + '.' + (m[2] || m[3] || '0')), source:'giọng nói'}); }
  if ((m = s.match(/(?:spo2|sp o2|oxy|o xi|bao hoa)\D*(\d{2,3})/))) { if (!can('vitals')) return deny(); return addVital({kind:'spo2', value:+m[1], source:'giọng nói'}); }
  if (/(dau nguc|kho tho|meo mieng|yeu nua nguoi|noi kho|te nua nguoi|nga khong dung day|bat tinh)/.test(s)) return redFlag(raw);
  if (/(them thuoc|nhap thuoc|ke thuoc)/.test(s)) { if (!can('meds')) return deny(); go('meds'); const rest = raw.replace(/.*?(thêm thuốc|nhập thuốc|kê thuốc)/i, '').trim(); if (rest) setTimeout(() => fillMedForm({...parseMedLine(rest), source:'giọng nói'}), 60); return; }
  if (/(lich uong|uong thuoc gi|hom nay uong|lich thuoc|thuoc hom nay)/.test(s)) { if (!can('meds')) return deny(); return readSchedule(); }
  if (/(dieu duong|lay mau|xet nghiem|vat ly tri lieu|phuc hoi chuc nang|tap phuc hoi)/.test(s)) { if (!can('homecare')) return deny(); go('homecare'); return speak('Dạ, con mở mục điều dưỡng tại nhà ạ.'); }
  if (/(bao cao|hoi tham|trieu chung)/.test(s)) { if (!can('checkin')) return deny(); return go('checkin'); }
  if (/(chong mat|\bmet\b|dau dau|buon non|mat ngu|an khong ngon)/.test(s)) {
    if (!can('checkin')) return deny();
    const rec = {ts:new Date().toISOString(), note:raw, level:'warn'}; S.st.checkins.push(rec); trim(S.st.checkins, 120); await saveState();
    await saveRecord('symptom-note', {text:raw, level:'warn'});
    return speak('Con đã ghi lại. Nếu ' + T + ' thấy nặng hơn, ' + T + ' gọi bác sĩ hoặc trạm y tế nhé.');
  }
  if (/(goi con|goi nguoi nha|goi chau)/.test(s)) { const f = S.st.family; if (f && f.phone) { location.href = 'tel:' + f.phone; return; } return speak('Chưa có số người nhà. ' + cap(T) + ' thêm trong mục Cài đặt ạ.'); }
  speak('Dạ, con chưa hiểu ý ' + T + '. ' + cap(T) + ' nói lại giúp con, ví dụ: huyết áp 130 trên 80, hoặc: uống thuốc rồi.');
}
function deny(){ speak('Mục này chưa dùng được lúc này ạ.'); }
const trim = (arr, n) => { while (arr.length > n) arr.shift(); };

/* =========================================================
   6. THUỐC
   ========================================================= */
function parseMedLine(raw){
  let t = String(raw).replace(/,/g,'.').replace(/\s+/g,' ').trim().replace(/^\s*\d+\s*[.)]\s*/, '');
  let s = strip(t);
  const r = {name:'', strength:'', unit:'', dose:1, form:'viên', timesPerDay:0, slots:[], meal:'', days:0, qty:0, missing:[], raw:String(raw).slice(0, 300)};
  const q = s.match(/(?:\bx|\bsl|so luong)\s*:?\s*(\d+)\s*(vien|goi|ong|chai|lo|but)/);
  if (q) { r.qty = +q[1]; s = s.replace(q[0], ' '); }
  const fd = t.search(/\d/);
  let name = fd > 0 ? t.slice(0, fd) : t.split(' ').slice(0, 2).join(' ');
  name = name.replace(/\b(thuốc|uống|viên|tên)\b/gi, '').replace(/[:\-–]+\s*$/, '').trim();
  r.name = name.split(' ').slice(0, 3).join(' ');
  const st = s.match(/(\d+(?:\.\d+)?)\s*(mg|mcg|ug|g|ml|ui|iu|dv)\b/);
  if (st) { r.strength = st[1]; r.unit = {ug:'mcg', dv:'UI', iu:'UI', ui:'UI'}[st[2]] || st[2]; }
  else { const nm = strip(r.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const st2 = nm && s.match(new RegExp('^' + nm + '\\s*(\\d+(?:\\.\\d+)?)')); if (st2) { r.strength = st2[1]; r.unit = 'mg'; r.missing.push('đơn vị hàm lượng (đang giả định mg)'); } }
  const d = s.match(/(\d+(?:\.\d+)?|nua|mot|hai|ba)\s*(vien|goi|ong|giot|nhat|but)\b/);
  if (d) { r.dose = num(d[1]); r.form = {vien:'viên', goi:'gói', ong:'ống', giot:'giọt', nhat:'nhát', but:'bút'}[d[2]]; }
  const tp = s.match(/ngay\s*(\d|mot|hai|ba|bon)\s*lan/) || s.match(/(\d|mot|hai|ba|bon)\s*lan\s*(?:\/|moi|mot|1)?\s*ngay/);
  if (tp) r.timesPerDay = num(tp[1]);
  const sl = [];
  if (/\bsang\b/.test(s)) sl.push('sang'); if (/\btrua\b/.test(s)) sl.push('trua'); if (/\bchieu\b/.test(s)) sl.push('chieu');
  if (/truoc khi ngu|di ngu|luc ngu/.test(s)) sl.push('ngu'); else if (/\btoi\b/.test(s)) sl.push('toi');
  r.slots = sl;
  if (/truoc (khi )?an/.test(s)) r.meal = 'trước ăn'; else if (/sau (khi )?an/.test(s)) r.meal = 'sau ăn'; else if (/trong (bua|khi an)|luc an/.test(s)) r.meal = 'trong bữa';
  const dd = s.match(/(\d+)\s*ngay(?!\s*(\d|mot|hai|ba|bon)\s*lan)/), wk = s.match(/(\d+|mot|hai|ba)\s*tuan/), mo = s.match(/(\d+|mot|hai|ba)\s*thang/);
  if (mo) r.days = num(mo[1]) * 30; else if (wk) r.days = num(wk[1]) * 7; else if (dd) r.days = +dd[1];
  if (!r.timesPerDay && r.slots.length) r.timesPerDay = r.slots.length;
  if (!r.timesPerDay && /\/\s*ngay|moi ngay|hang ngay/.test(s)) r.timesPerDay = 1;
  if (r.timesPerDay && !r.slots.length) r.slots = {1:['sang'], 2:['sang','toi'], 3:['sang','trua','toi'], 4:['sang','trua','chieu','toi']}[r.timesPerDay] || ['sang'];
  if (!r.days && r.qty && r.dose && r.timesPerDay) r.days = Math.round(r.qty / (r.dose * r.timesPerDay));
  if (!r.name) r.missing.push('tên thuốc'); if (!r.strength) r.missing.push('hàm lượng');
  if (!r.slots.length) r.missing.push('giờ uống'); if (!r.days) r.missing.push('số ngày dùng');
  return r;
}
function parsePrescriptionText(text){
  const items = []; let cur = null;
  for (const l of String(text).split(/\r?\n/).map(x => x.trim()).filter(Boolean)) {
    const sl = strip(l);
    if (/(ho ten|ho va ten|dia chi|chan doan|benh vien|phong kham|don thuoc|ngay kham|bac si|ky ten|tuoi|gioi tinh|ma the|loi dan)/.test(sl) && !/\d+\s*mg/.test(sl)) { cur = null; continue; }
    const isNew = /^\d+\s*[.)]/.test(l) || (/\d+\s*(mg|mcg|g|ml|ui)\b/.test(sl) && !/^(uong|ngay|moi|sang|toi|chieu|trua)/.test(sl));
    if (isNew) { cur = {text:l}; items.push(cur); } else if (cur) cur.text += ' ' + l;
  }
  return items.map(it => parseMedLine(it.text));
}
const DRUGS = {
  amlodipin:{cls:'CCB'}, nifedipin:{cls:'CCB'}, metformin:{cls:'biguanide'}, losartan:{cls:'ARB'}, telmisartan:{cls:'ARB'}, valsartan:{cls:'ARB'}, irbesartan:{cls:'ARB'},
  enalapril:{cls:'ACEI'}, perindopril:{cls:'ACEI'}, captopril:{cls:'ACEI'}, lisinopril:{cls:'ACEI'}, imidapril:{cls:'ACEI'},
  bisoprolol:{cls:'BB'}, metoprolol:{cls:'BB'}, atorvastatin:{cls:'statin'}, rosuvastatin:{cls:'statin'}, simvastatin:{cls:'statin'},
  aspirin:{cls:'antiplatelet'}, clopidogrel:{cls:'antiplatelet'}, warfarin:{cls:'VKA'}, acenocoumarol:{cls:'VKA'},
  glibenclamid:{cls:'SU', beers:'Sulfonylurea tác dụng dài — nguy cơ hạ đường huyết kéo dài ở người cao tuổi'}, glimepirid:{cls:'SU', beers:'Sulfonylurea — nguy cơ hạ đường huyết ở người cao tuổi'}, gliclazid:{cls:'SU'},
  insulin:{cls:'insulin', high:'Thuốc nguy cơ cao — nên lưu số người nhà để được nhắc khi quên liều'},
  omeprazol:{cls:'PPI'}, esomeprazol:{cls:'PPI'}, ibuprofen:{cls:'NSAID'}, diclofenac:{cls:'NSAID'}, meloxicam:{cls:'NSAID'}, naproxen:{cls:'NSAID'}, celecoxib:{cls:'NSAID'},
  spironolacton:{cls:'Ksparing'}, furosemid:{cls:'loop'}, hydroclorothiazid:{cls:'thiazide'}, indapamid:{cls:'thiazide'},
  diazepam:{cls:'BZD', beers:'Benzodiazepine — tăng nguy cơ ngã, lú lẫn ở người cao tuổi'}, alprazolam:{cls:'BZD', beers:'Benzodiazepine — tăng nguy cơ ngã, lú lẫn ở người cao tuổi'},
  paracetamol:{cls:'analgesic'}, digoxin:{cls:'glycoside', high:'Khoảng điều trị hẹp — dùng đúng chỉ định bác sĩ'}
};
function drugKey(name){ const n = strip(name).replace(/[^a-z]/g, ''); return Object.keys(DRUGS).find(k => n.startsWith(k)) || null; }
function safetyCheck(newMed, existing){
  const out = [], all = [...existing, newMed];
  const keys = all.map(m => drugKey(m.name)).filter(Boolean);
  const nk = drugKey(newMed.name);
  const has = c => keys.some(k => DRUGS[k].cls === c);
  if (!nk) out.push({lvl:'warn', msg:'“' + newMed.name + '” chưa có trong danh mục kiểm tra — cần dược sĩ hoặc bác sĩ xác nhận.'});
  if (nk && existing.some(m => drugKey(m.name) === nk)) out.push({lvl:'red', msg:'Trùng hoạt chất với thuốc đang dùng — có thể uống gấp đôi liều.'});
  if (nk && DRUGS[nk].beers) out.push({lvl:'warn', msg:DRUGS[nk].beers + '.'});
  if (nk && DRUGS[nk].high) out.push({lvl:'warn', msg:DRUGS[nk].high + '.'});
  if (nk && DRUGS[nk].cls === 'NSAID') out.push({lvl:'warn', msg:'NSAID — tránh dùng kéo dài ở người cao tuổi.'});
  if (has('VKA') && (has('NSAID') || has('antiplatelet'))) out.push({lvl:'red', msg:'Thuốc chống đông + NSAID/chống kết tập tiểu cầu — tăng nguy cơ chảy máu.'});
  if (keys.includes('clopidogrel') && (keys.includes('omeprazol') || keys.includes('esomeprazol'))) out.push({lvl:'warn', msg:'Clopidogrel + omeprazol/esomeprazol — có thể giảm tác dụng clopidogrel.'});
  if (has('ACEI') && has('ARB')) out.push({lvl:'red', msg:'Phối hợp ức chế men chuyển + chẹn thụ thể angiotensin — thường không khuyến cáo.'});
  if ((has('ACEI') || has('ARB')) && has('Ksparing')) out.push({lvl:'warn', msg:'ƯCMC/ARB + spironolacton — nguy cơ tăng kali máu.'});
  if ((has('ACEI') || has('ARB')) && has('NSAID') && (has('loop') || has('thiazide'))) out.push({lvl:'red', msg:'ƯCMC/ARB + lợi tiểu + NSAID — nguy cơ tổn thương thận cấp.'});
  if (newMed.dose >= 4) out.push({lvl:'warn', msg:'Liều mỗi lần từ 4 đơn vị trở lên — kiểm tra lại toa.'});
  return out;
}
const slotTime = slot => (S.st && S.st.times && S.st.times[slot]) || DEFAULT_TIMES[slot];
function dueDate(slot, meal, base = new Date()){ const [h, mi] = slotTime(slot).split(':').map(Number); const d = new Date(base); d.setHours(h, mi + (meal === 'trước ăn' ? -30 : meal === 'sau ăn' ? 20 : 0), 0, 0); return d; }
function medActive(m, day = todayKey()){ if (m.stopped) return false; if (!m.days) return true; const end = new Date(m.start + 'T00:00:00'); end.setDate(end.getDate() + m.days); return day < dayKey(end); }
function daysLeft(m){ if (!m.days) return null; const end = new Date(m.start + 'T00:00:00'); end.setDate(end.getDate() + m.days); return Math.ceil((end - new Date()) / 86400000); }
function todayDoses(){
  const out = [], tk = todayKey();
  for (const med of (S.st?.meds || [])) { if (!medActive(med, tk)) continue; for (const slot of med.slots) { const key = tk + '|' + med.id + '|' + slot; out.push({key, med, slot, due:dueDate(slot, med.meal), st:S.st.doses[key] || {status:'pending'}}); } }
  return out.sort((a, b) => a.due - b.due);
}
function readSchedule(){
  const ds = todayDoses(), T = term();
  if (!ds.length) return speak('Hôm nay chưa có lịch thuốc. ' + cap(T) + ' có thể nói: thêm thuốc, rồi đọc tên thuốc ạ.');
  speak('Lịch thuốc hôm nay của ' + T + '. ' + ds.map(d => `${SLOTS[d.slot]} ${pad(d.due.getHours())} giờ ${pad(d.due.getMinutes())}: ${d.med.name}, ${d.med.dose} ${d.med.form}${d.med.meal ? ', ' + d.med.meal : ''}${d.st.status === 'taken' ? ', đã uống' : ''}`).join('. ') + '.');
}
/* ---------------------------------------------------------
   NHẮC THUỐC ĐÚNG GIỜ (v2.4)
   • Gộp các thuốc cùng một giờ thành MỘT lần nhắc (không bật 5 cửa sổ liên tiếp).
   • Hẹn giờ chính xác tới liều kế tiếp + quét dự phòng 15 giây + quét lại khi mở/quay lại app.
   • Trong 60 phút đầu: nhắc, chuông + rung + đọc to, nhắc lại mỗi 3 phút, sau 10 phút gợi ý gọi người nhà.
   • Từ 60 phút đến 4 giờ (máy ngủ/đóng app lúc đến giờ): HỎI “đã uống chưa”, không tự ghi “bỏ lỡ”.
     Không khuyên uống bù — tùy từng thuốc, phải hỏi dược sĩ/bác sĩ.
   • Quá 4 giờ: ghi “bỏ lỡ” và báo một lần khi mở app.
   • Chrome chặn âm thanh và giọng đọc khi trang chưa từng được chạm (Chrome 71+): nếu chưa chạm,
     cửa sổ nhắc có nút lớn “Chạm để nghe”, đồng thời gửi thông báo hệ thống (có tiếng chuông của máy).
   --------------------------------------------------------- */
const LATE_ASK_MIN = 60, MISS_MIN = 240;
const activated = () => !navigator.userActivation || navigator.userActivation.hasBeenActive;
function doseGroups(){
  const map = new Map();
  for (const d of todayDoses()) { const k = d.due.getTime(); if (!map.has(k)) map.set(k, []); map.get(k).push(d); }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([t, items]) => ({due:new Date(t), slot:items[0].slot, items}));
}
const pendingOf = (g, now = new Date()) => g.items.filter(d => !['taken', 'missed', 'skipped'].includes(d.st.status) && !(d.st.status === 'snooze' && now < new Date(d.st.until)));
let remindTimer = null;
function scheduleNextReminder(){
  clearTimeout(remindTimer);
  if (!S.me || !S.st) return;
  const now = Date.now();
  const nexts = doseGroups().flatMap(g => g.items.map(d => d.st.status === 'snooze' ? new Date(d.st.until).getTime() : g.due.getTime())).filter(t => t > now);
  if (!nexts.length) return;
  remindTimer = setTimeout(reminderTick, Math.min(Math.min(...nexts) - now + 300, 2 ** 31 - 1));
}
async function reminderTick(){
  if (!S.me || !S.st || !can('meds')) return;
  if (S.reminderOpen) return scheduleNextReminder();
  const now = new Date(); let changed = false, missedNow = [];
  for (const g of doseGroups()) {
    const pend = pendingOf(g, now); if (!pend.length) continue;
    const late = (now - g.due) / 60000;
    if (late < 0) continue;
    if (late < LATE_ASK_MIN) { openReminder({...g, items:pend}, 'due'); break; }
    if (late < MISS_MIN) { openReminder({...g, items:pend}, 'late'); break; }
    if (late >= MISS_MIN) for (const d of pend) {
      S.st.doses[d.key] = {status:'missed', ts:now.toISOString()}; changed = true; missedNow.push(d);
      await saveRecord('dose', {med:d.med.name, strength:d.med.strength + d.med.unit, slot:d.slot, due:d.due.toISOString(), status:'missed'});
    }
  }
  if (changed && S.st) {
    await saveState(); if (S.route === 'meds' || S.route === 'home') render();
    if (missedNow.length) toast(`Có ${missedNow.length} liều đã quá 4 giờ chưa xác nhận: ${missedNow.map(d => d.med.name).join(', ')}. Nếu chưa uống, ${term()} hỏi dược sĩ hoặc bác sĩ — không uống gấp đôi liều.`, 9000);
  }
  scheduleNextReminder();
}
async function notifyNeutral(title, body, tag = 'bmelder-reminder'){
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (!document.hidden && activated()) return; // đang mở và đã chạm: đã có chuông + giọng đọc trong app
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    const opt = {body, tag, renotify:true, requireInteraction:true, icon:'icons/icon-192.png', badge:'icons/icon-192.png', vibrate:[600, 300, 600, 300, 600], data:{url:'./?nhac=1'}};
    if (reg) await reg.showNotification(title, opt); else new Notification(title, opt);
  } catch (e) {}
}
function medLine(d){ return `${d.med.name}${d.med.strength ? ' ' + d.med.strength + (d.med.unit || '') : ''}, ${d.med.dose} ${d.med.form}${d.med.meal ? ', ' + d.med.meal : ''}`; }
function openReminder(g, mode = 'due'){
  S.reminderOpen = {...g, mode};
  const fam = S.st.family, T = term(), hhmm = `${pad(g.due.getHours())}:${pad(g.due.getMinutes())}`;
  const many = g.items.length > 1;
  ovShow(`<div class="big">💊 ${mode === 'late' ? 'Liều ' + esc(SLOTS[g.slot].toLowerCase()) + ' ' + hhmm + ' chưa xác nhận' : 'Đến giờ uống thuốc'}</div>
    <p class="small" style="margin:.2em 0 .6em">${esc(SLOTS[g.slot])} · ${hhmm}${many ? ` · ${g.items.length} loại thuốc` : ''}</p>
    <div class="remlist">${g.items.map((d, i) => `<label class="remitem"><input type="checkbox" class="rmChk" data-i="${i}" checked> <span><b>${esc(d.med.name)} ${esc(d.med.strength || '')}${esc(d.med.unit || '')}</b><br>${esc(d.med.dose)} ${esc(d.med.form)}${d.med.meal ? ' · ' + esc(d.med.meal) : ''}</span></label>`).join('')}</div>
    ${activated() ? '' : `<button id="rUnlock" type="button" class="wide" style="font-size:1.4rem;margin:8px 0">🔊 Chạm để nghe nhắc</button>`}
    ${mode === 'late'
      ? `<p class="small">${cap(T)} đã uống liều này chưa? Nếu chưa, đừng uống gấp đôi; hỏi dược sĩ hoặc bác sĩ nên uống bù hay bỏ qua.</p>
         <div class="grid g2"><button id="rTaken" type="button">✅ Đã uống rồi</button><button class="ghost" id="rNot" type="button">❌ Chưa uống</button></div>`
      : `<div class="grid g2"><button id="rTaken" type="button">✅ ${many ? 'Đã uống (các thuốc đã đánh dấu)' : 'Đã uống'}</button><button class="ghost" id="rSnooze" type="button">⏰ Nhắc lại sau 10 phút</button></div>`}
    <div class="row" style="margin-top:10px"><button class="ghost sm" id="rSpeak" type="button">🔊 Đọc lại</button>${asrAllowed() ? '<button class="ghost sm" id="rListen" type="button">🎤 Trả lời bằng lời</button>' : ''}</div>
    <div id="escal" class="hidden" style="margin-top:12px">${fam && fam.phone ? `<p>${cap(T)} có muốn báo cho ${esc(fam.label || 'người nhà')} không?</p><div class="row"><a class="btn ghost" href="tel:${esc(fam.phone)}">📞 Gọi</a><a class="btn ghost" href="sms:${esc(fam.phone)}?body=${encodeURIComponent('Bố/mẹ chưa xác nhận uống thuốc lúc ' + hhmm + '. Nhờ con gọi nhắc giúp.')}">💬 Nhắn tin</a><a class="btn ghost" href="${esc(zaloLink(fam.phone))}" target="_blank" rel="noopener">🟦 Zalo</a></div>` : `<p class="small">Chưa có số người nhà để báo khi quên thuốc — thêm ở Cài đặt.</p>`}</div>`);
  $('#rTaken').onclick = () => confirmDose('taken', 'chạm');
  if ($('#rSnooze')) $('#rSnooze').onclick = () => confirmDose('snooze', 'chạm');
  if ($('#rNot')) $('#rNot').onclick = () => confirmDose('notTaken', 'chạm');
  $('#rSpeak').onclick = () => speakReminder();
  if ($('#rUnlock')) $('#rUnlock').onclick = () => { $('#rUnlock').remove(); unlockAudio(); speakReminder(() => { if (asrAllowed()) listen(handleUtterance, 'Nói “uống rồi” hoặc “nhắc lại”'); }); };
  if ($('#rListen')) $('#rListen').onclick = () => listen(handleUtterance);
  alertPulse(); notifyNeutral(mode === 'late' ? '💊 Liều thuốc chưa xác nhận' : '💊 Đến giờ uống thuốc', `Liều ${SLOTS[g.slot].toLowerCase()} ${hhmm}${many ? ' — ' + g.items.length + ' loại thuốc' : ''}. Chạm để xác nhận.`, 'dose-' + todayKey() + '@' + hhmm);
  if (activated()) speakReminder(() => { if (asrAllowed()) listen(handleUtterance, 'Nói “uống rồi” hoặc “nhắc lại”'); });
  clearInterval(openReminder._iv); clearTimeout(openReminder._t2);
  let n = 0; const cur = S.reminderOpen;
  openReminder._iv = setInterval(() => { // chuông + rung mỗi phút, đọc lại mỗi 3 phút, tối đa 30 phút
    if (S.reminderOpen !== cur) return clearInterval(openReminder._iv);
    n++; alertPulse(); if (n % 3 === 0 && activated()) speakReminder();
    if (n >= 30) clearInterval(openReminder._iv);
  }, 60000);
  openReminder._t2 = setTimeout(() => { if (S.reminderOpen === cur) { const e = $('#escal'); if (e) e.classList.remove('hidden'); } }, 10 * 60000);
}
function speakReminder(then){
  const r = S.reminderOpen; if (!r) return then && then();
  const T = term(), list = r.items.map(medLine).join('; ');
  const lead = r.mode === 'late' ? `Thưa ${T}, liều thuốc buổi ${SLOTS[r.slot].toLowerCase()} lúc ${r.due.getHours()} giờ ${r.due.getMinutes() ? r.due.getMinutes() + ' phút' : ''} chưa được xác nhận: ${list}. ${cap(T)} đã uống chưa? Nói: uống rồi, hoặc: chưa uống.`
    : `Thưa ${T}, đến giờ uống thuốc buổi ${SLOTS[r.slot].toLowerCase()}${r.items.length > 1 ? ', gồm ' + r.items.length + ' loại' : ''}: ${list}. ${cap(T)} uống xong thì bấm nút hoặc nói: uống rồi.`;
  speak(lead, then);
}
async function confirmDose(status, method){
  const r = S.reminderOpen; if (!r) return;
  const checked = new Set($$('.rmChk').filter(x => x.checked).map(x => +x.dataset.i));
  S.reminderOpen = null; clearInterval(openReminder._iv); ovHide(); try { recog && recog.abort(); } catch (e) {}
  if (r.mode === 'late' && status === 'snooze') status = 'notTaken'; // trả lời “chưa” với liều trễ
  const ts = new Date().toISOString(), recs = [];
  r.items.forEach((d, i) => {
    let st;
    if (status === 'taken') st = r.mode === 'due' && !checked.has(i) ? {status:'snooze', until:new Date(Date.now() + 10 * 60000).toISOString()} : {status:'taken', ts, method, late:r.mode === 'late' || undefined};
    else if (status === 'snooze') st = {status:'snooze', until:new Date(Date.now() + 10 * 60000).toISOString()};
    else st = {status:'missed', ts, method, note:'chưa uống — xác nhận khi trễ'};
    S.st.doses[d.key] = st;
    recs.push({med:d.med.name, strength:d.med.strength + d.med.unit, slot:d.slot, due:d.due.toISOString(), status:st.status, method, late:r.mode === 'late'});
  });
  const T = term();
  if (status === 'snooze') speak('Dạ, mười phút nữa con nhắc lại ạ.');
  else if (status === 'notTaken') speak(`Dạ, con đã ghi là chưa uống. ${cap(T)} đừng uống gấp đôi liều; nếu không chắc, ${T} hỏi dược sĩ hoặc bác sĩ nhé.`);
  else speak(checked.size < r.items.length && r.mode === 'due' ? `Dạ, con đã ghi nhận. Các thuốc chưa đánh dấu, mười phút nữa con nhắc lại.` : 'Dạ, con đã ghi nhận. Cảm ơn ' + T + '.');
  pruneDoses(); await saveState();
  for (const x of recs) await saveRecord('dose', x);
  if (S.route === 'meds' || S.route === 'home') render();
  scheduleNextReminder();
}
function pruneDoses(){ const lim = new Date(Date.now() - 30 * 86400000); const lk = dayKey(lim); for (const k of Object.keys(S.st.doses)) if (k.slice(0, 10) < lk) delete S.st.doses[k]; }
function simulateNextDose(){ const g = doseGroups().find(x => pendingOf(x).length); if (!g) return toast('Chưa có liều nào — hãy thêm thuốc trước.'); openReminder({...g, items:pendingOf(g)}, 'due'); }
let actx = null;
function unlockAudio(){ try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch (e) {} }
function beep(){ try { unlockAudio(); if (!actx || actx.state !== 'running') return; [0, 0.4, 0.8].forEach(t => { const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = t === 0.4 ? 880 : 660; o.connect(g); g.connect(actx.destination); g.gain.setValueAtTime(0.35, actx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + t + 0.3); o.start(actx.currentTime + t); o.stop(actx.currentTime + t + 0.32); }); } catch (e) {} }
function alertPulse(){ beep(); try { navigator.vibrate && navigator.vibrate([600, 300, 600, 300, 600]); } catch (e) {} }

/* --- Chế độ trực nhắc thuốc: giữ trang không bị trình duyệt “đóng băng” khi chạy nền / tắt màn hình.
   Phát vòng lặp âm thanh rất nhỏ (gần như không nghe thấy) — trình duyệt không đóng băng trang đang phát âm thanh.
   Tốn pin hơn: dùng cho máy đặt cố định, cắm sạc. Hiệu quả phụ thuộc hãng máy (chế độ tiết kiệm pin có thể vẫn tắt). */
let guardAudio = null;
function quietLoopURL(){
  const sr = 8000, n = sr * 2, b = new ArrayBuffer(44 + n * 2), v = new DataView(b), w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * 200 * i / sr) * 6), true); // biên độ 6/32767 ≈ −75 dBFS
  return URL.createObjectURL(new Blob([b], {type:'audio/wav'}));
}
async function guardStart(){
  try {
    if (!guardAudio) { guardAudio = new Audio(quietLoopURL()); guardAudio.loop = true; guardAudio.volume = 1; }
    await guardAudio.play();
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({title:'BMElder Care đang trực nhắc thuốc', artist:'Liều kế tiếp: ' + (nextDoseText() || '—')});
    return true;
  } catch (e) { return false; }
}
function guardStop(){ try { guardAudio && guardAudio.pause(); } catch (e) {} }
const guardOn = () => !!(guardAudio && !guardAudio.paused);
function nextDoseText(){ const g = doseGroups().find(x => pendingOf(x).length && x.due > new Date()); return g ? `${SLOTS[g.slot]} ${pad(g.due.getHours())}:${pad(g.due.getMinutes())}` : ''; }

/* --- Thông báo đẩy (khi app đã đóng) — chỉ khi máy chủ hỗ trợ (máy chủ Node v2.1+); Google Sheet chưa hỗ trợ --- */
const PUSH = {checked:false, supported:false, key:null, subscribed:false, err:''};
const u8 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
async function pushCheck(){
  PUSH.checked = true;
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) { PUSH.err = isIOS() ? 'iPhone: cần “Thêm vào Màn hình chính” rồi mở app từ biểu tượng (iOS 16.4 trở lên).' : 'Trình duyệt không hỗ trợ thông báo đẩy.'; return PUSH; }
  if (isGas()) { PUSH.supported = false; PUSH.err = 'Cập nhật lên bản mới'; return PUSH; }
  try { const r = await api('GET', '/api/push/key'); PUSH.supported = !!(r && r.enabled && r.key); PUSH.key = r && r.key; }
  catch (e) { PUSH.supported = false; PUSH.err = 'Cập nhật lên bản mới'; }
  try { const reg = await navigator.serviceWorker.getRegistration(); const sub = reg && await reg.pushManager.getSubscription(); PUSH.subscribed = !!sub && PUSH.supported; } catch (e) {}
  return PUSH;
}
async function pushSubscribe(){
  if (!PUSH.supported) return false;
  if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') { toast('Cần cho phép thông báo để nhắc khi app đóng.'); return false; }
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:u8(PUSH.key)});
  await api('POST', '/api/push/subscribe', {sub:sub.toJSON(), tz:Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Ho_Chi_Minh'});
  PUSH.subscribed = true; return true;
}

/* --- Lịch điện thoại dự phòng (.ics): chuông báo của hệ điều hành vẫn kêu khi app đóng, không cần máy chủ --- */
function buildICS(){
  const groups = new Map(), today = todayKey(), stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  for (const m of S.st.meds.filter(m => medActive(m))) for (const slot of m.slots) {
    const due = dueDate(slot, m.meal), hm = pad(due.getHours()) + pad(due.getMinutes());
    let until = ''; if (m.days) { const e = new Date(m.start + 'T00:00:00'); e.setDate(e.getDate() + m.days - 1); until = dayKey(e).replace(/-/g, ''); }
    const k = slot + '|' + hm + '|' + until; if (!groups.has(k)) groups.set(k, {slot, hm, until, meds:[]}); groups.get(k).meds.push(m);
  }
  const esc2 = s => String(s).replace(/[\\;,]/g, c => '\\' + c).replace(/\n/g, '\\n');
  const fold = l => { const out = []; let cur = '', n = 0; for (const ch of Array.from(l)) { const b = Buffer_len(ch); if (n + b > 74) { out.push(cur); cur = ' '; n = 1; } cur += ch; n += b; } out.push(cur); return out.join('\r\n'); }; // gập dòng theo byte, không cắt giữa ký tự (emoji, dấu tiếng Việt)
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BMElder Care//Nhac thuoc//VI', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Nhắc uống thuốc', 'X-WR-TIMEZONE:Asia/Ho_Chi_Minh'];
  let i = 0;
  for (const g of groups.values()) {
    const title = `💊 Uống thuốc ${SLOTS[g.slot].toLowerCase()} (${g.meds.length} loại)`;
    const desc = g.meds.map(m => `• ${m.name} ${m.strength || ''}${m.unit || ''}: ${m.dose} ${m.form}${m.meal ? ', ' + m.meal : ''}`).join('\n') + '\nXác nhận đã uống trong ứng dụng BMElder Care.';
    lines.push('BEGIN:VEVENT', `UID:bmelder-${S.me.code || 'u'}-${today}-${i++}@bmelder`, `DTSTAMP:${stamp}`, `DTSTART;TZID=Asia/Ho_Chi_Minh:${today.replace(/-/g, '')}T${g.hm}00`, 'DURATION:PT15M',
      `RRULE:FREQ=DAILY${g.until ? ';UNTIL=' + g.until + 'T235959Z' : ''}`, fold('SUMMARY:' + esc2(title)), fold('DESCRIPTION:' + esc2(desc)),
      'BEGIN:VALARM', 'ACTION:DISPLAY', fold('DESCRIPTION:' + esc2(title)), 'TRIGGER:PT0M', 'END:VALARM',
      'BEGIN:VALARM', 'ACTION:DISPLAY', fold('DESCRIPTION:' + esc2('Nhắc lại: ' + title)), 'TRIGGER:PT10M', 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return {text:lines.join('\r\n') + '\r\n', count:groups.size};
}
function Buffer_len(s){ return new TextEncoder().encode(s).length; }
function downloadICS(){
  const {text, count} = buildICS();
  if (!count) return toast('Chưa có thuốc đang dùng để tạo lịch.');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], {type:'text/calendar;charset=utf-8'})); a.download = 'lich-uong-thuoc.ics';
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  toast(`Đã tạo ${count} lịch nhắc hằng ngày. Mở tệp vừa tải để thêm vào Lịch của điện thoại. Khi đổi thuốc, tạo lại tệp này.`, 8000);
}

/* --- Bảng kiểm “nhắc thuốc có kêu được không” --- */
function viVoice(){ try { return speechSynthesis.getVoices().some(v => (v.lang || '').toLowerCase().startsWith('vi')); } catch (e) { return false; } }
function remindChecks(){
  const st = S.st, standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  return [
    {k:'sound', ok:activated(), lbl:'Âm thanh và giọng đọc', bad:'Chưa mở — trình duyệt cần 1 lần chạm sau khi mở app', fix:'Bật nhắc thuốc'},
    {k:'voice', ok:viVoice(), lbl:'Giọng đọc tiếng Việt', bad:'Máy chưa có giọng tiếng Việt: Cài đặt → Quản lý chung/Hệ thống → Ngôn ngữ → Chuyển văn bản thành giọng nói → Google → tải “Tiếng Việt”', warnOnly:true},
    {k:'noti', ok:('Notification' in window) && Notification.permission === 'granted', lbl:'Quyền thông báo', bad:('Notification' in window) && Notification.permission === 'denied' ? 'Đã bị chặn — mở cài đặt trang (biểu tượng ổ khóa) → Thông báo → Cho phép' : 'Chưa cho phép', fix:('Notification' in window) && Notification.permission === 'default' ? 'Cho phép' : ''},
    {k:'push', ok:PUSH.subscribed, lbl:'Nhắc cả khi đã đóng app', bad:PUSH.supported ? 'Chưa đăng ký trên máy này' : (PUSH.err || 'Đang kiểm tra…'), fix:PUSH.supported ? 'Bật' : '', warnOnly:!PUSH.supported},
    {k:'guard', ok:guardOn() || !!S.wake, lbl:'Giữ app hoạt động (máy đặt cố định)', bad:'Tắt — app có thể bị trình duyệt tạm dừng khi tắt màn hình', fix:'Bật chế độ trực', warnOnly:true},
    {k:'pwa', ok:!!standalone, lbl:'Đã cài app lên màn hình chính', bad:'Chưa — Chrome: menu ⋮ → “Thêm vào màn hình chính”', warnOnly:true},
    {k:'ics', ok:!!st.icsAt, lbl:'Lịch điện thoại dự phòng', bad:'Chưa tạo', fix:'Tạo lịch', warnOnly:true}
  ];
}
function remindPanel(full){
  if (!S.st.meds.some(m => medActive(m))) return '';
  const cs = remindChecks(), critical = cs.filter(c => !c.ok && !c.warnOnly), nxt = nextDoseText();
  const level = critical.length ? 'red' : cs.filter(c => !c.ok).length > 2 ? 'warn' : 'ok';
  const head = `<div class="row"><span style="flex:1 1 60%"><b>🔔 Nhắc thuốc:</b> ${critical.length ? 'chưa bật đủ để kêu đúng giờ' : 'đang bật'}${nxt ? ` · liều kế tiếp <b>${esc(nxt)}</b>` : ''}</span>${critical.length || !full ? `<button type="button" id="rmArm" style="flex:0 0 auto">${critical.length ? '🔔 Bật nhắc thuốc' : 'Kiểm tra'}</button>` : ''}</div>`;
  if (!full) return `<div class="card lvl-${level}">${head}</div>`;
  return `<div class="card lvl-${level}" id="rmPanel">${head}
    <ul class="checks">${cs.map(c => `<li class="${c.ok ? 'ok' : c.warnOnly ? 'warn' : 'bad'}"><span>${c.ok ? '✅' : c.warnOnly ? '⚠️' : '❌'} <b>${c.lbl}</b>${c.ok ? '' : `<br><span class="small">${esc(c.bad)}</span>`}</span>${!c.ok && c.fix ? `<button type="button" class="sm ghost" data-fix="${c.k}">${c.fix}</button>` : ''}</li>`).join('')}</ul>
    <div class="row"><button type="button" class="ghost sm" id="rmTest">▶️ Thử nhắc ngay</button>${PUSH.subscribed ? '<button type="button" class="ghost sm" id="rmPushTest">📲 Thử thông báo khi đóng app</button>' : ''}<button type="button" class="ghost sm" id="rmIcs">📅 Tải lịch .ics</button></div>
    <p class="small quiet">App web chỉ tự đọc to khi đang mở. Để không lỡ giờ: (1) bật “Nhắc cả khi đã đóng app”, hoặc (2) tạo lịch điện thoại dự phòng, hoặc (3) dùng một máy đặt cố định, cắm sạc, bật chế độ trực.</p></div>`;
}
async function armReminders(){
  unlockAudio(); beep();
  speak(`Dạ, con đã bật nhắc thuốc. ${nextDoseText() ? 'Liều kế tiếp vào buổi ' + nextDoseText().toLowerCase() + '.' : ''}`);
  try { if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission(); } catch (e) {}
  if (!PUSH.checked) await pushCheck();
  if (PUSH.supported && !PUSH.subscribed) { try { await pushSubscribe(); } catch (e) { toast('Chưa đăng ký được thông báo đẩy: ' + e.message, 6000); } }
  if (S.st.guard) await guardStart();
  S.st.armedAt = new Date().toISOString(); await saveState();
  reminderTick(); render();
}
function bindRemindPanel(v){
  const arm = v.querySelector('#rmArm'); if (arm) arm.onclick = () => (S.route === 'meds' ? armReminders() : go('meds'));
  v.querySelectorAll('[data-fix]').forEach(b => b.onclick = async () => {
    const k = b.dataset.fix;
    if (k === 'sound') return armReminders();
    if (k === 'noti') { try { await Notification.requestPermission(); } catch (e) {} return render(); }
    if (k === 'push') { try { await pushSubscribe(); toast('Đã bật nhắc khi đóng app trên máy này'); } catch (e) { toast('Lỗi: ' + e.message, 6000); } return render(); }
    if (k === 'guard') { S.st.guard = true; S.st.wake = true; await saveState(); requestWake(); if (!(await guardStart())) toast('Trình duyệt không cho phát âm thanh nền'); else toast('Đã bật chế độ trực. Nên cắm sạc và để máy ở nơi dễ nghe.', 6000); return render(); }
    if (k === 'ics') { downloadICS(); S.st.icsAt = new Date().toISOString(); await saveState(); return render(); }
  });
  if (v.querySelector('#rmTest')) v.querySelector('#rmTest').onclick = () => { unlockAudio(); simulateNextDose(); };
  if (v.querySelector('#rmIcs')) v.querySelector('#rmIcs').onclick = async () => { downloadICS(); S.st.icsAt = new Date().toISOString(); await saveState(); render(); };
  if (v.querySelector('#rmPushTest')) v.querySelector('#rmPushTest').onclick = async () => { try { const r = await api('POST', '/api/push/test', {}); toast(r.ok ? 'Đã gửi. Thông báo sẽ hiện trong vài giây.' : 'Chưa gửi được — thử tắt/bật lại', 6000); } catch (e) { toast('Lỗi: ' + e.message, 6000); } };
}

/* =========================================================
   7. CHỈ SỐ SINH TỒN
   ========================================================= */
const VKIND = {bp:'Huyết áp', glu:'Đường huyết', spo2:'SpO2', temp:'Nhiệt độ', weight:'Cân nặng'};
function assess(v){
  const T = term(), C = cap(T);
  if (v.kind === 'bp') {
    if (v.sys >= 180 || v.dia >= 110) return {lvl:'red', msg:`Huyết áp rất cao. Nếu ${T} đau đầu dữ dội, đau ngực, khó thở, yếu tay chân hoặc nói khó: gọi 115 ngay. Nếu không, ${T} ngồi nghỉ 5 phút, đo lại và gọi bác sĩ.`};
    if (v.sys < 90) return {lvl:'red', msg:`Huyết áp thấp. ${C} ngồi hoặc nằm nghỉ, tránh đứng dậy đột ngột. Nếu choáng, lơ mơ: gọi 115.`};
    const extra = [];
    if (v.irregular) extra.push(`Máy báo nhịp tim không đều — ${T} nên báo bác sĩ để được kiểm tra (có thể cần đo điện tim).`);
    if (v.pulse && v.pulse > 120) extra.push(`Mạch rất nhanh (${v.pulse}). Nếu ${T} hồi hộp, khó thở, choáng: gọi 115.`);
    else if (v.pulse && v.pulse > 100) extra.push(`Mạch nhanh lúc nghỉ (${v.pulse}). ${C} ngồi nghỉ 5 phút rồi đo lại.`);
    if (v.pulse && v.pulse < 45) extra.push(`Mạch rất chậm (${v.pulse}). Nếu ${T} choáng, mệt lả: gọi 115.`);
    else if (v.pulse && v.pulse < 50) extra.push(`Mạch chậm (${v.pulse}). Báo bác sĩ, nhất là khi ${T} đang uống thuốc tim mạch.`);
    if (v.measureIssue && v.measureIssue.length) extra.push(`Máy báo lỗi khi đo (${v.measureIssue.join(', ')}) — ${T} quấn lại băng, ngồi yên và đo lại.`);
    const hi = v.sys >= 135 || v.dia >= 85;
    const base = hi ? `Huyết áp cao hơn ngưỡng đo tại nhà 135/85. ${C} đo lại và báo bác sĩ khi tái khám.` : 'Huyết áp trong ngưỡng.';
    return {lvl:(hi || extra.length) ? 'warn' : 'ok', msg:[base, ...extra].join(' ')};
  }
  if (v.kind === 'glu') {
    const mg = v.unit === 'mmol/L' ? v.value * 18 : v.value;
    if (mg < 54) return {lvl:'red', msg:`Đường huyết rất thấp. ${C} ăn hoặc uống ngay đồ ngọt theo hướng dẫn bác sĩ, đo lại sau 15 phút. Nếu lơ mơ: gọi 115.`};
    if (mg < 70) return {lvl:'warn', msg:`Đường huyết thấp. ${C} xử trí theo hướng dẫn bác sĩ đã dặn và đo lại sau 15 phút.`};
    if (mg >= 300) return {lvl:'warn', msg:`Đường huyết rất cao. ${C} uống đủ nước và liên hệ bác sĩ. Nếu khát nhiều, mệt lả, lơ mơ: gọi 115.`};
    return {lvl:'ok', msg:'Đường huyết không ở mức báo động.'};
  }
  if (v.kind === 'spo2') {
    if (v.value < 90) return {lvl:'red', msg:`SpO2 thấp. Nếu ${T} khó thở, môi tím: gọi 115 ngay.`};
    if (v.value < 94) return {lvl:'warn', msg:`SpO2 hơi thấp. ${C} ngồi nghỉ, làm ấm tay rồi đo lại.`};
    return {lvl:'ok', msg:'SpO2 bình thường.'};
  }
  if (v.kind === 'temp') {
    if (v.value >= 37.8) return {lvl:'warn', msg:`${C} đang sốt. ${C} uống đủ nước và liên hệ trạm y tế nếu kèm mệt, lú lẫn, khó thở.`};
    if (v.value < 35.5) return {lvl:'warn', msg:'Thân nhiệt thấp — kiểm tra lại cách đo và giữ ấm.'};
    return {lvl:'ok', msg:'Nhiệt độ bình thường.'};
  }
  return {lvl:'ok', msg:'Đã ghi.'};
}
function vText(v){ return v.kind === 'bp' ? `${v.sys}/${v.dia} mmHg${v.pulse ? ' · mạch ' + v.pulse : ''}${v.irregular ? ' · nhịp không đều' : ''}` : v.kind === 'glu' ? `${v.value} ${v.unit}` : v.kind === 'spo2' ? `${v.value}%${v.pr ? ' · mạch ' + v.pr : ''}` : v.kind === 'temp' ? `${v.value} °C` : `${v.value} kg`; }
function validVital(v){
  if (v.kind === 'bp') return v.sys >= 60 && v.sys <= 260 && v.dia >= 30 && v.dia <= 160 && v.sys > v.dia;
  if (v.kind === 'glu') return v.unit === 'mmol/L' ? v.value >= 1 && v.value <= 35 : v.value >= 18 && v.value <= 630;
  if (v.kind === 'spo2') return v.value >= 50 && v.value <= 100;
  if (v.kind === 'temp') return v.value >= 33 && v.value <= 43;
  if (v.kind === 'weight') return v.value >= 20 && v.value <= 250;
  return false;
}
async function addVital(v, opts = {}){
  if (!can('vitals')) return deny();
  if (!validVital(v)) { speak('Số đo không hợp lý, ' + term() + ' kiểm tra lại giúp con.'); return toast('Số đo ngoài khoảng hợp lý — kiểm tra lại'); }
  const a = assess(v); v.level = a.lvl; v.ts = opts.ts || new Date().toISOString();
  if (v.kind === 'bp') v.grade = bpGrade(v.sys, v.dia).label;
  S.st.vitals.push(v); if (opts.ts) S.st.vitals.sort((x, y) => (x.ts < y.ts ? -1 : x.ts > y.ts ? 1 : 0)); trim(S.st.vitals, 400); await saveState();
  await saveRecord('vital', v);
  if (opts.quiet) return;
  speak(`Con đã ghi ${VKIND[v.kind]} ${vText(v).replace('/', ' trên ').replace('mmHg', '')}. ${a.msg}`);
  if (a.lvl === 'red') showRed(VKIND[v.kind] + ': ' + vText(v), a.msg);
  if (S.route === 'vitals' || S.route === 'home') render(); else toast(VKIND[v.kind] + ' ' + vText(v) + ' — đã lưu');
}
function simVital(kind, abnormal){
  const r = (a, b) => Math.round(a + Math.random() * (b - a));
  if (kind === 'bp') return abnormal ? {kind, sys:r(182, 195), dia:r(100, 109), pulse:r(88, 104)} : {kind, sys:r(118, 138), dia:r(72, 84), pulse:r(62, 82)};
  if (kind === 'glu') return abnormal ? {kind, value:r(48, 62), unit:'mg/dL'} : {kind, value:+(5 + Math.random() * 3).toFixed(1), unit:'mmol/L'};
  if (kind === 'spo2') return abnormal ? {kind, value:r(86, 89), pr:r(95, 110)} : {kind, value:r(95, 99), pr:r(64, 84)};
  return abnormal ? {kind:'temp', value:+(37.9 + Math.random() * 0.8).toFixed(1)} : {kind:'temp', value:+(36.3 + Math.random() * 0.6).toFixed(1)};
}
function sfloat(raw){ raw &= 0xFFFF; if ([0x07FF, 0x0800, 0x07FE, 0x0802, 0x0801].includes(raw)) return NaN; let m = raw & 0x0FFF, e = raw >> 12; if (m >= 0x0800) m -= 0x1000; if (e >= 0x8) e -= 0x10; return Number((m * Math.pow(10, e)).toPrecision(6)); }
function float32(dv, o){ const raw = dv.getUint32(o, true); let m = raw & 0xFFFFFF, e = raw >>> 24; if (m >= 0x800000) m -= 0x1000000; if (e >= 0x80) e -= 0x100; return Number((m * Math.pow(10, e)).toPrecision(8)); }

/* ---------------------------------------------------------
   7a. DANH MỤC MÁY ĐO (nguồn: ListTB BLE no BLE.xlsx — 27 dòng)
   proto:
     bls    = chuẩn Bluetooth SIG Blood Pressure Profile (dịch vụ 0x1810, đặc tính 0x2A35) — đọc trực tiếp trên web
     bls?   = có BLE, kỳ vọng theo chuẩn 0x1810 nhưng CHƯA kiểm thử trên máy thật — app vẫn thử đọc, báo rõ nếu không được
     viatom = oxy kế Wellue/Viatom (O2Ring, SleepO2) — giao thức riêng hãng, hỗ trợ THỬ NGHIỆM, luôn hỏi xác nhận trước khi lưu
     vendor = Bluetooth/Wi-Fi theo giao thức riêng hãng (cần SDK/cloud của hãng) — trình duyệt không đọc trực tiếp
     none   = không Bluetooth — nhập tay hoặc nói
   --------------------------------------------------------- */
const PAIR_OMRON = 'Lần đầu: nhấn giữ nút Bluetooth trên máy đến khi chữ “P” nhấp nháy, rồi bấm Đo bằng Bluetooth trên điện thoại và chấp nhận ghép nối.';
const PAIR_GENERIC = 'Lần đầu: bật chế độ ghép nối Bluetooth trên máy theo sách hướng dẫn của hãng, rồi bấm Đo bằng Bluetooth trên điện thoại.';
const DEVICES = [
  {id:'and-ua651', brand:'A&D Medical', model:'UA-651CNBLE', ble:'Có BLE (Bluetooth 4.0/5.1)', site:'Bắp tay', kind:'bp', grp:'home', proto:'bls', names:['A&D', 'UA-651', 'UA651'], pair:'Lần đầu: nhấn giữ nút START đến khi màn hình hiện “Pr” rồi thả tay, sau đó bấm Đo bằng Bluetooth trên điện thoại. Các lần sau chỉ cần đo, máy tự gửi.', note:'Đạt ESH 2010 / ANSI-AAMI SP10'},
  {id:'yuwell-ye80b', brand:'Yuwell', model:'YÊ80B', ble:'Có BLE', site:'Bắp tay', kind:'bp', grp:'home', proto:'bls?', names:['Yuwell', 'YE'], pair:PAIR_GENERIC},
  {id:'o2ring', brand:'O2 Ring (Wellue/Viatom)', model:'0145', ble:'Có BLE (Bluetooth 4.0/5.1)', site:'Ngón tay', kind:'spo2', grp:'home', proto:'viatom', names:['O2Ring', 'O2 ', 'Checkme O2'], pair:'Đeo nhẫn vào ngón tay để máy bật, rồi bấm Đo SpO2 bằng Bluetooth. Không ghép nối trong cài đặt Bluetooth của điện thoại.'},
  {id:'sleepo2', brand:'Sleep02 (Wellue/Viatom)', model:'0354', ble:'Có BLE (Bluetooth 4.0/5.1)', site:'Ngón tay', kind:'spo2', grp:'home', proto:'viatom', names:['SleepO2', 'SleepU', 'Sleep O2'], pair:'Đeo máy vào ngón tay để máy bật, rồi bấm Đo SpO2 bằng Bluetooth.'},
  {id:'microlife-a6bt', brand:'Microlife', model:'BP A6 BT / BP A3 BT', ble:'Có BLE (Bluetooth 4.0)', site:'Bắp tay', kind:'bp', grp:'home', proto:'bls?', names:['Microlife', 'A6 BT', 'A3 BT', 'BP A6', 'BP A3'], pair:PAIR_GENERIC, note:'Có tầm soát rung nhĩ (AFib)'},
  {id:'yuwell-ye680b-ble', brand:'Yuwell', model:'YE680B BLE / YE690AR', ble:'Có BLE (Bluetooth 4.0)', site:'Bắp tay', kind:'bp', grp:'home', proto:'bls?', names:['Yuwell', 'YE680', 'YE690'], pair:PAIR_GENERIC, note:'Đọc kết quả tiếng Việt'},
  {id:'omron-7156t', brand:'Omron', model:'HEM-7156T / HEM-7361T', ble:'Có BLE (Bluetooth 4.0+)', site:'Bắp tay', kind:'bp', grp:'home', proto:'bls?', names:['BLEsmart_', 'BLESmart_', 'OMRON', 'HEM-7'], pair:PAIR_OMRON, note:'HEM-7361T tầm soát rung nhĩ'},
  {id:'omron-evolv', brand:'Omron', model:'Evolv (BP7000)', ble:'Có BLE (Bluetooth 4.0+)', site:'Bắp tay (không dây)', kind:'bp', grp:'home', proto:'bls?', names:['BLEsmart_', 'BLESmart_', 'OMRON', 'HEM-7600'], pair:PAIR_OMRON},
  {id:'omron-6232t', brand:'Omron', model:'HEM-6232T', ble:'Có BLE (Bluetooth 4.0+)', site:'Cổ tay', kind:'bp', grp:'home', proto:'bls?', names:['BLEsmart_', 'BLESmart_', 'OMRON', 'HEM-6'], pair:PAIR_OMRON},
  {id:'beurer-bm54', brand:'Beurer', model:'BM 54 / BM 81 EasyLock', ble:'Có BLE (Bluetooth Smart)', site:'Bắp tay', kind:'bp', grp:'home', proto:'bls?', names:['Beurer', 'BM54', 'BM 54', 'BM81', 'BM 81'], pair:PAIR_GENERIC},
  {id:'omron-hbp1320', brand:'Omron', model:'HBP-1320', ble:'Có BLE + Cáp RS-232C', site:'Máy xách tay lâm sàng', kind:'bp', grp:'clinic', proto:'bls?', names:['HBP-1320', 'HBP1320', 'OMRON'], pair:PAIR_GENERIC},
  {id:'withings-bpm', brand:'Withings', model:'BPM Connect', ble:'Có BLE + Wi-Fi', site:'Bắp tay', kind:'bp', grp:'home', proto:'vendor', names:['Withings', 'BPM'], why:'Dữ liệu đi qua tài khoản Withings (cloud). Muốn tự động cần tích hợp Withings API phía máy chủ.'},
  {id:'ihealth-550bt', brand:'iHealth', model:'Track Plus (KN-550BT)', ble:'Có BLE 4.0', site:'Bắp tay', kind:'bp', grp:'home', proto:'vendor', names:['iHealth', 'KN-550', 'BP5'], why:'Dùng giao thức riêng của iHealth (cần iHealth SDK cho app di động).'},
  {id:'omron-7121', brand:'Omron', model:'HEM-7121 / HEM-7120', ble:'Không BLE', site:'Bắp tay', kind:'bp', grp:'home', proto:'none'},
  {id:'omron-7156', brand:'Omron', model:'HEM-7156', ble:'Không BLE', site:'Bắp tay', kind:'bp', grp:'home', proto:'none'},
  {id:'omron-6161', brand:'Omron', model:'HEM-6161', ble:'Không BLE', site:'Cổ tay', kind:'bp', grp:'home', proto:'none'},
  {id:'microlife-a2', brand:'Microlife', model:'BP A2 Classic / BP B2 Basic', ble:'Không BLE', site:'Bắp tay', kind:'bp', grp:'home', proto:'none'},
  {id:'yuwell-ye660d', brand:'Yuwell', model:'YE660D / YE680B (Bản chuẩn)', ble:'Không BLE', site:'Bắp tay', kind:'bp', grp:'home', proto:'none'},
  {id:'beurer-bm28', brand:'Beurer', model:'BM 28 / BM 40', ble:'Không BLE', site:'Bắp tay', kind:'bp', grp:'home', proto:'none'},
  {id:'omron-hbp1120', brand:'Omron', model:'HBP-1120', ble:'Không BLE', site:'Máy xách tay lâm sàng', kind:'bp', grp:'clinic', proto:'none'},
  {id:'contec-abpm', brand:'Contec', model:'ABPM50 / ABPM60', ble:'Không BLE (bản USB) / Có BLE (bản ABPM50-BT)', site:'Holter huyết áp 24h', kind:'abpm', grp:'clinic', proto:'vendor', names:['ABPM'], why:'Holter 24h: dữ liệu đọc bằng phần mềm của hãng qua USB/BLE riêng, rồi nhập kết quả trung bình.'},
  {id:'omron-hbp9030', brand:'Omron', model:'HBP-9030 / HBP-9020', ble:'Không BLE (RS-232C / USB / LAN)', site:'Máy để bàn tự động (lồng ống)', kind:'bp', grp:'clinic', proto:'none', why:'Kết nối HIS/LIS qua LAN/RS-232C tại cơ sở y tế.'},
  {id:'and-tm2655', brand:'A&D / Accuniq', model:'TM-2655P / BP250', ble:'Không BLE (RS-232C / USB)', site:'Máy để bàn tự động (lồng ống)', kind:'bp', grp:'clinic', proto:'none', why:'Kết nối máy tính qua RS-232C tại cơ sở y tế.'},
  {id:'microlife-a6basic', brand:'Microlife', model:'BP A6 Basic', ble:'Không BLE (có USB)', site:'Bắp tay', kind:'bp', grp:'home', proto:'none'},
  {id:'suntech-oscar2', brand:'Schiller / SunTech', model:'BR-102 plus / Oscar 2', ble:'Không BLE (USB) / Bluetooth y tế', site:'Holter huyết áp 24h', kind:'abpm', grp:'clinic', proto:'vendor', why:'Holter 24h: phân tích bằng phần mềm chuyên dụng của hãng.'},
  {id:'wa-probp3400', brand:'Welch Allyn', model:'ProBP 3400', ble:'USB / Bluetooth y tế (tùy chọn)', site:'Máy xách tay y tế', kind:'bp', grp:'clinic', proto:'vendor', why:'Mô-đun Bluetooth tùy chọn kết nối hệ thống bệnh viện, không theo chuẩn 0x1810 công khai.'},
  {id:'wa-csm', brand:'Welch Allyn', model:'Connex Spot Monitor (CSM)', ble:'Wi-Fi + Bluetooth y tế (mã hóa EMR)', site:'Monitor sinh hiệu', kind:'bp', grp:'clinic', proto:'vendor', why:'Truyền thẳng vào bệnh án điện tử (EMR) qua cổng tích hợp của hãng.'}
];
const PROTO = {
  bls:{label:'Tự động qua Bluetooth (chuẩn)', badge:'ok'},
  'bls?':{label:'Tự động qua Bluetooth — cần kiểm thử', badge:'warn'},
  viatom:{label:'Bluetooth riêng hãng — thử nghiệm', badge:'warn'},
  vendor:{label:'Giao thức riêng hãng — nhập tay', badge:'grey'},
  none:{label:'Không Bluetooth — nhập tay / nói', badge:'grey'}
};
const devById = id => DEVICES.find(d => d.id === id) || null;
const myDevice = () => (S.st && S.st.device && devById(S.st.device.id)) || null;
const devLabel = d => d ? d.brand + ' ' + d.model : '';
/* Đoán máy từ tên phát sóng / Device Information (giống identify_ble_device_info của bản PILOT) */
function identifyDevice(advName, mfr, model){
  const hay = strip([advName, mfr, model].filter(Boolean).join(' ')).replace(/\s+/g, ' ');
  const cands = DEVICES.filter(d => d.proto !== 'none');
  const mine = myDevice();
  if (mine && (mine.names || []).some(n => hay.includes(strip(n)))) return mine;
  let best = null, score = 0;
  for (const d of cands) {
    let s = 0;
    for (const n of d.names || []) if (n.trim().length >= 3 && hay.includes(strip(n).trim())) s += n.length;
    if (hay.includes(strip(d.brand.split(' ')[0]))) s += 2;
    if (s > score) { score = s; best = d; }
  }
  return best;
}
/* Phân độ huyết áp theo TieuchuanWHO.xlsx (ngưỡng đo tại phòng khám — chỉ để tham khảo khi đo tại nhà) */
function bpGrade(sys, dia){
  if (sys >= 140 && dia < 90) return {label:'THA tâm thu đơn độc' + (sys >= 180 ? ' (độ 3)' : sys >= 160 ? ' (độ 2)' : ' (độ 1)'), lvl:sys >= 160 ? 'red' : 'warn'};
  if (sys >= 180 || dia >= 110) return {label:'THA độ 3', lvl:'red'};
  if (sys >= 160 || dia >= 100) return {label:'THA độ 2', lvl:'red'};
  if (sys >= 140 || dia >= 90) return {label:'THA độ 1', lvl:'warn'};
  if (sys >= 130 || dia >= 85) return {label:'Bình thường cao', lvl:'warn'};
  if (sys >= 120 || dia >= 80) return {label:'Bình thường', lvl:'ok'};
  return {label:'Tối ưu', lvl:'ok'};
}

/* ---------------------------------------------------------
   7b. GIẢI MÃ BLUETOOTH
   --------------------------------------------------------- */
/* Blood Pressure Measurement 0x2A35 (Bluetooth SIG BLP 1.1): flags · SYS · DIA · MAP (SFLOAT) · [thời điểm 7 byte] · [mạch SFLOAT] · [user id] · [trạng thái đo 16 bit] */
function parseBPM(dv){
  if (!dv || dv.byteLength < 7) return null;
  const f = dv.getUint8(0), kpa = !!(f & 1), n = dv.byteLength;
  let sys = sfloat(dv.getUint16(1, true)), dia = sfloat(dv.getUint16(3, true)), map = sfloat(dv.getUint16(5, true));
  if (kpa) { sys *= 7.50062; dia *= 7.50062; map *= 7.50062; }
  let o = 7, devTs = null, pulse = null, user = null, status = null;
  if (f & 2) {
    if (n >= o + 7) { const y = dv.getUint16(o, true), mo = dv.getUint8(o + 2), d = dv.getUint8(o + 3), h = dv.getUint8(o + 4), mi = dv.getUint8(o + 5), s = dv.getUint8(o + 6);
      if (y >= 2000 && y < 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h < 24 && mi < 60 && s < 60) devTs = new Date(y, mo - 1, d, h, mi, s); }
    o += 7;
  }
  if (f & 4) { if (n >= o + 2) { const p = sfloat(dv.getUint16(o, true)); if (!isNaN(p) && p > 0) pulse = Math.round(p); } o += 2; }
  if (f & 8) { if (n >= o + 1) { user = dv.getUint8(o); if (user === 0xFF) user = null; } o += 1; }
  if (f & 16) { if (n >= o + 2) { const m = dv.getUint16(o, true); status = {move:!!(m & 1), cuff:!!(m & 2), irregular:!!(m & 4), position:!!(m & 32)}; } }
  if (isNaN(sys) || isNaN(dia)) return null;
  return {kind:'bp', sys:Math.round(sys), dia:Math.round(dia), map:isNaN(map) ? null : Math.round(map), pulse, devTs, user, status};
}
/* Intermediate Cuff Pressure 0x2A36 — áp lực băng quấn trong lúc bơm/xả */
function parseCuff(dv){ if (!dv || dv.byteLength < 3) return null; let p = sfloat(dv.getUint16(1, true)); if (isNaN(p)) return null; if (dv.getUint8(0) & 1) p *= 7.50062; return Math.round(p); }
const BLE = {
  bp:{svc:0x1810, chr:[0x2A35], parse:parseBPM},
  temp:{svc:0x1809, chr:[0x2A1C], parse(dv){ const f = dv.getUint8(0); let t = float32(dv, 1); if (f & 1) t = (t - 32) * 5 / 9; return {kind:'temp', value:+t.toFixed(1)}; }},
  spo2:{svc:0x1822, chr:[0x2A5E, 0x2A5F], parse(dv){ const s = sfloat(dv.getUint16(1, true)), p = sfloat(dv.getUint16(3, true)); if (isNaN(s)) return null; return {kind:'spo2', value:Math.round(s), pr:isNaN(p) ? null : Math.round(p)}; }},
  glu:{svc:0x1808, chr:[0x2A18], racp:0x2A52, parse(dv){ const f = dv.getUint8(0); let o = 10; if (f & 1) o += 2; if (!(f & 2)) return null; const c = sfloat(dv.getUint16(o, true)); if (isNaN(c)) return null; return (f & 4) ? {kind:'glu', value:+(c * 1000).toFixed(1), unit:'mmol/L'} : {kind:'glu', value:Math.round(c * 100000), unit:'mg/dL'}; }}
};
/* Viatom/Wellue (O2Ring, SleepO2) — giao thức riêng hãng, THỬ NGHIỆM.
   Gói lệnh: AA cmd ~cmd blkLo blkHi lenLo lenHi [data] CRC8(poly 0x07). Lệnh 0x17 = đọc giá trị cảm biến tức thời. */
const VIATOM = {svc:'14839ac4-7d7e-415c-9a42-167340cf2339', wr:'8b00ace7-eb0b-49b0-bbe9-9aee0a26e1a3', nt:'0734594a-a8e7-4b1a-a6b1-cd5243059a57', read:0x17};
function crc8(bytes){ let c = 0; for (const b of bytes) { c ^= b; for (let i = 0; i < 8; i++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xFF : (c << 1) & 0xFF; } return c; }
function vtCmd(cmd, block = 0, data = []){ const p = [0xAA, cmd, cmd ^ 0xFF, block & 0xFF, (block >> 8) & 0xFF, data.length & 0xFF, (data.length >> 8) & 0xFF, ...data]; p.push(crc8(p)); return new Uint8Array(p); }
/* Ghép các mảnh notify thành gói 0x55…; trả về {rest, packets:[payload Uint8Array]} — bỏ gói sai CRC */
function vtFeed(buf, chunk){
  let b = new Uint8Array(buf.length + chunk.length); b.set(buf); b.set(chunk, buf.length);
  const packets = [];
  for (;;) {
    const s = b.indexOf(0x55); if (s < 0) { b = new Uint8Array(0); break; }
    if (s > 0) b = b.slice(s);
    if (b.length < 8) break;
    const len = b[5] | (b[6] << 8), total = 8 + len;
    if (len > 4096) { b = b.slice(1); continue; }
    if (b.length < total) break;
    const pkt = b.slice(0, total);
    if (crc8(pkt.slice(0, total - 1)) === pkt[total - 1]) packets.push(pkt.slice(7, 7 + len)); else { b = b.slice(1); continue; }
    b = b.slice(total);
  }
  return {rest:b, packets};
}
function vtParse(p){ if (!p || p.length < 2) return null; const spo2 = p[0], hr = p[1]; if (spo2 < 70 || spo2 > 100 || hr < 25 || hr > 250) return null; return {spo2, hr}; }

/* ---------------------------------------------------------
   7c. KẾT NỐI BLUETOOTH
   --------------------------------------------------------- */
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function bleSupported(){
  if (navigator.bluetooth) return true;
  toast(isIOS() ? 'iPhone/iPad (Safari, Chrome) chưa hỗ trợ Bluetooth trên web. Dùng điện thoại Android với Chrome, hoặc mở trang bằng trình duyệt Bluefy trên iPhone; hoặc nhập tay.' : 'Trình duyệt chưa hỗ trợ Bluetooth — dùng Chrome hoặc Edge trên Android/máy tính, hoặc nhập tay.', 7000);
  return false;
}
async function gattConnect(dev, tries = 3){
  for (let i = 1; ; i++) {
    try { return await dev.gatt.connect(); }
    catch (e) { if (i >= tries) throw e; await sleep(600 * i); }
  }
}
async function readDIS(server){
  const out = {};
  try {
    const dis = await server.getPrimaryService(0x180A);
    for (const [k, u] of [['mfr', 0x2A29], ['model', 0x2A24], ['fw', 0x2A26]]) {
      try { out[k] = dec.decode(await (await dis.getCharacteristic(u)).readValue()).replace(/\0+$/, '').trim(); } catch (e) {}
    }
  } catch (e) {}
  return out;
}
/* Ghi giờ hiện tại vào máy đo để bản ghi có thời điểm đúng (A&D dùng Date Time 0x2A08 trong 0x1810; một số máy dùng Current Time 0x1805/0x2A2B) */
async function syncClock(server, bps){
  const d = new Date(), y = d.getFullYear();
  const dt = [y & 0xFF, y >> 8, d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()];
  try { const c = await bps.getCharacteristic(0x2A08); if (c.properties.write || c.properties.writeWithoutResponse) { await c.writeValue(new Uint8Array(dt)); return '0x2A08'; } } catch (e) {}
  try { const c = await (await server.getPrimaryService(0x1805)).getCharacteristic(0x2A2B); if (c.properties.write) { await c.writeValue(new Uint8Array([...dt, d.getDay() || 7, 0, 1])); return '0x2A2B'; } } catch (e) {}
  return '';
}
function bleErrMsg(e, d){
  const m = String(e && e.message || e);
  if (e && e.name === 'NotFoundError') return null; // người dùng đóng hộp chọn
  if (e && e.name === 'SecurityError') return 'Trình duyệt chặn Bluetooth. Mở trang bằng https và cho phép quyền Bluetooth, Vị trí (Android).';
  if (/auth|pair|bond|encrypt|insufficient|GATT operation failed|not permitted/i.test(m)) return `Máy đo chưa được ghép nối. ${d && d.pair ? d.pair : PAIR_GENERIC} Nếu điện thoại hỏi mã, nhập mã hiện trên máy đo.`;
  if (/disconnect|GATT Server is disconnected|Connection failed|NetworkError/i.test(m)) return 'Mất kết nối với máy đo. Đặt điện thoại gần máy (dưới 1 m), đo xong để máy hiện kết quả rồi bấm lại Đo bằng Bluetooth.';
  return 'Bluetooth: ' + m;
}
function bleOverlay(title){
  ovShow(`<div class="big">📶 ${esc(title)}</div><p id="bleStep" aria-live="polite">Đang tìm máy đo…</p><p id="bleLive" class="blelive" aria-live="polite"></p><p id="bleDev" class="small quiet"></p><button id="bleCancel" type="button" class="ghost wide">Hủy</button>`);
  const ui = {
    step:t => { const x = $('#bleStep'); if (x) x.textContent = t; },
    live:t => { const x = $('#bleLive'); if (x) x.textContent = t; },
    dev:t => { const x = $('#bleDev'); if (x) x.textContent = t; },
    cancelled:false, onCancel:null
  };
  $('#bleCancel').onclick = () => { ui.cancelled = true; ovHide(); ui.onCancel && ui.onCancel(); };
  return ui;
}
function requestFilters(kind){
  const names = new Set();
  DEVICES.filter(d => d.kind === kind && d.proto !== 'none').forEach(d => (d.names || []).forEach(n => names.add(n)));
  const mine = myDevice(); if (mine) (mine.names || []).forEach(n => names.add(n));
  return [...names].filter(n => n.trim().length >= 2).map(n => ({namePrefix:n}));
}
function rememberDevice(d, info){
  if (!S.st) return;
  S.st.device = {id:d ? d.id : (S.st.device && S.st.device.id) || null, adv:info.adv || '', mfr:info.mfr || '', model:info.model || '', auto:!!d, at:new Date().toISOString()};
}

/* --- Đo huyết áp qua BLE: tâm thu, tâm trương, mạch (+ cờ nhịp không đều nếu máy có) --- */
async function bleBP(){
  if (!can('vitals')) return deny();
  if (!bleSupported()) return;
  const mine = myDevice();
  if (mine && (mine.proto === 'vendor' || mine.proto === 'none')) {
    if (!(await ask(`<p>Máy <b>${esc(devLabel(mine))}</b> ${mine.proto === 'none' ? 'không có Bluetooth' : 'dùng giao thức riêng của hãng'} nên không đọc tự động được. ${mine.why ? esc(mine.why) : ''}</p><p>${cap(term())} có thể nhập tay hoặc nói “huyết áp 130 trên 80 mạch 72”. Vẫn thử tìm máy Bluetooth khác?</p>`, 'Thử tìm máy', 'Nhập tay'))) { const i = $('#iS'); if (i) i.focus(); return; }
  }
  let dev = null; const ui = bleOverlay('Đo huyết áp qua Bluetooth'); const got = [];
  ui.step('Chọn máy đo trong danh sách của điện thoại…');
  try {
    dev = await navigator.bluetooth.requestDevice({filters:[{services:[0x1810]}, ...requestFilters('bp')], optionalServices:[0x1810, 0x1805, 0x180A]});
    if (ui.cancelled) return;
    ui.step('Đang kết nối ' + (dev.name || 'máy đo') + '…');
    const server = await gattConnect(dev);
    ui.onCancel = () => { try { dev.gatt.connected && dev.gatt.disconnect(); } catch (e) {} };
    const dis = await readDIS(server);
    const d = identifyDevice(dev.name, dis.mfr, dis.model);
    ui.dev((d ? devLabel(d) : (dis.mfr || '') + ' ' + (dis.model || dev.name || 'Máy đo BLE')) + (d && d.proto === 'bls?' ? ' · model cần kiểm thử' : ''));
    let bps;
    try { bps = await server.getPrimaryService(0x1810); }
    catch (e) { const ee = new Error('NOSVC'); ee.dev = d; throw ee; }
    rememberDevice(d, {adv:dev.name, mfr:dis.mfr, model:dis.model});
    await syncClock(server, bps);
    try { const cuff = await bps.getCharacteristic(0x2A36); cuff.addEventListener('characteristicvaluechanged', e => { const p = parseCuff(e.target.value); if (p !== null) { ui.step('Máy đang đo — ' + term() + ' ngồi yên, không nói chuyện…'); ui.live('Áp lực băng quấn: ' + p + ' mmHg'); } }); await cuff.startNotifications(); } catch (e) {}
    const chr = await bps.getCharacteristic(0x2A35);
    const done = new Promise((res, rej) => {
      let quiet = null;
      const finish = () => { clearTimeout(t); clearTimeout(quiet); res(); };
      const t = setTimeout(() => got.length ? finish() : rej(new Error('Hết thời gian chờ (2 phút) mà máy chưa gửi số đo. ' + cap(term()) + ' bấm nút bắt đầu đo trên máy, chờ máy hiện kết quả.')), 120000);
      chr.addEventListener('characteristicvaluechanged', e => {
        const r = parseBPM(e.target.value);
        if (r) { got.push(r); ui.step(got.length > 1 ? `Đã nhận ${got.length} kết quả từ bộ nhớ máy…` : 'Đã nhận kết quả.'); ui.live(`${r.sys}/${r.dia} mmHg${r.pulse ? ' · mạch ' + r.pulse : ''}`); clearTimeout(quiet); quiet = setTimeout(finish, 2500); }
      });
      dev.addEventListener('gattserverdisconnected', () => { if (got.length) finish(); else rej(new Error('Máy đo đã ngắt kết nối trước khi gửi số đo')); }, {once:true});
      ui.onCancel = () => { clearTimeout(t); clearTimeout(quiet); try { dev.gatt.connected && dev.gatt.disconnect(); } catch (e) {} rej(Object.assign(new Error('cancel'), {name:'AbortError'})); };
    });
    await chr.startNotifications();
    ui.step('Đã kết nối. ' + cap(term()) + ' ngồi thẳng, quấn băng ngang tim, bấm nút bắt đầu đo trên máy.');
    speak('Đã kết nối máy đo. ' + cap(term()) + ' ngồi yên rồi bấm nút bắt đầu đo trên máy.');
    await done;
    ovHide();
    await importBP(got, d, dev.name || dis.model || 'máy đo');
  } catch (e) {
    if ((e && e.name === 'AbortError') || ui.cancelled) return;
    ovHide();
    if (e && e.message === 'NOSVC') {
      const d = e.dev;
      return ask(`<p>Máy <b>${esc(d ? devLabel(d) : (dev && dev.name) || 'này')}</b> không có dịch vụ huyết áp chuẩn Bluetooth (0x1810), nên ứng dụng web chưa đọc trực tiếp được.</p>${d && d.why ? `<p>${esc(d.why)}</p>` : ''}<p>${cap(term())} nhập tay số đo ở mục <b>Nhập tay</b>. Kỹ thuật viên có thể dùng <b>Máy đo của tôi → Kiểm tra kỹ thuật</b> để lấy thông tin giao thức gửi đơn vị.</p>`, 'Đã hiểu', 'Đóng');
    }
    const msg = bleErrMsg(e, myDevice());
    if (msg) { toast(msg, 8000); speak(msg); }
  } finally { try { dev && dev.gatt.connected && dev.gatt.disconnect(); } catch (e) {} }
}
/* Lưu kết quả: máy thường gửi cả các lần đo còn trong bộ nhớ → lấy lần mới nhất làm kết quả chính,
   nhập kèm các lần cũ có thời điểm hợp lệ (bỏ trùng), không báo động lại cho số đo cũ. */
async function importBP(list, d, name){
  const now = Date.now(), src = 'Bluetooth · ' + (d ? devLabel(d) : name);
  const okTs = r => r.devTs && r.devTs.getTime() <= now + 10 * 60000 && r.devTs.getTime() >= now - 90 * 86400000;
  const key = r => r.sys + '/' + r.dia + '/' + (r.pulse || 0) + '@' + (r.devTs ? r.devTs.toISOString().slice(0, 16) : '');
  const have = new Set(S.st.vitals.filter(x => x.kind === 'bp' && x.devTs).map(x => x.sys + '/' + x.dia + '/' + (x.pulse || 0) + '@' + x.devTs.slice(0, 16)));
  const valid = list.filter(r => validVital(r));
  if (!valid.length) { toast('Máy gửi số đo không hợp lệ — ' + term() + ' đo lại giúp con.', 5000); return; }
  const sorted = valid.slice().sort((a, b) => (okTs(a) ? a.devTs : 0) - (okTs(b) ? b.devTs : 0));
  const latest = okTs(valid[valid.length - 1]) ? sorted[sorted.length - 1] : valid[valid.length - 1];
  const toV = r => {
    const v = {kind:'bp', sys:r.sys, dia:r.dia, pulse:r.pulse || null, source:src, via:'ble'};
    if (r.map) v.map = r.map;
    if (okTs(r)) v.devTs = r.devTs.toISOString();
    if (r.status) { if (r.status.irregular) v.irregular = true; if (r.status.move || r.status.cuff || r.status.position) v.measureIssue = [r.status.move && 'cử động', r.status.cuff && 'quấn băng lỏng', r.status.position && 'tư thế'].filter(Boolean); }
    if (d) v.device = d.id;
    return v;
  };
  let older = 0;
  for (const r of sorted) {
    if (r === latest || !okTs(r) || have.has(key(r))) continue;
    have.add(key(r)); await addVital(toV(r), {ts:r.devTs.toISOString(), quiet:true}); older++;
  }
  if (okTs(latest) && have.has(key(latest))) { toast('Số đo mới nhất (' + latest.sys + '/' + latest.dia + ') đã có trong lịch sử' + (older ? ` · đã nhập thêm ${older} lần đo cũ` : ''), 5000); if (S.route === 'vitals') render(); return; }
  if (older) toast(`Đã nhập thêm ${older} lần đo cũ từ bộ nhớ máy`, 4000);
  await addVital(toV(latest), okTs(latest) ? {ts:latest.devTs.toISOString()} : {});
}

/* --- SpO2 qua BLE: chuẩn PLX 0x1822 hoặc Viatom (O2Ring/SleepO2, thử nghiệm) --- */
async function bleViatom(){
  if (!bleSupported()) return;
  let dev = null; const ui = bleOverlay('Đo SpO2 qua Bluetooth (thử nghiệm)'); const reads = [];
  try {
    dev = await navigator.bluetooth.requestDevice({filters:requestFilters('spo2'), optionalServices:[VIATOM.svc, 0x180A]});
    if (ui.cancelled) return;
    ui.step('Đang kết nối ' + (dev.name || 'máy đo') + '…');
    const server = await gattConnect(dev);
    const svc = await server.getPrimaryService(VIATOM.svc).catch(() => { throw new Error('Máy không có dịch vụ Viatom — không phải O2Ring/SleepO2 hoặc đời máy khác.'); });
    const wr = await svc.getCharacteristic(VIATOM.wr), nt = await svc.getCharacteristic(VIATOM.nt);
    let buf = new Uint8Array(0);
    nt.addEventListener('characteristicvaluechanged', e => {
      const r = vtFeed(buf, new Uint8Array(e.target.value.buffer.slice(e.target.value.byteOffset, e.target.value.byteOffset + e.target.value.byteLength))); buf = r.rest;
      for (const p of r.packets) { const v = vtParse(p); if (v) { reads.push(v); ui.live(`SpO2 ${v.spo2}% · mạch ${v.hr}`); } }
    });
    await nt.startNotifications();
    ui.step('Đã kết nối. ' + cap(term()) + ' giữ yên tay khoảng 15 giây…');
    const t0 = Date.now();
    while (!ui.cancelled && Date.now() - t0 < 20000 && reads.length < 10) { await (wr.writeValueWithoutResponse ? wr.writeValueWithoutResponse(vtCmd(VIATOM.read)) : wr.writeValue(vtCmd(VIATOM.read))).catch(() => {}); await sleep(1000); }
    if (ui.cancelled) return;
    ovHide();
    if (reads.length < 3) return toast('Chưa nhận được số đo ổn định. Kiểm tra máy đã đeo đúng ngón tay, rồi thử lại hoặc nhập tay.', 6000);
    const med = a => a.slice().sort((x, y) => x - y)[a.length >> 1];
    const last = reads.slice(-6), v = {kind:'spo2', value:med(last.map(x => x.spo2)), pr:med(last.map(x => x.hr)), source:'Bluetooth · ' + (dev.name || 'Viatom') + ' (thử nghiệm)', via:'ble-viatom', device:(myDevice() || {}).id || null};
    if (await ask(`<p>Máy gửi: <b>SpO2 ${v.value}% · mạch ${v.pr}</b>.</p><p class="small quiet">Kết nối loại máy này đang thử nghiệm — ${esc(term())} so với số trên màn hình máy trước khi lưu.</p>`, 'Đúng, lưu lại', 'Không đúng')) await addVital(v);
  } catch (e) {
    if (ui.cancelled) return;
    ovHide(); const msg = bleErrMsg(e, myDevice()); if (msg) toast(msg, 7000);
  } finally { try { dev && dev.gatt.connected && dev.gatt.disconnect(); } catch (e) {} }
}
async function bleRead(kind){
  if (kind === 'bp') return bleBP();
  const mine = myDevice();
  if (kind === 'spo2' && mine && mine.proto === 'viatom') return bleViatom();
  if (!bleSupported()) return;
  const spec = BLE[kind]; let dev = null;
  try {
    dev = await navigator.bluetooth.requestDevice({filters:[{services:[spec.svc]}]});
    toast('Đang kết nối ' + (dev.name || 'thiết bị') + '…');
    const svc = await (await gattConnect(dev)).getPrimaryService(spec.svc);
    let chr = null; for (const c of spec.chr) { try { chr = await svc.getCharacteristic(c); break; } catch (e) {} }
    if (!chr) throw new Error('Thiết bị không có đặc tính đo theo chuẩn');
    const got = new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('Hết thời gian chờ số đo (90 giây)')), 90000);
      chr.addEventListener('characteristicvaluechanged', e => { const v = spec.parse(e.target.value); if (v) { clearTimeout(t); res(v); } });
    });
    await chr.startNotifications();
    if (spec.racp) { const racp = await svc.getCharacteristic(spec.racp); await racp.startNotifications(); await racp.writeValue(new Uint8Array([0x01, 0x06])); }
    toast('Đã kết nối. ' + cap(term()) + ' tiến hành đo trên máy…', 5000);
    const v = await got; v.source = 'Bluetooth · ' + (dev.name || 'thiết bị'); v.via = 'ble';
    await addVital(v);
  } catch (e) { const msg = bleErrMsg(e, null); if (msg) toast(msg, 6000); }
  finally { try { dev && dev.gatt.connected && dev.gatt.disconnect(); } catch (e) {} }
}

/* --- Kiểm tra kỹ thuật: liệt kê dịch vụ/đặc tính và ghi lại dữ liệu thô để xác minh giao thức máy chưa kiểm thử --- */
const PROBE_SVCS = [0x1810, 0x1805, 0x180A, 0x180F, 0x1822, 0x1808, 0x1809, 0x180D, 0x181D, 0xFFF0, 0xFFE0, 0xFEE0, VIATOM.svc, 'ecbe3980-c9a2-11e1-b1bd-0002a5d5c51b'];
const hex = dv => [...new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength)].map(b => b.toString(16).padStart(2, '0')).join(' ');
async function bleProbe(listenSec = 60){
  if (!bleSupported()) return;
  let dev = null; const rep = {app:APP_VERSION, at:new Date().toISOString(), ua:navigator.userAgent, services:[], events:[]};
  const ui = bleOverlay('Kiểm tra kỹ thuật Bluetooth');
  try {
    dev = await navigator.bluetooth.requestDevice({acceptAllDevices:true, optionalServices:PROBE_SVCS});
    rep.name = dev.name || ''; ui.step('Đang kết nối ' + (dev.name || '') + '…');
    const server = await gattConnect(dev); rep.dis = await readDIS(server);
    for (const s of await server.getPrimaryServices()) {
      const so = {uuid:s.uuid, chars:[]};
      try { for (const c of await s.getCharacteristics()) {
        const p = c.properties, co = {uuid:c.uuid, props:['read', 'write', 'writeWithoutResponse', 'notify', 'indicate'].filter(k => p[k])};
        if (p.notify || p.indicate) { try { c.addEventListener('characteristicvaluechanged', e => { rep.events.push({t:Date.now(), c:c.uuid, hex:hex(e.target.value)}); ui.live(rep.events.length + ' gói · ' + c.uuid.slice(4, 8) + ': ' + hex(e.target.value).slice(0, 48)); if (c.uuid.startsWith('00002a35')) { const r = parseBPM(e.target.value); if (r) ui.step('Giải mã 0x2A35: ' + r.sys + '/' + r.dia + (r.pulse ? ' mạch ' + r.pulse : '')); } }); await c.startNotifications(); co.subscribed = true; } catch (e) { co.subErr = e.message; } }
        so.chars.push(co);
      } } catch (e) { so.err = e.message; }
      rep.services.push(so);
    }
    rep.bls = rep.services.some(s => s.uuid.startsWith('00001810'));
    ui.dev(`${rep.services.length} dịch vụ · chuẩn huyết áp 0x1810: ${rep.bls ? 'CÓ' : 'KHÔNG'}`);
    ui.step(`Đang ghi dữ liệu ${listenSec} giây — tiến hành đo trên máy…`);
    const t0 = Date.now(); while (!ui.cancelled && dev.gatt.connected && Date.now() - t0 < listenSec * 1000) await sleep(500);
  } catch (e) { rep.error = (e && e.name) + ': ' + (e && e.message); }
  finally { try { dev && dev.gatt.connected && dev.gatt.disconnect(); } catch (e) {} }
  if (rep.error && /NotFoundError/.test(rep.error)) { ovHide(); return; }
  ovShow(`<div class="big">🔧 Kết quả kiểm tra</div><p>Máy: <b>${esc(rep.name || '—')}</b> ${esc([rep.dis && rep.dis.mfr, rep.dis && rep.dis.model].filter(Boolean).join(' · '))}</p>
    <p>Chuẩn huyết áp Bluetooth (0x1810): ${rep.bls ? '<span class="badge b-ok">CÓ — đọc tự động được</span>' : '<span class="badge b-warn">KHÔNG thấy</span>'}</p>
    ${rep.error ? `<p class="small">Lỗi: ${esc(rep.error)}</p>` : ''}<p class="small quiet">${rep.services.length} dịch vụ · ${rep.events.length} gói dữ liệu. Tải tệp JSON gửi đơn vị kỹ thuật để xác minh giao thức.</p>
    <div class="grid g2"><button id="pbDl" type="button">⬇️ Tải báo cáo JSON</button><button id="pbX" type="button" class="ghost">Đóng</button></div>`);
  $('#pbDl').onclick = () => downloadJSON('bmelder-ble-probe-' + (rep.name || 'device').replace(/[^\w-]+/g, '_') + '.json', rep);
  $('#pbX').onclick = ovHide;
}
function sparkline(vals){
  if (vals.length < 2) return '';
  const w = 300, h = 56, p = 6, mn = Math.min(...vals), mx = Math.max(...vals), sp = (mx - mn) || 1;
  const pts = vals.map((v, i) => `${(p + i * (w - 2 * p) / (vals.length - 1)).toFixed(1)},${(h - p - (v - mn) / sp * (h - 2 * p)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke-width="2.5"/></svg>`;
}

/* =========================================================
   8. HỎI THĂM TRIỆU CHỨNG
   ========================================================= */
const CHECKIN = [
  {id:'feel', short:'Cảm nhận chung', q:'Hôm nay {t} thấy trong người thế nào?', opts:[['khoe','Khỏe','ok'], ['binhthuong','Bình thường','ok'], ['met','Mệt','warn']]},
  {id:'chest', short:'Đau ngực / khó thở', q:'{T} có đau ngực hoặc khó thở không?', opts:[['co','Có','red'], ['khong','Không','ok']]},
  {id:'stroke', short:'Dấu hiệu đột quỵ', q:'{T} có thấy méo miệng, yếu tay chân một bên, hoặc nói khó không?', opts:[['co','Có','red'], ['khong','Không','ok']]},
  {id:'fall', short:'Ngã trong 24 giờ', q:'Trong một ngày qua {t} có bị ngã không?', opts:[['co','Có','warn'], ['khong','Không','ok']]},
  {id:'dizzy', short:'Chóng mặt khi đứng', q:'{T} có chóng mặt khi đứng dậy không?', opts:[['co','Có','warn'], ['khong','Không','ok']]},
  {id:'eat', short:'Ăn uống', q:'{T} ăn uống có được không?', opts:[['binhthuong','Bình thường','ok'], ['kem','Kém','warn']]}
];
const CK = {i:0, ans:{}, auto:false, started:false};
const ckQ = i => CHECKIN[i].q.replace('{t}', term()).replace('{T}', cap(term()));
function ckAsk(){ render(); if (CK.i >= CHECKIN.length) return; speak(ckQ(CK.i), () => { if (CK.auto && asrAllowed()) listen(ckVoice, 'Trả lời: có / không…'); }); }
function ckVoice(t){
  const s = normalizeSpeech(t), Q = CHECKIN[CK.i]; if (!Q) return;
  const f = id => Q.opts.find(o => o[0] === id);
  let pick = null;
  if (/khong khoe|\bmet\b|\byeu\b/.test(s)) pick = f('met');
  if (!pick && /\bkem\b|khong ngon|an it/.test(s)) pick = f('kem');
  if (!pick && /\bkhong\b|\bchua\b|\bhet\b/.test(s)) pick = f('khong');
  if (!pick && /\bco\b|\bbi\b|\broi\b|\bdau\b/.test(s)) pick = f('co');
  if (!pick && /khoe|\btot\b/.test(s)) pick = f('khoe');
  if (!pick && /binh thuong|duoc|\bon\b/.test(s)) pick = f('binhthuong');
  if (!pick) { speak('Con chưa nghe rõ. ' + ckQ(CK.i), () => listen(ckVoice)); return; }
  ckAnswer(pick[0], 'giọng nói');
}
async function ckAnswer(val, method = 'chạm'){
  const Q = CHECKIN[CK.i]; if (!Q) return;
  const o = Q.opts.find(x => x[0] === val);
  CK.ans[Q.id] = {value:o[1], level:o[2], method};
  if (o[2] === 'red') return ckFinish(true);
  CK.i++;
  if (CK.i >= CHECKIN.length) return ckFinish(false);
  ckAsk();
}
async function ckFinish(stopped){
  const lv = Object.values(CK.ans).map(a => a.level);
  const level = lv.includes('red') ? 'red' : lv.includes('warn') ? 'warn' : 'ok';
  const rec = {answers:CK.ans, level, complete:!stopped, ts:new Date().toISOString()};
  S.st.checkins.push(rec); trim(S.st.checkins, 120); await saveState();
  await saveRecord('checkin', rec);
  CK.i = CHECKIN.length; CK.auto = false;
  render();
  if (level === 'red') showRed('Dấu hiệu báo động', 'Đây có thể là tình trạng cấp cứu. Gọi 115 ngay.');
  else speak(level === 'warn' ? 'Con đã ghi lại. Có vài điểm ' + term() + ' nên báo bác sĩ khi tái khám, hoặc gọi trạm y tế nếu thấy nặng hơn.' : 'Cảm ơn ' + term() + '. Hôm nay mọi thứ ổn ạ.');
}
async function redFlag(raw){
  S.st.checkins.push({ts:new Date().toISOString(), note:raw, level:'red'}); trim(S.st.checkins, 120); await saveState();
  await saveRecord('symptom-note', {text:raw, level:'red'});
  showRed('Dấu hiệu báo động', '“' + raw + '” có thể là tình trạng cấp cứu.');
}
function showRed(title, msg){
  const fam = S.st && S.st.family;
  ovShow(`<div class="big" style="color:var(--red)">🚨 ${esc(title)}</div><p>${esc(msg)}</p>
    <a href="tel:115" class="btn red wide" style="font-size:1.3rem;margin:10px 0">📞 Gọi 115</a>
    ${fam && fam.phone ? `<a href="tel:${esc(fam.phone)}" class="btn ghost wide" style="margin-bottom:10px">📞 Gọi ${esc(fam.label || 'người nhà')}</a>` : ''}
    ${S.cfg.supportPhone ? `<a href="tel:${esc(S.cfg.supportPhone)}" class="btn ghost wide" style="margin-bottom:10px">📞 Gọi ${esc(org())}</a>` : ''}
    <button class="ghost wide" id="redClose" type="button">Đóng</button>`);
  $('#redClose').onclick = ovHide;
  beep(); speak(title + '. ' + msg + ' Gọi một một năm ngay.');
}

/* =========================================================
   9. HOMECARE
   ========================================================= */
const HC = {step:'form', draft:null};
const HSTEPS = ['Đã tạo yêu cầu', 'Đã gửi cho cơ sở', 'Cơ sở đã hẹn lịch', 'Hoàn thành'];
function hcConsentText(d){
  const items = ['họ tên', 'số điện thoại', 'địa chỉ', 'lý do yêu cầu'];
  if (d.shareMeds) items.push('danh sách thuốc đang dùng');
  if (d.shareVitals) items.push('chỉ số đo gần đây');
  return `${cap(term())} đồng ý gửi cho ${d.partner.name}: ${items.join(', ')}, để thực hiện dịch vụ ${HSVC[d.svc].toLowerCase()} vào ${d.when.replace('T', ' lúc ')}. Đây là thông tin sức khỏe, thuộc dữ liệu cá nhân nhạy cảm. Thông tin chỉ dùng cho lần dịch vụ này.`;
}
function hcMessage(r){
  const p = r.pkg;
  return [`[${S.cfg.appName}] Yêu cầu: ${r.service}`, `Người nhận dịch vụ: ${p.name} – ${p.phone}`, `Địa chỉ: ${p.address}`, `Thời gian mong muốn: ${r.when.replace('T', ' ')}`,
    p.reason ? `Lý do: ${p.reason}` : '', p.meds.length ? `Thuốc đang dùng: ${p.meds.join('; ')}` : '', p.vitals.length ? `Chỉ số gần đây: ${p.vitals.join('; ')}` : '',
    `Mã xác nhận khi đến nhà: ${r.code}`].filter(Boolean).join('\n');
}
async function hcCreate(){
  const d = HC.draft; const code = String(1000 + (crypto.getRandomValues(new Uint16Array(1))[0] % 9000));
  const pkg = {name:d.name, phone:d.phone, address:d.address, reason:d.note,
    meds:d.shareMeds ? S.st.meds.filter(m => medActive(m)).map(m => `${m.name} ${m.strength}${m.unit}`) : [],
    vitals:d.shareVitals ? S.st.vitals.slice(-10).map(v => VKIND[v.kind] + ' ' + vText(v)) : []};
  const req = {id:uid(), partnerId:d.partner.id, partner:d.partner.name, partnerPhone:d.partner.phone || '', service:HSVC[d.svc], when:d.when, status:0, code, pkg,
    consent:{ts:new Date().toISOString(), method:d.method, text:hcConsentText(d)}};
  S.st.homecare.unshift(req); trim(S.st.homecare, 50);
  S.st.lastAddress = {name:d.name, phone:d.phone, address:d.address};
  HC.step = 'form'; HC.draft = null;
  await saveState();
  await saveRecord('homecare', {event:'request', ...req});
  render();
  speak('Con đã tạo yêu cầu. ' + cap(term()) + ' bấm nút Gửi cho cơ sở. Khi nhân viên đến, ' + term() + ' hỏi mã xác nhận ' + code.split('').join(' ') + '.');
  if (S.cfg.demoMode) { for (let s = 1; s <= 3; s++) { await sleep(4000); await hcSetStatus(req.id, s, true); } }
}
async function hcSetStatus(id, status, silent){
  const r = S.st.homecare.find(x => x.id === id); if (!r || r.status >= status && status !== -1) return;
  r.status = status; await saveState();
  await saveRecord('homecare', {event:status === -1 ? 'cancelled' : 'status', id, status, label:status === -1 ? 'Đã hủy' : HSTEPS[status], partner:r.partner, service:r.service});
  if (S.route === 'homecare') render();
  if (!silent && status === 3) speak('Dạ, con đã ghi nhận hoàn thành.');
}
async function hcShare(r){
  const text = hcMessage(r);
  try {
    if (navigator.share) { await navigator.share({title:r.service, text}); await hcSetStatus(r.id, 1, true); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  if (r.partnerPhone) { location.href = `sms:${r.partnerPhone}?body=${encodeURIComponent(text)}`; await hcSetStatus(r.id, 1, true); return; }
  try { await navigator.clipboard.writeText(text); toast('Đã sao chép nội dung yêu cầu'); await hcSetStatus(r.id, 1, true); } catch (e) { toast('Không chia sẻ được — hãy gọi điện cho cơ sở'); }
}

/* =========================================================
   10. OVERLAY, MODAL, ĐIỀU HƯỚNG
   ========================================================= */
function ovShow(html){ $('#ovbox').innerHTML = html; $('#overlay').classList.remove('hidden'); const f = $('#ovbox button, #ovbox a, #ovbox input'); if (f) setTimeout(() => f.focus(), 30); }
function ovHide(){ $('#overlay').classList.add('hidden'); $('#ovbox').innerHTML = ''; }
function ask(html, okLabel = 'Đồng ý', cancelLabel = 'Hủy', danger = false){
  return new Promise(res => {
    ovShow(`${html}<div class="grid g2" style="margin-top:14px"><button id="askOk" type="button" class="${danger ? 'red' : ''}">${esc(okLabel)}</button><button id="askNo" type="button" class="ghost">${esc(cancelLabel)}</button></div>`);
    $('#askOk').onclick = () => { const vals = {}; $$('#ovbox [data-f]').forEach(i => vals[i.dataset.f] = i.type === 'checkbox' ? i.checked : i.value); ovHide(); res(vals); };
    $('#askNo').onclick = () => { ovHide(); res(null); };
  });
}
function go(r){ S.route = r; render(); window.scrollTo(0, 0); }
function resetUser(){
  try { speechSynthesis.cancel(); } catch (e) {}
  try { recog && recog.abort(); } catch (e) {}
  S.me = null; S.st = null; S.stVersion = 0; S.dirty = false; S.reminderOpen = null; S.outbox = 0; S.offline = false;
  CK.i = 0; CK.ans = {}; CK.started = false; CK.auto = false; HC.step = 'form'; HC.draft = null; medDraft = null; scanState = freshScan();
  releaseWake(); ovHide();
}
async function logout(){
  if (S.admin.token) return adminLogout();
  await flushOutbox();
  const left = S.outbox;
  if (left && !(await ask(`<p>Còn <b>${left}</b> mục chưa gửi được lên hệ thống (máy đang mất mạng). Đăng xuất bây giờ thì các mục này chờ lần đăng nhập sau trên máy này mới gửi.</p>`, 'Vẫn đăng xuất', 'Ở lại'))) return;
  try { await api('POST', '/api/auth/logout', {}); } catch (e) {}
  await clearSession(); await DB.del('cache'); resetUser(); go('login');
}
async function requestWake(){ try { if ('wakeLock' in navigator && S.st && S.st.wake && !S.wake) { S.wake = await navigator.wakeLock.request('screen'); S.wake.addEventListener('release', () => { S.wake = null; }); } } catch (e) {} }
function releaseWake(){ try { S.wake && S.wake.release(); } catch (e) {} S.wake = null; }
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'nhac') reminderTick(); });
window.addEventListener('pageshow', () => reminderTick());
document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (S.st && S.st.guard && activated()) guardStart(); requestWake(); reminderTick(); if (S.me && S.online) { flushOutbox(); refreshFromServer(); } } });

/* =========================================================
   11. GIAO DIỆN — khung
   ========================================================= */
function render(){
  const v = $('#view'), nav = $('#nav'), mic = $('#mic');
  const isP = !!(S.me && S.st && !S.me.mustChangePin && ['home','meds','scan','vitals','devices','risk','checkin','homecare','settings'].includes(S.route));
  const isA = !!S.admin.token;
  nav.classList.toggle('hidden', !isP); document.body.classList.toggle('has-nav', isP);
  mic.classList.toggle('hidden', !(isP && asrAllowed()));
  $('#who').innerHTML = S.me ? `<span class="whoname">👤 ${esc(S.me.name || S.me.code)}</span> <button id="lo" type="button">Đăng xuất</button>` : isA ? `🛡️ Quản trị <button id="lo" type="button">Thoát</button>` : '';
  if ($('#lo')) $('#lo').onclick = logout;
  const views = {family:vFamily, login:vLogin, register:vRegister, changepin:vChangePin, home:vHome, meds:vMeds, scan:vScan, vitals:vVitals, devices:vDevices, risk:vRisk, checkin:vCheckin, homecare:vHomecare, settings:vSettings, adminLogin:vAdminLogin, admin:vAdmin, nocfg:vNoConfig};
  (views[S.route] || vLogin)(v);
  if (isP) renderNav(nav);
  if (isA) adminTouch();
}
function renderNav(nav){
  const items = [['home','🏠','Trang chính'], ['meds','💊','Thuốc'], ['vitals','❤️','Chỉ số'], ['checkin','🗣️','Hỏi thăm'], ['homecare','🧑‍⚕️','Điều dưỡng'], ['settings','⚙️','Cài đặt']];
  nav.innerHTML = items.map(([r, ic, l]) => `<button type="button" data-r="${r}" class="${S.route === r || (r === 'meds' && S.route === 'scan') || (r === 'vitals' && ['devices','risk'].includes(S.route)) ? 'cur' : ''}"><span class="ic">${ic}</span>${l}</button>`).join('');
  nav.querySelectorAll('button').forEach(b => b.onclick = () => go(b.dataset.r));
}
function vNoConfig(v){
  v.innerHTML = `<h1>${esc(S.cfg.appName)}</h1><div class="card lvl-warn"><b>Chưa kết nối được máy chủ.</b><p>${S.apiBase ? 'Máy chủ <code>' + esc(S.apiBase) + '</code> chưa phản hồi. Kiểm tra mạng, hoặc máy chạy demo đã tắt / link demo đã đổi — xin đơn vị gửi link mới.' : 'Chưa có địa chỉ máy chủ. Xin mở đúng link do đơn vị gửi (link demo có dạng …?api=https://…), hoặc người quản trị điền <code>apiBase</code> trong <code>config.json</code>.'}</p><button id="retry" type="button">Thử lại</button>${S.apiSource === 'link' ? '<button id="forget" type="button" class="ghost" style="margin-left:8px">Quên máy chủ này</button>' : ''}</div>`;
  if ($('#forget')) $('#forget').onclick = () => { try { localStorage.removeItem(API_KEY); } catch (e) {} boot(); };
  $('#retry').onclick = () => boot();
}

/* --- Nhập số bằng giọng nói --- */
const DIGW = {khong:0, linh:0, le:0, mot:1, hai:2, ba:3, bon:4, tu:4, nam:5, lam:5, sau:6, bay:7, tam:8, chin:9};
function spokenDigits(t){
  let out = '';
  for (const tok of strip(t).split(/[\s,.;:\-–]+/)) { if (/^\d+$/.test(tok)) out += tok; else if (tok in DIGW) out += DIGW[tok]; }
  return out;
}
const VOICE_OK_KEY = 'bmelder-voice-ok';
async function voiceGate(){
  if (!SR) { toast('Trình duyệt này chưa nhận dạng được giọng nói — xin bấm phím.'); return false; }
  if (S.cfg.voiceRecognition !== 'browser') { toast('Đơn vị đã tắt nhận dạng giọng nói — xin bấm phím.'); return false; }
  if (S.me) { if (asrAllowed()) return true; toast('Bật “Nhận dạng giọng nói” trong Cài đặt → Đồng ý để dùng micro.'); return false; }
  try { if (localStorage.getItem(VOICE_OK_KEY) === '1') return true; } catch (e) {}
  const ok = await ask(`<h3>🎤 Dùng giọng nói</h3><p>${esc(cText(CONSENTS.find(c => c.id === 'voice')))}</p>`, 'Đồng ý dùng giọng nói', 'Không, tôi bấm phím');
  if (ok) { try { localStorage.setItem(VOICE_OK_KEY, '1'); } catch (e) {} }
  return !!ok;
}
async function voiceDigits(prompt, want, cb){
  if (!(await voiceGate())) return;
  listen(t => { const d = spokenDigits(t); if (!d) return toast('Chưa nghe rõ số, xin nói lại chậm từng số'); cb(d.slice(0, want)); }, prompt, true);
}

/* --- Bàn phím số lớn (mã PIN) --- */
function keypadHtml(id){ return `<div class="keypad" id="${id}">${[1,2,3,4,5,6,7,8,9].map(n => `<button type="button" data-k="${n}">${n}</button>`).join('')}<button type="button" data-k="del" aria-label="Xóa một số">⌫</button><button type="button" data-k="0">0</button><button type="button" data-k="clr" aria-label="Xóa hết">C</button></div>`; }
function bindKeypad(id, get, set){
  $('#' + id).querySelectorAll('button').forEach(b => b.onclick = () => { const k = b.dataset.k, p = get(); if (k === 'del') set(p.slice(0, -1)); else if (k === 'clr') set(''); else if (p.length < 6) set(p + k); });
}
const pinDots = p => '●'.repeat(p.length) + '○'.repeat(Math.max(0, 6 - p.length));
const WEAK_PIN = /^(\d)\1{5}$|^(\d\d)\2\2$|^(\d{3})\3$/;
function pinProblem(pin, phone, by){
  if (!/^\d{6}$/.test(pin)) return 'Mã PIN gồm đúng 6 chữ số';
  if (WEAK_PIN.test(pin) || '01234567890123'.includes(pin) || '98765432109876'.includes(pin) || ['123123','112233','121212','159753','147258','123321','000123','111222','696969','101010'].includes(pin)) return 'Mã PIN quá dễ đoán, xin chọn mã khác';
  if (phone && phone.replace(/\D/g, '').endsWith(pin)) return 'Không dùng 6 số cuối điện thoại làm mã PIN';
  if (by && pin.includes(String(by))) return 'Không dùng năm sinh trong mã PIN';
  return '';
}
const normPhone = p => { let s = String(p || '').replace(/[\s.\-()]/g, ''); if (s.startsWith('+84')) s = '0' + s.slice(3); else if (/^84\d{9}$/.test(s)) s = '0' + s.slice(2); return s; };
const phoneOk = p => /^0(3|5|7|8|9)\d{8}$/.test(normPhone(p));

/* --- Đăng nhập --- */
const LG = {phone:'', pin:''};
function vLogin(v){
  v.innerHTML = `<h1>${esc(S.cfg.orgName || S.cfg.appName)}</h1>
   <div class="card"><h2>Đăng nhập</h2>
    <label for="lPhone">Số điện thoại</label>
    <div class="row nowrap"><input id="lPhone" inputmode="tel" autocomplete="tel" value="${esc(LG.phone)}" placeholder="Ví dụ: 0905 123 456"><button id="lPhoneV" type="button" class="ghost iconbtn" aria-label="Nói số điện thoại">🎤</button></div>
    <label>Mã PIN (6 số)</label>
    <div class="row nowrap"><div class="pin" id="lPinShow" aria-live="polite">${pinDots(LG.pin)}</div><button id="lPinV" type="button" class="ghost iconbtn" aria-label="Nói mã PIN">🎤</button></div>
    ${keypadHtml('lPad')}
    <label class="chk" style="margin-top:12px"><input type="checkbox" id="lRem" checked> Ghi nhớ đăng nhập trên máy này (30 ngày)</label>
    <p class="small err" id="lMsg" role="alert"></p>
    <button id="lGo" type="button" class="wide">Đăng nhập</button>
   </div>
   ${S.cfg.registrationOpen ? `<div class="card"><h2>Lần đầu dùng?</h2><p>Tự đăng ký trong khoảng 2 phút: họ tên, năm sinh, số điện thoại, mã PIN.</p><button id="toReg" type="button" class="wide ghost">📝 Đăng ký tài khoản mới</button></div>` : `<div class="card small">Đơn vị tạm ngừng nhận đăng ký mới.</div>`}
   <div class="row tight small">${S.cfg.supportPhone ? `<a class="btn ghost sm" href="tel:${esc(S.cfg.supportPhone)}">📞 Gọi hỗ trợ ${esc(S.cfg.supportPhone)}</a>` : ''}<button id="toAdm" type="button" class="link">Quản trị</button></div>
   <p class="small quiet">Quên mã PIN: gọi đơn vị để được cấp mã tạm.</p>`;
  const show = () => { $('#lPinShow').textContent = pinDots(LG.pin); };
  bindKeypad('lPad', () => LG.pin, p => { LG.pin = p; show(); if (p.length === 6 && phoneOk($('#lPhone').value)) submit(); });
  $('#lPhone').oninput = e => { LG.phone = e.target.value; };
  $('#lPhoneV').onclick = () => voiceDigits('Mời nói số điện thoại…', 11, d => { LG.phone = d; $('#lPhone').value = d; LG.voice = true; speak('Số điện thoại ' + d.split('').join(' ')); });
  $('#lPinV').onclick = () => voiceDigits('Mời nói 6 số mã PIN…', 6, d => { LG.pin = d; LG.voice = true; show(); if (d.length === 6 && phoneOk($('#lPhone').value)) submit(); });
  $('#lGo').onclick = submit;
  $('#toAdm').onclick = () => go('adminLogin');
  if ($('#toReg')) $('#toReg').onclick = () => { REG.step = 1; go('register'); };
  async function submit(){
    const msg = $('#lMsg'), phone = $('#lPhone').value;
    if (!phoneOk(phone)) { msg.textContent = 'Số điện thoại chưa đúng (10 số, bắt đầu bằng 0).'; return; }
    if (LG.pin.length !== 6) { msg.textContent = 'Xin nhập đủ 6 số mã PIN.'; return; }
    $('#lGo').disabled = true; msg.textContent = 'Đang đăng nhập…';
    try {
      const r = await api('POST', '/api/auth/login', {phone:normPhone(phone), pin:LG.pin, remember:$('#lRem').checked, voice:!!LG.voice}, null);
      await saveSession(r.token, $('#lRem').checked);
      LG.pin = ''; LG.voice = false; LG.phone = normPhone(phone);
      await afterAuth(r);
    } catch (e) {
      LG.pin = ''; if ($('#lPinShow')) show();
      if ($('#lMsg')) { $('#lMsg').textContent = e.message; $('#lGo').disabled = false; }
      speak(e.status === 401 ? 'Số điện thoại hoặc mã PIN chưa đúng. Mời thử lại.' : e.message);
    }
  }
}

/* --- Đăng ký (3 bước ngắn) --- */
const REG = {step:1, d:{term:'', region:'', pin:'', pin2:''}, ans:{}, method:{}};
function vRegister(v){
  const d = REG.d, step = REG.step;
  const head = `<h1>Đăng ký tài khoản</h1><ol class="stepper" aria-label="Các bước">${['Thông tin', 'Số điện thoại & mã PIN', 'Đồng ý'].map((t, i) => `<li class="${i + 1 === step ? 'cur' : i + 1 < step ? 'done' : ''}">${i + 1}. ${t}</li>`).join('')}</ol>`;
  if (step === 1) {
    v.innerHTML = head + `<div class="card">
      <label for="rName">Họ và tên</label><div class="row nowrap"><input id="rName" autocomplete="name" value="${esc(d.name || '')}" placeholder="Ví dụ: Nguyễn Văn An"><button id="rNameV" type="button" class="ghost iconbtn" aria-label="Nói họ tên">🎤</button></div>
      <label for="rYear">Năm sinh</label><input id="rYear" inputmode="numeric" maxlength="4" value="${esc(d.birthYear || '')}" placeholder="Ví dụ: 1952">
      <label>Ứng dụng gọi bạn là</label><div class="chips" id="rTerm">${TERMS.map(t => `<button type="button" class="chipbtn ${d.term === t ? 'on' : ''}" data-t="${t}" aria-pressed="${d.term === t}">${cap(t)}</button>`).join('')}</div>
      <label>Giọng đọc theo vùng</label><div class="chips" id="rReg">${Object.entries(REGIONS).map(([k, l]) => `<button type="button" class="chipbtn ${d.region === k ? 'on' : ''}" data-r="${k}" aria-pressed="${d.region === k}">${l}</button>`).join('')}</div>
      <p class="small err" id="rMsg" role="alert"></p>
      <div class="grid g2"><button id="rBack" type="button" class="ghost">Quay lại</button><button id="rNext" type="button">Tiếp tục →</button></div></div>`;
    const keep = () => { d.name = $('#rName').value.trim(); d.birthYear = $('#rYear').value.trim(); };
    $('#rNameV').onclick = async () => { if (!(await voiceGate())) return; listen(t => { $('#rName').value = t.replace(/[.,!?]/g, '').replace(/\b\p{L}/gu, c => c.toUpperCase()); keep(); }, 'Mời nói họ và tên…', true); };
    $$('#rTerm [data-t]').forEach(b => b.onclick = () => { keep(); d.term = b.dataset.t; render(); });
    $$('#rReg [data-r]').forEach(b => b.onclick = () => { keep(); d.region = b.dataset.r; render(); });
    $('#rBack').onclick = () => go('login');
    $('#rNext').onclick = () => {
      keep(); const y = +d.birthYear, now = new Date().getFullYear();
      const err = d.name.length < 2 ? 'Xin nhập họ và tên' : !(y >= 1900 && y <= now) ? 'Năm sinh chưa đúng (4 số, ví dụ 1952)' : now - y < 18 ? 'Người dưới 18 tuổi cần cha mẹ hoặc người giám hộ đăng ký giúp' : !d.term ? 'Xin chọn cách ứng dụng gọi bạn' : !d.region ? 'Xin chọn giọng đọc theo vùng' : '';
      if (err) { $('#rMsg').textContent = err; return speak(err); }
      REG.step = 2; render(); window.scrollTo(0, 0);
    };
  } else if (step === 2) {
    const which = REG.which || 'pin';
    v.innerHTML = head + `<div class="card">
      <label for="rPhone">Số điện thoại di động</label><div class="row nowrap"><input id="rPhone" inputmode="tel" autocomplete="tel" value="${esc(d.phone || '')}" placeholder="Ví dụ: 0905 123 456"><button id="rPhoneV" type="button" class="ghost iconbtn" aria-label="Nói số điện thoại">🎤</button></div>
      <p class="small quiet">Số này dùng để đăng nhập. Nên dùng số của chính người dùng hoặc người nhà thường ở cùng.</p>
      <div class="grid g2" style="margin-top:8px">
        <button type="button" class="pinbox ${which === 'pin' ? 'on' : ''}" id="rP1"><span class="small">Tạo mã PIN 6 số</span><span class="pin">${pinDots(d.pin)}</span></button>
        <button type="button" class="pinbox ${which === 'pin2' ? 'on' : ''}" id="rP2"><span class="small">Nhập lại mã PIN</span><span class="pin">${pinDots(d.pin2)}</span></button>
      </div>
      ${keypadHtml('rPad')}
      <p class="small quiet">Không dùng ngày sinh, năm sinh, 6 số cuối điện thoại hay dãy dễ đoán (123456, 111111…). Ghi mã PIN ra giấy, cất riêng.</p>
      <p class="small err" id="rMsg" role="alert"></p>
      <div class="grid g2"><button id="rBack" type="button" class="ghost">← Quay lại</button><button id="rNext" type="button">Tiếp tục →</button></div></div>`;
    const keep = () => { d.phone = $('#rPhone').value.trim(); };
    bindKeypad('rPad', () => d[which], p => { d[which] = p; keep(); if (which === 'pin' && p.length === 6) REG.which = 'pin2'; render(); });
    $('#rP1').onclick = () => { keep(); REG.which = 'pin'; render(); };
    $('#rP2').onclick = () => { keep(); REG.which = 'pin2'; render(); };
    $('#rPhoneV').onclick = () => voiceDigits('Mời nói số điện thoại…', 11, x => { d.phone = x; $('#rPhone').value = x; speak('Số điện thoại ' + x.split('').join(' ')); });
    $('#rBack').onclick = () => { keep(); REG.step = 1; render(); window.scrollTo(0, 0); };
    $('#rNext').onclick = () => {
      keep();
      const err = !phoneOk(d.phone) ? 'Số điện thoại chưa đúng (10 số, bắt đầu bằng 03, 05, 07, 08 hoặc 09)' : pinProblem(d.pin, d.phone, d.birthYear) || (d.pin !== d.pin2 ? 'Hai lần nhập mã PIN chưa khớp' : '');
      if (err) { $('#rMsg').textContent = err; if (/khớp/.test(err)) { d.pin2 = ''; REG.which = 'pin2'; } return speak(err); }
      REG.step = 3; render(); window.scrollTo(0, 0);
    };
  } else {
    v.innerHTML = head + consentHtml(REG.ans, d) + `<p class="small err" id="rMsg" role="alert"></p><div class="grid g2"><button id="rBack" type="button" class="ghost">← Quay lại</button><button id="rGo" type="button">✅ Hoàn tất đăng ký</button></div>`;
    bindConsent(REG.ans, REG.method, d);
    $('#rBack').onclick = () => { REG.step = 2; render(); window.scrollTo(0, 0); };
    $('#rGo').onclick = async () => {
      keepFamily(d);
      if (REG.ans.base !== true) { $('#rMsg').textContent = 'Cần đồng ý mục “Dùng dịch vụ và lưu dữ liệu” để đăng ký.'; return speakConsent('Mục dùng dịch vụ cần được đồng ý thì mới đăng ký được.'); }
      if (REG.ans.family === true && !/^[0-9+ ]{8,15}$/.test((d.famPhone || '').trim())) { $('#rMsg').textContent = 'Xin nhập số điện thoại người nhà hợp lệ'; return; }
      $('#rGo').disabled = true; $('#rMsg').textContent = 'Đang tạo tài khoản…';
      try {
        const r = await api('POST', '/api/auth/register', {name:d.name, birthYear:+d.birthYear, term:d.term, region:d.region, phone:normPhone(d.phone), pin:d.pin, remember:true,
          consent:consentPayload(REG.ans, REG.method, {term:d.term})}, null);
        await saveSession(r.token, true);
        r.state = {data:{...newState(), family:REG.ans.family ? {label:(d.famLabel || '').trim(), phone:(d.famPhone || '').replace(/\s/g, '')} : {label:'', phone:''}}, version:0};
        const name = d.name; REG.d = {term:'', region:'', pin:'', pin2:''}; REG.ans = {}; REG.method = {}; REG.step = 1; REG.which = 'pin';
        LG.phone = normPhone(r.user.phone);
        await afterAuth(r, true);
        ovShow(`<div class="big">🎉 Đăng ký thành công</div><p>Chào ${esc(term())} ${esc(name)}. Mã tài khoản: <b>${esc(r.user.code)}</b>.</p><p>Lần sau ${esc(term())} đăng nhập bằng <b>số điện thoại</b> và <b>mã PIN</b> vừa tạo.</p><button id="okReg" type="button" class="wide">Bắt đầu dùng</button>`);
        $('#okReg').onclick = () => { ovHide(); speak('Chào mừng ' + term() + '. Mời ' + term() + ' bắt đầu.'); };
      } catch (e) {
        if ($('#rMsg')) { $('#rMsg').textContent = e.message; $('#rGo').disabled = false; }
        if (e.data && e.data.code === 'exists') { REG.step = 2; setTimeout(render, 2500); }
      }
    };
  }
}

/* --- Sau khi đăng nhập / đăng ký --- */
async function afterAuth(r, fresh){
  S.me = r.user; applySettings(r.settings);
  S.st = upgradeState((r.state && r.state.data) || newState()); S.stVersion = (r.state && r.state.version) || 0;
  S.outbox = ((await DB.get(obKey())) || []).length;
  if (fresh || !(r.state && r.state.data)) { S.dirty = true; await pushState(); }
  await cacheState(); flushOutbox(); requestWake();
  go(S.me.mustChangePin ? 'changepin' : 'home');
  pushCheck().then(() => { if (['home','meds'].includes(S.route)) render(); });
  if (S.st.guard && activated()) guardStart();
  setTimeout(reminderTick, 800);
}
async function refreshFromServer(){
  if (!S.me || !S.token || S.dirty || S.pushing) return;
  try {
    const r = await api('GET', '/api/me');
    S.me = r.user; applySettings(r.settings);
    if (r.state && r.state.version > S.stVersion && !S.dirty) { S.st = upgradeState(r.state.data || {}); S.stVersion = r.state.version; await cacheState(); if (!['meds','scan','register'].includes(S.route) && !$('#overlay:not(.hidden)')) render(); }
  } catch (e) {}
}

/* --- Bắt buộc đổi mã PIN (sau khi được cấp mã tạm) --- */
const CP = {p1:'', p2:'', which:'p1'};
function vChangePin(v){
  v.innerHTML = `<h1>Đặt mã PIN mới</h1><div class="card"><p>${cap(term())} đang dùng mã PIN tạm do đơn vị cấp. Xin đặt mã PIN mới gồm 6 số.</p>
    <div class="grid g2"><button type="button" class="pinbox ${CP.which === 'p1' ? 'on' : ''}" id="cP1"><span class="small">Mã PIN mới</span><span class="pin">${pinDots(CP.p1)}</span></button>
    <button type="button" class="pinbox ${CP.which === 'p2' ? 'on' : ''}" id="cP2"><span class="small">Nhập lại</span><span class="pin">${pinDots(CP.p2)}</span></button></div>
    ${keypadHtml('cPad')}<p class="small err" id="cMsg" role="alert"></p><button id="cGo" type="button" class="wide">Lưu mã PIN</button></div>`;
  bindKeypad('cPad', () => CP[CP.which], p => { CP[CP.which] = p; if (CP.which === 'p1' && p.length === 6) CP.which = 'p2'; render(); });
  $('#cP1').onclick = () => { CP.which = 'p1'; render(); };
  $('#cP2').onclick = () => { CP.which = 'p2'; render(); };
  $('#cGo').onclick = async () => {
    const err = pinProblem(CP.p1, S.me.phone, S.me.birthYear) || (CP.p1 !== CP.p2 ? 'Hai lần nhập chưa khớp' : '');
    if (err) { $('#cMsg').textContent = err; return; }
    try { await api('POST', '/api/me/pin', {newPin:CP.p1}); S.me.mustChangePin = false; CP.p1 = CP.p2 = ''; CP.which = 'p1'; toast('Đã đổi mã PIN'); go('home'); }
    catch (e) { $('#cMsg').textContent = e.message; }
  };
}

function newState(){ return {v:2, meds:[], doses:{}, vitals:[], checkins:[], homecare:[], device:null, risk:{}, riskLog:[], famEscalate:20, zaloSelf:false, zaloFamily:false, family:{label:'', phone:''}, times:{...DEFAULT_TIMES}, wake:false, tts:true, lastAddress:null}; }
function upgradeState(st){ const n = newState(); st = st && typeof st === 'object' ? st : {}; return {...n, ...st, times:{...n.times, ...(st.times || {})}, family:{...n.family, ...(st.family || {})}}; }

/* --- Đồng ý (dùng khi đăng ký và trong Cài đặt) --- */
const CONSENTS = [
  {id:'base', req:true, title:'Dùng dịch vụ và lưu dữ liệu', text:'{T} đồng ý để {org} lưu trữ và xử lý thông tin của {t} trên hệ thống của đơn vị: họ tên, năm sinh, số điện thoại, lịch thuốc, chỉ số đo, câu trả lời hỏi thăm, yêu cầu điều dưỡng — để nhắc thuốc và giúp {t} theo dõi sức khỏe. Đây là thông tin sức khỏe, thuộc dữ liệu cá nhân nhạy cảm. Dữ liệu được mã hóa khi truyền và khi lưu. Nhân viên đơn vị KHÔNG xem nội dung sức khỏe nếu {t} không đồng ý mục “Chia sẻ với đơn vị”. Hệ thống ghi nhật ký đăng nhập (thời điểm, loại thiết bị, địa chỉ IP) để bảo vệ tài khoản. {T} có quyền xem, tải về, sửa, rút lại đồng ý và xóa tài khoản bất kỳ lúc nào trong mục Cài đặt.'},
  {id:'share', req:false, title:'Chia sẻ với đơn vị để được theo dõi', text:'{T} đồng ý để nhân viên được phân quyền của {org} xem lịch thuốc, chỉ số đo và câu trả lời hỏi thăm của {t}, để theo dõi và hỗ trợ {t} kịp thời. Mỗi lần xem đều được ghi nhật ký. {T} tắt được bất kỳ lúc nào trong Cài đặt.'},
  {id:'voice', req:false, title:'Nhận dạng giọng nói', text:'{T} đồng ý dùng chức năng nhận dạng giọng nói của trình duyệt. Khi {t} bấm nút micro, âm thanh được gửi tới máy chủ của nhà cung cấp trình duyệt (với Chrome là Google, đặt ở nước ngoài) để chuyển thành chữ — kể cả số điện thoại và mã PIN nếu {t} đọc khi đăng nhập. Nên đọc mã PIN khi không có người lạ bên cạnh. Không đồng ý thì {t} dùng nút bấm; ứng dụng vẫn đọc to bằng giọng của máy.'},
  {id:'family', req:false, title:'Liên hệ người nhà', text:'{T} đồng ý lưu tên và số điện thoại một người nhà, để ứng dụng hiện nút gọi hoặc nhắn tin khi {t} chưa xác nhận uống thuốc hoặc có dấu hiệu báo động. Tin nhắn mẫu không chứa tên thuốc hay số đo.'},
  {id:'research', req:false, title:'Tham gia nghiên cứu', text:'{T} đồng ý để {org} dùng dữ liệu của {t}, sau khi bỏ thông tin nhận dạng, cho nghiên cứu cải thiện chăm sóc, theo đề cương được Hội đồng đạo đức phê duyệt. Không đồng ý thì {t} vẫn dùng dịch vụ bình thường.'}
];
const cText = (c, t) => { t = t || term(); return c.text.replace(/\{t\}/g, t).replace(/\{T\}/g, cap(t)).replace(/\{org\}/g, org()); };
function speakConsent(text){ if (!('speechSynthesis' in window)) return; try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'vi-VN'; pickVoice(u); u.rate = 0.88; speechSynthesis.speak(u); } catch (e) {} }
function consentHtml(ans, d){
  const t = (d && d.term) || term();
  return `<p class="quiet">Mời ${esc(t)} nghe hoặc đọc từng mục rồi chọn. Không mục nào được chọn sẵn; bỏ qua nghĩa là không đồng ý.</p>
  ${CONSENTS.map(c => `<div class="consent-item ${ans[c.id] === true ? 'yes' : ans[c.id] === false ? 'no' : ''}">
     <h3>${c.req ? '(Bắt buộc) ' : '(Tùy chọn) '}${esc(c.title)}</h3><p>${esc(cText(c, t))}</p>
     ${c.id === 'family' && ans.family === true ? `<div class="grid g2"><div><label for="famLabel">Tên gọi người nhà</label><input id="famLabel" value="${esc((d && d.famLabel) || '')}" placeholder="Ví dụ: con gái Lan"></div><div><label for="famPhone">Số điện thoại người nhà</label><input id="famPhone" inputmode="tel" value="${esc((d && d.famPhone) || '')}"></div></div>` : ''}
     <div class="row" style="margin-top:8px"><button class="ghost sm" type="button" data-read="${c.id}">🔊 Đọc to</button><button class="sm ${ans[c.id] === true ? '' : 'ghost'}" type="button" data-yes="${c.id}" aria-pressed="${ans[c.id] === true}">✔ Đồng ý</button><button class="sm ${ans[c.id] === false ? 'red' : 'ghost'}" type="button" data-no="${c.id}" aria-pressed="${ans[c.id] === false}">✖ Không</button></div>
   </div>`).join('')}
  <p class="small quiet">Phiên bản nội dung: ${esc(S.cfg.consentVersion)}</p>`;
}
function keepFamily(d){ if (d && $('#famLabel')) { d.famLabel = $('#famLabel').value; d.famPhone = $('#famPhone').value; } }
function bindConsent(ans, method, d){
  const t = (d && d.term) || term();
  $$('#view [data-read]').forEach(b => b.onclick = () => { const c = CONSENTS.find(x => x.id === b.dataset.read); speakConsent(c.title + '. ' + cText(c, t)); });
  $$('#view [data-yes]').forEach(b => b.onclick = () => { keepFamily(d); ans[b.dataset.yes] = true; method[b.dataset.yes] = 'chạm'; render(); });
  $$('#view [data-no]').forEach(b => b.onclick = () => { keepFamily(d); ans[b.dataset.no] = false; method[b.dataset.no] = 'chạm'; render(); });
}
function consentPayload(ans, method, d){
  const t = (d && d.term) || term();
  return {version:S.cfg.consentVersion, method:Object.values(method)[0] || 'chạm', answers:Object.fromEntries(CONSENTS.map(c => [c.id, ans[c.id] === true])), texts:Object.fromEntries(CONSENTS.map(c => [c.id, cText(c, t)]))};
}
async function updateConsent(changes){
  const cur = consentOf(), ans = Object.fromEntries(CONSENTS.map(c => [c.id, c.id in changes ? changes[c.id] : !!cur[c.id]]));
  ans.base = true;
  const r = await api('POST', '/api/me/consent', {version:S.cfg.consentVersion, method:'chạm (cài đặt)', answers:ans, texts:Object.fromEntries(CONSENTS.map(c => [c.id, cText(c)]))});
  S.me = r.user; await cacheState();
}
const asrAllowed = () => !!(SR && S.cfg.voiceRecognition === 'browser' && consentOf().voice);

/* --- Trang chính --- */
function syncCardHtml(){
  if (!S.online || S.offline) return `<div class="card lvl-warn" id="syncCard">📴 <b>Đang mất mạng.</b> Ứng dụng vẫn nhắc thuốc; dữ liệu mới sẽ tự gửi khi có mạng${S.outbox ? ` (${S.outbox} mục đang chờ)` : ''}.</div>`;
  if (S.outbox || S.dirty) return `<div class="card lvl-warn" id="syncCard"><div class="row"><span>⏳ ${S.outbox ? S.outbox + ' mục' : 'Thay đổi'} đang chờ gửi lên hệ thống</span><button id="syncNow" type="button" class="sm">Gửi ngay</button></div></div>`;
  return `<div class="card small" id="syncCard">✅ Dữ liệu đã lưu lên hệ thống${consentOf().share ? ` · ${esc(org())} đang theo dõi cùng ${esc(term())}` : ''}</div>`;
}
function updateSyncCard(){ const c = $('#syncCard'); if (c) { c.outerHTML = syncCardHtml(); if ($('#syncNow')) $('#syncNow').onclick = () => { flushOutbox(); pushState(); }; } }
function vHome(v){
  const T = term();
  const next = todayDoses().find(d => d.st.status !== 'taken' && d.st.status !== 'missed');
  const lastV = S.st.vitals.slice(-1)[0];
  const ending = S.st.meds.filter(m => medActive(m) && daysLeft(m) !== null && daysLeft(m) <= 3);
  const ckToday = S.st.checkins.some(c => c.ts && c.ts.slice(0, 10) === new Date().toISOString().slice(0, 10) && c.answers);
  v.innerHTML = `<h1>Chào ${esc(T)} ${esc((S.me.name || '').split(' ').slice(-1)[0] || '')} 👋</h1>
   ${next ? `<div class="card lvl-ok"><b>💊 Liều kế tiếp:</b> ${esc(next.med.name)} ${esc(next.med.strength)}${esc(next.med.unit)} — ${esc(SLOTS[next.slot])} ${pad(next.due.getHours())}:${pad(next.due.getMinutes())}${next.med.meal ? ' · ' + esc(next.med.meal) : ''}</div>` : (S.st.meds.length ? '' : `<div class="card">Chưa có lịch thuốc. Bấm <b>Nhắc thuốc</b> để thêm, hoặc <b>Scan toa</b> để chụp toa giấy.</div>`)}
   ${remindPanel(false)}
   ${ending.map(m => `<div class="card lvl-warn">Thuốc <b>${esc(m.name)}</b> còn ${daysLeft(m)} ngày — ${esc(T)} nhớ đi tái khám để lấy thuốc.</div>`).join('')}
   ${lastV ? `<div class="card lvl-${lastV.level}"><b>Lần đo gần nhất:</b> ${VKIND[lastV.kind]} ${esc(vText(lastV))} <span class="small quiet">${fmtTime(lastV.ts)}</span></div>` : ''}
   ${!ckToday ? `<button class="card cta" type="button" data-go="checkin">🗣️ Hôm nay ${esc(T)} thấy trong người thế nào? <b>Trả lời 1 phút →</b></button>` : ''}
   <div class="grid g3">${Object.entries(FEATURES).map(([k, f]) => `<button class="tile" type="button" data-go="${k}"><span class="ic">${f.ic}</span>${f.label}<span class="d">${f.d}</span></button>`).join('')}</div>
   ${asrAllowed() ? `<p class="small quiet">Mẹo: bấm nút 🎤 và nói “uống thuốc rồi”, “huyết áp 130 trên 80”, “hôm nay uống thuốc gì”.</p>` : ''}
   ${syncCardHtml()}`;
  v.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
  bindRemindPanel(v);
  if ($('#syncNow')) $('#syncNow').onclick = () => { flushOutbox(); pushState(); };
}

/* --- Thuốc --- */
let medDraft = null;
function fillMedForm(r){
  medDraft = r; render();
  speak(`Con nghe được: ${r.name || 'chưa rõ tên'}, ${r.strength ? r.strength + ' ' + r.unit : 'chưa rõ hàm lượng'}, mỗi lần ${r.dose} ${r.form}, ${r.slots.map(s => SLOTS[s].toLowerCase()).join(', ') || 'chưa rõ giờ'}${r.meal ? ', ' + r.meal : ''}${r.days ? ', trong ' + r.days + ' ngày' : ''}. ${r.missing.length ? 'Còn thiếu: ' + r.missing.join(', ') + '. ' : ''}${cap(term())} kiểm tra lại giúp con.`);
}
function vMeds(v){
  if (!can('meds')) return go('home');
  const ds = todayDoses();
  const d = medDraft || {name:'', strength:'', unit:'mg', dose:1, form:'viên', slots:[], meal:'', days:0, missing:[]};
  const active = S.st.meds.filter(m => medActive(m));
  const warn = medDraft && medDraft.name ? safetyCheck(medDraft, active) : [];
  const ST = {taken:'<span class="badge b-ok">Đã uống</span>', skipped:'<span class="badge b-grey">Bỏ qua</span>', missed:'<span class="badge b-red">Bỏ lỡ</span>', snooze:'<span class="badge b-warn">Nhắc lại</span>', pending:'<span class="badge b-grey">Chờ</span>'};
  v.innerHTML = `<h1>💊 Thuốc của ${esc(term())}</h1>
  ${remindPanel(true)}
  <div class="card"><h2>Lịch hôm nay</h2>
   ${ds.length ? `<div class="tablewrap"><table><tr><th>Giờ</th><th>Thuốc</th><th>Trạng thái</th></tr>${ds.map(x => `<tr><td>${SLOTS[x.slot]}<br><b>${pad(x.due.getHours())}:${pad(x.due.getMinutes())}</b></td><td>${esc(x.med.name)} ${esc(x.med.strength)}${esc(x.med.unit)}<br>${esc(x.med.dose)} ${esc(x.med.form)}${x.med.meal ? ' · ' + esc(x.med.meal) : ''}</td><td>${ST[x.st.status]}</td></tr>`).join('')}</table></div>` : '<p class="quiet">Chưa có thuốc.</p>'}
   <div class="row" style="margin-top:10px"><button class="ghost" id="mRead" type="button">🔊 Đọc lịch hôm nay</button>${S.cfg.demoMode ? '<button class="ghost" id="mSim" type="button">⏱️ Thử nhắc ngay</button>' : ''}</div>
  </div>
  <div class="card"><h2>Thêm thuốc</h2>
   <div class="row">${asrAllowed() ? '<button id="mVoice" type="button">🎤 Nói để nhập toa</button>' : ''}${can('scan') ? '<button class="ghost" id="mScan" type="button">📷 Scan toa thuốc</button>' : ''}</div>
   <div class="grid g3">
    <div><label for="fName">Tên thuốc</label><input id="fName" value="${esc(d.name)}" autocomplete="off"></div>
    <div class="row" style="flex-wrap:nowrap;align-items:flex-end"><div style="flex:1 1 6em;min-width:0"><label for="fStr">Hàm lượng</label><input id="fStr" value="${esc(d.strength)}" inputmode="decimal"></div><div style="flex:0 0 7.5em"><label for="fUnit">Đơn vị</label><select id="fUnit">${['mg','mcg','g','ml','UI'].map(x => `<option ${d.unit === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>
    <div class="row"><div><label for="fDose">Mỗi lần</label><input id="fDose" value="${esc(d.dose)}" inputmode="decimal"></div><div><label for="fForm">Dạng</label><select id="fForm">${['viên','gói','ống','giọt','nhát','bút'].map(x => `<option ${d.form === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>
   </div>
   <label>Giờ uống</label><div class="row tight">${Object.entries(SLOTS).map(([k, l]) => `<label class="chk"><input type="checkbox" class="fSlot" value="${k}" ${d.slots.includes(k) ? 'checked' : ''}> ${l} (${slotTime(k)})</label>`).join('')}</div>
   <div class="grid g3"><div><label for="fMeal">So với bữa ăn</label><select id="fMeal">${['', 'trước ăn', 'sau ăn', 'trong bữa'].map(x => `<option value="${x}" ${d.meal === x ? 'selected' : ''}>${x || 'Không yêu cầu'}</option>`).join('')}</select></div>
    <div><label for="fDays">Số ngày dùng (0 = dùng lâu dài)</label><input id="fDays" value="${esc(d.days || '')}" inputmode="numeric"></div>
    <div><label for="fBy">Người kiểm tra toa</label><select id="fBy"><option>Người bệnh tự kiểm tra</option><option>Người nhà</option><option>Dược sĩ / điều dưỡng</option></select></div></div>
   ${d.missing && d.missing.length ? `<div class="card lvl-warn small">Còn thiếu hoặc chưa chắc: ${esc(d.missing.join(', '))}</div>` : ''}
   ${warn.length ? `<div class="card ${warn.some(w => w.lvl === 'red') ? 'lvl-red' : 'lvl-warn'} small"><b>Cần lưu ý:</b><ul>${warn.map(w => `<li>${esc(w.msg)}</li>`).join('')}</ul>Ứng dụng không tự sửa toa — hỏi bác sĩ kê đơn.</div>` : ''}
   <label class="chk"><input type="checkbox" id="fOk"> Đã đọc lại và kiểm tra từng thông tin đúng với toa</label>
   <div class="row" style="margin-top:8px"><button class="ghost" id="fCheck" type="button">Kiểm tra</button><button id="fSave" type="button">Lưu & tạo lịch nhắc</button></div>
  </div>
  <div class="card"><h2>Thuốc đang dùng</h2>${active.length ? `<div class="tablewrap"><table><tr><th>Thuốc</th><th>Cách dùng</th><th></th></tr>${active.map(m => `<tr><td><b>${esc(m.name)}</b> ${esc(m.strength)}${esc(m.unit)}<br><span class="small quiet">${esc(m.source)} · ${esc(m.verifiedBy)}</span></td><td>${esc(m.dose)} ${esc(m.form)} × ${m.slots.map(s => SLOTS[s]).join(', ')}${m.meal ? ' · ' + esc(m.meal) : ''}${m.days ? ' · còn ' + daysLeft(m) + ' ngày' : ''}</td><td><button class="ghost sm" type="button" data-stop="${m.id}">Ngưng</button></td></tr>`).join('')}</table></div>` : '<p class="quiet">Chưa có.</p>'}</div>`;
  const collect = () => ({name:$('#fName').value.trim(), strength:$('#fStr').value.trim().replace(',', '.'), unit:$('#fUnit').value, dose:num($('#fDose').value) || 1, form:$('#fForm').value,
    slots:$$('.fSlot:checked').map(x => x.value), meal:$('#fMeal').value, days:Math.max(0, parseInt($('#fDays').value) || 0), missing:[]});
  $('#mRead').onclick = readSchedule;
  bindRemindPanel(v);
  if ($('#mSim')) $('#mSim').onclick = simulateNextDose;
  if ($('#mVoice')) $('#mVoice').onclick = () => listen(t => fillMedForm({...parseMedLine(t), source:'giọng nói'}), 'Đọc tên thuốc, hàm lượng, cách uống…');
  if ($('#mScan')) $('#mScan').onclick = () => go('scan');
  $('#fCheck').onclick = () => { medDraft = {...(medDraft || {}), ...collect()}; render(); const w = safetyCheck(medDraft, active); speak(w.length ? 'Có ' + w.length + ' điểm cần lưu ý. ' + w.map(x => x.msg).join(' ') : 'Không thấy cảnh báo.'); };
  $('#fSave').onclick = async () => {
    const m = collect();
    if (!m.name || !/^\d+(\.\d+)?$/.test(m.strength) || !m.slots.length) return toast('Cần tên thuốc, hàm lượng (số) và ít nhất một giờ uống');
    if (m.dose <= 0 || m.dose > 20) return toast('Liều mỗi lần không hợp lý');
    if (!$('#fOk').checked) return toast('Cần xác nhận đã kiểm tra lại toa');
    const w = safetyCheck(m, active);
    if (w.some(x => x.lvl === 'red')) { const ok = await ask(`<p><b>Có cảnh báo mức đỏ:</b></p><ul>${w.filter(x => x.lvl === 'red').map(x => `<li>${esc(x.msg)}</li>`).join('')}</ul><p>Chỉ lưu nếu đúng với toa bác sĩ kê.</p>`, 'Vẫn lưu theo toa', 'Hủy', true); if (!ok) return; }
    const med = {...m, id:uid(), timesPerDay:m.slots.length, source:(medDraft && medDraft.source) || 'nhập tay', verifiedBy:$('#fBy').value, start:todayKey(), warnings:w.map(x => x.msg)};
    delete med.missing;
    S.st.meds.push(med); medDraft = null; await saveState();
    await saveRecord('medication', med);
    speak('Con đã lưu thuốc ' + med.name + ' và tạo lịch nhắc ạ.'); render();
  };
  v.querySelectorAll('[data-stop]').forEach(b => b.onclick = async () => {
    const m = S.st.meds.find(x => x.id === b.dataset.stop);
    if (!(await ask(`<p>Ngưng nhắc thuốc <b>${esc(m.name)}</b>? Chỉ ngưng khi bác sĩ đã dặn.</p>`, 'Ngưng nhắc', 'Hủy', true))) return;
    m.stopped = new Date().toISOString(); await saveState(); await saveRecord('medication-stop', {id:m.id, name:m.name}); render();
  });
}

/* --- Scan toa --- */
const SAMPLE_RX = `ĐƠN THUỐC (MẪU)\nHọ tên: Người bệnh mẫu   Tuổi: 72\n1. Amlodipin 5mg x 30 viên\n   Uống 1 viên/ngày, buổi sáng sau ăn\n2. Metformin 500mg x 60 viên\n   Ngày uống 2 lần, mỗi lần 1 viên, sáng và tối sau ăn\n3. Atorvastatin 20mg x 30 viên\n   Uống 1 viên buổi tối`;
const freshScan = () => ({img:null, text:'', items:[], busy:false, qr:''});
let scanState = freshScan();
async function runOCR(file){
  if (!window.Tesseract) await loadScript(LIBS.tesseract.src, LIBS.tesseract.sri);
  const o = S.cfg.ocr || {}, opts = {};
  if (o.workerPath) opts.workerPath = o.workerPath; if (o.corePath) opts.corePath = o.corePath; if (o.langPath) opts.langPath = o.langPath;
  const worker = await Tesseract.createWorker('vie', 1, opts);
  try { const res = await worker.recognize(file); return res.data.text; } finally { await worker.terminate(); }
}
function vScan(v){
  if (!can('scan')) return go('home');
  v.innerHTML = `<h1>📷 Scan toa thuốc</h1>
  <div class="card"><div class="row"><label class="btn" style="cursor:pointer">📸 Chụp / chọn ảnh toa<input type="file" id="sFile" accept="image/*" capture="environment" class="hidden"></label>${S.cfg.demoMode ? '<button class="ghost" id="sSample" type="button">Toa mẫu</button>' : ''}</div>
   ${scanState.img ? `<img src="${scanState.img}" alt="Ảnh toa" style="max-width:100%;border-radius:10px;margin-top:8px">` : ''}
   ${scanState.busy ? `<p><b>${esc(scanState.busy)}</b></p>` : ''}
   ${scanState.qr ? `<div class="card lvl-ok small"><b>Mã QR trên toa:</b><div class="code">${esc(scanState.qr)}</div></div>` : ''}
  </div>
  ${scanState.text ? `<div class="card"><h2>Chữ đọc được</h2><textarea id="sText" rows="8">${esc(scanState.text)}</textarea><button class="ghost sm" id="sReparse" type="button" style="margin-top:6px">Phân tích lại</button></div>` : ''}
  ${scanState.items.length ? `<div class="card"><h2>Kiểm tra từng dòng</h2><div class="tablewrap">
   <table><tr><th>Dùng</th><th>Thuốc</th><th>Cách dùng</th><th></th></tr>
   ${scanState.items.map((r, i) => `<tr><td><input type="checkbox" class="sUse" data-i="${i}" checked aria-label="Dùng dòng ${i + 1}"></td><td><b>${esc(r.name)}</b> ${esc(r.strength)}${esc(r.unit)}</td><td>${esc(r.dose)} ${esc(r.form)} · ${r.slots.map(s => SLOTS[s]).join(', ') || '?'}${r.meal ? ' · ' + esc(r.meal) : ''}${r.days ? ' · ' + r.days + ' ngày' : ''}<br>${r.missing.length ? '<span class="badge b-warn">Thiếu: ' + esc(r.missing.join(', ')) + '</span>' : '<span class="badge b-ok">Đủ thông tin</span>'}</td><td><button class="ghost sm" type="button" data-edit="${i}">Sửa</button></td></tr>`).join('')}</table></div>
   <label class="chk"><input type="checkbox" id="sOk"> Đã đối chiếu từng dòng với toa gốc</label>
   <div class="row" style="margin-top:8px"><select id="sBy" aria-label="Người kiểm tra"><option>Người bệnh tự kiểm tra</option><option>Người nhà</option><option>Dược sĩ / điều dưỡng</option></select><button id="sSave" type="button">Lưu các thuốc đã chọn</button></div></div>` : ''}`;
  if ($('#sSample')) $('#sSample').onclick = () => { scanState = {...freshScan(), text:SAMPLE_RX, items:parsePrescriptionText(SAMPLE_RX)}; render(); };
  $('#sFile').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    if (scanState.img) URL.revokeObjectURL(scanState.img);
    scanState = {...freshScan(), img:URL.createObjectURL(f), busy:'Đang đọc toa…'}; render();
    try { if ('BarcodeDetector' in window) { const codes = await new BarcodeDetector({formats:['qr_code']}).detect(await createImageBitmap(f)); if (codes.length) scanState.qr = codes[0].rawValue; } } catch (_) {}
    try {
      const text = await runOCR(f);
      scanState.text = text; scanState.items = parsePrescriptionText(text); scanState.busy = false; render();
      speak(scanState.items.length ? 'Con tìm thấy ' + scanState.items.length + ' dòng thuốc. ' + cap(term()) + ' kiểm tra kỹ từng dòng giúp con.' : 'Con chưa đọc được thuốc nào. ' + cap(term()) + ' chụp lại rõ hơn hoặc nhập tay.');
    } catch (err) { scanState.busy = false; render(); toast('Không đọc được toa: ' + err.message, 5000); }
  };
  if ($('#sReparse')) $('#sReparse').onclick = () => { scanState.text = $('#sText').value; scanState.items = parsePrescriptionText(scanState.text); render(); };
  v.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => { medDraft = {...scanState.items[+b.dataset.edit], source:'scan toa'}; go('meds'); });
  if ($('#sSave')) $('#sSave').onclick = async () => {
    if (!$('#sOk').checked) return toast('Cần xác nhận đã đối chiếu với toa gốc');
    const pick = $$('.sUse:checked').map(x => scanState.items[+x.dataset.i]);
    if (!pick.length) return toast('Chưa chọn dòng nào');
    if (pick.some(r => !r.name || !r.strength || !r.slots.length)) return toast('Có dòng thiếu tên, hàm lượng hoặc giờ uống — bấm “Sửa”');
    let red = 0;
    for (const r of pick) {
      const w = safetyCheck(r, S.st.meds.filter(m => medActive(m))); if (w.some(x => x.lvl === 'red')) red++;
      const med = {name:r.name, strength:r.strength, unit:r.unit || 'mg', dose:r.dose, form:r.form, slots:r.slots, meal:r.meal, days:r.days, id:uid(), timesPerDay:r.slots.length, source:scanState.qr ? 'mã QR + đọc toa' : 'scan toa', verifiedBy:$('#sBy').value, start:todayKey(), warnings:w.map(x => x.msg), ocrLine:r.raw};
      S.st.meds.push(med); await saveRecord('medication', med);
    }
    await saveState();
    if (scanState.img) URL.revokeObjectURL(scanState.img); scanState = freshScan();
    speak('Con đã lưu ' + pick.length + ' thuốc và tạo lịch nhắc.' + (red ? ' Có ' + red + ' thuốc có cảnh báo đỏ, ' + term() + ' hỏi bác sĩ giúp con.' : ''));
    go('meds');
  };
}

/* --- Chỉ số sinh tồn --- */
function vVitals(v){
  if (!can('vitals')) return go('home');
  const by = k => S.st.vitals.filter(x => x.kind === k);
  const LV = {ok:'Bình thường', warn:'Lưu ý', red:'Báo động'};
  const md = myDevice(), pr = md ? PROTO[md.proto] : null;
  const bleLbl = k => k === 'bp' && md && (md.proto === 'none' || md.proto === 'vendor') ? '📶 Thử Bluetooth' : '📶 Đo bằng Bluetooth';
  v.innerHTML = `<h1>❤️ Chỉ số sinh tồn</h1>
  <div class="card devcard"><div class="row"><span>📟 Máy đo: ${md ? `<b>${esc(devLabel(md))}</b> <span class="badge b-${pr.badge}">${esc(pr.label)}</span>` : (S.st.device && S.st.device.adv ? `<b>${esc(S.st.device.adv)}</b> <span class="small quiet">(máy Bluetooth chưa có trong danh mục)</span>` : '<span class="quiet">chưa chọn — app tự nhận khi đo Bluetooth</span>')}</span><button type="button" class="ghost sm" id="vDev" style="flex:0 0 auto">Chọn / đổi máy</button></div>
   ${md && md.proto === 'none' ? `<p class="small">Máy này không có Bluetooth: ${esc(term())} nhập tay bên dưới, hoặc bấm 🎤 và nói “huyết áp 130 trên 80 mạch 72”.</p>` : ''}${md && md.proto === 'vendor' ? `<p class="small">${esc(md.why || 'Máy dùng giao thức riêng của hãng.')} Tạm thời nhập tay.</p>` : ''}</div>
  <div class="grid g2">${['bp','glu','spo2','temp'].map(k => { const L = by(k).slice(-1)[0]; const vals = by(k).map(x => k === 'bp' ? x.sys : x.value);
    return `<div class="card ${L ? 'lvl-' + L.level : ''}"><h3>${VKIND[k]}</h3><p style="font-size:1.4rem;font-weight:700;margin:.2em 0">${L ? esc(vText(L)) : '—'}</p>${L ? `<p class="small">${esc(assess(L).msg)}</p>` : ''}${L && k === 'bp' ? `<p class="small quiet">Phân độ tham khảo (ngưỡng phòng khám): ${esc(bpGrade(L.sys, L.dia).label)} · ${fmtTime(L.ts)}</p>` : ''}${sparkline(vals.slice(-20))}
     <div class="row"><button class="sm" type="button" data-ble="${k}">${bleLbl(k)}</button>${S.cfg.demoMode ? `<button class="ghost sm" type="button" data-sim="${k}">Mô phỏng</button><button class="ghost sm" type="button" data-simab="${k}">Mô phỏng bất thường</button>` : ''}</div></div>`; }).join('')}</div>
  <div class="card"><h2>Nhập tay</h2><div class="grid g3">
   <div><label>Huyết áp: tâm thu / tâm trương / mạch</label><div class="row"><input id="iS" placeholder="130" inputmode="numeric" aria-label="Tâm thu"><input id="iD" placeholder="80" inputmode="numeric" aria-label="Tâm trương"><input id="iP" placeholder="72" inputmode="numeric" aria-label="Mạch"></div></div>
   <div><label>Đường huyết</label><div class="row"><input id="iG" placeholder="7.2" inputmode="decimal" aria-label="Đường huyết"><select id="iGU" style="max-width:130px" aria-label="Đơn vị"><option>mmol/L</option><option>mg/dL</option></select></div></div>
   <div><label>SpO2 (%) / Nhiệt độ (°C)</label><div class="row"><input id="iO" placeholder="97" inputmode="numeric" aria-label="SpO2"><input id="iT" placeholder="36.8" inputmode="decimal" aria-label="Nhiệt độ"></div></div>
  </div><button id="iSave" type="button" style="margin-top:10px">Lưu</button></div>
  ${(() => { const a = riskNow(); if (a) riskSnapshot(a); return riskCard(a); })()}
  ${S.st.vitals.length ? `<div class="card"><h2>Lịch sử</h2><div class="tablewrap"><table><tr><th>Thời gian</th><th>Chỉ số</th><th>Mức</th><th>Nguồn</th></tr>${S.st.vitals.slice(-60).reverse().map(x => `<tr><td>${fmtTime(x.ts)}</td><td>${VKIND[x.kind]} ${esc(vText(x))}</td><td><span class="badge b-${x.level}">${LV[x.level]}</span></td><td class="small">${esc(x.source || '')}</td></tr>`).join('')}</table></div></div>` : ''}`;
  $('#vDev').onclick = () => go('devices');
  if ($('#vRisk')) $('#vRisk').onclick = () => go('risk');
  v.querySelectorAll('[data-ble]').forEach(b => b.onclick = () => bleRead(b.dataset.ble));
  v.querySelectorAll('[data-sim]').forEach(b => b.onclick = () => addVital({...simVital(b.dataset.sim, false), source:'mô phỏng'}));
  v.querySelectorAll('[data-simab]').forEach(b => b.onclick = () => addVital({...simVital(b.dataset.simab, true), source:'mô phỏng'}));
  $('#iSave').onclick = async () => {
    const s1 = +$('#iS').value, d1 = +$('#iD').value, p1 = +$('#iP').value, g = num($('#iG').value), o = +$('#iO').value, t = num($('#iT').value);
    const list = [];
    if (s1 || d1) list.push({kind:'bp', sys:s1, dia:d1, pulse:p1 || null, source:'nhập tay'});
    if (g) list.push({kind:'glu', value:g, unit:$('#iGU').value, source:'nhập tay'});
    if (o) list.push({kind:'spo2', value:o, source:'nhập tay'});
    if (t) list.push({kind:'temp', value:t, source:'nhập tay'});
    if (!list.length) return toast('Chưa nhập chỉ số nào');
    const bad = list.find(x => !validVital(x)); if (bad) return toast(VKIND[bad.kind] + ' ngoài khoảng hợp lý — kiểm tra lại');
    for (const x of list) await addVital(x);
  };
}

/* --- Máy đo của tôi: danh mục từ ListTB BLE no BLE.xlsx --- */
function vDevices(v){
  if (!can('vitals')) return go('home');
  const md = myDevice(), cur = S.st.device;
  const groups = [['bls', 'bls?'], ['viatom'], ['vendor'], ['none']];
  const titles = ['Đọc tự động qua Bluetooth', 'Oxy kế Bluetooth (thử nghiệm)', 'Có kết nối nhưng giao thức riêng của hãng', 'Không có Bluetooth'];
  const row = d => `<tr><td><b>${esc(d.brand)}</b><br>${esc(d.model)}${d.note ? `<br><span class="small quiet">${esc(d.note)}</span>` : ''}</td><td class="small">${esc(d.site)}<br>${d.kind === 'bp' ? 'Huyết áp + mạch' : d.kind === 'spo2' ? 'SpO2 + mạch' : 'Holter 24h'}${d.grp === 'clinic' ? '<br><span class="quiet">Bệnh viện / phòng khám</span>' : ''}</td><td><span class="badge b-${PROTO[d.proto].badge}">${esc(PROTO[d.proto].label)}</span><br><span class="small quiet">${esc(d.ble)}</span></td><td>${md && md.id === d.id ? '<span class="badge b-ok">Đang dùng</span>' : `<button type="button" class="sm ghost" data-pick="${d.id}">Chọn</button>`}</td></tr>`;
  v.innerHTML = `<h1>📟 Máy đo của tôi</h1>
  <div class="card ${md ? 'lvl-ok' : ''}">${md ? `<p>Đang dùng: <b>${esc(devLabel(md))}</b> <span class="badge b-${PROTO[md.proto].badge}">${esc(PROTO[md.proto].label)}</span></p>${md.pair ? `<p class="small"><b>Ghép nối:</b> ${esc(md.pair)}</p>` : ''}${md.why ? `<p class="small">${esc(md.why)}</p>` : ''}${cur && (cur.adv || cur.model) ? `<p class="small quiet">Đã kết nối: ${esc([cur.adv, cur.mfr, cur.model].filter(Boolean).join(' · '))} · ${fmtTime(cur.at)}</p>` : ''}` : `<p>Chưa chọn máy. ${cur && cur.adv ? `Lần trước đã kết nối <b>${esc(cur.adv)}</b> (chưa có trong danh mục).` : 'Chọn đúng máy trong bảng để app hướng dẫn ghép nối và cách đo phù hợp; nếu không chọn, app vẫn tự nhận khi đo Bluetooth.'}</p>`}
   <div class="row" style="margin-top:8px"><button type="button" id="dBack">← Về Chỉ số</button>${md ? '<button type="button" class="ghost" id="dClear">Bỏ chọn</button>' : ''}</div></div>
  <div class="card small"><b>Lưu ý khi đo Bluetooth:</b> dùng điện thoại Android + Chrome (iPhone: trình duyệt Bluefy); bật Bluetooth và Vị trí; để điện thoại cách máy dưới 1 m. Ngồi nghỉ 5 phút, quấn băng ngang tim, không nói chuyện khi đo. Máy gửi cả các lần đo còn trong bộ nhớ — app tự bỏ trùng.</div>
  ${groups.map((g, i) => { const list = DEVICES.filter(d => g.includes(d.proto)); return list.length ? `<div class="card"><h2>${titles[i]} (${list.length})</h2><div class="tablewrap"><table><tr><th>Máy</th><th>Loại</th><th>Kết nối</th><th></th></tr>${list.map(row).join('')}</table></div></div>` : ''; }).join('')}
  <div class="card"><h2>🔧 Kiểm tra kỹ thuật</h2><p class="small">Dành cho kỹ thuật viên khi thử máy mới hoặc máy “cần kiểm thử”: kết nối, liệt kê dịch vụ Bluetooth, ghi dữ liệu thô 60 giây trong lúc đo, rồi tải tệp JSON gửi đơn vị. Không lưu vào hồ sơ sức khỏe.</p><button type="button" class="ghost" id="dProbe">Bắt đầu kiểm tra</button></div>
  <p class="small quiet">Nguồn danh mục: “Máy đo huyết áp phổ biến tại Việt Nam — phân loại giao thức BLE & kết nối” (27 model). Trạng thái “cần kiểm thử” nghĩa là chưa xác nhận trên máy thật trong dự án.</p>`;
  $('#dBack').onclick = () => go('vitals');
  if ($('#dClear')) $('#dClear').onclick = async () => { S.st.device = null; await saveState(); render(); };
  $('#dProbe').onclick = () => bleProbe(60);
  v.querySelectorAll('[data-pick]').forEach(b => b.onclick = async () => { const d = devById(b.dataset.pick); S.st.device = {id:d.id, adv:'', mfr:'', model:'', auto:false, at:new Date().toISOString()}; await saveState(); toast('Đã chọn ' + devLabel(d)); if (d.pair && d.proto !== 'none' && d.proto !== 'vendor') speak('Đã chọn máy ' + d.brand + '. ' + d.pair); render(); window.scrollTo(0, 0); });
}

/* --- Tiên lượng huyết áp & chỉ báo đột quỵ (engine: risk.js — BMRisk) --- */
const TIER = {
  red:{icon:'🚨', badge:'red', lvl:'red', label:'Khẩn'},
  orange:{icon:'🩺', badge:'warn', lvl:'red', label:'Gặp bác sĩ sớm'},
  yellow:{icon:'👀', badge:'warn', lvl:'warn', label:'Theo dõi chặt'},
  green:{icon:'✅', badge:'ok', lvl:'ok', label:'Ổn định'},
  grey:{icon:'📋', badge:'grey', lvl:'', label:'Chưa đủ dữ liệu'}
};
const riskReady = () => typeof BMRisk !== 'undefined';
function riskCtxFrom(st, user){
  const by = +(user && user.birthYear) || 0;
  return {now:Date.now(), term:(user && user.term) || 'bác', age:by ? new Date().getFullYear() - by : null, gender:user && user.gender, profile:(st && st.risk) || {}, vitals:(st && st.vitals) || []};
}
function riskNow(){ if (!riskReady() || !S.st) return null; try { return BMRisk.assess(riskCtxFrom(S.st, S.me)); } catch (e) { console.error(e); return null; } }
/* Lưu 1 bản tóm tắt mỗi ngày vào trạng thái (mã hóa) → đánh giá “quan sát im lặng” sau này: so dự báo với diễn tiến thật */
async function riskSnapshot(a){
  if (!a || !S.st) return;
  const k = todayKey(); S.st.riskLog = S.st.riskLog || [];
  const last = S.st.riskLog[S.st.riskLog.length - 1];
  const snap = {day:k, v:a.version, tier:a.tier, hb:a.hbpm.valid ? [a.hbpm.meanS, a.hbpm.meanD] : null, lvl:a.forecast.ok ? [a.forecast.levelS, a.forecast.levelD] : null,
    p:a.forecast.ok ? a.forecast.rows.map(r => r.p) : null, fr12:a.framingham.applicable ? a.framingham.r12 : null, irr30:a.stroke.irr30, n:a.quality.n};
  if (last && last.day === k) { if (JSON.stringify(last) === JSON.stringify(snap)) return; S.st.riskLog[S.st.riskLog.length - 1] = snap; }
  else S.st.riskLog.push(snap);
  trim(S.st.riskLog, 400); await saveState();
}
const pct = p => p === null || p === undefined ? '—' : (p < 0.01 ? '<1%' : p > 0.99 ? '>99%' : Math.round(p * 100) + '%');
const nextText = d => d === 0 ? 'ngay bây giờ' : d <= 7 ? 'trong 1 tuần' : d <= 14 ? 'trong 1–2 tuần' : d <= 30 ? 'sau khoảng 1 tháng' : 'sau khoảng 3 tháng';
function riskCard(a){
  if (!a) return `<div class="card"><b>📈 Tiên lượng huyết áp:</b> <span class="badge b-grey">Chưa tải được</span></div>`;
  const t = TIER[a.tier];
  return `<div class="card ${t.lvl ? 'lvl-' + t.lvl : ''}"><div class="row"><span style="flex:1 1 60%"><b>📈 Tiên lượng huyết áp</b> <span class="badge b-${t.badge}">${t.icon} ${t.label}</span></span><button type="button" class="sm" id="vRisk" style="flex:0 0 auto">Xem chi tiết</button></div>
   <p style="margin:.4em 0 0"><b>${esc(a.title)}</b></p>${a.forecast.ok ? `<p class="small">Khả năng huyết áp trung bình tại nhà vượt 135/85: ${a.forecast.rows.map(r => `${r.label} <b>${pct(r.p)}</b>`).join(' · ')}</p>` : `<p class="small">${esc(a.action)}</p>`}</div>`;
}
function riskChart(a){
  const ds = a.days.filter(x => x.t > Date.now() - 90 * 86400e3);
  if (!ds.length) return '';
  const now = Date.now(), t0 = Math.min(ds[0].t, now - 30 * 86400e3), t1 = now + 180 * 86400e3, W = 420, H = 240, L = 34, R = 14, T = 14, B = 30;
  const fr = a.forecast.ok ? a.forecast.rows : [];
  const ys = ds.map(x => x.s).concat(fr.flatMap(r => [r.sys.lo80, r.sys.hi80]), [135, 110]);
  const y0 = Math.floor(Math.min(...ys) / 10) * 10 - 5, y1 = Math.ceil(Math.max(...ys) / 10) * 10 + 5;
  const X = t => (L + (t - t0) / (t1 - t0) * (W - L - R)).toFixed(1), Y = v => (T + (y1 - v) / (y1 - y0) * (H - T - B)).toFixed(1);
  const grid = []; for (let v = Math.ceil(y0 / 10) * 10; v <= y1; v += 10) grid.push(`<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="currentColor" stroke-opacity=".08"/><text x="${L - 4}" y="${+Y(v) + 4}" text-anchor="end" font-size="13" fill="currentColor" fill-opacity=".6">${v}</text>`);
  const months = [-60, 0, 60, 180].map(d => now + d * 86400e3).filter(t => t >= t0).map(t => `<text x="${X(t)}" y="${H - 10}" text-anchor="middle" font-size="13" fill="currentColor" fill-opacity=".6">${t === now ? 'Hôm nay' : ((t - now) / 86400e3 > 0 ? '+' : '') + Math.round((t - now) / 86400e3 / 30) + ' th'}</text>`);
  let fan = '';
  if (fr.length) {
    const pts = [{t:now, m:a.forecast.levelS, lo:a.forecast.levelS, hi:a.forecast.levelS}].concat(fr.map(r => ({t:now + r.days * 86400e3, m:r.sys.mean, lo:r.sys.lo80, hi:r.sys.hi80})));
    fan = `<polygon points="${pts.map(p => X(p.t) + ',' + Y(p.hi)).join(' ')} ${pts.slice().reverse().map(p => X(p.t) + ',' + Y(p.lo)).join(' ')}" fill="var(--pri)" fill-opacity=".14"/>
      <polyline points="${pts.map(p => X(p.t) + ',' + Y(p.m)).join(' ')}" fill="none" stroke="var(--pri)" stroke-width="2" stroke-dasharray="5 4"/>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Biểu đồ huyết áp tâm thu theo ngày và dự phóng 6 tháng" style="width:100%;height:auto;display:block">
    ${grid.join('')}<line x1="${L}" x2="${W - R}" y1="${Y(135)}" y2="${Y(135)}" stroke="#c0392b" stroke-width="1.5" stroke-dasharray="3 3"/><text x="${W - R}" y="${+Y(135) - 4}" text-anchor="end" font-size="13" fill="#c0392b">135</text>
    <line x1="${X(now)}" x2="${X(now)}" y1="${T}" y2="${H - B}" stroke="currentColor" stroke-opacity=".3"/>
    ${fan}${ds.map(x => `<circle cx="${X(x.t)}" cy="${Y(x.s)}" r="3" fill="${x.s >= 135 ? '#c0392b' : 'var(--pri)'}"/>`).join('')}${months.join('')}</svg>
    <p class="small quiet">Chấm: trung bình tâm thu mỗi ngày · Nét đứt và vùng tô: dự phóng và khoảng 80% cho trung bình tuần.</p>`;
}
function vRisk(v){
  if (!can('vitals')) return go('home');
  const a = riskNow();
  if (!a) { v.innerHTML = `<h1>📈 Tiên lượng huyết áp</h1><div class="card lvl-warn">Không tải được bộ tính tiên lượng (risk.js). Tải lại trang.</div>`; return; }
  riskSnapshot(a);
  const t = TIER[a.tier], pf = S.st.risk || {}, hb = a.hbpm, fc = a.forecast, fr = a.framingham, sk = a.stroke;
  const drugs = BMRisk.bpDrugsIn(S.st.meds);
  const missingProfile = !pf.updatedAt;
  const yn = (id, label, val) => `<div><label>${label}</label><div class="row tight" role="radiogroup" aria-label="${label}">${[['yes', 'Có'], ['no', 'Không'], ['unknown', 'Không rõ']].map(([k, l]) => `<label class="chip"><input type="radio" name="${id}" value="${k}" ${val === k ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>`;
  const diagLbl = a.diagnosed ? 'Khả năng chưa đạt kiểm soát (≥135/85)' : 'Khả năng vượt ngưỡng 135/85';
  v.innerHTML = `<h1>📈 Tiên lượng huyết áp</h1>
  <div class="card ${t.lvl ? 'lvl-' + t.lvl : ''}"><p style="margin:0"><span class="badge b-${t.badge}">${t.icon} ${t.label}</span></p>
   <h2 style="margin:.4em 0">${esc(a.title)}</h2><p style="font-size:1.15rem">${esc(a.action)}</p>
   ${a.why.length ? `<ul class="small">${a.why.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
   <p class="small"><b>Đánh giá lại:</b> ${nextText(a.nextDays)}.</p>
   <div class="row"><button type="button" id="rkSpeak">🔊 Đọc cho ${esc(term())} nghe</button>${a.tier === 'red' ? `<a class="btn" href="tel:115" style="text-decoration:none">📞 Gọi 115</a>` : ''}</div></div>

  <div class="card"><h2>1. Đợt đo 7 ngày tại nhà</h2>
   <p class="small">Chuẩn ESH/ESC: mỗi sáng (trước uống thuốc, trước ăn) và mỗi tối (trước ngủ) đo 2 lượt cách nhau 1–2 phút, liên tục 7 ngày (tối thiểu 3 ngày). Kết luận khi có ít nhất 12 lượt.</p>
   <div class="stats"><div class="stat"><div class="n">${hb.n}/12</div><div class="l">Lượt đo 7 ngày</div></div><div class="stat"><div class="n">${hb.days}/3+</div><div class="l">Số ngày</div></div><div class="stat"><div class="n">${hb.sang}/${hb.toi}</div><div class="l">Sáng / tối</div></div><div class="stat"><div class="n">${hb.meanS ? Math.round(hb.meanS) + '/' + Math.round(hb.meanD) : '—'}</div><div class="l">Trung bình (mmHg)</div></div></div>
   <p>${hb.valid ? `<span class="badge b-ok">Đạt chuẩn</span> ${hb.above ? `<span class="badge b-warn">≥135/85</span> trung bình vượt ngưỡng tại nhà` : `<span class="badge b-ok">&lt;135/85</span> trong ngưỡng`}` : `<span class="badge b-grey">Chưa đủ</span> ${esc(hb.need.join(', '))}`}${hb.meanP ? ` · mạch trung bình ${hb.meanP}` : ''}</p></div>

  <div class="card"><h2>2. Dự phóng 1 – 2 – 3 – 6 tháng</h2>
   ${fc.ok ? `${riskChart(a)}
   <div class="tablewrap"><table><tr><th>Mốc</th><th>Tâm thu dự phóng (khoảng 80%)</th><th>Tâm trương</th><th>${diagLbl}</th></tr>
   ${fc.rows.map(r => `<tr><td><b>${r.label}</b></td><td>${Math.round(r.sys.mean)} (${Math.round(r.sys.lo80)}–${Math.round(r.sys.hi80)})</td><td>${Math.round(r.dia.mean)} (${Math.round(r.dia.lo80)}–${Math.round(r.dia.hi80)})</td><td><span class="badge b-${r.band === 'cao' ? 'red' : r.band === 'trung bình' ? 'warn' : 'ok'}">${pct(r.p)} · ${r.band}</span></td></tr>`).join('')}</table></div>
   <p class="small">Mức hiện tại: <b>${fc.levelS}/${fc.levelD}</b> (trung bình ${fc.levelDays} ngày gần nhất). Xu hướng tâm thu: ${fc.trendS.ok ? `<b>${fc.trendS.slope30 > 0 ? '+' : ''}${fc.trendS.slope30} mmHg/tháng</b> (từ ${fc.trendS.nDays} ngày đo)` : `chưa đủ dữ liệu (cần ≥7 ngày đo trải trên ≥14 ngày)`}. Dao động ngày–ngày: ${fc.sigmaDayS} mmHg.</p>
   <p class="small quiet">Đây là ước lượng thống kê từ chính số đo của ${esc(term())}, không phải chẩn đoán. Xu hướng được thu nhỏ khi ít dữ liệu và tắt dần theo thời gian; khoảng dự phóng rộng dần ở mốc xa. Thay đổi thuốc, mùa lạnh, bệnh cấp đều làm dự phóng sai lệch.</p>` : `<p>${esc(fc.reason)}.</p>`}</div>

  <div class="card"><h2>3. Nguy cơ tăng huyết áp mới (Framingham)</h2>
   ${fr.applicable ? `<div class="stats"><div class="stat"><div class="n">${fr.r6}%</div><div class="l">6 tháng*</div></div><div class="stat"><div class="n">${fr.r12}%</div><div class="l">12 tháng</div></div><div class="stat"><div class="n">${fr.r48}%</div><div class="l">4 năm (${fr.cat4y})</div></div></div>
   <p class="small">Tính từ: ${fr.inputs.age} tuổi · ${fr.inputs.female ? 'nữ' : 'nam'} · HA ${Math.round(fr.inputs.sbp)}/${Math.round(fr.inputs.dbp)} (${esc(fr.inputs.bpSrc)}) · BMI ${fr.inputs.bmi} · ${fr.inputs.smoker ? 'hút thuốc' : 'không hút thuốc'} · ${fr.inputs.parents} cha/mẹ bị THA.</p>
   <ul class="small quiet">${fr.flags.concat([fr.note]).map(x => `<li>${esc(x)}</li>`).join('')}</ul><p class="small quiet">* ngoại suy. Nhóm nguy cơ 4 năm theo bài gốc: thấp &lt;5%, trung bình 5–10%, cao &gt;10%.</p>` : `<p>${esc(fr.reason)}</p>`}</div>

  <div class="card ${sk.level === 'cao' ? 'lvl-warn' : ''}"><h2>4. Chỉ báo nguy cơ đột quỵ</h2>
   <div class="card lvl-red" style="margin:0 0 10px"><b>Dấu hiệu đột quỵ — gọi 115 ngay (BE-FAST):</b> mất thăng bằng, mờ hoặc mất thị lực, méo miệng, yếu/tê một bên tay chân, nói khó hoặc nói ngọng. Ghi lại giờ bắt đầu triệu chứng.</div>
   <p>Mức: <span class="badge b-${sk.level === 'cao' ? 'red' : sk.level === 'cần chú ý' ? 'warn' : 'ok'}">${esc(sk.level)}</span></p>
   ${sk.rel ? `<p class="small">Với huyết áp tâm thu trung bình <b>${Math.round(sk.rel.sbp)}</b> mmHg, nguy cơ tử vong do đột quỵ ước khoảng <b>×${sk.rel.rr}</b> so với người cùng tuổi có huyết áp 115 (theo nghiên cứu gộp 1 triệu người, PSC 2002).${sk.rel.reduce > 0 ? ` Nếu đưa tâm thu về khoảng 130 (giảm ${sk.rel.reduce} mmHg), nguy cơ đột quỵ ước giảm khoảng <b>${sk.rel.riskCut}%</b> (tổng hợp thử nghiệm điều trị, Ettehad 2016).` : ''}</p>` : ''}
   ${sk.factors.length ? `<ul>${sk.factors.map(f => `<li>${esc(f.txt)}</li>`).join('')}</ul>` : '<p class="small">Chưa ghi nhận yếu tố nổi bật từ thông tin hiện có.</p>'}
   ${a.hr ? `<p class="small quiet">Mạch lúc đo (30 ngày): trung bình ${a.hr.mean}/phút từ ${a.hr.n} lần (thông tin thăm dò; tài liệu ghi nhận mỗi +10 nhịp/phút lúc nghỉ liên quan RR 1,09 với tăng huyết áp mới).</p>` : ''}
   <p class="small quiet">${esc(sk.note)}</p></div>

  <details class="card" id="rkProf" ${missingProfile ? 'open' : ''}><summary><b>5. Thông tin nguy cơ của ${esc(term())}</b> ${missingProfile ? '<span class="badge b-warn">cần điền</span>' : `<span class="small quiet">cập nhật ${fmtTime(pf.updatedAt)}</span>`}</summary>
   ${drugs.length && pf.bpMeds !== 'yes' ? `<p class="small lvl-warn" style="padding:6px">Lịch thuốc có <b>${esc(drugs.join(', '))}</b> — có thể là thuốc hạ áp. Nếu đúng, chọn “Có” ở mục đang dùng thuốc hạ áp.</p>` : ''}
   <div class="grid g2">
    <div><label>Giới tính</label><div class="row tight">${[['nam', 'Nam'], ['nu', 'Nữ']].map(([k, l]) => `<label class="chip"><input type="radio" name="rSex" value="${k}" ${(pf.sex || S.me.gender) === k ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>
    <div><label>Chiều cao (cm) / Cân nặng (kg)</label><div class="row"><input id="rH" inputmode="numeric" value="${esc(pf.heightCm || '')}" placeholder="160" aria-label="Chiều cao"><input id="rW" inputmode="decimal" value="${esc(pf.weightKg || '')}" placeholder="58" aria-label="Cân nặng"></div></div>
    ${yn('rHtn', 'Bác sĩ đã chẩn đoán tăng huyết áp?', pf.htn)}${yn('rMeds', 'Đang dùng thuốc hạ áp?', pf.bpMeds)}
    ${yn('rSmk', 'Đang hút thuốc lá/thuốc lào?', pf.smoker)}
    <div><label>Cha mẹ bị tăng huyết áp?</label><div class="row tight">${[[0, 'Không'], [1, '1 người'], [2, 'Cả hai']].map(([k, l]) => `<label class="chip"><input type="radio" name="rPar" value="${k}" ${pf.parents !== undefined && pf.parents !== '' && +pf.parents === k ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>
    ${yn('rDm', 'Đái tháo đường?', pf.diabetes)}${yn('rStroke', 'Từng đột quỵ / thiếu máu não thoáng qua?', pf.stroke)}${yn('rAf', 'Bác sĩ chẩn đoán rung nhĩ?', pf.af)}
    <div><label>Huyết áp đo tại cơ sở y tế gần nhất (nếu có)</label><div class="row"><input id="rCS" inputmode="numeric" value="${esc(pf.clinicS || '')}" placeholder="138" aria-label="Tâm thu tại cơ sở y tế"><input id="rCD" inputmode="numeric" value="${esc(pf.clinicD || '')}" placeholder="86" aria-label="Tâm trương tại cơ sở y tế"><input id="rCT" type="date" value="${esc(pf.clinicDate || '')}" aria-label="Ngày đo"></div></div>
   </div><button type="button" id="rkSave" style="margin-top:10px">Lưu thông tin</button></details>

  <details class="card"><summary><b>Cách tính, nguồn bằng chứng và giới hạn</b></summary>
   <ul class="small">
    <li><b>Mục đích:</b> phân tầng theo dõi — ai cần đo lại đúng quy trình, ai cần bác sĩ xem sớm. Không chẩn đoán, không thay đổi thuốc. Xác nhận bệnh và điều trị thuộc quy trình lâm sàng của cơ sở y tế.</li>
    <li><b>Đợt đo 7 ngày:</b> ngưỡng trung bình tại nhà ≥135/85 mmHg (ESH 2021, ESC 2024, VSH/VNHA 2022). Quy tắc đủ dữ liệu: ≥12 lượt trên ≥3 ngày, ≥4 lượt sáng và ≥4 lượt tối. Số đo máy báo cử động/băng lỏng bị loại.</li>
    <li><b>Dự phóng 1–6 tháng:</b> độ dốc Theil–Sen trên trung bình ngày (90 ngày gần nhất), co về 0 theo số ngày đo (w = n/(n+30)), giới hạn ±5 mmHg/tháng, tắt dần với hằng số 60 ngày; phương sai gồm nhiễu ngày–ngày, sai số mức hiện tại, sai số độ dốc và trôi dài hạn (${BMRisk.PARAMS.driftS} mmHg/√tháng, tự ước lượng khi có ≥3 tháng dữ liệu). Khả năng = P(trung bình tuần tâm thu ≥135 hoặc tâm trương ≥85), lấy thành phần lớn hơn. <b>Các tham số là giả định vận hành, chưa hiệu chuẩn trên đoàn hệ thật.</b></li>
    <li><b>Framingham:</b> Parikh NI và cs., Ann Intern Med 2008 (Weibull; C = 0,788); kiểm định ngoài ở Whitehall II (Kivimäki 2009, C = 0,80). Áp dụng cho người chưa tăng huyết áp, 20–69 tuổi, không đái tháo đường. Có báo cáo ước tính thấp ở quần thể châu Á (KoGES).</li>
    <li><b>Đột quỵ:</b> PSC, Lancet 2002 (mỗi 20 mmHg tâm thu cao hơn ≈ gấp đôi tử vong đột quỵ ở 40–69 tuổi, chênh tương đối giảm dần ở tuổi cao); Ettehad, Lancet 2016 (mỗi 10 mmHg giảm → RR đột quỵ 0,73); rung nhĩ ≈ ×5 nguy cơ (Framingham, Wolf 1991). Không đưa xác suất đột quỵ ngắn hạn.</li>
    <li><b>Đo tại nhà có tác dụng khi gắn với quy trình chăm sóc:</b> TASMINH4 (Lancet 2018) và HOME BP (BMJ 2021): tự đo kèm điều chỉnh thuốc có nhân viên y tế giúp giảm tâm thu khoảng 3–5 mmHg sau 12 tháng.</li>
    <li><b>Kiểm định cần làm</b> (theo đề cương tài liệu Cơ sở KH): đoàn hệ tại Việt Nam, đích 365 ngày, phụ 90/180/730 ngày; báo cáo AUROC, Brier, hiệu chuẩn; TRIPOD+AI, PROBAST+AI. Ứng dụng lưu bản tóm tắt tiên lượng mỗi ngày (${(S.st.riskLog || []).length} bản) để đánh giá quan sát im lặng.</li>
    <li>Phiên bản bộ tính: ${esc(a.version)} · tính lúc ${fmtTime(a.at)} · ${a.quality.n} số đo (${a.quality.ble} Bluetooth, ${a.quality.manual} nhập tay${a.quality.sim ? ', ' + a.quality.sim + ' mô phỏng' : ''}${a.quality.excludedIssue ? ', loại ' + a.quality.excludedIssue + ' lỗi đo' : ''}).</li>
   </ul><button type="button" class="ghost sm" id="rkExp">⬇️ Tải báo cáo tiên lượng (JSON)</button></details>
  <button type="button" class="ghost" id="rkBack">← Về Chỉ số</button>`;
  $('#rkBack').onclick = () => go('vitals');
  $('#rkSpeak').onclick = () => speak(a.title + '. ' + a.action);
  $('#rkExp').onclick = () => downloadJSON(`tien-luong-huyet-ap-${todayKey()}.json`, {app:APP_VERSION, user:S.me.code, ...a, riskLog:S.st.riskLog || []});
  const rv = n => { const x = v.querySelector(`input[name=${n}]:checked`); return x ? x.value : ''; };
  $('#rkSave').onclick = async () => {
    const num = (id, lo, hi) => { const x = parseFloat(String($(id).value).replace(',', '.')); return x >= lo && x <= hi ? x : ''; };
    const r = {sex:rv('rSex'), heightCm:num('#rH', 120, 210), weightKg:num('#rW', 25, 200), htn:rv('rHtn'), bpMeds:rv('rMeds'), smoker:rv('rSmk'), parents:rv('rPar') === '' ? '' : +rv('rPar'),
      diabetes:rv('rDm'), stroke:rv('rStroke'), af:rv('rAf'), clinicS:num('#rCS', 70, 260), clinicD:num('#rCD', 40, 160), clinicDate:$('#rCT').value || '', updatedAt:new Date().toISOString()};
    if ((r.clinicS || r.clinicD) && !(r.clinicS && r.clinicD && r.clinicDate)) return toast('Huyết áp tại cơ sở y tế cần đủ tâm thu, tâm trương và ngày đo');
    if (r.clinicS && r.clinicD && r.clinicS <= r.clinicD) return toast('Tâm thu phải lớn hơn tâm trương');
    if (($('#rH').value && !r.heightCm) || ($('#rW').value && !r.weightKg)) return toast('Chiều cao (120–210 cm) hoặc cân nặng (25–200 kg) chưa hợp lý');
    S.st.risk = r; await saveState(); await saveRecord('profile', {riskProfile:r});
    toast('Đã lưu thông tin nguy cơ'); render(); window.scrollTo(0, 0);
  };
}
/* Thẻ tiên lượng trong màn hình quản trị (tính từ dữ liệu người dùng đã đồng ý chia sẻ) */
function riskAdminCard(st, u){
  if (!riskReady()) return '';
  let a; try { a = BMRisk.assess(riskCtxFrom(st, u)); } catch (e) { return ''; }
  const t = TIER[a.tier], log = st.riskLog || [];
  return `<div class="card ${t.lvl ? 'lvl-' + t.lvl : ''}"><h3>📈 Tiên lượng huyết áp <span class="badge b-${t.badge}">${t.icon} ${t.label}</span></h3><p><b>${esc(a.title)}</b></p>
   <ul class="small">${a.why.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
   <p class="small">Đợt 7 ngày: ${a.hbpm.valid ? `đạt chuẩn ${a.hbpm.meanS}/${a.hbpm.meanD}` : 'chưa đủ (' + esc(a.hbpm.need.join(', ')) + ')'} · ${a.diagnosed ? 'đã chẩn đoán/đang điều trị' : 'chưa ghi nhận chẩn đoán'}${a.forecast.ok ? ` · khả năng ≥135/85: ${a.forecast.rows.map(r => r.label + ' ' + pct(r.p)).join(', ')}` : ''}${a.framingham.applicable ? ` · Framingham 12 tháng ${a.framingham.r12}%, 4 năm ${a.framingham.r48}%` : ''} · đột quỵ: ${esc(a.stroke.level)}${a.stroke.irr30 ? ` (nhịp không đều ${a.stroke.irr30} lần/30 ngày)` : ''}.</p>
   <p class="small quiet">${esc(a.version)} · ${log.length} bản tóm tắt hằng ngày đã lưu · hồ sơ nguy cơ ${st.risk && st.risk.updatedAt ? 'cập nhật ' + fmtTime(st.risk.updatedAt) : 'chưa điền'}.</p></div>`;
}

/* --- Hỏi thăm --- */
function vCheckin(v){
  if (!can('checkin')) return go('home');
  const done = CK.i >= CHECKIN.length, last = S.st.checkins.slice(-1)[0];
  v.innerHTML = `<h1>🗣️ Hỏi thăm hằng ngày</h1>
  ${!CK.started ? `<div class="card"><p>${CHECKIN.length} câu, khoảng 1 phút.</p><div class="row">${asrAllowed() ? '<button id="ckVoice" type="button">🎤 Trả lời bằng giọng nói</button>' : ''}<button class="ghost" id="ckTap" type="button">Trả lời bằng nút bấm</button></div></div>` : ''}
  ${CK.started && !done ? `<div class="card"><p class="small quiet">Câu ${CK.i + 1}/${CHECKIN.length}</p><p style="font-size:1.35rem;font-weight:700">${esc(ckQ(CK.i))}</p>
    <div class="grid g2">${CHECKIN[CK.i].opts.map(o => `<button type="button" class="${o[2] === 'red' ? 'red' : o[2] === 'warn' ? 'warn' : ''}" data-a="${o[0]}" style="min-height:72px;font-size:1.2rem">${o[1]}</button>`).join('')}</div>
    <div class="row" style="margin-top:8px"><button class="ghost sm" id="ckRe" type="button">🔊 Đọc lại</button>${asrAllowed() ? '<button class="ghost sm" id="ckL" type="button">🎤 Trả lời bằng lời</button>' : ''}</div></div>` : ''}
  ${CK.started && done && last && last.answers ? `<div class="card lvl-${last.level}"><h2>Kết quả</h2><ul>${Object.entries(last.answers).map(([k, a]) => `<li>${esc(CHECKIN.find(c => c.id === k).short)}: <b>${esc(a.value)}</b></li>`).join('')}</ul><button class="ghost" id="ckAgain" type="button">Làm lại</button></div>` : ''}
  ${S.st.checkins.length ? `<div class="card"><h2>Các lần gần đây</h2><div class="tablewrap"><table>${S.st.checkins.slice(-10).reverse().map(c => `<tr><td>${fmtTime(c.ts)}</td><td><span class="badge b-${c.level}">${{ok:'Ổn', warn:'Lưu ý', red:'Báo động'}[c.level]}</span></td><td class="small">${c.answers ? Object.entries(c.answers).filter(([, a]) => a.level !== 'ok').map(([k, a]) => esc(CHECKIN.find(x => x.id === k).short) + ': ' + esc(a.value)).join(' · ') || 'Không có dấu hiệu bất thường' : esc(c.note || '')}</td></tr>`).join('')}</table></div></div>` : ''}`;
  if ($('#ckVoice')) $('#ckVoice').onclick = () => { Object.assign(CK, {i:0, ans:{}, auto:true, started:true}); ckAsk(); };
  if ($('#ckTap')) $('#ckTap').onclick = () => { Object.assign(CK, {i:0, ans:{}, auto:false, started:true}); ckAsk(); };
  v.querySelectorAll('[data-a]').forEach(b => b.onclick = () => ckAnswer(b.dataset.a, 'chạm'));
  if ($('#ckRe')) $('#ckRe').onclick = () => speak(ckQ(CK.i));
  if ($('#ckL')) $('#ckL').onclick = () => listen(ckVoice);
  if ($('#ckAgain')) $('#ckAgain').onclick = () => { Object.assign(CK, {i:0, ans:{}, started:false}); render(); };
}

/* --- Homecare --- */
function vHomecare(v){
  if (!can('homecare')) return go('home');
  const partners = S.cfg.partners.filter(p => p && p.name && Array.isArray(p.services));
  const d = HC.draft, la = S.st.lastAddress || {};
  if (HC.step === 'consent' && d) {
    v.innerHTML = `<h1>🧑‍⚕️ Điều dưỡng tại nhà</h1><div class="card lvl-warn"><h2>Xin ý kiến trước khi gửi</h2><p style="font-size:1.05rem">${esc(hcConsentText(d))}</p>
      <div class="row"><button class="ghost" id="hRead" type="button">🔊 Đọc to</button>${asrAllowed() ? '<button class="ghost" id="hVoice" type="button">🎤 Trả lời bằng lời</button>' : ''}</div>
      <div class="grid g2" style="margin-top:10px"><button id="hYes" type="button">Đồng ý</button><button class="red" id="hNo" type="button">Không đồng ý</button></div></div>`;
    const prompt = hcConsentText(d) + ' ' + cap(term()) + ' có đồng ý không ạ?';
    $('#hRead').onclick = () => speak(prompt);
    if ($('#hVoice')) $('#hVoice').onclick = () => listen(t => { const s = normalizeSpeech(t); if (/khong/.test(s)) { HC.step = 'form'; HC.draft = null; render(); speak('Dạ, con không gửi.'); } else if (/dong y|\bco\b|duoc/.test(s)) { d.method = 'giọng nói: “' + t + '”'; hcCreate(); } else toast('Chưa rõ — xin bấm nút'); });
    $('#hYes').onclick = () => { d.method = 'chạm'; hcCreate(); };
    $('#hNo').onclick = () => { HC.step = 'form'; HC.draft = null; render(); speak('Dạ, con không gửi.'); };
    speak(prompt);
    return;
  }
  v.innerHTML = `<h1>🧑‍⚕️ Điều dưỡng tại nhà</h1>
  ${partners.length ? `<div class="card"><h2>Đặt dịch vụ</h2>
   <div class="grid g2">
    <div><label for="hSvc">Dịch vụ</label><select id="hSvc">${Object.entries(HSVC).filter(([k]) => partners.some(p => p.services.includes(k))).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
    <div><label for="hP">Cơ sở</label><select id="hP"></select></div>
    <div><label for="hWhen">Thời gian mong muốn</label><input id="hWhen" type="datetime-local"></div>
    <div><label for="hNote">Lý do / ghi chú</label><input id="hNote"></div>
    <div><label for="hName">Họ tên người nhận dịch vụ</label><input id="hName" value="${esc(la.name || '')}" autocomplete="name"></div>
    <div><label for="hPhone">Số điện thoại</label><input id="hPhone" inputmode="tel" value="${esc(la.phone || '')}" autocomplete="tel"></div>
    <div class="span-all"><label for="hAddr">Địa chỉ</label><input id="hAddr" value="${esc(la.address || '')}" autocomplete="street-address"></div>
   </div>
   <label class="chk"><input type="checkbox" id="hMeds"> Gửi kèm danh sách thuốc đang dùng</label>
   <label class="chk"><input type="checkbox" id="hVit"> Gửi kèm chỉ số đo gần đây</label>
   <button id="hNext" type="button" class="wide" style="margin-top:8px">Tiếp tục</button></div>` : `<div class="card">Chưa có cơ sở cung cấp dịch vụ. Liên hệ ${esc(org())}.</div>`}
  ${S.st.homecare.length ? `<div class="card"><h2>Yêu cầu của ${esc(term())}</h2>${S.st.homecare.map(r => `<div class="card"><b>${esc(r.service)}</b> — ${esc(r.partner)}<br><span class="small">${esc(r.when.replace('T', ' '))} · Mã xác nhận: <b>${esc(r.code)}</b></span>
     ${r.status === -1 ? '<p><span class="badge b-grey">Đã hủy</span></p>' : `<ul class="timeline">${HSTEPS.map((s, i) => `<li class="${r.status >= i ? 'done' : ''}">${s}</li>`).join('')}</ul>
     ${r.status < 3 ? `<div class="row">${r.status < 1 ? `<button class="sm" type="button" data-share="${r.id}">📤 Gửi cho cơ sở</button>` : ''}${r.partnerPhone ? `<a class="btn ghost sm" href="tel:${esc(r.partnerPhone)}">📞 Gọi cơ sở</a>` : ''}${r.status >= 1 && r.status < 2 ? `<button class="ghost sm" type="button" data-st="${r.id}" data-v="2">Cơ sở đã hẹn lịch</button>` : ''}${r.status >= 1 ? `<button class="ghost sm" type="button" data-st="${r.id}" data-v="3">Đã hoàn thành</button>` : ''}<button class="ghost sm" type="button" data-cancel="${r.id}">Hủy</button></div>` : ''}`}</div>`).join('')}</div>` : ''}
  <div class="card small">Khi nhân viên đến, hỏi họ đọc đúng <b>mã xác nhận</b> trước khi mở cửa. ${esc(org())} không gọi điện đòi tiền hay mã OTP.</div>`;
  v.querySelectorAll('[data-share]').forEach(b => b.onclick = () => hcShare(S.st.homecare.find(x => x.id === b.dataset.share)));
  v.querySelectorAll('[data-st]').forEach(b => b.onclick = () => hcSetStatus(b.dataset.st, +b.dataset.v));
  v.querySelectorAll('[data-cancel]').forEach(b => b.onclick = async () => { if (await ask('<p>Hủy yêu cầu này? Nhớ báo cho cơ sở nếu đã hẹn.</p>', 'Hủy yêu cầu', 'Quay lại', true)) hcSetStatus(b.dataset.cancel, -1); });
  if (!partners.length) return;
  const fillP = () => { const k = $('#hSvc').value; $('#hP').innerHTML = partners.filter(p => p.services.includes(k)).map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join(''); };
  $('#hSvc').onchange = fillP; fillP();
  const t = new Date(Date.now() + 24 * 3600e3); t.setMinutes(0, 0, 0); if (t.getHours() < 7) t.setHours(8); if (t.getHours() > 17) t.setHours(8);
  $('#hWhen').value = `${dayKey(t)}T${pad(t.getHours())}:00`; $('#hWhen').min = `${todayKey()}T00:00`;
  $('#hNext').onclick = () => {
    const dr = {svc:$('#hSvc').value, partner:partners.find(p => p.id === $('#hP').value), when:$('#hWhen').value, note:$('#hNote').value.trim().slice(0, 300), name:$('#hName').value.trim().slice(0, 100), phone:$('#hPhone').value.replace(/\s/g, ''), address:$('#hAddr').value.trim().slice(0, 300), shareMeds:$('#hMeds').checked, shareVitals:$('#hVit').checked};
    if (!dr.partner || !dr.when || !dr.name || !dr.address) return toast('Cần đủ dịch vụ, cơ sở, thời gian, họ tên và địa chỉ');
    if (!/^[0-9+]{8,15}$/.test(dr.phone)) return toast('Số điện thoại không hợp lệ');
    HC.draft = dr; HC.step = 'consent'; render();
  };
}

/* --- Cài đặt người dùng --- */
function vSettings(v){
  const me = S.me, c = consentOf(), fam = S.st.family || {}, ui = window.BMTheme ? BMTheme.get() : {theme:'auto', scale:1};
  v.innerHTML = `<h1>⚙️ Cài đặt</h1>
  <div class="card"><h2>Hồ sơ</h2><div class="grid g2">
   <div><label for="pName">Họ và tên</label><input id="pName" value="${esc(me.name)}"></div>
   <div><label for="pYear">Năm sinh</label><input id="pYear" inputmode="numeric" maxlength="4" value="${esc(me.birthYear)}"></div>
   <div><label for="pTerm">Ứng dụng gọi là</label><select id="pTerm">${TERMS.map(x => `<option ${me.term === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
   <div><label for="pReg">Giọng đọc</label><select id="pReg">${Object.entries(REGIONS).map(([k, l]) => `<option value="${k}" ${me.region === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
   <div><label>Số điện thoại đăng nhập</label><input value="${esc(me.phone)}" disabled></div><div><label>Mã tài khoản</label><input value="${esc(me.code)}" disabled></div>
  </div><button id="pSave" type="button" style="margin-top:10px">Lưu hồ sơ</button></div>
  <div class="card"><h2>Hiển thị và âm thanh</h2><div class="grid g2">
   <div><label for="sFs">Cỡ chữ</label><select id="sFs">${[[1,'Vừa'], [1.15,'Lớn'], [1.3,'Rất lớn']].map(([k, l]) => `<option value="${k}" ${ui.scale === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
   <div><label for="sTh">Màu nền</label><select id="sTh">${[['auto','Theo máy'], ['light','Sáng'], ['dark','Tối']].map(([k, l]) => `<option value="${k}" ${ui.theme === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
   <div><label for="sTts">Đọc to</label><select id="sTts"><option value="1" ${S.st.tts !== false ? 'selected' : ''}>Bật</option><option value="0" ${S.st.tts === false ? 'selected' : ''}>Tắt</option></select></div>
   <label class="chk"><input type="checkbox" id="sWake" ${S.st.wake ? 'checked' : ''}> Giữ màn hình luôn sáng (máy tính bảng đặt cố định)</label>
   <label class="chk"><input type="checkbox" id="sGuard" ${S.st.guard ? 'checked' : ''}> Chế độ trực nhắc thuốc: giữ app hoạt động khi tắt màn hình (tốn pin hơn, nên cắm sạc)</label>
   <label class="chk"><input type="checkbox" id="sNoti" ${('Notification' in window) && Notification.permission === 'granted' ? 'checked disabled' : ''}> Cho phép thông báo nhắc thuốc</label>
  </div></div>
  <div class="card"><h2>Giờ sinh hoạt</h2><div class="grid g3">${Object.entries(SLOTS).map(([k, l]) => `<div><label>${l}</label><input type="time" class="sT" data-k="${k}" value="${slotTime(k)}"></div>`).join('')}</div></div>
  ${c.family ? `<div class="card"><h2>Người nhà</h2><div class="grid g2"><div><label for="fL">Tên gọi</label><input id="fL" value="${esc(fam.label)}"></div><div><label for="fP">Số điện thoại</label><input id="fP" inputmode="tel" value="${esc(fam.phone)}"></div></div></div>` : ''}
  ${famCardHtml()}
  <button id="sSave" type="button" class="wide">Lưu cài đặt</button>
  <div class="card"><h2>Các mục đồng ý</h2><p class="small quiet">${esc(c.version || '')}${c.ts ? ' · cập nhật ' + fmtTime(new Date(c.ts).toISOString()) : ''}</p>
   ${CONSENTS.map(x => `<div class="consent-row"><div><b>${esc(x.title)}</b> ${c[x.id] ? '<span class="badge b-ok">Đồng ý</span>' : '<span class="badge b-grey">Không</span>'}<br><button class="link small" type="button" data-show="${x.id}">Xem nội dung</button></div>
     <div>${x.req ? '<span class="small quiet">Bắt buộc. Muốn rút lại: xóa tài khoản.</span>' : c[x.id] ? `<button class="red sm" type="button" data-wd="${x.id}">Tắt</button>` : `<button class="sm" type="button" data-on="${x.id}">Đồng ý</button>`}</div></div>`).join('')}</div>
  <div class="card"><h2>Tài khoản</h2><div class="grid g2">
   <button class="ghost" id="aPin" type="button">🔑 Đổi mã PIN</button>
   <button class="ghost" id="aExport" type="button">📥 Tải toàn bộ dữ liệu của tôi</button>
   <button class="ghost" id="aOut" type="button">🚪 Đăng xuất khỏi máy này</button>
   <button class="red" id="aDel" type="button">🗑️ Xóa tài khoản và dữ liệu</button></div></div>`;
  $('#pSave').onclick = async () => {
    try { const r = await api('PUT', '/api/me/profile', {name:$('#pName').value, birthYear:+$('#pYear').value, term:$('#pTerm').value, region:$('#pReg').value}); S.me = {...S.me, ...r.user}; await cacheState(); toast('Đã lưu hồ sơ'); render(); }
    catch (e) { toast(e.message, 4000); }
  };
  if ($('#famMin')) { $('#famMin').onchange = async e => { S.st.famEscalate = +e.target.value; await saveState(); toast(+e.target.value ? 'Sẽ báo người nhà khi quá ' + e.target.value + ' phút' : 'Đã tắt báo người nhà'); loadFamBox(); }; loadFamBox(); }
  $('#sSave').onclick = async () => {
    S.st.times = Object.fromEntries($$('.sT').map(x => [x.dataset.k, x.value || DEFAULT_TIMES[x.dataset.k]]));
    if (window.BMTheme) BMTheme.set({scale:+$('#sFs').value, theme:$('#sTh').value}); S.st.tts = $('#sTts').value === '1'; S.st.wake = $('#sWake').checked; S.st.guard = $('#sGuard').checked; if (S.st.guard) guardStart(); else guardStop();
    if ($('#fP')) { const ph = $('#fP').value.replace(/\s/g, ''); if (ph && !/^[0-9+]{8,15}$/.test(ph)) return toast('Số điện thoại người nhà không hợp lệ'); S.st.family = {label:$('#fL').value.trim(), phone:ph}; }
    await saveState();
    if (S.st.wake) requestWake(); else releaseWake();
    if ($('#sNoti').checked && !$('#sNoti').disabled && 'Notification' in window) { try { await Notification.requestPermission(); } catch (e) {} }
    toast('Đã lưu'); speak('Đã lưu cài đặt.'); render();
  };
  v.querySelectorAll('[data-show]').forEach(b => b.onclick = () => { const x = CONSENTS.find(k => k.id === b.dataset.show); ovShow(`<h3>${esc(x.title)}</h3><p>${esc(cText(x))}</p><div class="grid g2"><button type="button" class="ghost" id="rd">🔊 Đọc to</button><button type="button" id="cl">Đóng</button></div>`); $('#rd').onclick = () => speakConsent(cText(x)); $('#cl').onclick = ovHide; });
  v.querySelectorAll('[data-wd]').forEach(b => b.onclick = async () => {
    const id = b.dataset.wd, x = CONSENTS.find(k => k.id === id);
    if (!(await ask(`<p>Tắt đồng ý “${esc(x.title)}”?</p>`, 'Tắt', 'Giữ nguyên', true))) return;
    try { await updateConsent({[id]:false}); if (id === 'family') { S.st.family = {label:'', phone:''}; await saveState(); } await saveRecord('consent-withdraw', {item:id, ts:new Date().toISOString()}); toast('Đã cập nhật'); render(); }
    catch (e) { toast(e.message, 4000); }
  });
  v.querySelectorAll('[data-on]').forEach(b => b.onclick = async () => {
    const id = b.dataset.on, x = CONSENTS.find(k => k.id === id);
    const extra = id === 'family' ? `<div class="grid g2"><div><label>Tên gọi người nhà</label><input data-f="label"></div><div><label>Số điện thoại</label><input data-f="phone" inputmode="tel"></div></div>` : '';
    const r = await ask(`<h3>${esc(x.title)}</h3><p>${esc(cText(x))}</p>${extra}`, 'Đồng ý', 'Không đồng ý');
    if (!r) return;
    if (id === 'family') { const ph = (r.phone || '').replace(/\s/g, ''); if (!/^[0-9+]{8,15}$/.test(ph)) return toast('Số điện thoại không hợp lệ'); S.st.family = {label:(r.label || '').trim(), phone:ph}; await saveState(); }
    try { await updateConsent({[id]:true}); toast('Đã cập nhật'); render(); } catch (e) { toast(e.message, 4000); }
  });
  $('#aPin').onclick = async () => {
    const r = await ask(`<h3>Đổi mã PIN</h3><label>Mã PIN hiện tại</label><input data-f="old" type="password" inputmode="numeric" maxlength="6" autocomplete="current-password"><label>Mã PIN mới (6 số)</label><input data-f="p1" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"><label>Nhập lại mã mới</label><input data-f="p2" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password">`, 'Đổi mã PIN', 'Hủy');
    if (!r) return;
    const err = pinProblem(r.p1, me.phone, me.birthYear) || (r.p1 !== r.p2 ? 'Hai lần nhập chưa khớp' : '');
    if (err) return toast(err, 4000);
    try { await api('POST', '/api/me/pin', {oldPin:r.old, newPin:r.p1}); toast('Đã đổi mã PIN. Các máy khác đã được đăng xuất.', 4500); } catch (e) { toast(e.message, 4500); }
  };
  $('#aExport').onclick = async () => {
    try { const d = await api('GET', '/api/me/export'); downloadJSON(`bmelder-du-lieu-${me.code}-${todayKey()}.json`, d); toast('Đã tải file dữ liệu'); } catch (e) { toast(e.message, 4000); }
  };
  $('#aOut').onclick = logout;
  $('#aDel').onclick = async () => {
    const r = await ask(`<h3>Xóa tài khoản ${esc(me.code)}</h3><p>Toàn bộ hồ sơ, lịch thuốc, chỉ số, câu trả lời sẽ bị <b>xóa vĩnh viễn</b> khỏi hệ thống và không khôi phục được. Nên bấm “Tải toàn bộ dữ liệu” trước.</p><label>Nhập mã PIN để xác nhận</label><input data-f="pin" type="password" inputmode="numeric" maxlength="6">`, 'Xóa vĩnh viễn', 'Hủy', true);
    if (!r) return;
    try { await api('DELETE', '/api/me', {pin:r.pin}); await DB.del(obKey()); await clearSession(); await DB.del('cache'); resetUser(); go('login'); toast('Đã xóa tài khoản và dữ liệu', 4500); }
    catch (e) { toast(e.message, 4500); }
  };
}

/* =========================================================
   12. QUẢN TRỊ — đăng nhập mật khẩu; Người dùng · Nhật ký truy cập · Cài đặt
   ========================================================= */
const ACTION_VI = {register:'Đăng ký', login:'Đăng nhập', logout:'Đăng xuất', open_app:'Mở ứng dụng', pin_change:'Đổi mã PIN', profile_update:'Sửa hồ sơ', consent_update:'Cập nhật đồng ý',
  export_self:'Tự tải dữ liệu', self_delete:'Tự xóa tài khoản', admin_login:'QT đăng nhập', admin_logout:'QT đăng xuất', admin_lock:'QT khóa tài khoản', admin_unlock:'QT mở khóa',
  admin_reset_pin:'QT cấp PIN tạm', admin_delete:'QT xóa tài khoản', admin_view_data:'QT xem dữ liệu', admin_settings:'QT sửa cài đặt', admin_password:'QT đổi mật khẩu', admin_export_logs:'QT xuất nhật ký', admin_create:'Tạo tài khoản QT'};
const appLink = () => location.origin + location.pathname + (S.apiSource === 'link' ? '?api=' + encodeURIComponent(S.apiBase) : '');
function adminTouch(){ clearTimeout(S.admin.idle); S.admin.idle = setTimeout(() => { if (S.admin.token) { toast('Phiên quản trị đã tự khóa sau 30 phút không thao tác', 5000); adminLogout(true); } }, 30 * 60000); }
async function adminLogout(silent){
  const tk = S.admin.token;
  if (tk && !silent) { try { await api('POST', '/api/auth/logout', {}, tk); } catch (e) {} }
  S.admin = {token:null, me:null, tab:'users', overview:null, users:null, q:'', status:'', logs:null, logF:{page:1}, view:null, draftCfg:null, idle:null};
  clearTimeout(S.admin.idle); try { sessionStorage.removeItem('bmelder-admin'); } catch (e) {}
  ovHide(); go('login');
}
const aApi = (m, p, b) => api(m, p, b, S.admin.token);
function vAdminLogin(v){
  v.innerHTML = `<h1>Quản trị hệ thống</h1><div class="card">
    <label for="aPhone">Số điện thoại quản trị</label><input id="aPhone" inputmode="tel" autocomplete="username">
    <label for="aPass">Mật khẩu</label><input id="aPass" type="password" autocomplete="current-password">
    <p class="small err" id="aMsg" role="alert"></p><button id="aGo" type="button" class="wide">Đăng nhập quản trị</button></div>
    <button class="link" id="aBack" type="button">← Về màn hình người dùng</button>`;
  $('#aBack').onclick = () => go('login');
  $('#aPass').onkeydown = e => { if (e.key === 'Enter') $('#aGo').click(); };
  $('#aGo').onclick = async () => {
    $('#aGo').disabled = true; $('#aMsg').textContent = 'Đang kiểm tra…';
    try {
      const r = await api('POST', '/api/auth/admin-login', {phone:normPhone($('#aPhone').value), password:$('#aPass').value}, null);
      S.admin.token = r.token; S.admin.me = r.user; applySettings(r.settings);
      try { sessionStorage.setItem('bmelder-admin', r.token); } catch (e) {}
      S.admin.tab = 'users'; go('admin');
    } catch (e) { $('#aMsg').textContent = e.message; $('#aGo').disabled = false; }
  };
}
function vAdmin(v){
  const A = S.admin, ov = A.overview;
  v.innerHTML = `<h1>Quản trị · ${esc(S.cfg.orgName || S.cfg.appName)}</h1>
   <div class="stats">${ov ? [['Người dùng', ov.users.total], ['Hoạt động hôm nay', ov.today.active], ['Đăng nhập hôm nay', ov.today.logins], ['Bị khóa', ov.users.locked, ov.users.locked ? 'warn' : ''], ['Lỗi đăng nhập hôm nay', ov.today.failed, ov.today.failed ? 'warn' : ''], ['Đồng ý chia sẻ', ov.users.sharing]].map(([l, n, c]) => `<div class="stat ${c || ''}"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('') : '<p class="quiet">Đang tải…</p>'}</div>
   <div class="tabs" role="tablist">${[['users','👥 Người dùng'], ['logs','📜 Nhật ký truy cập'], ['settings','⚙️ Cài đặt']].map(([k, l]) => `<button type="button" role="tab" aria-selected="${A.tab === k}" data-t="${k}" class="${A.tab === k ? 'cur' : ''}">${l}</button>`).join('')}</div>
   <div id="adm"></div>`;
  v.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { A.tab = b.dataset.t; A.view = null; render(); });
  if (!ov) aApi('GET', '/api/admin/overview').then(o => { A.overview = o; render(); }).catch(e => toast(e.message));
  const el = $('#adm');
  ({users:aUsers, logs:aLogs, settings:aSettings})[A.tab](el);
}

/* --- Tab Người dùng --- */
function linkCard(){
  return `<div class="card"><div class="row"><div><h2>Link cho người dùng</h2><p>Gửi link hoặc cho quét mã QR. Người dùng tự đăng ký${S.cfg.registrationOpen ? '' : ' <b>(đang tạm ngừng — bật lại trong Cài đặt)</b>'}.</p><p><code id="appLink">${esc(appLink())}</code></p>
   <div class="row tight"><button id="cpLink" type="button" class="sm">📋 Sao chép link</button><button id="qrLink" type="button" class="sm ghost">🔳 Hiện mã QR</button><button id="prLink" type="button" class="sm ghost">🖨️ In hướng dẫn</button></div></div></div></div>`;
}
function qrSvg(text, cell = 6){ const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({cellSize:cell, margin:4, scalable:true}); }
function bindLinkCard(){
  $('#cpLink').onclick = async () => { try { await navigator.clipboard.writeText(appLink()); toast('Đã sao chép link'); } catch (e) { toast('Không sao chép được — chọn và sao chép link bằng tay'); } };
  $('#qrLink').onclick = () => { ovShow(`<div class="big">Quét để mở ${esc(S.cfg.appName)}</div><div class="qr">${qrSvg(appLink())}</div><p class="small" style="text-align:center"><code>${esc(appLink())}</code></p><button id="clQ" type="button" class="wide">Đóng</button>`); $('#clQ').onclick = ovHide; };
  $('#prLink').onclick = () => {
    ovShow(`<div class="printable"><h2>${esc(S.cfg.orgName || S.cfg.appName)} — Hướng dẫn dùng ${esc(S.cfg.appName)}</h2><div class="qr">${qrSvg(appLink())}</div>
      <ol class="steps"><li>Mở <b>Camera</b> điện thoại, hướng vào mã QR, bấm đường dẫn hiện ra (Android nên mở bằng Chrome).</li><li>Bấm <b>Đăng ký tài khoản mới</b>: nhập họ tên, năm sinh, số điện thoại, tạo mã PIN 6 số.</li><li>Nghe và chọn các mục đồng ý → <b>Hoàn tất</b>.</li><li>Trong Chrome: bấm ⋮ → <b>Thêm vào màn hình chính</b> để mở nhanh lần sau.</li></ol>
      <p>Link: ${esc(appLink())}${S.cfg.supportPhone ? '<br>Hỗ trợ: ' + esc(S.cfg.supportPhone) : ''}</p></div><div class="grid g2 noprint"><button id="doPr" type="button">🖨️ In</button><button id="clP" type="button" class="ghost">Đóng</button></div>`);
    $('#doPr').onclick = () => window.print(); $('#clP').onclick = ovHide;
  };
}
const statusBadge = u => u.status === 'locked' ? `<span class="badge b-red">Đã khóa</span>${u.lockReason ? '<br><span class="small">' + esc(u.lockReason) + '</span>' : ''}` : u.lockUntil ? '<span class="badge b-warn">Khóa tạm 15 phút</span>' : '<span class="badge b-ok">Hoạt động</span>';
async function aUsers(el){
  const A = S.admin;
  if (A.view) return aUserData(el);
  el.innerHTML = linkCard() + `<div class="card"><div class="grid g3"><div><label for="uQ">Tìm theo tên, mã, số điện thoại</label><input id="uQ" value="${esc(A.q)}" placeholder="Ví dụ: Lan, BN000012, 0905…"></div>
    <div><label for="uS">Trạng thái</label><select id="uS"><option value="">Tất cả</option><option value="active" ${A.status === 'active' ? 'selected' : ''}>Hoạt động</option><option value="locked" ${A.status === 'locked' ? 'selected' : ''}>Đã khóa</option></select></div>
    <div style="align-self:end"><button id="uR" type="button" class="ghost wide">↻ Tải lại</button></div></div><div id="uList"><p class="quiet">Đang tải…</p></div></div>`;
  bindLinkCard();
  const draw = () => {
    const q = strip(A.q).trim(), list = (A.users || []).filter(u => (!A.status || u.status === A.status) && (!q || strip(u.name + ' ' + u.code + ' ' + u.phone).includes(q)));
    $('#uList').innerHTML = !A.users ? '<p class="quiet">Đang tải…</p>' : !list.length ? '<p class="quiet">Không có người dùng phù hợp.</p>' : `<p class="small quiet">${list.length} người</p><div class="tablewrap"><table>
      <tr><th>Người dùng</th><th>Liên hệ</th><th>Trạng thái</th><th>Hoạt động</th><th>Chia sẻ</th><th>Thao tác</th></tr>
      ${list.map(u => `<tr><td><b>${esc(u.name)}</b><br><span class="small">${esc(u.code)} · ${esc(u.birthYear)} · ${esc(REGIONS[u.region] || '')}</span></td>
       <td><a href="tel:${esc(u.phone)}">${esc(u.phone)}</a></td><td>${statusBadge(u)}${u.mustChangePin ? '<br><span class="small">Đang dùng PIN tạm</span>' : ''}</td>
       <td class="small">Đăng ký ${fmtTime(new Date(u.createdAt).toISOString())}<br>${u.lastSeenAt ? 'Gần nhất ' + fmtTime(new Date(u.lastSeenAt).toISOString()) : 'Chưa dùng'}<br>${u.records} bản ghi</td>
       <td>${u.share ? '<span class="badge b-ok">Có</span>' : '<span class="badge b-grey">Không</span>'}</td>
       <td><div class="actions">${u.share ? `<button class="sm" type="button" data-view="${u.code}">Xem dữ liệu</button>` : ''}<button class="sm ghost" type="button" data-log="${u.code}">Nhật ký</button>
        ${u.status === 'locked' || u.lockUntil ? `<button class="sm ghost" type="button" data-unlock="${u.code}">Mở khóa</button>` : `<button class="sm warn" type="button" data-lock="${u.code}">Khóa</button>`}
        <button class="sm ghost" type="button" data-pin="${u.code}">Cấp PIN tạm</button><button class="sm red" type="button" data-del="${u.code}">Xóa</button></div></td></tr>`).join('')}</table></div>`;
    const find = c => A.users.find(u => u.code === c);
    $$('#uList [data-view]').forEach(b => b.onclick = () => { A.view = {code:b.dataset.view}; render(); });
    $$('#uList [data-log]').forEach(b => b.onclick = () => { A.tab = 'logs'; A.logF = {code:b.dataset.log, page:1}; A.logs = null; render(); });
    $$('#uList [data-lock]').forEach(b => b.onclick = async () => {
      const u = find(b.dataset.lock), r = await ask(`<h3>Khóa ${esc(u.name)} (${esc(u.code)})?</h3><p>Người dùng bị đăng xuất ngay và không đăng nhập được cho tới khi mở khóa. Dữ liệu vẫn giữ nguyên.</p><label>Lý do (ghi vào nhật ký)</label><input data-f="reason" placeholder="Ví dụ: nghi lộ mã PIN">`, 'Khóa tài khoản', 'Hủy', true);
      if (!r) return; try { await aApi('POST', `/api/admin/users/${u.code}/lock`, {reason:r.reason}); toast('Đã khóa ' + u.code); reload(); } catch (e) { toast(e.message, 4000); }
    });
    $$('#uList [data-unlock]').forEach(b => b.onclick = async () => { try { await aApi('POST', `/api/admin/users/${b.dataset.unlock}/unlock`, {}); toast('Đã mở khóa'); reload(); } catch (e) { toast(e.message, 4000); } });
    $$('#uList [data-pin]').forEach(b => b.onclick = async () => {
      const u = find(b.dataset.pin);
      if (!(await ask(`<h3>Cấp mã PIN tạm cho ${esc(u.name)}?</h3><p>Dùng khi người dùng quên mã PIN. Mã cũ hết hiệu lực, người dùng bị đăng xuất khỏi mọi máy và phải đặt mã mới ở lần đăng nhập tới. <b>Chỉ đọc mã tạm cho chính người dùng</b> (gọi lại đúng số ${esc(u.phone)}).</p>`, 'Cấp mã tạm', 'Hủy'))) return;
      try { const r = await aApi('POST', `/api/admin/users/${u.code}/reset-pin`, {}); ovShow(`<div class="big">Mã PIN tạm: <span class="pin">${esc(r.tempPin)}</span></div><p>Đọc mã này cho ${esc(u.name)} qua điện thoại ${esc(u.phone)}. Mã chỉ hiện một lần.</p><button id="okP" type="button" class="wide">Đã ghi nhận</button>`); $('#okP').onclick = () => { ovHide(); reload(); }; }
      catch (e) { toast(e.message, 4000); }
    });
    $$('#uList [data-del]').forEach(b => b.onclick = async () => {
      const u = find(b.dataset.del);
      const r = await ask(`<h3>Xóa vĩnh viễn ${esc(u.name)} (${esc(u.code)})?</h3><p>Xóa tài khoản và <b>toàn bộ dữ liệu sức khỏe</b> khỏi hệ thống, không khôi phục được (trừ bản sao lưu cũ của máy chủ). Nhật ký truy cập vẫn giữ mã ${esc(u.code)} để kiểm tra, không còn tên hay số điện thoại.</p><label>Gõ <b>${esc(u.code)}</b> để xác nhận</label><input data-f="confirm" autocomplete="off">`, 'Xóa vĩnh viễn', 'Hủy', true);
      if (!r) return; try { await aApi('DELETE', `/api/admin/users/${u.code}`, {confirm:(r.confirm || '').trim().toUpperCase()}); toast('Đã xóa ' + u.code); reload(); } catch (e) { toast(e.message, 4000); }
    });
  };
  const reload = async () => { try { const [r, o] = await Promise.all([aApi('GET', '/api/admin/users'), aApi('GET', '/api/admin/overview')]); A.users = r.users; A.overview = o; if (S.route === 'admin' && A.tab === 'users' && !A.view) { const st = $('.stats'); if (st) render(); } } catch (e) { toast(e.message, 4000); } };
  $('#uQ').oninput = e => { A.q = e.target.value; draw(); };
  $('#uS').onchange = e => { A.status = e.target.value; draw(); };
  $('#uR').onclick = reload;
  if (!A.users) { await reload(); } else draw();
}

/* --- Xem dữ liệu của người dùng đã đồng ý chia sẻ --- */
const TYPE_VI = {'consent-withdraw':'Tắt đồng ý', medication:'Thêm thuốc', 'medication-stop':'Ngưng thuốc', dose:'Uống thuốc', vital:'Chỉ số', checkin:'Hỏi thăm', 'symptom-note':'Triệu chứng tự báo', homecare:'Điều dưỡng tại nhà'};
function summarize(o){
  const d = o.data || {};
  switch (o.type) {
    case 'consent-withdraw': return 'Tắt: ' + esc((CONSENTS.find(c => c.id === d.item) || {}).title || d.item);
    case 'medication': return `<b>${esc(d.name)} ${esc(d.strength)}${esc(d.unit)}</b> — ${esc(d.dose)} ${esc(d.form)} × ${(d.slots || []).map(s => SLOTS[s]).join(', ')}${d.meal ? ' · ' + esc(d.meal) : ''}${d.days ? ' · ' + d.days + ' ngày' : ''}${d.warnings && d.warnings.length ? '<br><span class="small">⚠️ ' + esc(d.warnings.join(' | ')) + '</span>' : ''}`;
    case 'medication-stop': return 'Ngưng ' + esc(d.name);
    case 'dose': return `${esc(d.med)} ${esc(d.strength || '')} · ${esc(SLOTS[d.slot] || d.slot)} · <b>${{taken:'đã uống', snooze:'nhắc lại', missed:'bỏ lỡ'}[d.status] || esc(d.status)}</b>${d.method ? ' (' + esc(d.method) + ')' : ''}`;
    case 'vital': return `${VKIND[d.kind] || esc(d.kind)} <b>${esc(vText(d))}</b> · ${esc(d.source || '')}${d.level === 'red' ? ' <span class="badge b-red">Báo động</span>' : d.level === 'warn' ? ' <span class="badge b-warn">Lưu ý</span>' : ''}`;
    case 'checkin': return Object.entries(d.answers || {}).map(([k, a]) => `${esc((CHECKIN.find(c => c.id === k) || {}).short || k)}: <b>${esc(a.value)}</b>`).join(' · ') + (d.level === 'red' ? ' <span class="badge b-red">Báo động</span>' : d.level === 'warn' ? ' <span class="badge b-warn">Lưu ý</span>' : '');
    case 'symptom-note': return '“' + esc(d.text) + '”';
    case 'homecare': return d.event === 'request' ? `Yêu cầu <b>${esc(d.service)}</b> — ${esc(d.partner)} · ${esc((d.when || '').replace('T', ' '))}` : `${esc(d.label || d.event)} — ${esc(d.service || '')}`;
    default: return esc(JSON.stringify(d).slice(0, 200));
  }
}
async function aUserData(el){
  const A = S.admin, code = A.view.code;
  el.innerHTML = `<button class="link" id="vBack" type="button">← Danh sách người dùng</button><div id="vBody"><p class="quiet">Đang tải…</p></div>`;
  $('#vBack').onclick = () => { A.view = null; render(); };
  let r; try { r = A.view.data || (A.view.data = await aApi('GET', `/api/admin/users/${code}/data`)); } catch (e) { $('#vBody').innerHTML = `<div class="card lvl-warn">${esc(e.message)}</div>`; return; }
  const st = upgradeState(r.state || {}), u = r.user, recs = r.records || [];
  const doses = recs.filter(x => x.type === 'dose' && x.ts > new Date(Date.now() - 7 * 86400e3).toISOString());
  const taken = doses.filter(x => x.data && x.data.status === 'taken').length, missed = doses.filter(x => x.data && x.data.status === 'missed').length;
  const alerts = recs.filter(x => x.data && x.data.level === 'red').length;
  const meds = st.meds.filter(m => !m.stopped);
  const vit = st.vitals.slice(-12).reverse(), ck = st.checkins.slice(-7).reverse();
  $('#vBody').innerHTML = `<h2>${esc(u.name)} <span class="small quiet">${esc(u.code)} · ${esc(u.birthYear)} · ${esc(u.phone)}</span></h2>
   <p class="small quiet">Đồng ý chia sẻ từ ${u.consent ? fmtTime(new Date(u.consent.ts).toISOString()) : ''}. Lần xem này đã được ghi nhật ký.</p>
   <div class="stats"><div class="stat"><div class="n">${meds.length}</div><div class="l">Thuốc đang dùng</div></div><div class="stat"><div class="n">${taken + missed ? Math.round(taken / (taken + missed) * 100) + '%' : '—'}</div><div class="l">Uống đúng (7 ngày)</div></div><div class="stat ${alerts ? 'warn' : ''}"><div class="n">${alerts}</div><div class="l">Báo động</div></div><div class="stat"><div class="n">${st.homecare.length}</div><div class="l">Yêu cầu điều dưỡng</div></div></div>
   ${riskAdminCard(st, u)}
   <div class="card"><h3>Thuốc đang dùng</h3>${meds.length ? `<div class="tablewrap"><table><tr><th>Thuốc</th><th>Liều</th><th>Giờ</th><th>Ghi chú</th></tr>${meds.map(m => `<tr><td><b>${esc(m.name)}</b> ${esc(m.strength)}${esc(m.unit)}</td><td>${esc(m.dose)} ${esc(m.form)}</td><td>${(m.slots || []).map(s => SLOTS[s]).join(', ')}</td><td class="small">${esc(m.meal || '')}${m.days ? ' · ' + m.days + ' ngày' : ''}</td></tr>`).join('')}</table></div>` : '<p class="quiet">Chưa có.</p>'}</div>
   <div class="card"><h3>Chỉ số gần đây</h3>${vit.length ? `<div class="tablewrap"><table><tr><th>Thời điểm</th><th>Loại</th><th>Kết quả</th><th>Đánh giá</th></tr>${vit.map(x => `<tr><td>${fmtTime(x.ts)}</td><td>${VKIND[x.kind]}</td><td><b>${esc(vText(x))}</b></td><td>${x.level === 'red' ? '<span class="badge b-red">Báo động</span>' : x.level === 'warn' ? '<span class="badge b-warn">Lưu ý</span>' : '<span class="badge b-ok">Ổn</span>'}</td></tr>`).join('')}</table></div>` : '<p class="quiet">Chưa có.</p>'}</div>
   <div class="card"><h3>Hỏi thăm 7 lần gần nhất</h3>${ck.length ? ck.map(c => `<p>${fmtTime(c.ts)} — ${c.note ? '“' + esc(c.note) + '”' : Object.entries(c.answers || {}).map(([k, a]) => esc((CHECKIN.find(q => q.id === k) || {}).short || k) + ': <b>' + esc(a.value) + '</b>').join(' · ')} ${c.level === 'red' ? '<span class="badge b-red">Báo động</span>' : c.level === 'warn' ? '<span class="badge b-warn">Lưu ý</span>' : ''}</p>`).join('') : '<p class="quiet">Chưa có.</p>'}</div>
   <div class="card"><h3>Nhật ký sự kiện (${recs.length})</h3><div class="tablewrap"><table><tr><th>Thời điểm</th><th>Loại</th><th>Nội dung</th></tr>${recs.slice(0, 150).map(x => `<tr><td>${fmtTime(x.ts)}</td><td>${esc(TYPE_VI[x.type] || x.type)}</td><td>${x.error ? esc(x.error) : summarize(x)}</td></tr>`).join('')}</table></div></div>`;
}

/* --- Tab Nhật ký truy cập --- */
async function aLogs(el){
  const A = S.admin, f = A.logF;
  el.innerHTML = `<div class="card"><div class="grid g3">
    <div><label for="lgC">Mã người dùng</label><input id="lgC" value="${esc(f.code || '')}" placeholder="BN000012"></div>
    <div><label for="lgA">Hành động</label><select id="lgA"><option value="">Tất cả</option>${Object.entries(ACTION_VI).map(([k, l]) => `<option value="${k}" ${f.action === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div><label for="lgO">Kết quả</label><select id="lgO"><option value="">Tất cả</option><option value="0" ${f.ok === '0' ? 'selected' : ''}>Chỉ thất bại</option></select></div>
    <div><label for="lgF">Từ ngày</label><input id="lgF" type="date" value="${esc(f.from || '')}"></div><div><label for="lgT">Đến ngày</label><input id="lgT" type="date" value="${esc(f.to || '')}"></div>
    <div style="align-self:end" class="row tight"><button id="lgGo" type="button" class="sm">Lọc</button><button id="lgClr" type="button" class="sm ghost">Bỏ lọc</button><button id="lgCsv" type="button" class="sm ghost">⬇️ CSV</button></div></div></div>
   <div class="card" id="lgList"><p class="quiet">Đang tải…</p></div>`;
  const qs = () => new URLSearchParams(Object.entries({code:f.code || '', action:f.action || '', ok:f.ok || '', from:f.from || '', to:f.to || '', page:f.page || 1, size:50}).filter(([, v]) => v !== '')).toString();
  const pull = () => { f.code = $('#lgC').value.trim().toUpperCase(); f.action = $('#lgA').value; f.ok = $('#lgO').value; f.from = $('#lgF').value; f.to = $('#lgT').value; };
  $('#lgGo').onclick = () => { pull(); f.page = 1; A.logs = null; render(); };
  $('#lgClr').onclick = () => { A.logF = {page:1}; A.logs = null; render(); };
  $('#lgCsv').onclick = async () => { pull(); try { const blob = await aApi('GET', '/api/admin/logs.csv?' + qs()); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `nhat-ky-truy-cap-${todayKey()}.csv`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); } catch (e) { toast(e.message, 4000); } };
  try { if (!A.logs) A.logs = await aApi('GET', '/api/admin/logs?' + qs()); } catch (e) { $('#lgList').innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const L = A.logs, pages = Math.max(1, Math.ceil(L.total / L.size));
  $('#lgList').innerHTML = `<p class="small quiet">${L.total} dòng · trang ${L.page}/${pages} · lưu tối đa theo cấu hình máy chủ</p><div class="tablewrap"><table><tr><th>Thời điểm</th><th>Tài khoản</th><th>Hành động</th><th>Kết quả</th><th>Chi tiết</th><th>Thiết bị · IP</th></tr>
   ${L.rows.map(r => `<tr><td>${fmtTime(new Date(r.ts).toISOString())}</td><td>${r.user_code ? `<button class="link" type="button" data-c="${esc(r.user_code)}">${esc(r.user_code)}</button>` : '—'}${r.target ? ` → <button class="link" type="button" data-c="${esc(r.target)}">${esc(r.target)}</button>` : ''}</td><td>${esc(ACTION_VI[r.action] || r.action)}</td><td>${r.ok ? '<span class="badge b-ok">OK</span>' : '<span class="badge b-red">Lỗi</span>'}</td><td class="small">${esc(r.detail || '')}</td><td class="small">${esc(r.ua || '')}<br>${esc(r.ip || '')}</td></tr>`).join('')}</table></div>
   <div class="row tight" style="margin-top:10px"><button id="lgP" type="button" class="sm ghost" ${L.page <= 1 ? 'disabled' : ''}>← Trước</button><button id="lgN" type="button" class="sm ghost" ${L.page >= pages ? 'disabled' : ''}>Sau →</button></div>`;
  $$('#lgList [data-c]').forEach(b => b.onclick = () => { A.logF = {code:b.dataset.c, page:1}; A.logs = null; render(); });
  $('#lgP').onclick = () => { f.page = L.page - 1; A.logs = null; render(); };
  $('#lgN').onclick = () => { f.page = L.page + 1; A.logs = null; render(); };
}

/* --- Tab Cài đặt --- */
async function aSettings(el){
  const A = S.admin;
  if (!A.draftCfg) { try { A.draftCfg = await aApi('GET', '/api/admin/settings'); } catch (e) { el.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; } }
  const c = A.draftCfg;
  el.innerHTML = `<div class="card"><h2>Đơn vị</h2><div class="grid g2">
    <div><label for="oN">Tên đơn vị (hiện trong nội dung đồng ý)</label><input id="oN" value="${esc(c.orgName)}"></div>
    <div><label for="oP">Số điện thoại hỗ trợ</label><input id="oP" inputmode="tel" value="${esc(c.supportPhone)}"></div>
    <div><label for="oA">Tên ứng dụng</label><input id="oA" value="${esc(c.appName)}"></div>
    <div><label for="oV">Phiên bản nội dung đồng ý</label><input id="oV" value="${esc(c.consentVersion)}"></div></div></div>
   <div class="card"><h2>Tùy chọn</h2><div class="grid g2">
    <label class="chk"><input type="checkbox" id="oReg" ${c.registrationOpen ? 'checked' : ''}> Cho phép người dùng tự đăng ký</label>
    <label class="chk"><input type="checkbox" id="oVoice" ${c.voiceRecognition !== 'off' ? 'checked' : ''}> Cho phép nhận dạng giọng nói</label>
    <label class="chk"><input type="checkbox" id="oDemo" ${c.demoMode ? 'checked' : ''}> Chế độ trình diễn (máy đo mô phỏng, toa mẫu) — tắt khi chạy thật</label></div></div>
   <div class="card"><h2>Cơ sở điều dưỡng tại nhà</h2><p class="small quiet">Chỉ thêm cơ sở có giấy phép hoạt động phù hợp.</p><div id="pList">${(c.partners || []).map((p, i) => `<div class="partner"><div class="grid g3">
      <div><label>Tên cơ sở</label><input data-pi="${i}" data-pk="name" value="${esc(p.name)}"></div><div><label>Điện thoại</label><input data-pi="${i}" data-pk="phone" inputmode="tel" value="${esc(p.phone)}"></div><div><label>Số giấy phép</label><input data-pi="${i}" data-pk="license" value="${esc(p.license)}"></div></div>
      <div class="row">${Object.entries(HSVC).map(([k, l]) => `<label class="chk"><input type="checkbox" data-ps="${i}" value="${k}" ${(p.services || []).includes(k) ? 'checked' : ''}> ${l}</label>`).join('')}<button type="button" class="sm ghost" data-pdel="${i}">Xóa cơ sở</button></div></div>`).join('') || '<p class="quiet">Chưa có cơ sở nào.</p>'}</div>
    <button id="pAdd" type="button" class="sm ghost">+ Thêm cơ sở</button></div>
   <button id="cSave" type="button" class="wide">💾 Lưu cài đặt</button>
   <div class="card"><h2>Đổi mật khẩu quản trị</h2><div class="grid g3"><div><label for="pw0">Mật khẩu hiện tại</label><input id="pw0" type="password" autocomplete="current-password"></div><div><label for="pw1">Mật khẩu mới (≥ 12 ký tự)</label><input id="pw1" type="password" autocomplete="new-password"></div><div><label for="pw2">Nhập lại</label><input id="pw2" type="password" autocomplete="new-password"></div></div><button id="pwGo" type="button" class="ghost" style="margin-top:10px">Đổi mật khẩu</button>
    <p class="small quiet">Quên mật khẩu: người quản lý máy chủ chạy <code>node server.js admin-password &lt;số điện thoại&gt;</code>.</p></div>`;
  const pull = () => {
    c.orgName = $('#oN').value; c.supportPhone = $('#oP').value; c.appName = $('#oA').value; c.consentVersion = $('#oV').value;
    c.registrationOpen = $('#oReg').checked; c.voiceRecognition = $('#oVoice').checked ? 'browser' : 'off'; c.demoMode = $('#oDemo').checked;
    $$('[data-pi]').forEach(i => { c.partners[+i.dataset.pi][i.dataset.pk] = i.value; });
    c.partners.forEach((p, i) => { p.services = $$(`[data-ps="${i}"]`).filter(x => x.checked).map(x => x.value); });
  };
  $('#pAdd').onclick = () => { pull(); c.partners.push({name:'', phone:'', license:'', services:[]}); render(); };
  $$('[data-pdel]').forEach(b => b.onclick = () => { pull(); c.partners.splice(+b.dataset.pdel, 1); render(); });
  $('#cSave').onclick = async () => {
    pull();
    if (c.partners.some(p => !p.name.trim())) return toast('Nhập tên cho mọi cơ sở (hoặc xóa dòng trống)');
    try { const s = await aApi('PUT', '/api/admin/settings', c); A.draftCfg = s; applySettings(s); toast('Đã lưu — người dùng nhận cài đặt mới ở lần mở app tới'); render(); } catch (e) { toast(e.message, 4000); }
  };
  $('#pwGo').onclick = async () => {
    if ($('#pw1').value.length < 12) return toast('Mật khẩu mới cần ít nhất 12 ký tự');
    if ($('#pw1').value !== $('#pw2').value) return toast('Hai lần nhập chưa khớp');
    try { await aApi('POST', '/api/admin/password', {oldPassword:$('#pw0').value, newPassword:$('#pw1').value}); toast('Đã đổi mật khẩu quản trị'); $('#pw0').value = $('#pw1').value = $('#pw2').value = ''; } catch (e) { toast(e.message, 4000); }
  };
}

/* =========================================================
   13. KHỞI ĐỘNG
   ========================================================= */
/* Bảng → thẻ trên màn hình hẹp: gắn nhãn cột cho từng ô */
function enhanceTables(root){
  root.querySelectorAll('table:not(.rt)').forEach(t => {
    const rows = [...t.rows]; if (rows.length < 2) return;
    const h = rows[0]; if (![...h.cells].every(c => c.tagName === 'TH')) return;
    const labels = [...h.cells].map(c => c.textContent.trim());
    t.classList.add('rt'); h.classList.add('rt-h');
    rows.slice(1).forEach(r => [...r.cells].forEach((c, i) => { if (labels[i]) c.dataset.label = labels[i]; }));
  });
}
['#view', '#ovbox'].forEach(sel => new MutationObserver(() => enhanceTables($(sel))).observe($(sel), {childList:true, subtree:true}));
const topBar = $('.top');
const setTopH = () => document.documentElement.style.setProperty('--toph', topBar.offsetHeight + 'px');
if ('ResizeObserver' in window) new ResizeObserver(setTopH).observe(topBar); else window.addEventListener('resize', setTopH);
setTopH();
$('#stopListen').onclick = () => { try { recog && recog.abort(); } catch (e) {} $('#listening').classList.add('hidden'); };
$('#mic').onclick = () => listen(handleUtterance, 'Đang nghe… ' + cap(term()) + ' cứ nói tự nhiên');
window.addEventListener('error', e => console.error(e.error || e.message));
window.addEventListener('unhandledrejection', e => { console.error(e.reason); if (!(e.reason instanceof ApiError)) toast('Có lỗi: ' + ((e.reason && e.reason.message) || e.reason)); });
setInterval(reminderTick, 15000);
let booted = false;
/* =========================================================
   NGƯỜI NHÀ NHẬN CẢNH BÁO (v2.5)
   ========================================================= */
const zaloLink = p => { const d = String(p || '').replace(/[^\d]/g, '').replace(/^84/, '0'); return d ? 'https://zalo.me/' + d : ''; };
const famLinkOf = code => appLink() + (appLink().includes('?') ? '&' : '?') + 'nguoinha=' + encodeURIComponent(code);
const FAMKEY = 'bmelder-family';
const famLocal = () => { try { return JSON.parse(localStorage.getItem(FAMKEY) || '[]'); } catch (e) { return []; } };
const famLocalSet = a => { try { localStorage.setItem(FAMKEY, JSON.stringify(a)); } catch (e) {} };

/* --- Thẻ trong Cài đặt của người cao tuổi --- */
function famCardHtml(){
  if (!consentOf().family) return '';
  const st = S.st, esc2 = st.famEscalate === 0 ? 0 : (+st.famEscalate || 20);
  return `<div class="card" id="famCard"><h2>👨‍👩‍👧 Người nhà nhận cảnh báo</h2>
   <p class="small">Khi ${esc(term())} chưa bấm “Đã uống” sau một khoảng thời gian, ứng dụng tự báo cho người nhà. Người nhà <b>không xem được</b> tên thuốc hay số đo.</p>
   <label for="famMin">Báo người nhà khi quá</label><select id="famMin">${[[0, 'Tắt'], [15, '15 phút'], [20, '20 phút'], [30, '30 phút'], [45, '45 phút']].map(([k, l]) => `<option value="${k}" ${esc2 === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
   <div id="famBox" class="small quiet" style="margin-top:8px">Đang kiểm tra máy chủ…</div></div>`;
}
async function loadFamBox(){
  const box = $('#famBox'); if (!box) return;
  if (!PUSH.checked) await pushCheck();
  const fam = S.st.family || {}, mins = S.st.famEscalate === 0 ? 0 : (+S.st.famEscalate || 20);
  const manual = fam.phone ? `<div class="row"><a class="btn ghost sm" href="tel:${esc(fam.phone)}">📞 Gọi ${esc(fam.label || 'người nhà')}</a><a class="btn ghost sm" href="${esc(zaloLink(fam.phone))}" target="_blank" rel="noopener">💬 Mở Zalo ${esc(fam.label || 'người nhà')}</a></div>` : '';
  if (!PUSH.supported) { box.innerHTML = `<p>${esc(PUSH.err || 'Cập nhật lên bản mới')}</p>${manual}`; return; }
  let r; try { r = await api('GET', '/api/family/devices'); } catch (e) { box.textContent = 'Lỗi: ' + e.message; return; }
  const z = r.zalo || {};
  box.innerHTML = `<div class="quiet-off">
    <p><b>Máy người nhà đã liên kết (${r.devices.length}/5)</b></p>
    ${r.devices.length ? `<ul class="checks">${r.devices.map(d => `<li><span>📱 ${esc(d.label || 'Người nhà')}<br><span class="small quiet">liên kết ${fmtTime(new Date(d.created_at).toISOString())}${d.last_ok ? ' · nhận gần nhất ' + fmtTime(new Date(d.last_ok).toISOString()) : ''}</span></span><button type="button" class="ghost sm" data-famdel="${d.id}">Gỡ</button></li>`).join('')}</ul>` : '<p class="small">Chưa có máy nào.</p>'}
    <div class="row"><button type="button" id="famInvite">➕ Mời máy người nhà</button>${r.devices.length ? '<button type="button" class="ghost sm" id="famTest">🔔 Thử cảnh báo</button>' : ''}</div>
    ${z.ready ? `<hr><p><b>Tin Zalo</b> <span class="small quiet">(máy chủ đã cấu hình — có phí theo tin, Zalo chỉ gửi 06:00–22:00)</span></p>
      ${z.patient ? `<label class="chk"><input type="checkbox" id="zSelf" ${S.st.zaloSelf ? 'checked' : ''}> Gửi tin Zalo nhắc cho ${esc(term())} lúc đến giờ (số ${esc(S.me.phone || '')})</label>` : ''}
      ${z.family ? `<label class="chk"><input type="checkbox" id="zFam" ${S.st.zaloFamily ? 'checked' : ''} ${fam.phone ? '' : 'disabled'}> Gửi tin Zalo cho ${esc(fam.label || 'người nhà')} ${fam.phone ? '(' + esc(fam.phone) + ')' : '(chưa có số)'} khi quá ${mins || 20} phút</label>` : ''}
      <p class="small quiet">Tin do tài khoản Zalo chính thức (OA) của đơn vị gửi, theo mẫu đã được Zalo duyệt; không có tên thuốc hay số đo. Số điện thoại được gửi cho Zalo (VNG) để chuyển tin.</p>
      <div class="row">${z.patient ? '<button type="button" class="ghost sm" data-ztest="self">Thử Zalo cho tôi</button>' : ''}${z.family && fam.phone ? '<button type="button" class="ghost sm" data-ztest="family">Thử Zalo người nhà</button>' : ''}</div>` : `<p class="small quiet">Tin Zalo tự động: Cập nhật lên bản mới</p>${manual}`}
    ${r.log && r.log.length ? `<details><summary class="small">Nhật ký gửi gần đây (${r.log.length})</summary><ul class="small">${r.log.map(x => `<li>${fmtTime(new Date(x.ts).toISOString())} · ${esc(x.channel)} · ${esc(x.kind)} · ${x.ok ? '✅' : '❌ ' + esc(x.detail || '')}</li>`).join('')}</ul></details>` : ''}</div>`;
  box.classList.remove('quiet');
  box.querySelectorAll('[data-famdel]').forEach(b => b.onclick = async () => { if (!(await ask('Gỡ máy người nhà này? Máy đó sẽ không nhận cảnh báo nữa.', 'Gỡ', 'Thôi'))) return; await api('DELETE', '/api/family/devices/' + b.dataset.famdel); loadFamBox(); });
  if ($('#famTest')) $('#famTest').onclick = async () => { try { const x = await api('POST', '/api/family/test', {}); toast(x.ok ? `Đã gửi tới ${x.sent}/${x.total} máy người nhà` : 'Chưa gửi được — máy người nhà có thể đã tắt thông báo', 6000); } catch (e) { toast(e.message, 6000); } };
  $('#famInvite').onclick = famInvite;
  for (const [id, key] of [['zSelf', 'zaloSelf'], ['zFam', 'zaloFamily']]) if ($('#' + id)) $('#' + id).onchange = async e => { S.st[key] = e.target.checked; await saveState(); toast(e.target.checked ? 'Đã bật' : 'Đã tắt'); };
  box.querySelectorAll('[data-ztest]').forEach(b => b.onclick = async () => { try { const x = await api('POST', '/api/zalo/test', {who:b.dataset.ztest}); toast(x.ok ? 'Đã gửi tin Zalo thử' : 'Chưa gửi được: ' + (x.err || ''), 7000); } catch (e) { toast(e.message, 7000); } });
}
async function famInvite(){
  const fam = S.st.family || {};
  if (!(await ask(`<p>Tạo mã mời để <b>máy của người nhà</b> nhận cảnh báo khi ${esc(term())} chưa xác nhận uống thuốc.</p><p class="small">Người nhà sẽ thấy: tên gọi của ${esc(term())}, buổi và giờ uống, số điện thoại của ${esc(term())} để gọi lại. Không thấy tên thuốc hay số đo. ${cap(term())} có thể gỡ máy người nhà bất cứ lúc nào.</p>`, 'Đồng ý, tạo mã', 'Thôi'))) return;
  let r; try { r = await api('POST', '/api/family/invite', {label:fam.label || 'Người nhà'}); } catch (e) { return toast(e.message, 7000); }
  const link = famLinkOf(r.code), msg = `Mời bạn nhận cảnh báo nhắc thuốc của ${S.me.term || ''} ${(S.me.name || '').split(' ').pop()} trên BMElder Care. Mở link trên điện thoại, bấm “Đồng ý nhận cảnh báo”. Mã: ${r.code} (hết hạn sau 48 giờ).`;
  ovShow(`<div class="big">📲 Mời máy người nhà</div><p>Mã mời: <b style="font-size:1.6rem;letter-spacing:.12em">${esc(r.code)}</b> <span class="small quiet">· hết hạn sau 48 giờ, dùng 1 lần</span></p>
    <div class="qr">${qrSvg(link)}</div><p class="small" style="word-break:break-all"><code>${esc(link)}</code></p>
    <div class="grid g2">${navigator.share ? '<button type="button" id="fiShare">📤 Gửi qua Zalo / tin nhắn</button>' : ''}<button type="button" class="ghost" id="fiCopy">📋 Sao chép link</button>
    ${fam.phone ? `<a class="btn ghost" href="sms:${esc(fam.phone)}?body=${encodeURIComponent(msg + ' ' + link)}">💬 Gửi SMS cho ${esc(fam.label || 'người nhà')}</a>` : ''}<button type="button" class="ghost" id="fiClose">Xong</button></div>
    <p class="small quiet">Người nhà dùng Android + Chrome: mở link là được. iPhone: mở link bằng Safari → Chia sẻ → “Thêm vào Màn hình chính” → mở từ biểu tượng rồi bấm đồng ý (iOS 16.4+).</p>`);
  if ($('#fiShare')) $('#fiShare').onclick = () => navigator.share({title:'BMElder Care — mời nhận cảnh báo', text:msg, url:link}).catch(() => {});
  $('#fiCopy').onclick = async () => { try { await navigator.clipboard.writeText(msg + ' ' + link); toast('Đã sao chép — dán vào Zalo gửi người nhà'); } catch (e) { toast('Không sao chép được — chụp màn hình mã QR'); } };
  $('#fiClose').onclick = () => { ovHide(); loadFamBox(); };
}

/* --- Màn hình của MÁY NGƯỜI NHÀ (không cần tài khoản) --- */
function famParams(){
  const q = new URLSearchParams(location.search).get('nguoinha') || '';
  const h = new URLSearchParams((location.hash || '').slice(1));
  return {code:/^[0-9A-Za-z]{6,12}$/.test(q) && !['canh', '1'].includes(q) ? q.toUpperCase() : null, alert:h.get('n') ? {n:h.get('n'), p:h.get('p') || '', g:h.get('g') || ''} : null};
}
async function vFamily(v){
  const {code, alert} = famParams(), joined = famLocal();
  const isIOSnoPWA = isIOS() && !(matchMedia('(display-mode: standalone)').matches || navigator.standalone);
  v.innerHTML = `<h1>👨‍👩‍👧 Người nhà</h1>
   ${alert ? `<div class="card lvl-red"><div class="big">⚠️ ${esc(alert.n)} chưa xác nhận uống thuốc</div><p>Liều ${esc(alert.g)}. Hãy gọi hỏi thăm và nhắc uống thuốc.</p>
     <div class="grid g2">${alert.p ? `<a class="btn" href="tel:${esc(alert.p)}" style="font-size:1.3rem">📞 Gọi ${esc(alert.n)}</a><a class="btn ghost" href="${esc(zaloLink(alert.p))}" target="_blank" rel="noopener">💬 Zalo ${esc(alert.n)}</a>` : ''}</div>
     <p class="small quiet">Nếu không liên lạc được và lo ngại an toàn, nhờ hàng xóm sang xem hoặc gọi 115.</p></div>` : ''}
   <div id="famJoin"></div>
   <div class="card"><h2>Máy này đang nhận cảnh báo cho</h2>${joined.length ? `<ul class="checks">${joined.map((j, i) => `<li><span>👵 <b>${esc(j.name)}</b><br><span class="small quiet">từ ${fmtTime(j.at)}</span></span><button type="button" class="ghost sm" data-leave="${i}">Ngừng nhận</button></li>`).join('')}</ul>` : '<p class="small">Chưa liên kết với ai.</p>'}
    <p class="small quiet">Máy người nhà không có tài khoản và không xem được hồ sơ sức khỏe. Để không lỡ cảnh báo: cho phép thông báo của Chrome, tắt chế độ tiết kiệm pin cho Chrome.</p></div>
   <button type="button" class="ghost" id="famToLogin">Tôi là người dùng — đăng nhập</button>`;
  $('#famToLogin').onclick = () => { history.replaceState(null, '', location.pathname + (S.apiSource === 'link' ? '?api=' + encodeURIComponent(S.apiBase) : '')); go('login'); };
  v.querySelectorAll('[data-leave]').forEach(b => b.onclick = async () => {
    const a = famLocal(), j = a[+b.dataset.leave]; if (!j) return;
    try { await api('POST', '/api/family/leave', {id:j.id, secret:j.secret}, null); } catch (e) {}
    a.splice(+b.dataset.leave, 1); famLocalSet(a); toast('Đã ngừng nhận cảnh báo cho ' + j.name); render();
  });
  if (!code) return;
  const box = $('#famJoin');
  if (joined.some(j => j.code === code)) { box.innerHTML = `<div class="card lvl-ok">Máy này đã nhận lời mời ${esc(code)}.</div>`; return; }
  box.innerHTML = '<div class="card">Đang kiểm tra mã mời…</div>';
  let inv; try { inv = await api('GET', '/api/family/invite/' + code, undefined, null); } catch (e) { box.innerHTML = `<div class="card lvl-warn">${esc(e.message)}</div>`; return; }
  box.innerHTML = `<div class="card lvl-ok"><h2>Lời mời từ ${esc(inv.name)}</h2>
    <p>Máy này sẽ nhận <b>thông báo</b> khi ${esc(inv.name)} chưa xác nhận uống thuốc sau một thời gian, và khi ${esc(inv.name)} đã xác nhận sau đó. Bạn sẽ thấy tên gọi, giờ liều và số điện thoại để gọi lại; không thấy tên thuốc hay số đo.</p>
    ${isIOSnoPWA ? `<p class="lvl-warn small" style="padding:8px">iPhone: bấm nút Chia sẻ của Safari → “Thêm vào Màn hình chính”, mở app từ biểu tượng mới rồi mở lại link mời (iOS 16.4 trở lên).</p>` : ''}
    <label for="famMe">Tên gọi của bạn (để ${esc(inv.name)} biết máy của ai)</label><input id="famMe" value="${esc(inv.label || '')}" placeholder="Con gái Lan">
    <button type="button" id="famAgree" class="wide" style="margin-top:10px">✅ Đồng ý nhận cảnh báo trên máy này</button></div>`;
  $('#famAgree').onclick = async () => {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error(isIOS() ? 'iPhone: cần thêm app vào Màn hình chính trước (iOS 16.4+).' : 'Trình duyệt không hỗ trợ thông báo đẩy. Dùng Chrome trên Android.');
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('Cần cho phép thông báo. Mở cài đặt trang (biểu tượng ổ khóa) → Thông báo → Cho phép.');
      const k = await api('GET', '/api/push/key', undefined, null);
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription(); if (!sub) sub = await reg.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:u8(k.key)});
      const r = await api('POST', '/api/family/join', {code, sub:sub.toJSON(), label:$('#famMe').value.trim().slice(0, 40)}, null);
      const a = famLocal().filter(j => j.name !== r.name); a.push({name:r.name, id:r.id, secret:r.secret, code, at:new Date().toISOString()}); famLocalSet(a);
      toast('Đã liên kết. Máy này sẽ nhận cảnh báo của ' + r.name, 6000); render();
    } catch (e) { toast(e.message, 8000); }
  };
}

async function boot(){
  if (!window.isSecureContext || !crypto.subtle) { $('#view').innerHTML = '<div class="card lvl-red">Ứng dụng cần chạy qua HTTPS.</div>'; return; }
  if (!booted) {
    booted = true;
    if ('serviceWorker' in navigator) { try { await navigator.serviceWorker.register('sw.js'); } catch (e) {} }
    try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {}
    if ('speechSynthesis' in window) { try { speechSynthesis.getVoices(); } catch (e) {} }
  }
  await loadRepoConfig();
  if (!S.apiBase) return go('nocfg');
  let pub = null; try { pub = await api('GET', '/api/public/settings', undefined, null); applySettings(pub); } catch (e) {}
  if (new URLSearchParams(location.search).has('nguoinha')) return go('family'); // máy người nhà: không cần đăng nhập
  if (S.cfg.demoMode) window.__bmelder = {S, DB, BLE, parseBPM, parseCuff, bpGrade, identifyDevice, DEVICES, crc8, vtCmd, vtFeed, vtParse, importBP, parseMedLine, parsePrescriptionText, safetyCheck, assess, sfloat, normalizeSpeech, spokenDigits, pinProblem, version:APP_VERSION};
  /* Phiên quản trị (chỉ trong tab đang mở) */
  let at = null; try { at = sessionStorage.getItem('bmelder-admin'); } catch (e) {}
  if (at && pub) { try { S.admin.token = at; const s = await api('GET', '/api/admin/settings', undefined, at); applySettings(s); S.admin.draftCfg = s; return go('admin'); } catch (e) { S.admin.token = null; try { sessionStorage.removeItem('bmelder-admin'); } catch (x) {} } }
  /* Phiên người dùng */
  const tk = await loadSessionToken();
  if (tk) {
    S.token = tk;
    try { const r = await api('GET', '/api/me'); return afterAuth(r); }
    catch (e) {
      if (e.network) {
        const c = await LC.unlock(await DB.get('cache'));
        if (c && c.me) { S.me = c.me; S.st = upgradeState(c.st); S.stVersion = c.v || 0; S.dirty = !!c.dirty; applySettings(c.settings); S.outbox = ((await DB.get(obKey())) || []).length; S.online = false; S.offline = true; requestWake(); return go('home'); }
        return go('nocfg');
      }
      await clearSession(); await DB.del('cache');
    }
  }
  if (!pub) return go('nocfg');
  go(famLocal().length ? 'family' : 'login');
}
boot();
})();
