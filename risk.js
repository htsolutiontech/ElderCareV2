/* =========================================================
   BMElder Care — Engine tiên lượng huyết áp (HTN-PROG)
   Hàm thuần, không phụ thuộc giao diện → kiểm thử được bằng Node.

   Mục đích sử dụng (theo tài liệu “Cơ sở khoa học” 21/11/2026):
   công cụ PHÂN TẦNG THEO DÕI — xác định ai nên được mời đo lại theo
   quy trình chuẩn hoặc được bác sĩ xem xét sớm. Không chẩn đoán,
   không thay thế quyết định điều trị. Chưa kiểm định trên đoàn hệ Việt Nam.

   Ba lớp, mỗi lớp một loại bằng chứng:
   L1  Đợt đo tại nhà 7 ngày (HBPM) theo ESH 2021 / ESC 2024: ngưỡng 135/85.
       → quy tắc chuẩn, mức bằng chứng cao nhất, quyết định hành động chính.
   L2  Dự phóng từ chuỗi số đo của chính người dùng (xu hướng Theil–Sen,
       có co hệ số + tắt dần) → khả năng trung bình tuần tại nhà vượt 135/85
       ở mốc 1, 2, 3, 6 tháng. THĂM DÒ: tham số giả định, cần hiệu chỉnh.
   L3  Nguy cơ ca tăng huyết áp mới — Framingham (Parikh 2008, Weibull):
       người chưa chẩn đoán, 20–69 tuổi (70–79: ngoài phạm vi, chỉ tham khảo).
   +   Chỉ báo đột quỵ: tương đối theo PSC 2002 / Ettehad 2016 + cờ nhịp
       không đều (nghi rung nhĩ). KHÔNG đưa xác suất đột quỵ 1–6 tháng vì
       chưa có mô hình được kiểm định cho dữ liệu đo tại nhà ở khung này.
   ========================================================= */
