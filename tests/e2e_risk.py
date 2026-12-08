"""E2E tiên lượng huyết áp v2.3.0: dữ liệu 60 ngày (xu hướng tăng + nhịp không đều) → thẻ tiên lượng, trang chi tiết, hồ sơ nguy cơ, Framingham, admin."""
import sys, json, random, math, urllib.request, datetime as dt
from playwright.sync_api import sync_playwright

API = 'http://localhost:8787'; WEB = 'http://localhost:8800/index.html?api=' + API
OUT = '/home/claude/tests/shots'; H = {'Content-Type': 'application/json', 'Origin': 'http://localhost:8800'}
def call(m, p, body=None, tok=None):
    h = dict(H); tok and h.update({'Authorization': 'Bearer ' + tok})
    rq = urllib.request.Request(API + p, data=json.dumps(body).encode() if body is not None else None, headers=h, method=m)
    return json.load(urllib.request.urlopen(rq))
random.seed(7)
import time as _t; phone = '0906' + str(int(_t.time()))[-6:]
reg = call('POST', '/api/auth/register', {"name": "Trần Thị Tiên Lượng", "birthYear": 1961, "term": "cô", "region": "trung", "phone": phone, "pin": "482915", "remember": True,
           "consent": {"version": "v", "method": "chạm", "answers": {"base": True, "share": True}, "texts": {}}})
TOK = reg['token']
# 60 ngày: sáng 6:30 + tối 20:30, 2 lượt; tâm thu 122 → ~134 (tăng ~6/tháng), nhịp không đều 3 lần gần đây
now = dt.datetime.now(); vit = []
for k in range(59, -1, -1):
    for hh, mm in ((6, 30), (20, 30)):
        for j in range(2):
            t = (now - dt.timedelta(days=k)).replace(hour=hh, minute=mm + j * 2, second=0, microsecond=0)
            if t > now: continue
            drift = 6 * (59 - k) / 30
            s = round(122 + drift + random.gauss(0, 6)); d = round(77 + drift * 0.5 + random.gauss(0, 4))
            v = {"kind": "bp", "sys": s, "dia": d, "pulse": round(76 + random.gauss(0, 5)), "ts": t.astimezone().isoformat(), "source": "Bluetooth · A&D Medical UA-651CNBLE", "via": "ble", "level": "ok"}
            if k in (2, 5, 9) and hh == 6 and j == 0: v["irregular"] = True
            vit.append(v)
st = call('GET', '/api/me', tok=TOK)
call('PUT', '/api/me/state', {"data": {"v": 2, "meds": [{"id": "m1", "name": "Amlodipin", "strength": "5", "unit": "mg", "dose": 1, "form": "viên", "slots": ["sang"], "meal": "", "days": 0, "start": "2026-11-01", "stopped": False}], "doses": {}, "vitals": vit, "checkins": [], "homecare": [], "times": {}, "family": {}},
                              "baseVersion": (st.get('state') or {}).get('version', 0)}, tok=TOK)

res = []
def check(n, c, info=''):
    res.append(c); print(('PASS ' if c else 'FAIL ') + n + (' — ' + str(info)[:220] if info else ''))
