const fs = require('fs');
const src = fs.readFileSync(process.argv[2], 'utf8');
const grab = name => { const i = src.indexOf('function ' + name + '('); if (i < 0) throw new Error('missing ' + name); let d = 0, j = src.indexOf('{', i); for (let k = j; k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (!d) return src.slice(i, k + 1); } } };
const code = ['sfloat','parseBPM','parseCuff','crc8','vtCmd','vtFeed','vtParse','bpGrade'].map(grab).join('\n');
const f = new Function(code + '; return {sfloat, parseBPM, parseCuff, crc8, vtCmd, vtFeed, vtParse, bpGrade};')();
let fail = 0; const eq = (a, b, m) => { const ok = JSON.stringify(a) === JSON.stringify(b); console.log((ok ? 'PASS ' : 'FAIL ') + m + (ok ? '' : ' got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b))); if (!ok) fail++; };
const sf = v => [v & 0xFF, (v >> 8) & 0x0F]; // mantissa only, exp 0
const dv = a => new DataView(new Uint8Array(a).buffer);
// 1. minimal: flags 0x04 (pulse) 120/80 MAP 93 pulse 72
let r = f.parseBPM(dv([0x04, ...sf(120), ...sf(80), ...sf(93), ...sf(72)]));
eq([r.sys, r.dia, r.pulse, r.devTs, r.status], [120, 80, 72, null, null], 'BLS basic mmHg + pulse');
// 2. timestamp + pulse + user + status(irregular, move)
r = f.parseBPM(dv([0x1E, ...sf(156), ...sf(100), ...sf(119), 0xEA, 0x07, 12, 6, 12, 50, 30, ...sf(67), 0x01, 0x05, 0x00]));
eq([r.sys, r.dia, r.pulse, r.user, r.devTs.getFullYear(), r.devTs.getMonth(), r.devTs.getHours(), r.status.irregular, r.status.move, r.status.cuff], [156, 100, 67, 1, 2026, 11, 12, true, true, false], 'BLS ts+pulse+user+status');
// 3. kPa: 16.0 kPa = mantissa 160 exp -1 -> 0xF0A0 ; 10.7 kPa = 107 e-1
const kp = m => [m & 0xFF, 0xF0 | ((m >> 8) & 0x0F)];
r = f.parseBPM(dv([0x01, ...kp(160), ...kp(107), ...kp(126)]));
eq([r.sys, r.dia, r.pulse], [120, 80, null], 'BLS kPa -> mmHg');
// 4. NaN SYS
eq(f.parseBPM(dv([0x00, 0xFF, 0x07, ...sf(80), ...sf(90)])), null, 'BLS NaN rejected');
// 5. invalid clock (year 2000 jan 0) -> devTs null
r = f.parseBPM(dv([0x06, ...sf(130), ...sf(85), ...sf(100), 0xD0, 0x07, 0, 0, 0, 0, 0, ...sf(70)]));
eq([r.devTs, r.pulse], [null, 70], 'BLS invalid timestamp ignored, pulse offset still right');
// 6. short packet
eq(f.parseBPM(dv([0x00, 1, 2])), null, 'BLS short packet');
eq(f.parseCuff(dv([0x00, ...sf(152), 0xFF, 0x07, 0xFF, 0x07])), 152, 'cuff pressure');
// grades
eq([f.bpGrade(118,76).label, f.bpGrade(125,82).label, f.bpGrade(135,80).label, f.bpGrade(145,95).label, f.bpGrade(156,100).label, f.bpGrade(185,85).label, f.bpGrade(150,85).label, f.bpGrade(190,112).label], ['Tối ưu','Bình thường','Bình thường cao','THA độ 1','THA độ 2','THA tâm thu đơn độc (độ 3)','THA tâm thu đơn độc (độ 1)','THA độ 3'], 'WHO/VSH grades');
// CRC-8 poly 0x07 check value for "123456789" = 0xF4
eq(f.crc8([...Buffer.from('123456789')]), 0xF4, 'CRC-8 standard check value');
const cmd = f.vtCmd(0x17); eq([...cmd.slice(0, 7)], [0xAA, 0x17, 0xE8, 0, 0, 0, 0], 'Viatom command header');
// Viatom response split in 2 notifications, with junk before
const payload = [97, 72, 0, 5, 1];
const pkt = [0x55, 0x00, 0xFF, 0, 0, payload.length, 0, ...payload]; pkt.push(f.crc8(pkt));
let st = f.vtFeed(new Uint8Array(0), new Uint8Array([0x01, 0x02, ...pkt.slice(0, 6)]));
eq(st.packets.length, 0, 'Viatom partial packet buffered');
st = f.vtFeed(st.rest, new Uint8Array(pkt.slice(6)));
eq([st.packets.length, f.vtParse(st.packets[0])], [1, {spo2:97, hr:72}], 'Viatom reassembled + parsed');
const bad = pkt.slice(); bad[bad.length - 1] ^= 0xFF;
eq(f.vtFeed(new Uint8Array(0), new Uint8Array(bad)).packets.length, 0, 'Viatom bad CRC dropped');
eq(f.vtParse(new Uint8Array([0xFF, 0xFF])), null, 'Viatom no-finger value rejected');
console.log(fail ? fail + ' FAILED' : 'ALL PASSED'); process.exit(fail ? 1 : 0);
