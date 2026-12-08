/**
 * BMElder Care — máy chủ chạy bằng Google Apps Script, lưu dữ liệu vào chính Google Sheet này.
 * Dùng cho DEMO / POC khi chưa có VPS. API giống hệt bản máy chủ Node (server/server.js).
 *
 * Cài đặt (xem README, PHẦN 0):
 *   1. Tạo Google Sheet mới → Tiện ích mở rộng → Apps Script → dán toàn bộ file này → Lưu.
 *   2. Quay lại Sheet, tải lại trang → menu “BMElder Care” → “1. Thiết lập lần đầu”, rồi “2. Tạo tài khoản quản trị”.
 *   3. Apps Script → Triển khai → Tùy chọn triển khai mới → Ứng dụng web; Thực thi với tư cách: Tôi; Ai có quyền truy cập: Bất kỳ ai.
 *   4. Sao chép URL kết thúc bằng /exec → dán vào config.json (apiBase) của trang GitHub.
 *
 * Bảo mật: mã PIN/mật khẩu băm HMAC-SHA256 lặp 300 vòng + pepper bí mật (nằm trong Script Properties, không nằm trong Sheet);
 * số điện thoại tra cứu bằng HMAC; phiên đăng nhập chỉ lưu mã băm; khóa tạm khi nhập sai; nhật ký truy cập.
 * GIỚI HẠN: dữ liệu trong Sheet ở dạng đọc được với ai có quyền mở Sheet → KHÔNG chia sẻ Sheet; chỉ dùng dữ liệu demo / người tình nguyện.
 */
var VERSION = '2.1.0-gsheet';
var TABS = {
  users:    ['code','role','phone_hash','phone','name','birthYear','term','region','gender','secret','status','lock_reason','failed','lock_until','must_change','share','created_at','last_login','last_seen'],
  sessions: ['token_hash','code','created_at','expires_at','last_used','last_logged','ua'],
  state:    ['code','version','updated_at','data…'],
  records:  ['code','id','type','ts','data','created_at'],
  consents: ['code','version','answers','method','texts','created_at'],
  logs:     ['ts','time','user_code','role','action','target','ok','detail','ua'],
  settings: ['key','value']
};
var TAB_NAME = {users:'NguoiDung', sessions:'PhienDangNhap', state:'TrangThai', records:'BanGhi', consents:'DongY', logs:'NhatKy', settings:'CaiDat'};
var CELL_MAX = 45000;
var HASH_ROUNDS = 300;
var DEFAULT_SETTINGS = {appName:'BMElder Care', orgName:'', supportPhone:'', registrationOpen:true, demoMode:false, voiceRecognition:'browser', consentVersion:'BME-CONSENT-2026.11-v2', partners:[]};
var RECORD_TYPES = ['medication','medication-stop','dose','vital','checkin','homecare','homecare-status','prescription-scan','consent','consent-withdraw','profile','symptom-note'];
var CONSENT_KEYS = ['base','voice','family','share','research'];
var TERMS = ['bác','ông','bà','cô','chú','anh','chị'];

/* ================= Menu trong Google Sheet ================= */
function onOpen(){
  SpreadsheetApp.getUi().createMenu('BMElder Care')
    .addItem('1. Thiết lập lần đầu', 'menuSetup')
    .addItem('2. Tạo tài khoản quản trị', 'menuCreateAdmin')
    .addItem('Đặt lại mật khẩu quản trị', 'menuResetAdmin')
    .addItem('Kiểm tra cài đặt', 'menuCheck')
    .addToUi();
}
function menuSetup(){
  var ui = SpreadsheetApp.getUi();
  setup_();
  ui.alert('Đã thiết lập xong.\n\nBước tiếp: menu BMElder Care → “2. Tạo tài khoản quản trị”, rồi Triển khai → Ứng dụng web (xem README).');
}
function menuCreateAdmin(){ adminMenu_(false); }
function menuResetAdmin(){ adminMenu_(true); }
function adminMenu_(reset){
  var ui = SpreadsheetApp.getUi();
  setup_();
  var p = ui.prompt(reset ? 'Đặt lại mật khẩu quản trị' : 'Tạo tài khoản quản trị', 'Số điện thoại quản trị (10 số):', ui.ButtonSet.OK_CANCEL);
  if (p.getSelectedButton() !== ui.Button.OK) return;
  var phone; try { phone = normPhone_(p.getResponseText()); } catch (e) { return ui.alert(e.message); }
  var pw = ui.prompt('Mật khẩu quản trị', 'Ít nhất 12 ký tự. Lưu ý: ô nhập này hiện chữ — nhập khi không có người bên cạnh.', ui.ButtonSet.OK_CANCEL);
  if (pw.getSelectedButton() !== ui.Button.OK) return;
  try { adminCreateOrReset_(phone, pw.getResponseText(), reset); ui.alert(reset ? 'Đã đặt lại mật khẩu quản trị.' : 'Đã tạo tài khoản quản trị cho số ' + phone + '.'); }
  catch (e) { ui.alert(e.message); }
}
function menuCheck(){
  var ui = SpreadsheetApp.getUi(), pr = PropertiesService.getScriptProperties();
  var admins = table_('users').rows().filter(function(r){ return r.role === 'admin'; }).length;
  ui.alert('Phiên bản: ' + VERSION + '\nĐã thiết lập: ' + (pr.getProperty('PEPPER') ? 'có' : 'CHƯA') + '\nSố tài khoản quản trị: ' + admins +
    '\nSố người dùng: ' + table_('users').rows().filter(function(r){ return r.role === 'user'; }).length +
    '\n\nURL ứng dụng web: Triển khai → Quản lý các lần triển khai → sao chép URL kết thúc bằng /exec.');
}
function setup_(){
  var pr = PropertiesService.getScriptProperties();
  if (!pr.getProperty('PEPPER')) pr.setProperty('PEPPER', Utilities.getUuid() + Utilities.getUuid());
  if (!pr.getProperty('SHEET_ID')) pr.setProperty('SHEET_ID', SpreadsheetApp.getActive().getId());
  var ss = ss_();
  Object.keys(TABS).forEach(function(k){
    var s = ss.getSheetByName(TAB_NAME[k]);
    if (!s) { s = ss.insertSheet(TAB_NAME[k]); }
    if (s.getMaxColumns() < 26) s.insertColumnsAfter(s.getMaxColumns(), 26 - s.getMaxColumns());
    if (s.getLastRow() === 0) { s.getRange(1, 1, 1, TABS[k].length).setValues([TABS[k]]); s.getRange(1, 1, 1, TABS[k].length).setFontWeight('bold'); s.setFrozenRows(1); }
  });
  var d = ss.getSheetByName('Sheet1') || ss.getSheetByName('Trang tính1');
  if (d && ss.getSheets().length > 1 && d.getLastRow() === 0) ss.deleteSheet(d);
}

