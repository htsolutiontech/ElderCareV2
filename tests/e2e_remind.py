"""E2E nhắc thuốc v2.4 — đồng hồ ảo (Playwright clock), múi giờ VN, giọng đọc được ghi lại để kiểm."""
import sys, json, time, urllib.request, datetime as dt, re
from playwright.sync_api import sync_playwright

API = 'http://localhost:8787'; WEB = 'http://localhost:8800/index.html?api=' + API; OUT = '/home/claude/tests/shots'
H = {'Content-Type': 'application/json', 'Origin': 'http://localhost:8800'}
def call(m, p, body=None, tok=None):
    h = dict(H); tok and h.update({'Authorization': 'Bearer ' + tok})
    return json.load(urllib.request.urlopen(urllib.request.Request(API + p, data=json.dumps(body).encode() if body is not None else None, headers=h, method=m)))
TODAY = dt.datetime.now(dt.timezone(dt.timedelta(hours=7))).strftime('%Y-%m-%d')
MEDS = [{"id": "a", "name": "Amlodipin", "strength": "5", "unit": "mg", "dose": 1, "form": "viên", "slots": ["sang"], "meal": "", "days": 0, "start": "2026-12-01"},
        {"id": "b", "name": "Metformin", "strength": "500", "unit": "mg", "dose": 1, "form": "viên", "slots": ["sang"], "meal": "", "days": 0, "start": "2026-12-01"},
        {"id": "c", "name": "Glucophage", "strength": "850", "unit": "mg", "dose": 1, "form": "viên", "slots": ["sang", "toi"], "meal": "sau ăn", "days": 30, "start": "2026-12-01"}]
n = [0]
def user(doses=None):
    n[0] += 1
    r = call('POST', '/api/auth/register', {"name": "Phạm Thị Nhắc", "birthYear": 1948, "term": "bà", "region": "trung", "phone": "0908" + str(int(time.time()))[-5:] + str(n[0]), "pin": "482915", "remember": True,
              "consent": {"version": "v", "method": "chạm", "answers": {"base": True, "share": True}, "texts": {}}})
    me = call('GET', '/api/me', tok=r['token'])
    call('PUT', '/api/me/state', {"baseVersion": me['state'].get('version', 0), "data": {"v": 2, "meds": MEDS, "doses": doses or {}, "vitals": [], "checkins": [], "homecare": [], "family": {"label": "con gái", "phone": "0905111222"}}}, tok=r['token'])
    return r['token']
SPY = "(() => { let act = false; addEventListener('pointerdown', () => act = true, true); addEventListener('keydown', () => act = true, true); Object.defineProperty(Navigator.prototype, 'userActivation', {get:() => ({hasBeenActive:act, isActive:act}), configurable:true}); })(); window.__spoken=[]; try{ speechSynthesis.speak = u => { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 5); }; speechSynthesis.cancel = () => {}; }catch(e){}"
res = []
def check(name, c, info=''):
    res.append(c); print(('PASS ' if c else 'FAIL ') + name + (' — ' + str(info)[:240] if info else ''))
def at(hh, mm, ss=0): return dt.datetime.fromisoformat(f'{TODAY}T{hh:02d}:{mm:02d}:{ss:02d}+07:00')

