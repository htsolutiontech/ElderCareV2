"""E2E: BMElder Care 2.2 với máy đo BLE giả lập (mock navigator.bluetooth phát đúng byte GATT 0x2A35/0x2A36)."""
import sys, json
from playwright.sync_api import sync_playwright

import random, urllib.request
def register():
    phone = '0905' + str(random.randint(100000, 999999))
    body = {"name":"Nguyễn Văn Test","birthYear":1950,"term":"bác","region":"trung","phone":phone,"pin":"482915","remember":True,
            "consent":{"version":"BME-CONSENT-2026.11-v2","method":"chạm","answers":{"base":True,"share":True},"texts":{}}}
    rq = urllib.request.Request('http://localhost:8787/api/auth/register', data=json.dumps(body).encode(), headers={'Content-Type':'application/json','Origin':'http://localhost:8800'})
    return json.load(urllib.request.urlopen(rq))['token']
TOKEN = register()
URL = 'http://localhost:8800/index.html?api=http://localhost:8787'
OUT = '/home/claude/tests/shots'

MOCK = r"""
(() => {
  const norm = u => typeof u === 'number' ? u : (/^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/i.test(u) ? parseInt(u.slice(4, 8), 16) : u.toLowerCase());
  const sf = v => [v & 0xFF, (v >> 8) & 0x0F];
  const ts = d => [d.getFullYear() & 255, d.getFullYear() >> 8, d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()];
  const dvOf = a => new DataView(new Uint8Array(a).buffer);
  window.__bleLog = [];
  function makeChar(uuid, props, opts = {}) {
    const ls = [];
    const c = {uuid:typeof uuid === 'number' ? '0000' + uuid.toString(16).padStart(4, '0') + '-0000-1000-8000-00805f9b34fb' : uuid, properties:props,
      addEventListener:(t, f) => ls.push(f), value:null,
      emit(a){ const v = dvOf(a); c.value = v; ls.forEach(f => f({target:{value:v}})); },
      async startNotifications(){ window.__bleLog.push('sub ' + uuid.toString(16)); if (opts.onSub) setTimeout(() => opts.onSub(c), 50); return c; },
      async readValue(){ return dvOf([...new TextEncoder().encode(opts.text || '')]); },
      async writeValue(v){ window.__bleLog.push('write ' + uuid.toString(16) + ' ' + [...new Uint8Array(v.buffer || v)].join(',')); }};
    return c;
  }
  function makeDevice(cfg) {
    const dls = [];
    const dev = {name:cfg.name, id:'x', addEventListener:(t, f) => dls.push(f)};
    const svcs = {};
    for (const [u, chars] of Object.entries(cfg.services)) svcs[norm(isNaN(u) ? u : +u)] = {uuid:u, chars};
    dev.gatt = {connected:false,
      async connect(){ if (cfg.failConnect && cfg.failConnect-- > 0) throw new Error('GATT Error Unknown.'); dev.gatt.connected = true; window.__bleLog.push('connect'); return dev.gatt; },
      disconnect(){ if (!dev.gatt.connected) return; dev.gatt.connected = false; window.__bleLog.push('disconnect'); dls.forEach(f => f({})); },
      async getPrimaryService(u){ const s = svcs[norm(u)]; if (!s) { const e = new Error('No Services matching UUID found in Device.'); e.name = 'NotFoundError'; throw e; }
        return {uuid:s.uuid, async getCharacteristic(cu){ const c = s.chars[norm(cu)]; if (!c) { const e = new Error('No Characteristics matching UUID'); e.name = 'NotFoundError'; throw e; } return c; }}; },
      async getPrimaryServices(){ return Object.values(svcs).map(s => ({uuid:s.uuid, async getCharacteristics(){ return Object.values(s.chars); }})); }};
    return dev;
  }
  const scenario = () => window.__scenario || 'and';
  function andDevice(){
    window.__t0 = window.__t0 || Date.now(); const now = new Date(window.__t0), yest = new Date(window.__t0 - 86400000);
    const bpm = makeChar(0x2A35, {indicate:true}, {onSub:c => {
      // bản ghi cũ trong bộ nhớ (hôm qua) — rồi máy đo trực tiếp: cuff tăng dần, rồi kết quả 156/100, mạch 67, nhịp không đều
      c.emit([0x16, ...sf(128), ...sf(82), ...sf(97), ...ts(yest), ...sf(70), 0x00, 0x00]);
      let p = 0; const iv = setInterval(() => { p += 40; cuff.emit([0x00, ...sf(p), 0xFF, 0x07, 0xFF, 0x07]); if (p >= 160) { clearInterval(iv);
        setTimeout(() => { c.emit([0x16, ...sf(156), ...sf(100), ...sf(119), ...ts(now), ...sf(67), 0x04, 0x00]); setTimeout(() => dev.gatt.disconnect(), 400); }, 300); } }, 250);
    }});
    const cuff = makeChar(0x2A36, {notify:true});
    const dev = makeDevice({name:'A&D_UA-651', services:{
      [0x1810]:{[0x2A35]:bpm, [0x2A36]:cuff, [0x2A49]:makeChar(0x2A49, {read:true}), [0x2A08]:makeChar(0x2A08, {read:true, write:true})},
      [0x180A]:{[0x2A29]:makeChar(0x2A29, {read:true}, {text:'A&D Medical'}), [0x2A24]:makeChar(0x2A24, {read:true}, {text:'UA-651BLE'})}}, failConnect:1});
    return dev;
  }
  function withingsDevice(){ return makeDevice({name:'Withings BPM Connect', services:{[0x180A]:{[0x2A29]:makeChar(0x2A29, {read:true}, {text:'Withings'})}}}); }
  function omronKpaDevice(){
    const bpm = makeChar(0x2A35, {indicate:true}, {onSub:c => setTimeout(() => c.emit([0x05, 160, 0xF0, 107, 0xF0, 126, 0xF0, ...sf(64)]), 200)});
    return makeDevice({name:'BLEsmart_00000398', services:{[0x1810]:{[0x2A35]:bpm}}});
  }
  navigator.bluetooth = {async requestDevice(opts){ window.__reqOpts = JSON.parse(JSON.stringify(opts)); const s = scenario();
    if (s === 'cancel') { const e = new Error('User cancelled the requestDevice() chooser.'); e.name = 'NotFoundError'; throw e; }
    return s === 'withings' ? withingsDevice() : s === 'omron' ? omronKpaDevice() : andDevice(); }};
  try { speechSynthesis.speak = () => {}; } catch (e) {}
})();
"""

