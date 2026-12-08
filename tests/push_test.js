const crypto = require('crypto'), fs = require('fs'), ece = require('http_ece');
const src = fs.readFileSync(process.argv[2], 'utf8');
const grab = n => { const i = src.indexOf('function ' + n + '('); let d = 0; const m0 = /\)\s*\{/g; m0.lastIndex = i; const st0 = m0.exec(src).index + m0.exec.length - 1; for (let k = src.indexOf('{', st0); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}' && !--d) return src.slice(i, k + 1); } };
const consts = ["const PUSH_DEFAULT_TIMES", "const PUSH_HOSTS"].map(c => { const i = src.indexOf(c); return src.slice(i, src.indexOf('\n', i)); }).join('\n');
const f = new Function('crypto', 'now', 'ENV', consts + '\nconst b64u = b => Buffer.from(b).toString("base64url");\n' + ['hkdf', 'encryptPush', 'vapidHeader', 'tzParts', 'dosesDue', 'pushEndpointOk'].map(grab).join('\n') + '; return {encryptPush, vapidHeader, dosesDue, pushEndpointOk};')(crypto, Date.now, {});
let fail = 0; const ok = (c, m, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + m + (i ? ' — ' + i : '')); if (!c) fail++; };
// 1. RFC 8291 Phụ lục A
const V = {asPriv:'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', uaPriv:'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94', uaPub:'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', salt:'DGv6ra1nlYgDCS1FRnbzlw', auth:'BTBZMqHH6r4Tts7J_aSIgg',
  body:'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'};
const out = f.encryptPush('When I grow up, I want to be a watermelon', V.uaPub, V.auth, {asPrivate:V.asPriv, salt:V.salt});
ok(out.toString('base64url') === V.body, 'Khớp từng byte vector RFC 8291 Phụ lục A', out.length + ' byte');
// 2. Giải mã bằng thư viện độc lập http_ece (phía trình duyệt)
const ua = crypto.createECDH('prime256v1'); ua.generateKeys(); const authS = crypto.randomBytes(16);
const msg = JSON.stringify({t:'💊 Đến giờ uống thuốc', b:'Liều sáng 07:00 — 3 loại thuốc.'});
const enc = f.encryptPush(msg, ua.getPublicKey('base64url'), authS.toString('base64url'));
const dec = ece.decrypt(enc, {version:'aes128gcm', privateKey:ua, authSecret:authS});
ok(dec.toString() === msg, 'http_ece giải mã đúng nội dung tiếng Việt có emoji');
// 3. VAPID JWT ES256 kiểm bằng khóa công khai
const {privateKey} = crypto.generateKeyPairSync('ec', {namedCurve:'prime256v1'}); const jwk = privateKey.export({format:'jwk'});
const keys = {key:privateKey, publicKey:Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url')};
const h = f.vapidHeader('https://fcm.googleapis.com/fcm/send/abc', 'mailto:a@b.c', keys, 2000000000);
const [, t, k] = h.match(/^vapid t=([^,]+), k=(.+)$/); const [hd, pl, sg] = t.split('.');
const pub = crypto.createPublicKey({key:{kty:'EC', crv:'P-256', x:jwk.x, y:jwk.y}, format:'jwk'});
ok(crypto.verify('sha256', Buffer.from(hd + '.' + pl), {key:pub, dsaEncoding:'ieee-p1363'}, Buffer.from(sg, 'base64url')) && JSON.parse(Buffer.from(pl, 'base64url')).aud === 'https://fcm.googleapis.com' && k === keys.publicKey, 'VAPID: chữ ký ES256 hợp lệ, aud đúng origin');
// 4. Chặn địa chỉ đăng ký lạ (SSRF)
ok(f.pushEndpointOk('https://fcm.googleapis.com/fcm/send/x') && f.pushEndpointOk('https://web.push.apple.com/abc') && !f.pushEndpointOk('https://evil.com/x') && !f.pushEndpointOk('http://fcm.googleapis.com/x') && !f.pushEndpointOk('https://fcm.googleapis.com:8443/x') && !f.pushEndpointOk('https://169.254.169.254/'), 'Chỉ chấp nhận máy chủ push chính thức, https, cổng mặc định');
// 5. Lịch liều theo múi giờ VN
const st = {times:{sang:'07:00', toi:'19:00'}, meds:[
  {id:'a', name:'Amlodipin', slots:['sang'], meal:'', start:'2026-12-01', days:0},
  {id:'b', name:'Metformin', slots:['sang', 'toi'], meal:'sau ăn', start:'2026-12-01', days:0},
  {id:'c', name:'Kháng sinh', slots:['sang'], meal:'', start:'2026-12-01', days:5},
  {id:'d', name:'Đã ngưng', slots:['sang'], stopped:true}],
  doses:{'2026-12-08|a|sang':{status:'taken'}}};
const tt = Date.parse('2026-12-08T07:25:00+07:00');
const ds = f.dosesDue(st, tt, 'Asia/Ho_Chi_Minh').filter(d => d.late >= 0);
ok(ds.length === 1 && ds[0].key === '2026-12-08|b|sang' && ds[0].due === 7 * 60 + 20 && ds[0].late === 5, 'Đúng liều cần nhắc: bỏ thuốc đã uống/đã ngưng/hết đợt, sau ăn +20 phút', JSON.stringify(ds));
ok(f.dosesDue(st, Date.parse('2026-12-08T00:25:00Z'), 'Asia/Ho_Chi_Minh')[0].late === 5, 'Tính đúng giờ VN khi máy chủ chạy UTC');
console.log(fail ? fail + ' FAILED' : 'ALL PASSED'); process.exit(fail ? 1 : 0);
