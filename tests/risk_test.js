const R = require(process.argv[2]);
let fail = 0; const ok = (c, m, info = '') => { console.log((c ? 'PASS ' : 'FAIL ') + m + (info ? ' — ' + info : '')); if (!c) fail++; };
// RNG có seed để tái lập
let seed = 42; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const NOW = new Date('2026-12-06T21:00:00').getTime(), DAY = 86400000;
// Sinh chuỗi đo sáng 6:30 + tối 20:30, 2 lượt mỗi buổi
function series({days, s0, d0, slope30 = 0, sdS = 7, sdD = 5, perSession = 2, irr = 0, skipEvening = false}) {
  const v = [];
  for (let k = days - 1; k >= 0; k--) for (const hh of skipEvening ? [6.5] : [6.5, 20.5]) for (let j = 0; j < perSession; j++) {
    const t = new Date(NOW - k * DAY); t.setHours(Math.floor(hh), (hh % 1) * 60 + j * 2, 0, 0);
    if (t.getTime() > NOW) continue;
    const drift = slope30 * ((days - 1 - k) / 30);
    v.push({kind:'bp', sys:Math.round(s0 + drift + gauss() * sdS), dia:Math.round(d0 + drift * 0.5 + gauss() * sdD), pulse:Math.round(72 + gauss() * 5), ts:t.toISOString(), irregular:irr > 0 && rnd() < irr});
  }
  return v;
}
// 1. Parikh: kiểm tra phiên mã hệ số bằng tính tay độc lập (nam 50t, 125/80, BMI 25, không hút, không cha mẹ THA)
{ const lp = 22.94954 - 0.15641*50 - 0.05933*125 - 0.12847*80 - 0.03388*25 + 0.00162*50*80;
  const want = 1 - Math.exp(-Math.exp((Math.log(4) - lp) / 0.87692));
  const got = R.parikhRisk({age:50, female:false, sbp:125, dbp:80, bmi:25, smoker:false, parents:0}, 4);
  ok(Math.abs(got - want) < 1e-12, 'Parikh khớp tính tay độc lập', (got*100).toFixed(2) + '%');
  const hi = R.parikhRisk({age:60, female:true, sbp:138, dbp:88, bmi:29, smoker:true, parents:2}, 4);
  const lo = R.parikhRisk({age:30, female:false, sbp:110, dbp:70, bmi:21, smoker:false, parents:0}, 4);
  ok(hi > 0.3 && lo < 0.05 && R.parikhRisk({age:50, female:false, sbp:125, dbp:80, bmi:25, smoker:false, parents:0}, 1) < got, 'Parikh đơn điệu hợp lý', `cao ${(hi*100).toFixed(1)}% · thấp ${(lo*100).toFixed(1)}%`); }