def main():
    res = []
    def check(name, ok, info=''):
        res.append((name, ok)); print(('PASS ' if ok else 'FAIL ') + name + (' — ' + info if info else ''))
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 412, 'height': 900}, device_scale_factor=2)
        ctx.add_init_script(f"sessionStorage.setItem('bmelder-session', {json.dumps(TOKEN)});")
        ctx.add_init_script(MOCK)
        pg = ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and errs.append(m.text))
        pg.goto(URL); pg.wait_for_timeout(2500)
        check('Đăng nhập & vào trang chính', pg.locator('text=Chào').count() > 0, pg.inner_text('#view')[:80])
        pg.click('#nav button[data-r=vitals]'); pg.wait_for_timeout(500)
        check('Trang Chỉ số có thẻ Máy đo', pg.locator('#vDev').count() == 1)
        pg.screenshot(path=f'{OUT}/1_vitals_empty.png', full_page=True)

        # --- Kịch bản 1: A&D UA-651 (chuẩn BLS), kết nối lỗi 1 lần rồi được, có bản ghi cũ + đo trực tiếp + nhịp không đều
        pg.click('button[data-ble=bp]'); pg.wait_for_timeout(1300)
        pg.screenshot(path=f'{OUT}/2_ble_measuring.png')
        live = pg.inner_text('#ovbox') if pg.locator('#ovbox').count() else ''
        check('Overlay hiện áp lực băng quấn trực tiếp', 'Áp lực băng quấn' in live or '/' in live, live.replace('\n', ' | ')[:160])
        pg.wait_for_timeout(5000)
        opts = pg.evaluate('window.__reqOpts')
        check('requestDevice lọc dịch vụ 0x1810 + tên hãng', opts['filters'][0] == {'services': [0x1810]} and any(f.get('namePrefix') == 'A&D' for f in opts['filters']), str(opts['filters'][:3]))
        log = pg.evaluate('window.__bleLog')
        check('Thử kết nối lại khi lỗi GATT lần đầu', log.count('connect') == 1 and log[0] == 'connect')
        check('Đồng bộ giờ vào 0x2A08 trước khi nhận số đo', any(x.startswith('write 2a08') for x in log), str([x for x in log if x.startswith('write')]))
        txt = pg.inner_text('#view')
        check('Lưu kết quả mới nhất 156/100 mạch 67', '156/100 mmHg · mạch 67' in txt)
        check('Gắn cờ nhịp không đều', 'nhịp không đều' in txt)
        check('Nhập kèm bản ghi cũ 128/82 từ bộ nhớ máy', '128/82 mmHg' in txt)
        check('Phân độ tham khảo THA độ 2', 'THA độ 2' in txt)
        check('Nhận diện máy A&D trong danh mục', 'A&D Medical UA-651CNBLE' in txt)
        check('Cảnh báo nhịp không đều trong lời khuyên', 'Máy báo nhịp tim không đều' in txt)
        pg.screenshot(path=f'{OUT}/3_vitals_after_ble.png', full_page=True)

        # --- Kịch bản 2: đo lại cùng máy → không nhân đôi bản ghi
        n_before = pg.locator('table tr', has_text='156/100').count()
        pg.click('button[data-ble=bp]'); pg.wait_for_timeout(5500)
        n_after = pg.locator('table tr', has_text='156/100').count()
        check('Không ghi trùng khi máy gửi lại cùng bản ghi', n_before == n_after == 1, f'{n_before}->{n_after}')

        # --- Kịch bản 3: Omron gửi đơn vị kPa
        pg.evaluate("window.__scenario='omron'"); pg.click('button[data-ble=bp]'); pg.wait_for_timeout(3500)
        txt = pg.inner_text('#view')
        check('Omron kPa → 120/80 mmHg mạch 64', '120/80 mmHg · mạch 64' in txt)

        # --- Kịch bản 4: Withings (giao thức riêng) → báo không có 0x1810
        pg.evaluate("window.__scenario='withings'"); pg.click('button[data-ble=bp]'); pg.wait_for_timeout(1500)
        ov = pg.inner_text('#ovbox')
        check('Máy giao thức riêng: báo rõ không có 0x1810, gợi ý nhập tay', '0x1810' in ov and 'Withings' in ov, ov[:140].replace('\n', ' '))
        pg.screenshot(path=f'{OUT}/4_withings_nosvc.png')
        pg.click('#askNo'); pg.wait_for_timeout(300)

        # --- Kịch bản 5: hủy hộp chọn → không báo lỗi
        pg.evaluate("window.__scenario='cancel'"); pg.click('button[data-ble=bp]'); pg.wait_for_timeout(800)
        check('Hủy chọn máy: đóng êm, không báo lỗi', pg.locator('#overlay.hidden').count() == 1)

        # --- Danh mục máy đo
        pg.click('#vDev'); pg.wait_for_timeout(500)
        dtxt = pg.inner_text('#view')
        n_rows = pg.locator('#view table tr').count() - 4  # trừ 4 hàng tiêu đề
        check('Danh mục hiện đủ 27 model từ Excel', n_rows == 27, str(n_rows))
        pg.screenshot(path=f'{OUT}/5_devices.png', full_page=True)
        pg.click('button[data-pick=omron-7121]'); pg.wait_for_timeout(400)
        pg.click('#dBack'); pg.wait_for_timeout(400)
        check('Chọn máy không BLE: hướng dẫn nhập tay / nói', 'không có Bluetooth' in pg.inner_text('#view'))
        pg.screenshot(path=f'{OUT}/6_vitals_nonble.png', full_page=False)

        # --- Đồng bộ lên máy chủ
        pg.wait_for_timeout(2500)
        check('Không có lỗi JavaScript', not errs, '; '.join(errs)[:300])
        b.close()
    bad = [n for n, ok in res if not ok]
    print(f'\n{len(res) - len(bad)}/{len(res)} PASS'); sys.exit(1 if bad else 0)

main()
