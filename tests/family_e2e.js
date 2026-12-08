// E2E máy chủ v2.2: người nhà (push miễn phí) + Zalo ZBS (giả lập API Zalo, làm mới token, mẫu tin)
const https = require('https'), crypto = require('crypto'), fs = require('fs'), ece = require('http_ece');
const API = 'http://localhost:8787', H = {'Content-Type':'application/json', Origin:'http://localhost:8800'};
const call = async (m, p, body, tok) => { const r = await fetch(API + p, {method:m, headers:{...H, ...(tok ? {Authorization:'Bearer ' + tok} : {})}, body:body ? JSON.stringify(body) : undefined}); const j = await r.json(); if (!r.ok) { const e = new Error(p + ' ' + r.status + ' ' + JSON.stringify(j)); e.status = r.status; throw e; } return j; };
let fail = 0; const ok = (c, m, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + m + (i ? ' — ' + String(i).slice(0, 230) : '')); if (!c) fail++; };
const mk = () => { const e = crypto.createECDH('prime256v1'); e.generateKeys(); return {ecdh:e, auth:crypto.randomBytes(16)}; };
const fam = mk(), pushGot = [], zalo = {oauth:[], send:[]};
const tls = {key:fs.readFileSync('k.pem'), cert:fs.readFileSync('c.pem')};
https.createServer(tls, (req, res) => { const ch = []; req.on('data', c => ch.push(c)); req.on('end', () => {
  try { pushGot.push({path:req.url, msg:JSON.parse(ece.decrypt(Buffer.concat(ch), {version:'aes128gcm', privateKey:fam.ecdh, authSecret:fam.auth}).toString())}); } catch (e) { pushGot.push({err:e.message}); }
  res.writeHead(201); res.end(); }); }).listen(8443);