with sync_playwright() as p:
    b = p.chromium.launch(); errs = []
    ctx = b.new_context(viewport={'width': 412, 'height': 900}, device_scale_factor=1)
    ctx.add_init_script(f"sessionStorage.setItem('bmelder-session', {json.dumps(TOK)}); try{{speechSynthesis.speak=()=>{{}}}}catch(e){{}}")
    pg = ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: m.type == 'error' and errs.append(m.text))
    pg.goto(WEB); pg.wait_for_timeout(2500)
    pg.click('#nav button[data-r=vitals]'); pg.wait_for_timeout(600)
    card = pg.inner_text('#view')
    check('Thẻ tiên lượng trong trang Chỉ số', 'Tiên lượng huyết áp' in card and '1 tháng' in card and '6 tháng' in card)
    check('Không còn thẻ “AI tiên lượng: Chưa kích hoạt”', 'Chưa kích hoạt' not in card)
    pg.click('#vRisk'); pg.wait_for_timeout(700)
    txt = pg.inner_text('#view')
    check('Trang tiên lượng: 4 mốc 1/2/3/6 tháng', all(x in txt for x in ['1 tháng', '2 tháng', '3 tháng', '6 tháng']))
    check('Đợt đo 7 ngày đạt chuẩn (28 lượt)', 'Đạt chuẩn' in txt and '28/12' in txt)
    check('Phát hiện xu hướng tăng', '+' in txt.split('Xu hướng tâm thu:')[1][:12] if 'Xu hướng tâm thu:' in txt else False, txt.split('Xu hướng tâm thu:')[1][:40] if 'Xu hướng tâm thu:' in txt else '')
    check('Nhịp không đều lặp lại → gợi ý ECG, tầng “gặp bác sĩ sớm”', 'điện tim' in txt and 'Gặp bác sĩ sớm' in txt)
    check('Gợi ý Amlodipin là thuốc hạ áp', 'Amlodipin' in txt)
    check('Biểu đồ dự phóng hiển thị', pg.locator('svg[aria-label*="dự phóng"]').count() == 1)
    check('Chỉ báo đột quỵ + BE-FAST', 'BE-FAST' in txt and 'PSC 2002' in txt)
    check('Framingham chờ hồ sơ', 'Cần bổ sung' in txt, txt.split('Framingham)')[1][:120] if 'Framingham)' in txt else '')
    pg.screenshot(path=f'{OUT}/r1_risk_top.png')
    # Điền hồ sơ: nữ, 155 cm 60 kg, chưa chẩn đoán, không dùng thuốc, không hút, 1 cha/mẹ, không ĐTĐ
    pg.click('label.chip:has(input[name=rSex][value=nu])'); pg.fill('#rH', '155'); pg.fill('#rW', '60')
    for n, v in [('rHtn', 'no'), ('rMeds', 'no'), ('rSmk', 'no'), ('rPar', '1'), ('rDm', 'no'), ('rStroke', 'no'), ('rAf', 'no')]:
        pg.click(f'label.chip:has(input[name={n}][value="{v}"])')
    pg.click('#rkSave'); pg.wait_for_timeout(800)
    txt = pg.inner_text('#view')
    fr = txt.split('Framingham)')[1][:400] if 'Framingham)' in txt else ''
    check('Framingham tính sau khi điền hồ sơ (6 tháng, 12 tháng, 4 năm)', '12 tháng' in fr and '4 năm' in fr and 'BMI 25' in fr, fr.replace('\n', ' ')[:200])
    pg.screenshot(path=f'{OUT}/r2_risk_full.png', full_page=True)
    # Hồ sơ đã chẩn đoán → tiêu đề đổi sang kiểm soát
    pg.click('#rkProf summary') if pg.locator('#rkProf[open]').count() == 0 else None
    pg.click('label.chip:has(input[name=rHtn][value=yes])'); pg.click('label.chip:has(input[name=rMeds][value=yes])'); pg.click('#rkSave'); pg.wait_for_timeout(800)
    txt = pg.inner_text('#view')
    check('Đã chẩn đoán → bảng ghi “chưa đạt kiểm soát”, bỏ Framingham', 'chưa đạt kiểm soát' in pg.inner_html('#view') and 'không áp dụng' in txt, [x for x in ['chưa đạt kiểm soát','không áp dụng'] if x not in txt.lower()] + [txt[txt.find('3. Nguy'):txt.find('3. Nguy')+160]])
    pg.wait_for_timeout(3000)  # đồng bộ trạng thái
    # Admin xem người dùng
    adm = call('POST', '/api/auth/admin-login', {"phone": "0905000001", "password": "MatKhauQuanTri2026!"})
    ctx2 = b.new_context(viewport={'width': 1280, 'height': 900})
    ctx2.add_init_script(f"sessionStorage.setItem('bmelder-admin', {json.dumps(adm['token'])});")
    pa = ctx2.new_page(); pa.on('pageerror', lambda e: errs.append('admin: ' + str(e)))
    pa.goto(WEB); pa.wait_for_timeout(2500)
    code = call('GET', '/api/me', tok=TOK)['user']['code'] if True else ''
    pa.locator(f'text={code}').first.click(); pa.wait_for_timeout(500)
    if pa.locator('button', has_text='Xem dữ liệu').count(): pa.locator('button', has_text='Xem dữ liệu').first.click(); pa.wait_for_timeout(1500)
    at = pa.inner_text('body')
    check('Admin thấy thẻ tiên lượng + nhật ký tóm tắt hằng ngày', 'Tiên lượng huyết áp' in at and 'bản tóm tắt hằng ngày' in at, at[at.find('Tiên lượng'):at.find('Tiên lượng') + 200].replace('\n', ' ') if 'Tiên lượng' in at else at[:300])
    pa.screenshot(path=f'{OUT}/r3_admin.png', full_page=False)
    check('Không có lỗi JavaScript', not errs, '; '.join(errs)[:300])
    b.close()
print(f'\n{sum(res)}/{len(res)} PASS'); sys.exit(0 if all(res) else 1)