with sync_playwright() as p:
    b = p.chromium.launch(); errs = []
    def page(tok, when):
        ctx = b.new_context(viewport={'width': 412, 'height': 880}, timezone_id='Asia/Ho_Chi_Minh', locale='vi-VN', accept_downloads=True)
        ctx.add_init_script(f"sessionStorage.setItem('bmelder-session', {json.dumps(tok)});" + SPY)
        pg = ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.clock.install(time=when); pg.goto(WEB); pg.wait_for_timeout(2500)
        return pg
    spoken = lambda pg: pg.evaluate('window.__spoken')
    ov = lambda pg: pg.inner_text('#overlay') if pg.locator('#overlay:not(.hidden)').count() else ''

    # ---- 1. Đến giờ 7:00, trang mở sẵn nhưng CHƯA được chạm (trường hợp phổ biến nhất)
    pg = page(user(), at(6, 59, 30))
    check('Trang chủ có thẻ trạng thái nhắc thuốc', 'Nhắc thuốc:' in pg.inner_text('#view'))
    pg.clock.run_for(70_000); pg.wait_for_timeout(400)
    o = ov(pg)
    check('7:00 tự bật cửa sổ nhắc, GỘP 2 thuốc cùng giờ', 'Đến giờ uống thuốc' in o and 'Amlodipin' in o and 'Metformin' in o and '2 loại' in o, o.replace('\n', ' ')[:160])
    check('Thuốc “sau ăn” (7:20) chưa nhắc lúc 7:00', 'Glucophage' not in o)
    check('Chưa chạm trang: không gọi giọng đọc (Chrome sẽ chặn), hiện nút “Chạm để nghe”', not spoken(pg) and pg.locator('#rUnlock').count() == 1, [spoken(pg), pg.evaluate('navigator.userActivation && navigator.userActivation.hasBeenActive')])
    if pg.locator('#rUnlock').count() == 0: sys.exit(2)
    pg.screenshot(path=f'{OUT}/m1_reminder_locked.png')
    pg.click('#rUnlock'); pg.wait_for_timeout(300)
    sp = ' '.join(spoken(pg))
    check('Chạm 1 lần → đọc to cả 2 thuốc', 'Amlodipin' in sp and 'Metformin' in sp, sp[:200])
    pg.locator('.rmChk').nth(1).uncheck(); pg.click('#rTaken'); pg.wait_for_timeout(500)
    check('Bỏ đánh dấu Metformin → chỉ ghi Amlodipin đã uống', 'mười phút nữa' in spoken(pg)[-1], spoken(pg)[-1])
    pg.clock.run_for(10 * 60_000 + 20_000); pg.wait_for_timeout(400)
    o = ov(pg)
    check('Sau 10 phút nhắc lại riêng Metformin', 'Metformin' in o and 'Amlodipin' not in o, o.replace('\n', ' ')[:120])
    pg.click('#rTaken'); pg.wait_for_timeout(300)
    pg.clock.run_for(9 * 60_000 + 30_000); pg.wait_for_timeout(400)
    o = ov(pg)
    check('7:20 nhắc Glucophage (sau ăn), giọng đọc tự chạy vì đã chạm trước đó', 'Glucophage' in o and 'Glucophage' in spoken(pg)[-1], o.replace('\n', ' ')[:100])
    n_before = len(spoken(pg)); pg.clock.run_for(3 * 60_000 + 5_000); pg.wait_for_timeout(300)
    check('Không xác nhận → 3 phút sau tự đọc lại', len(spoken(pg)) > n_before and 'Glucophage' in spoken(pg)[-1])
    pg.clock.run_for(7 * 60_000 + 5_000); pg.wait_for_timeout(300)
    check('10 phút chưa xác nhận → hiện nút gọi/nhắn người nhà', pg.locator('#escal:not(.hidden) a[href^="tel:0905111222"]').count() == 1)
    pg.screenshot(path=f'{OUT}/m2_escalation.png')
    pg.click('#rTaken'); pg.wait_for_timeout(300)
    pg.evaluate("location.hash=''"); pg.click('#nav button[data-r=meds]'); pg.wait_for_timeout(500)
    tbl = pg.inner_text('#view')
    check('Lịch hôm nay: 3 liều sáng “Đã uống”', tbl.count('Đã uống') >= 3, tbl[tbl.find('Lịch hôm nay'):][:300].replace('\n', ' '))
    check('Bảng kiểm nhắc thuốc hiện đủ mục', all(x in tbl for x in ['Âm thanh và giọng đọc', 'Quyền thông báo', 'Nhắc cả khi đã đóng app', 'Lịch điện thoại dự phòng']))
    check('Nhận ra máy chủ hỗ trợ push', 'Chưa đăng ký trên máy này' in tbl or 'Nhắc cả khi đã đóng app' in tbl and 'Google Sheet' not in tbl)
    with pg.expect_download() as dl:
        pg.click('#rmIcs')
    ics = open(dl.value.path(), encoding='utf-8', newline='').read()
    ev = ics.count('BEGIN:VEVENT'); open('/tmp/t.ics','w').write(ics)
    check('Tệp .ics: 3 lịch (7:00 gộp 2 thuốc, 7:20 sáng, 19:20 tối), lặp hằng ngày, có chuông 0 và +10 phút',
          ev == 3 and ics.count('RRULE:FREQ=DAILY') == 3 and 'T070000' in ics and 'T072000' in ics and 'T192000' in ics and ics.count('TRIGGER:PT0M') == 3 and 'UNTIL=' in ics and '\r\n' in ics, f'{ev} sự kiện')
    import icalendar
    cal = icalendar.Calendar.from_ical(ics); evs = [c for c in cal.walk('VEVENT')]
    check('Thư viện icalendar đọc được, mô tả tiếng Việt + emoji còn nguyên', len(evs) == 3 and any('Amlodipin 5mg' in str(e['DESCRIPTION']) and 'Metformin' in str(e['DESCRIPTION']) for e in evs) and all('💊' in str(e['SUMMARY']) for e in evs), [str(e['SUMMARY']) for e in evs])
    check('Mỗi dòng .ics ≤ 75 byte (chuẩn RFC 5545)', max(len(l.encode()) for l in ics.split('\r\n')) <= 75)
    pg.screenshot(path=f'{OUT}/m3_meds_panel.png', full_page=True)

    # ---- 2. Máy ngủ lúc 7:00, mở app lúc 9:00 → HỎI đã uống chưa, không tự ghi bỏ lỡ
    pg = page(user({f'{TODAY}|a|sang': {"status": "taken"}, f'{TODAY}|b|sang': {"status": "taken"}}), at(9, 0))
    o = ov(pg)
    check('Mở lúc 9:00: hỏi liều 7:20 “chưa xác nhận”, nhắc không uống gấp đôi', 'chưa xác nhận' in o and 'Glucophage' in o and 'gấp đôi' in o, o.replace('\n', ' ')[:160])
    pg.screenshot(path=f'{OUT}/m4_late.png')
    pg.click('#rNot'); pg.wait_for_timeout(300)
    check('Trả lời “Chưa uống” → ghi nhận, nhắc hỏi dược sĩ', 'dược sĩ' in spoken(pg)[-1] if spoken(pg) else False, spoken(pg)[-1] if spoken(pg) else '(chưa đọc vì chưa chạm trước đó — đọc sau lần chạm này)')

    # ---- 3. Mở lúc 12:00 (quá 4 giờ) → tự ghi bỏ lỡ, báo 1 lần
    pg = page(user(), at(12, 0))
    pg.wait_for_timeout(500)
    toast = pg.inner_text('body')
    check('Quá 4 giờ: tự ghi bỏ lỡ và báo, không bật cửa sổ', 'quá 4 giờ' in toast and not ov(pg), re.sub(r'\s+', ' ', toast[toast.find('Có '):toast.find('Có ') + 140]) if 'quá 4 giờ' in toast else '')
    check('Không có lỗi JavaScript', not errs, '; '.join(errs)[:300])
    b.close()
print(f'\n{sum(res)}/{len(res)} PASS'); sys.exit(0 if all(res) else 1)