let tokN = 0;
https.createServer(tls, (req, res) => { const ch = []; req.on('data', c => ch.push(c)); req.on('end', () => {
  const body = Buffer.concat(ch).toString();
  if (req.url === '/oauth') { const f = Object.fromEntries(new URLSearchParams(body)); zalo.oauth.push({f, secret:req.headers.secret_key}); tokN++;
    res.writeHead(200, {'Content-Type':'application/json'}); return res.end(JSON.stringify({access_token:'AT' + tokN, refresh_token:'RT' + tokN, expires_in:'90000'})); }
  zalo.send.push({path:req.url, token:req.headers.access_token, j:JSON.parse(body)});
  res.writeHead(200, {'Content-Type':'application/json'}); res.end(JSON.stringify({error:0, message:'Success', data:{msg_id:'m' + zalo.send.length}}));
}); }).listen(8444);
const wait = async (pred, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms && !pred()) await new Promise(r => setTimeout(r, 500)); return pred(); };
(async () => {
  const vnMin = (() => { const p = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Ho_Chi_Minh', hour:'2-digit', minute:'2-digit', hourCycle:'h23'}).format(new Date()).split(':').map(Number); return p[0] * 60 + p[1]; })();
  const hm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const day = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Ho_Chi_Minh'}).format(new Date());
  const reg = async (family) => (await call('POST', '/api/auth/register', {name:'Phạm Thị Nhắc', birthYear:1948, term:'bà', region:'trung', phone:'0906' + String(Date.now()).slice(-6), pin:'482915', remember:true,
    consent:{version:'v', method:'chạm', answers:{base:true, share:true, family}, texts:{}}})).token;
  const tok = await reg(true), noFam = await reg(false);
  const k = await call('GET', '/api/push/key'); ok(k.zalo === true && k.family === true, 'Máy chủ báo hỗ trợ người nhà + Zalo đã cấu hình');
  let e1 = null; try { await call('POST', '/api/family/invite', {label:'x'}, noFam); } catch (e) { e1 = e; }
  ok(e1 && e1.status === 400, 'Chưa đồng ý mục “Liên hệ người nhà” → không tạo được mã mời');
  const inv = await call('POST', '/api/family/invite', {label:'Con gái Lan'}, tok);
  ok(/^[2-9A-HJ-NP-Z]{8}$/.test(inv.code), 'Mã mời 8 ký tự, không có ký tự dễ nhầm', inv.code);
  const info = await call('GET', '/api/family/invite/' + inv.code.toLowerCase());
  ok(info.name === 'Bà Nhắc' && info.label === 'Con gái Lan', 'Tra mã mời (không cần đăng nhập, không phân biệt hoa thường)', JSON.stringify(info));
  let e2 = null; try { await call('POST', '/api/family/join', {code:inv.code, sub:{endpoint:'https://evil.example/x', keys:{p256dh:fam.ecdh.getPublicKey('base64url'), auth:fam.auth.toString('base64url')}}}); } catch (e) { e2 = e; }
  ok(e2 && e2.status === 400, 'Từ chối endpoint lạ khi tham gia');
  const sub = {endpoint:'https://localhost:8443/fam/1', keys:{p256dh:fam.ecdh.getPublicKey('base64url'), auth:fam.auth.toString('base64url')}};
  const j = await call('POST', '/api/family/join', {code:inv.code, sub, label:'Lan'});
  ok(j.ok && j.name === 'Bà Nhắc' && j.id && j.secret, 'Máy người nhà tham gia, nhận id + khóa riêng để tự rút');
  let e3 = null; try { await call('POST', '/api/family/join', {code:inv.code, sub}); } catch (e) { e3 = e; }
  ok(e3 && e3.status === 404, 'Mã mời chỉ dùng 1 lần');
  // Lịch: liều A đến giờ đã 25 phút (quá 20 → báo người nhà); liều B ở 22:59 chưa tới
  const me = await call('GET', '/api/me', null, tok);
  const st = {v:2, times:{sang:hm(vnMin - 25), toi:'23:59'}, famEscalate:20, zaloSelf:true, zaloFamily:true, family:{label:'Con gái Lan', phone:'0905 111 222'},
    meds:[{id:'a', name:'Amlodipin', strength:'5', unit:'mg', dose:1, form:'viên', slots:['sang'], meal:'', days:0, start:'2026-12-01'},
          {id:'b', name:'Metformin', strength:'500', unit:'mg', dose:1, form:'viên', slots:['sang', 'toi'], meal:'', days:0, start:'2026-12-01'}], doses:{}, vitals:[], checkins:[], homecare:[]};
  await call('PUT', '/api/me/state', {baseVersion:me.state.version || 0, data:st}, tok);
  console.log('… chờ bộ lập lịch (≤ 35 giây)');
  await wait(() => pushGot.some(p => p.msg && /chưa xác nhận/.test(p.msg.t)) && zalo.send.length >= 2, 40000);
  const fp = pushGot.find(p => p.msg && /chưa xác nhận/.test(p.msg.t));
  ok(fp && fp.msg.t === '⚠️ Bà Nhắc chưa xác nhận uống thuốc' && /quá 2\d phút/.test(fp.msg.b) && /2 loại/.test(fp.msg.b), 'Quá 20 phút → đẩy tới máy người nhà', fp && JSON.stringify(fp.msg));
  const q = fp && new URLSearchParams(fp.msg.url.split('#')[1]);
  ok(q && q.get('n') === 'Bà Nhắc' && /^0906\d{6}$/.test(q.get('p')) && !/Amlodipin|Metformin/.test(JSON.stringify(fp.msg)), 'Thông báo người nhà có tên gọi + số để gọi lại, KHÔNG có tên thuốc');
  ok(zalo.oauth.length === 1 && zalo.oauth[0].f.grant_type === 'refresh_token' && zalo.oauth[0].f.refresh_token === 'RT_INIT' && zalo.oauth[0].secret === 'SK_TEST', 'Zalo: làm mới token đúng chuẩn OAuth v4 (secret_key ở header)');
  const zp = zalo.send.find(s => s.j.template_id === 'TPL_P'), zf = zalo.send.find(s => s.j.template_id === 'TPL_F');
  ok(zp && /^84906\d{6}$/.test(zp.j.phone) && zp.j.template_data.ten === 'Bà Nhắc' && zp.j.template_data.so_thuoc === '2' && zp.token === 'AT1', 'Zalo cho người dùng: số 84…, mẫu TPL_P, dữ liệu mẫu đúng', zp && JSON.stringify(zp.j));
  ok(zf && zf.j.phone === '84905111222' && zf.j.template_data.ten_nguoi_benh === 'Bà Nhắc' && +zf.j.template_data.so_phut >= 20, 'Zalo cho người nhà: số đã lưu khi đăng ký (chuẩn hóa 84…), mẫu TPL_F', zf && JSON.stringify(zf.j));
  ok(zalo.send.every(s => !/Amlodipin|Metformin/.test(JSON.stringify(s.j))), 'Tin Zalo không chứa tên thuốc');
  const n1 = pushGot.length, z1 = zalo.send.length;
  await new Promise(r => setTimeout(r, 32000));
  ok(pushGot.length === n1 && zalo.send.length === z1, 'Lần quét sau không gửi trùng (push lẫn Zalo)');
  // Bác xác nhận → người nhà nhận “đã xác nhận”
  const me2 = await call('GET', '/api/me', null, tok); const s2 = me2.state.data; const ts = new Date().toISOString();
  s2.doses = {[day + '|a|sang']:{status:'taken', ts}, [day + '|b|sang']:{status:'taken', ts}};
  await call('PUT', '/api/me/state', {baseVersion:me2.state.version, data:s2}, tok);
  await wait(() => pushGot.some(p => p.msg && /đã xác nhận/.test(p.msg.t)), 40000);
  const okp = pushGot.find(p => p.msg && /đã xác nhận/.test(p.msg.t));
  ok(okp && okp.msg.t === '✅ Bà Nhắc đã xác nhận uống thuốc' && /xác nhận lúc \d\d:\d\d/.test(okp.msg.b), 'Sau khi bác uống → báo người nhà “đã xác nhận”', okp && okp.msg.b);
  const dev = await call('GET', '/api/family/devices', null, tok);
  ok(dev.devices.length === 1 && dev.devices[0].label === 'Lan' && dev.log.some(l => l.channel === 'zalo' && l.ok) && dev.log.some(l => l.channel === 'push-family' && l.kind === 'fam' && l.ok), 'Người dùng xem được máy người nhà + nhật ký gửi', dev.log.map(l => l.channel + ':' + l.kind + ':' + l.ok).join(' '));
  const lv = await call('POST', '/api/family/leave', {id:j.id, secret:'sai'}); const lv2 = await call('POST', '/api/family/leave', {id:j.id, secret:j.secret});
  ok(!lv.ok && lv2.ok && (await call('GET', '/api/family/devices', null, tok)).devices.length === 0, 'Người nhà tự rút: sai khóa bị từ chối, đúng khóa thì gỡ được');
  // Rút đồng ý → xóa liên kết
  const inv2 = await call('POST', '/api/family/invite', {}, tok); await call('POST', '/api/family/join', {code:inv2.code, sub});
  await call('POST', '/api/me/consent', {version:'v', method:'chạm', answers:{base:true, share:true, family:false}, texts:{}}, tok);
  ok((await call('GET', '/api/family/devices', null, tok)).devices.length === 0, 'Rút đồng ý “Liên hệ người nhà” → tự gỡ mọi máy người nhà');
  console.log(fail ? fail + ' FAILED' : 'ALL PASSED'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