(function (root) {
  'use strict';
  const VERSION = 'HTN-PROG 1.0.0';
  const DAY = 86400000;
  const TH = {homeS:135, homeD:85, clinicS:140, clinicD:90, urgentS:180, urgentD:110};
  const HORIZONS = [{d:30, label:'1 tháng'}, {d:60, label:'2 tháng'}, {d:90, label:'3 tháng'}, {d:180, label:'6 tháng'}];
  /* Tham số GIẢ ĐỊNH của lớp L2 — ghi rõ trong báo cáo, hiệu chỉnh lại khi có đoàn hệ thật */
  const PARAMS = {
    trendWindowDays:90, minTrendDays:7, minTrendSpan:14,
    shrinkDays:30,        // co độ dốc: w = n/(n+30) — ít ngày đo thì tin xu hướng ít
    dampDays:60,          // xu hướng tắt dần với hằng số 60 ngày (không ngoại suy tuyến tính 6 tháng)
    slopeCap:5,           // |độ dốc| tối đa 5 mmHg/30 ngày sau co
    driftS:3, driftD:2,   // SD trôi dài hạn của trung bình tuần (mmHg/√tháng) khi chưa đủ dữ liệu để tự ước lượng
    sigmaDayFloorS:5, sigmaDayFloorD:3.5, // SD ngày-ngày tối thiểu (tránh tự tin quá mức khi dữ liệu ít, đều)
    pLow:0.15, pHigh:0.5  // ngưỡng vận hành để gọi thấp / trung bình / cao
  };
  /* Framingham hypertension risk (Parikh NI et al. Ann Intern Med 2008;148:102-110) — nguồn hệ số: framinghamheartstudy.org/fhs-risk-functions/hypertension */
  const PARIKH = {intercept:22.94954, scale:0.87692, age:-0.15641, female:-0.20293, sbp:-0.05933, dbp:-0.12847, smoker:-0.19073, parents:-0.16612, bmi:-0.03388, ageDbp:0.00162};
  const AF_STROKE_RR = 5; // Wolf PA et al. Stroke 1991 (Framingham): rung nhĩ tăng nguy cơ đột quỵ ~5 lần

  /* ---------- tiện ích ---------- */
  const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
  const median = a => { if (!a.length) return NaN; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const sd = a => { if (a.length < 2) return NaN; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const r1 = x => Math.round(x * 10) / 10;
  function phi(z) { // CDF chuẩn, Abramowitz–Stegun 7.1.26 (sai số < 1.5e-7)
    const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2);
    return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
  }
  const dayKey = t => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const period = t => { const h = new Date(t).getHours(); return h >= 4 && h < 12 ? 'sang' : h >= 17 ? 'toi' : 'khac'; };

  /* ---------- dữ liệu ---------- */
  function readings(vitals) {
    const out = [], excluded = {issue:0, invalid:0};
    for (const v of vitals || []) {
      if (!v || v.kind !== 'bp') continue;
      const s = +v.sys, d = +v.dia, t = Date.parse(v.ts);
      if (!(s >= 60 && s <= 280 && d >= 30 && d <= 180 && s > d) || isNaN(t)) { excluded.invalid++; continue; }
      if (v.measureIssue && v.measureIssue.length) { excluded.issue++; continue; } // máy báo cử động/băng lỏng: loại khỏi tính trung bình
      out.push({t, s, d, p:+v.pulse > 0 ? +v.pulse : null, irr:!!v.irregular, ble:v.via === 'ble', sim:v.source === 'mô phỏng'});
    }
    out.sort((a, b) => a.t - b.t);
    return {list:out, excluded};
  }
  function dailyMeans(list) {
    const m = new Map();
    for (const r of list) { const k = dayKey(r.t); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
    return [...m.entries()].map(([k, rs]) => ({key:k, t:Date.parse(k + 'T12:00:00'), s:mean(rs.map(x => x.s)), d:mean(rs.map(x => x.d)), p:mean(rs.filter(x => x.p).map(x => x.p)), n:rs.length})).sort((a, b) => a.t - b.t);
  }

  /* ---------- L1: đợt đo tại nhà 7 ngày ---------- */
  /* ESH 2021/ESC 2024: 2 lượt sáng + 2 lượt tối, 3–7 ngày (ưu tiên 7). Quy tắc v2 của đề án: ≥12 lượt trên ≥3 ngày, có độ phủ sáng/tối.
     Ở đây yêu cầu thêm ≥4 lượt sáng và ≥4 lượt tối (cụ thể hóa “độ phủ” — tham số vận hành). */
  function hbpm(list, now) {
    const from = now - 7 * DAY, w = list.filter(r => r.t > from && r.t <= now);
    const days = new Set(w.map(r => dayKey(r.t))).size;
    const sang = w.filter(r => period(r.t) === 'sang').length, toi = w.filter(r => period(r.t) === 'toi').length;
    const need = [];
    if (w.length < 12) need.push(`thêm ${12 - w.length} lượt đo`);
    if (days < 3) need.push(`đo thêm ${3 - days} ngày`);
    if (sang < 4) need.push(`thêm ${4 - sang} lượt buổi sáng`);
    if (toi < 4) need.push(`thêm ${4 - toi} lượt buổi tối`);
    const valid = !need.length;
    const mS = mean(w.map(r => r.s)), mD = mean(w.map(r => r.d)), pl = w.filter(r => r.p).map(r => r.p);
    return {valid, n:w.length, days, sang, toi, need, meanS:w.length ? r1(mS) : null, meanD:w.length ? r1(mD) : null, meanP:pl.length ? Math.round(mean(pl)) : null,
      above:w.length ? (mS >= TH.homeS || mD >= TH.homeD) : null, from, to:now};
  }

  /* ---------- L2: xu hướng và dự phóng ---------- */
  function trend(days, now, key) {
    const w = days.filter(x => x.t > now - PARAMS.trendWindowDays * DAY);
    if (w.length < PARAMS.minTrendDays || (w[w.length - 1].t - w[0].t) / DAY < PARAMS.minTrendSpan) return {ok:false, nDays:w.length};
    const xs = w.map(x => (x.t - w[0].t) / DAY), ys = w.map(x => x[key]);
    const slopes = [];
    for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) if (xs[j] > xs[i]) slopes.push((ys[j] - ys[i]) / (xs[j] - xs[i]));
    const bTS = median(slopes); // Theil–Sen: bền với số đo lệch đơn lẻ
    const mx = mean(xs), my = mean(ys), sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
    const bOLS = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / sxx;
    const a = median(ys.map((y, i) => y - bTS * xs[i]));
    const res = ys.map((y, i) => y - (a + bTS * xs[i]));
    const sigma = Math.sqrt(res.reduce((s, e) => s + e * e, 0) / Math.max(1, ys.length - 2));
    const se = sigma / Math.sqrt(sxx);
    return {ok:true, nDays:w.length, spanDays:Math.round(xs[xs.length - 1]), slope30:r1(bTS * 30), slopeOLS30:r1(bOLS * 30), se30:r1(se * 30), sigmaDay:sigma, perDay:bTS, sePerDay:se};
  }
  function driftEstimate(days, now, key, dflt) {
    // ≥3 khối 30 ngày, mỗi khối ≥5 ngày đo → SD chênh lệch giữa các khối liền kề / √2 (trừ phần nhiễu ngày-ngày); giới hạn [0,5×; 2×] mặc định
    const blocks = [];
    for (let k = 0; k < 6; k++) { const hi = now - k * 30 * DAY, lo = hi - 30 * DAY, b = days.filter(x => x.t > lo && x.t <= hi); if (b.length >= 5) blocks.push({m:mean(b.map(x => x[key])), v:(sd(b.map(x => x[key])) || 0) ** 2, n:b.length}); else break; }
    if (blocks.length < 3) return {value:dflt, empirical:false};
    const diffs = []; for (let i = 1; i < blocks.length; i++) diffs.push(blocks[i - 1].m - blocks[i].m);
    const noise = mean(blocks.map(b => b.v / b.n)) * 2;
    const v = Math.max(0, mean(diffs.map(x => x * x)) - noise) / 2;
    return {value:clamp(Math.sqrt(v), dflt * 0.5, dflt * 2), empirical:true};
  }
  function project(level, nLevelDays, tr, sigmaDay, drift, h, thr) {
    let b = 0, seb = 0;
    if (tr && tr.ok) {
      const w = tr.nDays / (tr.nDays + PARAMS.shrinkDays);
      b = clamp(tr.perDay * w, -PARAMS.slopeCap / 30, PARAMS.slopeCap / 30);
      seb = tr.sePerDay * w;
    }
    const eff = PARAMS.dampDays * (1 - Math.exp(-h / PARAMS.dampDays));
    const m = level + b * eff;
    const v = sigmaDay * sigmaDay / 7 + sigmaDay * sigmaDay / Math.max(1, nLevelDays) + (seb * eff) ** 2 + drift * drift * (h / 30);
    const s = Math.sqrt(v);
    return {mean:r1(m), lo80:r1(m - 1.2816 * s), hi80:r1(m + 1.2816 * s), sd:r1(s), p:1 - phi((thr - m) / s)};
  }
  function forecast(days, now) {
    const lvlDays = days.filter(x => x.t > now - 7 * DAY);
    const use = lvlDays.length >= 3 ? lvlDays : days.filter(x => x.t > now - 14 * DAY);
    if (use.length < 3) return {ok:false, reason:'Cần số đo ít nhất 3 ngày trong 14 ngày gần nhất'};
    const lS = mean(use.map(x => x.s)), lD = mean(use.map(x => x.d));
    const tS = trend(days, now, 's'), tD = trend(days, now, 'd');
    const recent = days.filter(x => x.t > now - PARAMS.trendWindowDays * DAY);
    const sdS = Math.max(PARAMS.sigmaDayFloorS, tS.ok ? tS.sigmaDay : (sd(recent.map(x => x.s)) || 0));
    const sdD = Math.max(PARAMS.sigmaDayFloorD, tD.ok ? tD.sigmaDay : (sd(recent.map(x => x.d)) || 0));
    const dS = driftEstimate(days, now, 's', PARAMS.driftS), dD = driftEstimate(days, now, 'd', PARAMS.driftD);
    const rows = HORIZONS.map(H => {
      const S = project(lS, use.length, tS, sdS, dS.value, H.d, TH.homeS), D = project(lD, use.length, tD, sdD, dD.value, H.d, TH.homeD);
      const p = Math.max(S.p, D.p); // tâm thu và tâm trương tương quan cao → lấy thành phần lớn hơn (cận dưới của “ít nhất một vượt ngưỡng”)
      return {days:H.d, label:H.label, sys:S, dia:D, p:Math.round(p * 100) / 100, band:p >= PARAMS.pHigh ? 'cao' : p >= PARAMS.pLow ? 'trung bình' : 'thấp'};
    });
    return {ok:true, levelS:r1(lS), levelD:r1(lD), levelDays:use.length, trendS:tS, trendD:tD, sigmaDayS:r1(sdS), sigmaDayD:r1(sdD), driftS:dS, driftD:dD, rows};
  }

  /* ---------- L3: Framingham (Parikh 2008) ---------- */
  function parikhRisk(x, years) {
    const lp = PARIKH.intercept + PARIKH.age * x.age + PARIKH.female * (x.female ? 1 : 0) + PARIKH.sbp * x.sbp + PARIKH.dbp * x.dbp
      + PARIKH.smoker * (x.smoker ? 1 : 0) + PARIKH.parents * (x.parents || 0) + PARIKH.bmi * x.bmi + PARIKH.ageDbp * x.age * x.dbp;
    return 1 - Math.exp(-Math.exp((Math.log(years) - lp) / PARIKH.scale));
  }
  function framingham(ctx, hb, fc) {
    const pf = ctx.profile || {}, flags = [], missing = [];
    const age = ctx.age;
    if (pf.htn === 'yes' || pf.bpMeds === 'yes') return {applicable:false, reason:'Đã chẩn đoán tăng huyết áp hoặc đang dùng thuốc hạ áp — mô hình ca mới không áp dụng.'};
    if (!age) missing.push('năm sinh');
    if (age && (age < 20 || age >= 80)) return {applicable:false, reason:`Mô hình xây dựng cho người 20–69 tuổi; ${age} tuổi nằm quá xa phạm vi nên không tính.`};
    if (age >= 70) flags.push('70–79 tuổi: ngoài phạm vi tuổi của mô hình (20–69) — chỉ tham khảo.');
    if (pf.diabetes === 'yes') flags.push('Có đái tháo đường: mô hình gốc loại trừ nhóm này — có thể ước tính thấp.');
    const sex = pf.sex || ctx.gender; if (!sex) missing.push('giới tính');
    const bmi = pf.heightCm > 0 && pf.weightKg > 0 ? pf.weightKg / ((pf.heightCm / 100) ** 2) : null; if (!bmi) missing.push('chiều cao, cân nặng');
    if (!pf.smoker) missing.push('hút thuốc'); if (pf.parents === undefined || pf.parents === '' || pf.parents === null) missing.push('cha/mẹ bị tăng huyết áp');
    let sbp, dbp, bpSrc;
    const clinicOk = pf.clinicS > 0 && pf.clinicD > 0 && pf.clinicDate && (Date.parse(pf.clinicDate) > ctx.now - 365 * DAY);
    if (clinicOk) { sbp = +pf.clinicS; dbp = +pf.clinicD; bpSrc = 'đo tại cơ sở y tế ' + pf.clinicDate; }
    else if (hb.valid) { sbp = hb.meanS; dbp = hb.meanD; bpSrc = 'trung bình đợt đo tại nhà 7 ngày'; flags.push('Dùng huyết áp đo tại nhà thay cho đo tại phòng khám (mô hình gốc dùng số đo phòng khám) — có thể ước tính thấp hơn thực tế.'); }
    else if (fc && fc.ok) { sbp = fc.levelS; dbp = fc.levelD; bpSrc = 'trung bình số đo tại nhà gần nhất (chưa đủ đợt 7 ngày)'; flags.push('Chưa có đợt đo 7 ngày đạt chuẩn — kết quả kém tin cậy.'); }
    else missing.push('số đo huyết áp');
    if (missing.length) return {applicable:false, missing, reason:'Cần bổ sung: ' + missing.join(', ') + '.'};
    if (sbp >= TH.clinicS || dbp >= TH.clinicD) return {applicable:false, reason:`Huyết áp dùng để tính (${Math.round(sbp)}/${Math.round(dbp)}) đã ở mức tăng huyết áp — mô hình ca mới không áp dụng; cần bác sĩ xác nhận.`};
    flags.push('Hệ số từ đoàn hệ Framingham (Mỹ); nghiên cứu tại Hàn Quốc ghi nhận mô hình có thể ước tính thấp ở người châu Á. Chưa hiệu chuẩn cho Việt Nam.');
    const x = {age, female:sex === 'nu', sbp, dbp, bmi, smoker:pf.smoker === 'yes', parents:+pf.parents || 0};
    const r6 = parikhRisk(x, 0.5), r12 = parikhRisk(x, 1), r48 = parikhRisk(x, 4);
    return {applicable:true, inputs:{...x, bmi:r1(bmi), bpSrc}, r6:Math.round(r6 * 1000) / 10, r12:Math.round(r12 * 1000) / 10, r48:Math.round(r48 * 1000) / 10,
      cat4y:r48 < 0.05 ? 'thấp' : r48 <= 0.10 ? 'trung bình' : 'cao', flags,
      note:'Mô hình gốc báo cáo nguy cơ 1, 2 và 4 năm; mốc 6 tháng là ngoại suy từ cùng hàm Weibull.'};
  }

  /* ---------- Chỉ báo đột quỵ ---------- */
  function stroke(ctx, list, fc) {
    const pf = ctx.profile || {}, now = ctx.now;
    const irr30 = list.filter(r => r.irr && r.t > now - 30 * DAY).length;
    const factors = [];
    if (pf.stroke === 'yes') factors.push({k:'stroke', txt:'Đã từng đột quỵ hoặc thiếu máu não thoáng qua — nhóm nguy cơ tái phát cao, cần theo dõi theo phác đồ dự phòng thứ phát.'});
    if (pf.af === 'yes') factors.push({k:'af', txt:`Đã được chẩn đoán rung nhĩ — nguy cơ đột quỵ cao khoảng ${AF_STROKE_RR} lần; cần bác sĩ đánh giá thuốc chống đông (CHA₂DS₂-VASc).`});
    else if (irr30 >= 2) factors.push({k:'irr', txt:`Máy đo báo nhịp không đều ${irr30} lần trong 30 ngày — cần đo điện tim (ECG) để xác định có rung nhĩ hay không. Máy đo huyết áp chỉ gợi ý, không chẩn đoán được rung nhĩ.`});
    else if (irr30 === 1) factors.push({k:'irr1', txt:'Máy đo báo nhịp không đều 1 lần trong 30 ngày — đo lại khi nghỉ; nếu lặp lại, báo bác sĩ.'});
    if (pf.diabetes === 'yes') factors.push({k:'dm', txt:'Có đái tháo đường — tăng nguy cơ đột quỵ.'});
    if (pf.smoker === 'yes') factors.push({k:'smk', txt:'Hút thuốc lá — tăng nguy cơ đột quỵ; bỏ thuốc có lợi ở mọi tuổi.'});
    if (ctx.age >= 75) factors.push({k:'age', txt:'Từ 75 tuổi — nguy cơ nền cao theo tuổi.'});
    let rel = null;
    if (fc && fc.ok) {
      const age = ctx.age || 65, f = age < 70 ? 1 : age < 80 ? 0.75 : 0.5; // PSC 2002: mức chênh tương đối ở 80–89 tuổi ≈ một nửa so với 40–49 tuổi (trên thang log)
      const s = fc.levelS, rr = Math.pow(2, f * (s - 115) / 20);
      const target = 130, red = Math.max(0, s - target), rrDown = Math.pow(0.73, red / 10); // Ettehad 2016: mỗi 10 mmHg tâm thu giảm → RR đột quỵ 0,73
      rel = {sbp:s, rr:Math.round(rr * 10) / 10, ageFactor:f, reduce:Math.round(red), riskCut:Math.round((1 - rrDown) * 100)};
    }
    const level = factors.some(x => ['stroke', 'af', 'irr'].includes(x.k)) || (rel && fc.levelS >= 160) ? 'cao' : (factors.length || (rel && fc.levelS >= TH.homeS)) ? 'cần chú ý' : 'chưa ghi nhận yếu tố nổi bật';
    return {level, irr30, factors, rel,
      note:'Không có mô hình đã kiểm định để tính xác suất đột quỵ trong 1–6 tháng từ số đo tại nhà. Đánh giá nguy cơ tim mạch 10 năm cần bác sĩ dùng bảng nguy cơ WHO/HEARTS với đủ xét nghiệm.'};
  }

  /* ---------- Phân tầng hành động ---------- */
  function assess(ctx) {
    const now = ctx.now || Date.now();
    ctx = {...ctx, now, profile:ctx.profile || {}};
    const {list, excluded} = readings(ctx.vitals);
    const days = dailyMeans(list);
    const hb = hbpm(list, now), fc = forecast(days, now);
    const diagnosed = ctx.profile.htn === 'yes' || ctx.profile.bpMeds === 'yes';
    const fr = framingham(ctx, hb, fc), st = stroke(ctx, list, fc);
    const urgent = list.filter(r => r.t > now - 2 * DAY && (r.s >= TH.urgentS || r.d >= TH.urgentD));
    const recent14 = days.filter(x => x.t > now - 14 * DAY).length;
    const p1 = fc.ok ? fc.rows[0].p : null, p3 = fc.ok ? fc.rows[2].p : null;
    const pul = list.filter(r => r.p && r.t > now - 30 * DAY).map(r => r.p);
    const hr = pul.length >= 5 ? {mean:Math.round(mean(pul)), n:pul.length, rrHtn:Math.round(Math.pow(1.09, (mean(pul) - 70) / 10) * 100) / 100} : null; // Shen 2020: mỗi +10 nhịp/phút lúc nghỉ → RR 1,09 tăng huyết áp mới (thăm dò)
    let tier, title, action, why = [], next;
    const T = ctx.term || 'bác';
    if (urgent.length) {
      tier = 'red'; title = 'Huyết áp rất cao trong 48 giờ qua';
      action = `Đo lại sau 5 phút ngồi nghỉ. Nếu vẫn từ 180/110 trở lên, hoặc có đau đầu dữ dội, đau ngực, khó thở, yếu liệt, nói khó: gọi 115 hoặc đến cơ sở y tế ngay.`;
      why.push(`${urgent.length} lần đo ≥180/110 mmHg trong 48 giờ.`); next = 0;
    } else if (!list.length || recent14 < 3) {
      tier = 'grey'; title = 'Chưa đủ số đo để tiên lượng';
      action = `${cap(T)} đo huyết áp 7 ngày liền: mỗi sáng (trước khi uống thuốc, trước ăn) và mỗi tối (trước khi ngủ), mỗi lần đo 2 lượt cách nhau 1–2 phút.`;
      why.push(`Mới có số đo ${recent14} ngày trong 14 ngày gần nhất (cần ít nhất 3).`); next = 7;
    } else {
      const orange = [], yellow = [];
      if (hb.valid && hb.above) orange.push(diagnosed ? `Trung bình đợt đo 7 ngày ${hb.meanS}/${hb.meanD} mmHg — chưa đạt mức kiểm soát tại nhà (<135/85).` : `Trung bình đợt đo 7 ngày ${hb.meanS}/${hb.meanD} mmHg — vượt ngưỡng tăng huyết áp đo tại nhà (≥135/85).`);
      if (st.irr30 >= 2 && ctx.profile.af !== 'yes') orange.push(`Máy báo nhịp không đều ${st.irr30} lần trong 30 ngày.`);
      if (!hb.valid && p1 !== null && p1 >= PARAMS.pHigh) orange.push(`Số đo gần đây cao (${fc.levelS}/${fc.levelD}) — khả năng trung bình tuần vượt 135/85 trong 1 tháng tới ở mức cao.`);
      if (!hb.valid && hb.above) yellow.push(`Số đo 7 ngày qua trung bình ${hb.meanS}/${hb.meanD} nhưng chưa đủ đợt đo chuẩn (${hb.need.join(', ')}).`);
      if (p3 !== null && p3 >= 0.3) yellow.push(`Dự phóng 3 tháng: khả năng trung bình tuần vượt 135/85 khoảng ${Math.round(p3 * 100)}%.`);
      if (fc.ok && fc.trendS.ok && fc.trendS.slope30 >= 3) yellow.push(`Huyết áp tâm thu đang có xu hướng tăng khoảng ${fc.trendS.slope30} mmHg mỗi tháng.`);
      if (fr.applicable && fr.r48 >= 20) yellow.push(`Nguy cơ tăng huyết áp mới trong 4 năm theo Framingham: ${fr.r48}% (≥20%).`); // Kivimäki 2009 (Whitehall II): ngưỡng 20% phân biệt tốt hơn nhóm “tiền tăng huyết áp”
      if (orange.length) {
        tier = 'orange'; why = orange.concat(yellow); next = 14;
        title = diagnosed ? 'Huyết áp chưa được kiểm soát — nên gặp bác sĩ sớm' : (hb.valid && hb.above ? 'Đủ tiêu chuẩn huyết áp cao tại nhà — cần bác sĩ xác nhận' : 'Nên được bác sĩ xem xét sớm');
        action = `Mang lịch sử số đo (hoặc cho bác sĩ xem ứng dụng) đến trạm y tế/phòng khám trong 1–2 tuần.${st.irr30 >= 2 ? ' Đề nghị đo điện tim (ECG).' : ''} Tiếp tục đo sáng – tối, không tự ý đổi liều thuốc.`;
      } else if (yellow.length) {
        tier = 'yellow'; why = yellow; next = hb.valid ? 30 : 7;
        title = 'Cần theo dõi chặt hơn';
        action = hb.valid ? `Tiếp tục đo đợt 7 ngày mỗi tháng; giảm muối, vận động đều, hạn chế rượu bia. Tái đánh giá sau 1 tháng.` : `Hoàn thành đợt đo 7 ngày (${hb.need.join(', ') || 'đo đủ sáng – tối'}) để có kết luận chắc chắn hơn.`;
      } else {
        tier = 'green'; next = 90;
        title = diagnosed ? 'Huyết áp đang trong mức kiểm soát tại nhà' : 'Chưa thấy dấu hiệu nguy cơ cao';
        action = `Duy trì nếp sinh hoạt. Đo lại đợt 7 ngày sau khoảng 3 tháng, hoặc sớm hơn nếu thấy mệt, chóng mặt, đau đầu.`;
        why.push(hb.valid ? `Đợt đo 7 ngày đạt chuẩn: ${hb.meanS}/${hb.meanD} mmHg.` : `Số đo gần đây trung bình ${fc.ok ? fc.levelS + '/' + fc.levelD : '—'} mmHg.`);
        if (!hb.valid) { why.push('Chưa có đợt đo 7 ngày đạt chuẩn — kết luận còn hạn chế.'); next = 30; }
      }
    }
    const quality = {n:list.length, days:days.length, excludedIssue:excluded.issue, excludedInvalid:excluded.invalid, ble:list.filter(r => r.ble).length, manual:list.filter(r => !r.ble && !r.sim).length, sim:list.filter(r => r.sim).length,
      firstAt:list.length ? new Date(list[0].t).toISOString() : null, lastAt:list.length ? new Date(list[list.length - 1].t).toISOString() : null};
    return {version:VERSION, at:new Date(now).toISOString(), tier, title, action, why, nextDays:next, diagnosed, hbpm:hb, forecast:fc, framingham:fr, stroke:st, hr, quality, params:PARAMS, days:days.map(x => ({t:x.t, s:r1(x.s), d:r1(x.d)}))};
  }
  const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;

  /* Nhận diện thuốc hạ áp trong lịch thuốc (gợi ý, người dùng xác nhận) — hoạt chất + biệt dược hay gặp tại VN */
  const BP_DRUGS = ['amlodipin', 'nifedipin', 'felodipin', 'lercanidipin', 'nicardipin', 'diltiazem', 'verapamil', 'losartan', 'valsartan', 'telmisartan', 'irbesartan', 'candesartan', 'olmesartan',
    'enalapril', 'lisinopril', 'perindopril', 'captopril', 'ramipril', 'imidapril', 'quinapril', 'bisoprolol', 'metoprolol', 'atenolol', 'carvedilol', 'nebivolol', 'propranolol',
    'hydrochlorothiazid', 'indapamid', 'chlorthalidon', 'furosemid', 'spironolacton', 'methyldopa', 'clonidin', 'doxazosin', 'prazosin',
    'coversyl', 'coveram', 'amlor', 'concor', 'natrilix', 'micardis', 'cozaar', 'diovan', 'exforge', 'twynsta', 'lodoz', 'nebilet', 'aprovel', 'plendil', 'adalat', 'betaloc', 'dilatrend', 'triplixam', 'zestril', 'renitec', 'tanatril', 'savi losartan'];
  function bpDrugsIn(meds) {
    const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
    return (meds || []).filter(m => m && !m.stopped && BP_DRUGS.some(k => norm(m.name).includes(k))).map(m => m.name);
  }

  const API = {VERSION, TH, HORIZONS, PARAMS, PARIKH, assess, readings, dailyMeans, hbpm, trend, forecast, project, parikhRisk, framingham, stroke, bpDrugsIn, phi, dayKey, period};
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.BMRisk = API;
})(typeof window !== 'undefined' ? window : globalThis);