/* ================= Truy cập Sheet ================= */
function ss_(){ var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID'); return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive(); }
var TCACHE = {};
/* Ghi mọi giá trị dạng văn bản (dấu ' đứng đầu) để Sheet không tự đổi "0912…" thành số hay "=…" thành công thức */
function tx_(v){ return v === '' || v === null || v === undefined ? '' : "'" + String(v); }
function table_(k){
  if (TCACHE[k]) return TCACHE[k];
  var s = ss_().getSheetByName(TAB_NAME[k]);
  if (!s) throw httpErr_(500, 'Chưa thiết lập Google Sheet — mở Sheet, chọn menu BMElder Care → Thiết lập lần đầu');
  var cols = TABS[k], data = null;
  function load(){
    if (data) return data;
    var n = s.getLastRow(), w = Math.max(cols.length, s.getLastColumn());
    var vals = n >= 2 ? s.getRange(2, 1, n - 1, w).getValues() : [];
    data = vals.map(function(v, i){ var o = {_r:i + 2, _v:v}; cols.forEach(function(c, j){ if (c !== 'data…') o[c] = String(v[j] === undefined ? '' : v[j]); }); return o; });
    return data;
  }
  var t = {
    sheet:s,
    rows:function(){ return load().filter(function(r){ return !r._del; }); },
    find:function(fn){ var a = this.rows(); for (var i = 0; i < a.length; i++) if (fn(a[i])) return a[i]; return null; },
    append:function(o, extra){ var row = cols.filter(function(c){ return c !== 'data…'; }).map(function(c){ return tx_(o[c]); }); if (extra) row = row.concat(extra.map(tx_)); s.appendRow(row); data = null; },
    update:function(r, patch){ Object.keys(patch).forEach(function(c){ var j = cols.indexOf(c); if (j >= 0) { r[c] = String(patch[c] === null || patch[c] === undefined ? '' : patch[c]); s.getRange(r._r, j + 1).setValue(tx_(r[c])); } }); },
    removeWhere:function(fn){ var a = load().filter(function(r){ return !r._del && fn(r); }).map(function(r){ return r._r; }).sort(function(x, y){ return y - x; }); a.forEach(function(rr){ s.deleteRow(rr); }); data = null; return a.length; }
  };
  TCACHE[k] = t; return t;
}

/* ================= Tiện ích ================= */
function httpErr_(status, msg, extra){ var e = new Error(msg); e.httpStatus = status; e.extra = extra || {}; return e; }
function bad_(m, x){ return httpErr_(400, m, x); }
function now_(){ return Date.now(); }
function hex_(bytes){ return bytes.map(function(b){ return ('0' + (b & 0xff).toString(16)).slice(-2); }).join(''); }
function pepper_(){ var p = PropertiesService.getScriptProperties().getProperty('PEPPER'); if (!p) throw httpErr_(500, 'Chưa thiết lập (menu BMElder Care → Thiết lập lần đầu)'); return p; }
function hmacHex_(msg, key){ return hex_(Utilities.computeHmacSha256Signature(msg, key)); }
function sha256Hex_(s){ return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)); }
function phoneHash_(p){ return hmacHex_('phone|' + p, pepper_()); }
function hashSecret_(secret, salt){
  salt = salt || Utilities.getUuid().replace(/-/g, '');
  var k = pepper_(), h = hmacHex_(salt + '|' + secret, k);
  for (var i = 0; i < HASH_ROUNDS; i++) h = hmacHex_(h + '|' + salt, k);
  return 'h1$' + HASH_ROUNDS + '$' + salt + '$' + h;
}
function verifySecret_(secret, stored){
  var p = String(stored || '').split('$');
  if (p[0] !== 'h1' || +p[1] !== HASH_ROUNDS) return false;
  var x = hashSecret_(String(secret), p[2]).split('$')[3], y = p[3], diff = x.length ^ y.length;
  for (var i = 0; i < Math.min(x.length, y.length); i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}
function token_(){ return (Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); }
function cleanText_(s, max){ return String(s === undefined || s === null ? '' : s).replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max); }
function normPhone_(p){
  var s = String(p || '').replace(/[\s.\-()]/g, '');
  if (s.indexOf('+84') === 0) s = '0' + s.slice(3); else if (/^84\d{9}$/.test(s)) s = '0' + s.slice(2);
  if (!/^0(3|5|7|8|9)\d{8}$/.test(s)) throw bad_('Số điện thoại di động không hợp lệ (10 số, bắt đầu bằng 03, 05, 07, 08, 09)');
  return s;
}
var WEAK = ['000000','111111','222222','333333','444444','555555','666666','777777','888888','999999','123456','654321','012345','123123','112233','121212','696969','101010','159753','147258','123321','000123','111222'];
function checkPin_(pin, phone, birthYear){
  pin = String(pin || '');
  if (!/^\d{6}$/.test(pin)) throw bad_('Mã PIN gồm đúng 6 chữ số');
  if (WEAK.indexOf(pin) >= 0 || '01234567890123'.indexOf(pin) >= 0 || '98765432109876'.indexOf(pin) >= 0 || /^(\d)\1{5}$/.test(pin) || /^(\d\d)\1\1$/.test(pin) || /^(\d{3})\1$/.test(pin)) throw bad_('Mã PIN quá dễ đoán, xin chọn mã khác');
  if (phone && phone.slice(-6) === pin) throw bad_('Không dùng 6 số cuối điện thoại làm mã PIN');
  if (birthYear && pin.indexOf(String(birthYear)) >= 0) throw bad_('Không dùng năm sinh trong mã PIN');
  return pin;
}
function checkProfile_(b){
  var name = cleanText_(b.name, 80);
  if (name.length < 2) throw bad_('Xin nhập họ tên');
  var y = new Date().getFullYear(), by = +b.birthYear;
  if (!(by % 1 === 0) || by < 1900 || by > y) throw bad_('Năm sinh không hợp lệ');
  if (y - by < 18) throw bad_('Người dưới 18 tuổi cần cha mẹ hoặc người giám hộ đăng ký giúp');
  return {name:name, birthYear:by, term:TERMS.indexOf(b.term) >= 0 ? b.term : 'bác', region:['bac','trung','nam'].indexOf(b.region) >= 0 ? b.region : 'trung', gender:['nam','nu',''].indexOf(b.gender) >= 0 ? b.gender : ''};
}
function checkConsent_(c){
  if (!c || typeof c !== 'object' || !c.answers) throw bad_('Thiếu nội dung đồng ý');
  var answers = {}, texts = {};
  CONSENT_KEYS.forEach(function(k){ answers[k] = c.answers[k] === true; if (c.texts && typeof c.texts[k] === 'string') texts[k] = c.texts[k].slice(0, 3000); });
  return {version:cleanText_(c.version, 60) || getSettings_().consentVersion, answers:answers, method:cleanText_(c.method, 60) || 'chạm', texts:texts};
}
function maskPhone_(p){ return p ? p.slice(0, 3) + '****' + p.slice(-3) : ''; }
function shortUa_(ua){
  ua = String(ua || '');
  var os = (/Android [\d.]+/.exec(ua) || [])[0] || (/iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '');
  var br = ((/Edg\/\d+/.exec(ua) || [])[0] || '').replace('Edg', 'Edge') || (/Chrome\/\d+/.exec(ua) || [])[0] || (/Firefox\/\d+/.exec(ua) || [])[0] || (/Safari/.test(ua) ? 'Safari' : '');
  return [os, br].filter(String).join(' · ').slice(0, 80);
}
function fmtVN_(t){ return Utilities.formatDate(new Date(t), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm:ss'); }

/* ================= Cài đặt ================= */
function getSettings_(){
  var r = table_('settings').find(function(x){ return x.key === 'org'; });
  var v = {}; try { v = r ? JSON.parse(r.value) : {}; } catch (e) {}
  var o = {}; Object.keys(DEFAULT_SETTINGS).forEach(function(k){ o[k] = DEFAULT_SETTINGS[k]; }); Object.keys(v).forEach(function(k){ o[k] = v[k]; });
  return o;
}
function saveSettings_(s){ var t = table_('settings'), r = t.find(function(x){ return x.key === 'org'; }); if (r) t.update(r, {value:JSON.stringify(s)}); else t.append({key:'org', value:JSON.stringify(s)}); }
function publicSettings_(){
  var s = getSettings_();
  return {appName:s.appName, orgName:s.orgName, supportPhone:s.supportPhone, registrationOpen:!!s.registrationOpen, demoMode:!!s.demoMode, voiceRecognition:s.voiceRecognition, consentVersion:s.consentVersion, partners:s.partners, minPinLength:6, serverVersion:VERSION};
}

/* ================= Người dùng, phiên, nhật ký ================= */
function userByCode_(code){ return table_('users').find(function(u){ return u.code === String(code || ''); }); }
function lastConsent_(code){ var a = table_('consents').rows().filter(function(c){ return c.code === code; }); return a.length ? a[a.length - 1] : null; }
function publicUser_(u){
  var c = lastConsent_(u.code), cons = null;
  if (c) { cons = JSON.parse(c.answers); cons.version = c.version; cons.method = c.method; cons.ts = +c.created_at; }
  return {code:u.code, role:u.role, name:u.name, birthYear:+u.birthYear, term:u.term, region:u.region, gender:u.gender, phone:u.phone, share:u.share === '1', mustChangePin:u.must_change === '1', createdAt:+u.created_at, consent:cons};
}
function stateOf_(u){
  var r = table_('state').find(function(x){ return x.code === u.code; });
  if (!r) return {data:null, version:0, updatedAt:0};
  var json = r._v.slice(3).map(String).join('');
  var data = null; try { data = json ? JSON.parse(json) : null; } catch (e) {}
  return {data:data, version:+r.version, updatedAt:+r.updated_at};
}
function log_(ctx, action, o){
  o = o || {};
  var u = o.user, t = now_();
  table_('logs').append({ts:t, time:fmtVN_(t), user_code:o.code || (u && u.code) || '', role:o.role || (u && u.role) || '', action:action, target:o.target || '', ok:o.ok === false ? '0' : '1', detail:String(o.detail || '').slice(0, 300), ua:ctx ? ctx.ua : ''});
}
function insertConsent_(code, c){
  table_('consents').append({code:code, version:c.version, answers:JSON.stringify(c.answers), method:c.method, texts:JSON.stringify(c.texts).slice(0, CELL_MAX), created_at:now_()});
  var u = userByCode_(code); table_('users').update(u, {share:c.answers.share ? '1' : '0'});
}
function createSession_(u, ctx, remember){
  var tk = token_(), t = now_(), ttl = u.role === 'admin' ? 8 * 3600e3 : remember ? 30 * 86400e3 : 12 * 3600e3;
  table_('sessions').removeWhere(function(s){ return +s.expires_at < t; });
  table_('sessions').append({token_hash:sha256Hex_(tk), code:u.code, created_at:t, expires_at:t + ttl, last_used:t, last_logged:t, ua:ctx.ua});
  return {token:tk, expiresAt:t + ttl};
}
function authenticate_(token, role){
  if (!token || !/^[A-Za-z0-9_-]{20,200}$/.test(token)) throw httpErr_(401, 'Cần đăng nhập');
  var th = sha256Hex_(token), t = now_(), S = table_('sessions'), s = S.find(function(x){ return x.token_hash === th; });
  if (!s || +s.expires_at < t) { if (s) S.removeWhere(function(x){ return x.token_hash === th; }); throw httpErr_(401, 'Phiên đăng nhập đã hết hạn, xin đăng nhập lại', {code:'expired'}); }
  var u = userByCode_(s.code);
  if (!u) { S.removeWhere(function(x){ return x.code === s.code; }); throw httpErr_(401, 'Phiên đăng nhập đã hết hạn, xin đăng nhập lại', {code:'expired'}); }
  if (u.role === 'admin' && t - +s.last_used > 30 * 60e3) { S.removeWhere(function(x){ return x.token_hash === th; }); throw httpErr_(401, 'Phiên quản trị tự khóa do lâu không thao tác', {code:'expired'}); }
  if (u.status !== 'active') { S.removeWhere(function(x){ return x.code === u.code; }); throw httpErr_(403, 'Tài khoản đang bị khóa. Xin liên hệ đơn vị quản lý.', {code:'locked'}); }
  if (role && u.role !== role) throw httpErr_(403, 'Không có quyền');
  if (t - +s.last_used > 60e3) { S.update(s, {last_used:t}); table_('users').update(u, {last_seen:t}); }
  return {u:u, s:s, th:th};
}
function checkLogin_(ctx, u, secret, isAdmin){
  var t = now_(), act = isAdmin ? 'admin_login' : 'login', U = table_('users');
  if (u.status !== 'active') { log_(ctx, act, {user:u, ok:false, detail:'tài khoản bị khóa'}); throw httpErr_(403, 'Tài khoản đang bị khóa. Xin liên hệ đơn vị quản lý.', {code:'locked'}); }
  if (+u.lock_until > t) { var min = Math.ceil((+u.lock_until - t) / 60000); log_(ctx, act, {user:u, ok:false, detail:'đang khóa tạm'}); throw httpErr_(429, 'Nhập sai nhiều lần. Xin thử lại sau ' + min + ' phút.', {code:'cooldown', minutes:min}); }
  if (verifySecret_(secret, u.secret)) return true;
  var fails = +u.failed + 1, patch = {failed:fails, lock_until:fails % 5 === 0 ? t + 15 * 60e3 : 0};
  if (!isAdmin && fails >= 15) { patch.status = 'locked'; patch.lock_reason = 'Nhập sai mã PIN quá nhiều lần'; }
  U.update(u, patch);
  log_(ctx, act, {user:u, ok:false, detail:'sai ' + (isAdmin ? 'mật khẩu' : 'mã PIN') + ' lần ' + fails});
  if (patch.status === 'locked') throw httpErr_(403, 'Nhập sai quá nhiều lần, tài khoản đã bị khóa. Xin liên hệ đơn vị quản lý.', {code:'locked'});
  if (patch.lock_until) throw httpErr_(429, 'Nhập sai 5 lần. Xin thử lại sau 15 phút.', {code:'cooldown', minutes:15});
  var left = 5 - (fails % 5);
  throw httpErr_(401, (isAdmin ? 'Số điện thoại hoặc mật khẩu' : 'Số điện thoại hoặc mã PIN') + ' không đúng. Còn ' + left + ' lần thử.', {code:'wrong', left:left});
}
function deleteUser_(u){
  ['sessions','state','records','consents'].forEach(function(k){ table_(k).removeWhere(function(r){ return r.code === u.code; }); });
  table_('users').removeWhere(function(r){ return r.code === u.code; });
}
function recordsOf_(u, limit, type){
  var a = table_('records').rows().filter(function(r){ return r.code === u.code && (!type || r.type === type); });
  a.sort(function(x, y){ return +y.ts - +x.ts; });
  return a.slice(0, limit).map(function(r){ var d = null; try { d = JSON.parse(r.data); } catch (e) {} return {id:r.id, type:r.type, ts:new Date(+r.ts).toISOString(), data:d}; });
}
function adminCreateOrReset_(phone, password, reset){
  if (String(password || '').length < 12) throw new Error('Mật khẩu cần ít nhất 12 ký tự.');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var U = table_('users'), ph = phoneHash_(phone), ex = U.find(function(u){ return u.phone_hash === ph; });
    if (!reset && ex) throw new Error('Số điện thoại này đã có tài khoản.');
    if (reset && (!ex || ex.role !== 'admin')) throw new Error('Không có tài khoản quản trị với số này.');
    if (reset) { U.update(ex, {secret:hashSecret_(password), failed:0, lock_until:0, status:'active'}); table_('sessions').removeWhere(function(s){ return s.code === ex.code; }); log_(null, 'admin_password', {code:ex.code, role:'admin', detail:'đặt lại từ menu Google Sheet'}); return; }
    var n = U.rows().filter(function(u){ return u.role === 'admin'; }).length + 1, code = 'QT' + ('000' + n).slice(-4);
    U.append({code:code, role:'admin', phone_hash:ph, phone:phone, name:'Quản trị', birthYear:1980, term:'anh', region:'trung', gender:'', secret:hashSecret_(password), status:'active', lock_reason:'', failed:0, lock_until:0, must_change:0, share:0, created_at:now_(), last_login:'', last_seen:''});
    log_(null, 'admin_create', {code:code, role:'admin', detail:'tạo từ menu Google Sheet'});
  } finally { lock.releaseLock(); }
}
function nextUserCode_(){
  var max = 1;
  table_('users').rows().forEach(function(u){ var m = /^BN(\d+)$/.exec(u.code); if (m) max = Math.max(max, +m[1]); });
  var pr = PropertiesService.getScriptProperties(), last = +(pr.getProperty('LAST_BN') || 1);
  var n = Math.max(max, last) + 1; pr.setProperty('LAST_BN', String(n));
  return 'BN' + ('00000' + n).slice(-6);
}

/* ================= Định tuyến API ================= */
function parsePath_(p){
  var i = String(p || '').indexOf('?'), path = i >= 0 ? p.slice(0, i) : String(p || ''), q = {};
  if (i >= 0) p.slice(i + 1).split('&').forEach(function(kv){ if (!kv) return; var j = kv.indexOf('='); var k = decodeURIComponent((j >= 0 ? kv.slice(0, j) : kv).replace(/\+/g, ' ')); q[k] = decodeURIComponent((j >= 0 ? kv.slice(j + 1) : '').replace(/\+/g, ' ')); });
  return {path:path, q:q};
}
function route_(m, p, token, b, ctx){
  var P = parsePath_(p), path = P.path, q = P.q, mm, u, a, t;
  var key = m + ' ' + path;
  if (key === 'GET /api/health') return {ok:true, version:VERSION};
  if (key === 'GET /api/public/settings') return publicSettings_();

  if (key === 'POST /api/auth/register') {
    var s = getSettings_();
    if (!s.registrationOpen) throw httpErr_(403, 'Đơn vị tạm ngừng nhận đăng ký mới');
    var prof = checkProfile_(b), phone = normPhone_(b.phone); checkPin_(b.pin, phone, prof.birthYear); var consent = checkConsent_(b.consent);
    if (!consent.answers.base) throw bad_('Cần đồng ý mục “Dùng dịch vụ và lưu dữ liệu” để đăng ký');
    var ph = phoneHash_(phone);
    if (table_('users').find(function(x){ return x.phone_hash === ph; })) { log_(ctx, 'register', {ok:false, detail:'trùng số ' + maskPhone_(phone)}); throw httpErr_(409, 'Số điện thoại này đã đăng ký. Xin đăng nhập, hoặc liên hệ đơn vị nếu quên mã PIN.', {code:'exists'}); }
    var code = nextUserCode_(); t = now_();
    table_('users').append({code:code, role:'user', phone_hash:ph, phone:phone, name:prof.name, birthYear:prof.birthYear, term:prof.term, region:prof.region, gender:prof.gender, secret:hashSecret_(b.pin), status:'active', lock_reason:'', failed:0, lock_until:0, must_change:0, share:0, created_at:t, last_login:t, last_seen:t});
    insertConsent_(code, consent);
    u = userByCode_(code);
    var sess = createSession_(u, ctx, b.remember !== false);
    log_(ctx, 'register', {user:u, detail:'đồng ý: ' + CONSENT_KEYS.filter(function(k){ return consent.answers[k]; }).join(',')});
    return merge_(sess, {user:publicUser_(userByCode_(code)), state:stateOf_(u), settings:publicSettings_()});
  }
  if (key === 'POST /api/auth/login' || key === 'POST /api/auth/admin-login') {
    var isAdmin = key === 'POST /api/auth/admin-login', phone2;
    try { phone2 = normPhone_(b.phone); } catch (e) { throw bad_('Số điện thoại không hợp lệ'); }
    var ph2 = phoneHash_(phone2);
    u = table_('users').find(function(x){ return x.phone_hash === ph2 && x.role === (isAdmin ? 'admin' : 'user'); });
    var secret = String(isAdmin ? b.password || '' : b.pin || '');
    if (!u) { verifySecret_(secret, hashSecret_('x')); log_(ctx, isAdmin ? 'admin_login' : 'login', {ok:false, role:isAdmin ? 'admin' : 'user', detail:isAdmin ? 'sai tài khoản' : 'số chưa đăng ký ' + maskPhone_(phone2)}); throw httpErr_(401, isAdmin ? 'Số điện thoại hoặc mật khẩu không đúng.' : 'Số điện thoại hoặc mã PIN không đúng.', {code:'wrong'}); }
    checkLogin_(ctx, u, secret, isAdmin);
    t = now_(); table_('users').update(u, {failed:0, lock_until:0, last_login:t, last_seen:t});
    var sess2 = createSession_(u, ctx, isAdmin ? false : b.remember !== false);
    log_(ctx, isAdmin ? 'admin_login' : 'login', {user:u, detail:b.voice ? 'có dùng giọng nói' : ''});
    return isAdmin ? merge_(sess2, {user:publicUser_(u), settings:getSettings_()}) : merge_(sess2, {user:publicUser_(u), state:stateOf_(u), settings:publicSettings_()});
  }
  if (key === 'POST /api/auth/logout') { a = authenticate_(token); table_('sessions').removeWhere(function(x){ return x.token_hash === a.th; }); log_(ctx, a.u.role === 'admin' ? 'admin_logout' : 'logout', {user:a.u}); return {ok:true}; }

  /* ----- Người dùng ----- */
  if (key === 'GET /api/me') {
    a = authenticate_(token, 'user');
    if (now_() - +a.s.last_logged > 30 * 60e3) { table_('sessions').update(a.s, {last_logged:now_()}); log_(ctx, 'open_app', {user:a.u}); }
    return {user:publicUser_(a.u), state:stateOf_(a.u), settings:publicSettings_()};
  }
  if (key === 'PUT /api/me/state') {
    a = authenticate_(token, 'user');
    if (!b || typeof b.data !== 'object' || b.data === null || Array.isArray(b.data)) throw bad_('Dữ liệu không hợp lệ');
    var cur = stateOf_(a.u);
    if (typeof b.baseVersion === 'number' && b.baseVersion !== cur.version) throw httpErr_(409, 'Dữ liệu vừa được cập nhật từ máy khác', {code:'conflict', state:cur});
    var json = JSON.stringify(b.data);
    if (json.length > CELL_MAX * 20) throw httpErr_(413, 'Dữ liệu quá lớn');
    var chunks = []; for (var i = 0; i < json.length; i += CELL_MAX) chunks.push(json.slice(i, i + CELL_MAX));
    var v = cur.version + 1, T = table_('state'), row = T.find(function(x){ return x.code === a.u.code; });
    var vals = [a.u.code, String(v), String(now_())].concat(chunks).map(tx_);
    if (row) { var w = Math.max(vals.length, row._v.length); while (vals.length < w) vals.push(''); T.sheet.getRange(row._r, 1, 1, w).setValues([vals]); }
    else T.sheet.appendRow(vals);
    TCACHE.state = null;
    return {version:v};
  }
  if (key === 'POST /api/me/records') {
    a = authenticate_(token, 'user');
    var list = Array.isArray(b.records) ? b.records : [];
    if (!list.length || list.length > 200) throw bad_('Số bản ghi không hợp lệ');
    var R = table_('records'), have = {}; R.rows().forEach(function(r){ if (r.code === a.u.code) have[r.id] = 1; });
    var rows = [], tnow = now_();
    list.forEach(function(r){
      if (!r || !/^[0-9a-f]{16}$/.test(r.id) || RECORD_TYPES.indexOf(r.type) < 0 || have[r.id]) return;
      var ts = Date.parse(r.ts); if (isNaN(ts) || ts > tnow + 86400e3) return;
      var d = JSON.stringify(r.data === undefined ? null : r.data); if (d.length > CELL_MAX) return;
      have[r.id] = 1; rows.push([a.u.code, r.id, r.type, String(ts), d, String(tnow)].map(tx_));
    });
    if (rows.length) R.sheet.getRange(R.sheet.getLastRow() + 1, 1, rows.length, 6).setValues(rows);
    TCACHE.records = null;
    return {ok:true, added:rows.length, accepted:list.map(function(r){ return r && r.id; }).filter(String)};
  }
  if (key === 'GET /api/me/records') { a = authenticate_(token, 'user'); return {records:recordsOf_(a.u, Math.min(1000, +q.limit || 200), RECORD_TYPES.indexOf(q.type) >= 0 ? q.type : '')}; }
  if (key === 'PUT /api/me/profile') {
    a = authenticate_(token, 'user');
    var pr = checkProfile_({name:b.name !== undefined ? b.name : a.u.name, birthYear:b.birthYear !== undefined ? b.birthYear : +a.u.birthYear, term:b.term || a.u.term, region:b.region || a.u.region, gender:b.gender !== undefined ? b.gender : a.u.gender});
    table_('users').update(a.u, pr); log_(ctx, 'profile_update', {user:a.u});
    return {user:publicUser_(userByCode_(a.u.code))};
  }
  if (key === 'POST /api/me/consent') {
    a = authenticate_(token, 'user'); var c = checkConsent_(b);
    if (!c.answers.base) throw bad_('Muốn rút lại đồng ý dùng dịch vụ, xin chọn “Xóa tài khoản”');
    insertConsent_(a.u.code, c); log_(ctx, 'consent_update', {user:a.u, detail:'đồng ý: ' + CONSENT_KEYS.filter(function(k){ return c.answers[k]; }).join(',')});
    return {user:publicUser_(userByCode_(a.u.code))};
  }
  if (key === 'POST /api/me/pin') {
    a = authenticate_(token, 'user');
    if (a.u.must_change !== '1') checkLogin_(ctx, a.u, String(b.oldPin || ''), false);
    checkPin_(b.newPin, a.u.phone, +a.u.birthYear);
    table_('users').update(a.u, {secret:hashSecret_(b.newPin), must_change:0, failed:0});
    table_('sessions').removeWhere(function(x){ return x.code === a.u.code && x.token_hash !== a.th; });
    log_(ctx, 'pin_change', {user:a.u}); return {ok:true};
  }
  if (key === 'GET /api/me/export') {
    a = authenticate_(token, 'user'); log_(ctx, 'export_self', {user:a.u});
    var cons = table_('consents').rows().filter(function(c){ return c.code === a.u.code; }).map(function(c){ return {version:c.version, answers:JSON.parse(c.answers), method:c.method, ts:new Date(+c.created_at).toISOString()}; });
    var logs = table_('logs').rows().filter(function(l){ return l.user_code === a.u.code || l.target === a.u.code; }).slice(-1000).reverse().map(function(l){ return {ts:new Date(+l.ts).toISOString(), action:l.action, ok:+l.ok, detail:l.detail}; });
    return {format:'bmelder-export', version:2, exportedAt:new Date().toISOString(), user:publicUser_(a.u), state:stateOf_(a.u).data, records:recordsOf_(a.u, 100000, ''), consents:cons, accessLog:logs};
  }
  if (key === 'DELETE /api/me') {
    a = authenticate_(token, 'user'); checkLogin_(ctx, a.u, String(b.pin || ''), false);
    deleteUser_(a.u); log_(ctx, 'self_delete', {code:a.u.code, role:'user', detail:'người dùng tự xóa tài khoản và dữ liệu'}); return {ok:true};
  }

  /* ----- Quản trị ----- */
  if (key === 'GET /api/admin/overview') {
    authenticate_(token, 'admin');
    var d0 = new Date(); d0.setHours(0, 0, 0, 0); var t0 = d0.getTime();
    var us = table_('users').rows().filter(function(x){ return x.role === 'user'; }), lg = table_('logs').rows().filter(function(l){ return +l.ts >= t0; });
    return {users:{total:us.length, active:us.filter(function(x){ return x.status === 'active'; }).length, locked:us.filter(function(x){ return x.status === 'locked'; }).length, sharing:us.filter(function(x){ return x.share === '1'; }).length},
      today:{logins:lg.filter(function(l){ return l.action === 'login' && l.ok === '1'; }).length, failed:lg.filter(function(l){ return l.ok === '0'; }).length, registers:lg.filter(function(l){ return l.action === 'register' && l.ok === '1'; }).length, active:us.filter(function(x){ return +x.last_seen >= t0; }).length}, serverVersion:VERSION};
  }
  if (key === 'GET /api/admin/users') {
    authenticate_(token, 'admin');
    var cnt = {}; table_('records').rows().forEach(function(r){ cnt[r.code] = (cnt[r.code] || 0) + 1; });
    return {users:table_('users').rows().filter(function(x){ return x.role === 'user'; }).reverse().map(function(x){ return {code:x.code, name:x.name, birthYear:+x.birthYear, region:x.region, term:x.term, phone:x.phone, status:x.status, lockReason:x.lock_reason, failed:+x.failed, lockUntil:+x.lock_until > now_() ? +x.lock_until : 0, mustChangePin:x.must_change === '1', share:x.share === '1', createdAt:+x.created_at, lastLoginAt:+x.last_login || null, lastSeenAt:+x.last_seen || null, records:cnt[x.code] || 0}; })};
  }
  if ((mm = path.match(/^\/api\/admin\/users\/([A-Z0-9]+)(\/[a-z-]+)?$/))) {
    a = authenticate_(token, 'admin');
    u = userByCode_(mm[1]); if (!u || u.role !== 'user') throw httpErr_(404, 'Không tìm thấy người dùng');
    var sub = mm[2] || '';
    if (m === 'POST' && sub === '/lock') { var reason = cleanText_(b.reason, 200) || 'Quản trị khóa'; table_('users').update(u, {status:'locked', lock_reason:reason}); table_('sessions').removeWhere(function(x){ return x.code === u.code; }); log_(ctx, 'admin_lock', {user:a.u, target:u.code, detail:reason}); return {ok:true}; }
    if (m === 'POST' && sub === '/unlock') { table_('users').update(u, {status:'active', lock_reason:'', failed:0, lock_until:0}); log_(ctx, 'admin_unlock', {user:a.u, target:u.code}); return {ok:true}; }
    if (m === 'POST' && sub === '/reset-pin') {
      var temp; do { temp = ('00000' + Math.floor(Math.random() * 1e6)).slice(-6); } while (WEAK.indexOf(temp) >= 0 || /^(\d)\1{5}$/.test(temp));
      table_('users').update(u, {secret:hashSecret_(temp), must_change:1, failed:0, lock_until:0, status:'active', lock_reason:''});
      table_('sessions').removeWhere(function(x){ return x.code === u.code; }); log_(ctx, 'admin_reset_pin', {user:a.u, target:u.code}); return {tempPin:temp};
    }
    if (m === 'DELETE' && sub === '') { if (b.confirm !== u.code) throw bad_('Gõ đúng mã người dùng để xác nhận xóa'); deleteUser_(u); log_(ctx, 'admin_delete', {user:a.u, target:u.code, detail:'xóa tài khoản và toàn bộ dữ liệu'}); return {ok:true}; }
    if (m === 'GET' && sub === '/data') {
      if (u.share !== '1') { log_(ctx, 'admin_view_data', {user:a.u, target:u.code, ok:false, detail:'chưa đồng ý chia sẻ'}); throw httpErr_(403, 'Người dùng chưa đồng ý chia sẻ dữ liệu sức khỏe với đơn vị', {code:'no-consent'}); }
      log_(ctx, 'admin_view_data', {user:a.u, target:u.code}); return {user:publicUser_(u), state:stateOf_(u).data, records:recordsOf_(u, 500, '')};
    }
    throw httpErr_(404, 'Không có API này');
  }
  if (key === 'GET /api/admin/logs' || key === 'GET /api/admin/logs.csv') {
    a = authenticate_(token, 'admin');
    var code2 = (q.code || '').toUpperCase(), from = q.from ? Date.parse(q.from) : NaN, to = q.to ? Date.parse(q.to) : NaN;
    var all = table_('logs').rows().filter(function(l){
      return (!code2 || l.user_code === code2 || l.target === code2) && (!q.action || l.action === q.action) && (q.ok !== '0' || l.ok === '0') && (isNaN(from) || +l.ts >= from) && (isNaN(to) || +l.ts < to + 86400e3);
    }).reverse().map(function(l){ return {id:l._r, ts:+l.ts, user_code:l.user_code, role:l.role, action:l.action, target:l.target, ok:+l.ok, detail:l.detail, ip:'', ua:l.ua}; });
    if (key === 'GET /api/admin/logs.csv') {
      log_(ctx, 'admin_export_logs', {user:a.u, detail:all.length + ' dòng'});
      var cell = function(v){ var s2 = String(v === undefined || v === null ? '' : v); return /^[=+\-@]/.test(s2) ? '"\'' + s2.replace(/"/g, '""') + '"' : '"' + s2.replace(/"/g, '""') + '"'; };
      return {__csv:'Thời điểm,Tài khoản thực hiện,Vai trò,Hành động,Đối tượng,Thành công,Chi tiết,Thiết bị\n' + all.slice(0, 50000).map(function(r){ return [new Date(r.ts).toISOString(), r.user_code, r.role, r.action, r.target, r.ok ? 'có' : 'không', r.detail, r.ua].map(cell).join(','); }).join('\n')};
    }
    var size = Math.min(200, +q.size || 50), page = Math.max(1, +q.page || 1);
    return {total:all.length, page:page, size:size, rows:all.slice((page - 1) * size, page * size)};
  }
  if (key === 'GET /api/admin/settings') { authenticate_(token, 'admin'); return getSettings_(); }
  if (key === 'PUT /api/admin/settings') {
    a = authenticate_(token, 'admin'); var curS = getSettings_();
    var partners = (Array.isArray(b.partners) ? b.partners : []).slice(0, 50).map(function(x){ return {id:typeof x.id === 'string' && /^[a-z0-9]{4,20}$/.test(x.id) ? x.id : Utilities.getUuid().replace(/-/g, '').slice(0, 8), name:cleanText_(x.name, 120), phone:cleanText_(x.phone, 20).replace(/[^0-9+]/g, ''), license:cleanText_(x.license, 60), services:(Array.isArray(x.services) ? x.services : []).filter(function(s){ return ['xn','vltl','dd'].indexOf(s) >= 0; })}; }).filter(function(x){ return x.name; });
    var ns = merge_(curS, {appName:cleanText_(b.appName, 40) || curS.appName, orgName:cleanText_(b.orgName, 120), supportPhone:cleanText_(b.supportPhone, 20).replace(/[^0-9+]/g, ''), registrationOpen:b.registrationOpen !== false, demoMode:!!b.demoMode, voiceRecognition:b.voiceRecognition === 'off' ? 'off' : 'browser', consentVersion:cleanText_(b.consentVersion, 60) || curS.consentVersion, partners:partners});
    saveSettings_(ns); log_(ctx, 'admin_settings', {user:a.u}); return ns;
  }
  if (key === 'POST /api/admin/password') {
    a = authenticate_(token, 'admin');
    if (!verifySecret_(String(b.oldPassword || ''), a.u.secret)) { log_(ctx, 'admin_password', {user:a.u, ok:false}); throw bad_('Mật khẩu hiện tại không đúng'); }
    if (String(b.newPassword || '').length < 12) throw bad_('Mật khẩu mới cần ít nhất 12 ký tự');
    table_('users').update(a.u, {secret:hashSecret_(b.newPassword)});
    table_('sessions').removeWhere(function(x){ return x.code === a.u.code && x.token_hash !== a.th; });
    log_(ctx, 'admin_password', {user:a.u}); return {ok:true};
  }
  throw httpErr_(404, 'Không có API này');
}
function merge_(a, b){ var o = {}; Object.keys(a).forEach(function(k){ o[k] = a[k]; }); Object.keys(b).forEach(function(k){ o[k] = b[k]; }); return o; }

/* ================= Điểm vào Web App ================= */
function out_(status, data){
  var body = data && data.__csv !== undefined ? {s:status, csv:data.__csv} : {s:status, d:data};
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}
function doGet(){ return out_(200, {ok:true, version:VERSION, note:'BMElder Care API (Google Sheet). Giao diện gọi bằng POST.'}); }
function doPost(e){
  var req; try { req = JSON.parse(e.postData.contents); } catch (x) { return out_(400, {error:'Yêu cầu không hợp lệ'}); }
  var ctx = {ua:shortUa_(req.ua)}, m = String(req.m || 'GET').toUpperCase(), p = String(req.p || '');
  var needLock = !(m === 'GET' && (p === '/api/health' || p === '/api/public/settings'));
  var lock = needLock ? LockService.getScriptLock() : null;
  TCACHE = {};
  try {
    if (lock && !lock.tryLock(25000)) return out_(503, {error:'Hệ thống đang bận, xin thử lại sau ít giây'});
    return out_(200, route_(m, p, req.t ? String(req.t) : '', req.b && typeof req.b === 'object' ? req.b : {}, ctx));
  } catch (err) {
    if (err.httpStatus) return out_(err.httpStatus, merge_({error:err.message}, err.extra || {}));
    console.error(err && err.stack || err);
    return out_(500, {error:'Lỗi máy chủ'});
  } finally {
    if (lock) { try { SpreadsheetApp.flush(); } catch (x) {} lock.releaseLock(); }
  }
}