ok(Math.abs(R.phi(1.96) - 0.975) < 1e-4 && Math.abs(R.phi(0) - 0.5) < 1e-9, 'Hàm phân phối chuẩn');
const base = {now:NOW, term:'bác', age:66, gender:'nam', profile:{sex:'nam', heightCm:165, weightKg:66, smoker:'no', parents:1, htn:'no', bpMeds:'no', diabetes:'no'}};
// 2. Người bình thường ổn định 30 ngày 118/76
let a = R.assess({...base, vitals:series({days:30, s0:118, d0:76})});
ok(a.tier === 'green' && a.hbpm.valid && !a.hbpm.above, 'Bình thường ổn định → xanh, HBPM hợp lệ', `${a.hbpm.meanS}/${a.hbpm.meanD}, p6m=${a.forecast.rows[3].p}`);
ok(a.forecast.rows.every(r => r.p < 0.15), 'Bình thường: khả năng vượt ngưỡng các mốc đều thấp', a.forecast.rows.map(r => r.p).join(' / '));
ok(a.framingham.applicable && a.framingham.r12 > 0 && a.framingham.r6 < a.framingham.r12, 'Framingham tính được, 6m < 12m', `6m ${a.framingham.r6}% 12m ${a.framingham.r12}% 4y ${a.framingham.r48}%`);
// 3. Đợt 7 ngày đủ chuẩn, trung bình 142/88 → cam, chưa chẩn đoán
a = R.assess({...base, vitals:series({days:10, s0:142, d0:88})});
ok(a.tier === 'orange' && /xác nhận/.test(a.title), 'HBPM ≥135/85 đủ chuẩn → cam, cần bác sĩ xác nhận', a.title);
ok(!a.framingham.applicable, 'Đã ở mức THA → không chạy mô hình ca mới', a.framingham.reason);
// 4. Đã chẩn đoán, kiểm soát tốt 126/78
a = R.assess({...base, profile:{...base.profile, htn:'yes', bpMeds:'yes'}, vitals:series({days:20, s0:126, d0:78})});
ok(a.tier === 'green' && /kiểm soát/.test(a.title), 'Đã điều trị, đạt mục tiêu → xanh “trong mức kiểm soát”', a.title);
// 5. Xu hướng tăng 6 mmHg/tháng từ 124 trong 60 ngày → vàng hoặc cam, p tăng theo mốc
a = R.assess({...base, vitals:series({days:60, s0:120, d0:76, slope30:6, sdS:5})});
const ps = a.forecast.rows.map(r => r.p);
ok(a.forecast.trendS.ok && a.forecast.trendS.slope30 > 3, 'Phát hiện xu hướng tăng', 'slope ' + a.forecast.trendS.slope30 + ' mmHg/30 ngày');
ok(ps[0] <= ps[1] && ps[1] <= ps[2] && ps[2] <= ps[3], 'Khả năng vượt ngưỡng tăng dần theo mốc 1→6 tháng', ps.join(' → '));
ok(['yellow', 'orange'].includes(a.tier), 'Xu hướng tăng → vàng/cam', a.tier + ' · ' + a.why.join(' | '));
ok(a.forecast.rows[3].sys.mean < a.forecast.levelS + 5 * 6, 'Dự phóng 6 tháng bị tắt dần (không ngoại suy tuyến tính)', `mức ${a.forecast.levelS} → 6m ${a.forecast.rows[3].sys.mean}`);
// 6. Dữ liệu thưa → xám
a = R.assess({...base, vitals:series({days:2, s0:130, d0:80})});
ok(a.tier === 'grey', 'Ít hơn 3 ngày đo → xám, hướng dẫn đo 7 ngày');
// 7. Chỉ đo buổi sáng → HBPM không hợp lệ, nêu thiếu buổi tối
a = R.assess({...base, vitals:series({days:7, s0:138, d0:84, skipEvening:true})});
ok(!a.hbpm.valid && a.hbpm.need.some(x => /tối/.test(x)), 'Thiếu buổi tối → HBPM chưa hợp lệ, nêu rõ', a.hbpm.need.join(', '));
// 8. Cấp cứu
const v8 = series({days:10, s0:130, d0:80}); v8.push({kind:'bp', sys:186, dia:112, ts:new Date(NOW - 3600e3).toISOString()});
a = R.assess({...base, vitals:v8});
ok(a.tier === 'red' && a.nextDays === 0, 'Có số đo ≥180/110 trong 48h → đỏ');
// 9. Nhịp không đều lặp lại → cam + yếu tố đột quỵ
a = R.assess({...base, vitals:series({days:14, s0:124, d0:78, irr:0.3})});
ok(a.tier === 'orange' && a.stroke.factors.some(f => f.k === 'irr') && a.stroke.level === 'cao', 'Nhịp không đều ≥2 lần/30 ngày → cam, cần ECG', `irr30=${a.stroke.irr30}`);
// 10. Chỉ báo đột quỵ tương đối: 155 mmHg, 66 tuổi → 2^(40/20)=4
a = R.assess({...base, vitals:series({days:10, s0:155, d0:90, sdS:0.1, sdD:0.1})});
ok(Math.abs(a.stroke.rel.rr - 4) < 0.3 && a.stroke.rel.riskCut > 50, 'PSC: +40 mmHg so với 115 → ~×4; hạ về 130 → giảm ~55% (Ettehad)', `rr ${a.stroke.rel.rr}, giảm ${a.stroke.rel.riskCut}%`);
// 11. Số đo có lỗi băng quấn bị loại
const v11 = series({days:8, s0:120, d0:75}); v11.push({kind:'bp', sys:200, dia:120, ts:new Date(NOW - 7200e3).toISOString(), measureIssue:['cử động']});
a = R.assess({...base, vitals:v11});
ok(a.quality.excludedIssue === 1 && a.tier !== 'red', 'Số đo máy báo lỗi bị loại khỏi tính toán');
// 12. 82 tuổi → Framingham không tính
a = R.assess({...base, age:82, vitals:series({days:10, s0:122, d0:76})});
ok(!a.framingham.applicable && /20–69/.test(a.framingham.reason), 'Ngoài tuổi (82) → không tính Framingham', a.framingham.reason);
// 13. Nhận diện thuốc hạ áp
ok(R.bpDrugsIn([{name:'Amlodipin 5mg'}, {name:'Paracetamol'}, {name:'Coversyl', stopped:true}, {name:'CONCOR'}]).join(',') === 'Amlodipin 5mg,CONCOR', 'Nhận diện thuốc hạ áp trong lịch thuốc');
// 14. Hiệu chuẩn nội bộ của lớp L2: mô phỏng 400 người, đo 30 ngày, rồi đo thật tuần thứ (h) → so dự báo với tỉ lệ quan sát
{ let bins = [[0,0,0],[0,0,0],[0,0,0]]; // [n, sum p, observed]
  for (let i = 0; i < 400; i++) {
    const s0 = 118 + rnd() * 26, slope = gauss() * 2, d0 = 72 + (s0 - 118) * 0.45;
    const all = series({days:120, s0, d0, slope30:slope, sdS:7});
    const cut = NOW - 90 * DAY;
    const past = all.filter(v => Date.parse(v.ts) <= cut).map(v => ({...v, ts:new Date(Date.parse(v.ts)).toISOString()}));
    const r = R.assess({...base, now:cut, vitals:past}); if (!r.forecast.ok) continue;
    const p = r.forecast.rows[2].p; // 3 tháng
    const wk = all.filter(v => Date.parse(v.ts) > NOW - 7 * DAY);
    const mS = wk.reduce((x, v) => x + v.sys, 0) / wk.length, mD = wk.reduce((x, v) => x + v.dia, 0) / wk.length;
    const y = mS >= 135 || mD >= 85 ? 1 : 0, b = p < 0.15 ? 0 : p < 0.5 ? 1 : 2;
    bins[b][0]++; bins[b][1] += p; bins[b][2] += y;
  }
  const txt = bins.map((b, i) => `${['<15%','15–50%','≥50%'][i]}: n=${b[0]} dự báo ${(b[1]/Math.max(1,b[0])*100).toFixed(0)}% / quan sát ${(b[2]/Math.max(1,b[0])*100).toFixed(0)}%`).join(' · ');
  const mono = bins.every(b => b[0] > 5) && bins[0][2]/bins[0][0] < bins[1][2]/bins[1][0] && bins[1][2]/bins[1][0] < bins[2][2]/bins[2][0];
  ok(mono, 'Mô phỏng 400 người: tỉ lệ quan sát tăng theo nhóm dự báo 3 tháng (kiểm tra logic, không phải kiểm định lâm sàng)', txt); }
console.log(fail ? fail + ' FAILED' : 'ALL PASSED'); process.exit(fail ? 1 : 0);
