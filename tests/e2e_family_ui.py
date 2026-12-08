"""E2E giao diện người nhà v2.5."""
import sys, json, time, urllib.request, re
from playwright.sync_api import sync_playwright
API = 'http://localhost:8787'; WEB = 'http://localhost:8800/index.html?api=' + API; OUT = '/home/claude/tests/shots'
H = {'Content-Type': 'application/json', 'Origin': 'http://localhost:8800'}
def call(m, p, body=None, tok=None):
    h = dict(H); tok and h.update({'Authorization': 'Bearer ' + tok})
    return json.load(urllib.request.urlopen(urllib.request.Request(API + p, data=json.dumps(body).encode() if body is not None else None, headers=h, method=m)))
r = call('POST', '/api/auth/register', {"name": "Phạm Thị Nhắc", "birthYear": 1948, "term": "bà", "region": "trung", "phone": "0909" + str(int(time.time()))[-6:], "pin": "482915", "remember": True,
          "consent": {"version": "v", "method": "chạm", "answers": {"base": True, "share": True, "family": True}, "texts": {}}})
TOK = r['token']; me = call('GET', '/api/me', tok=TOK)
call('PUT', '/api/me/state', {"baseVersion": me['state'].get('version', 0), "data": {"v": 2, "meds": [], "doses": {}, "vitals": [], "checkins": [], "homecare": [], "family": {"label": "Con gái Lan", "phone": "0905111222"}}}, tok=TOK)
res = []
def check(n, c, i=''): res.append(c); print(('PASS ' if c else 'FAIL ') + n + (' — ' + str(i)[:200] if i else ''))
with sync_playwright() as p:
    b = p.chromium.launch(); errs = []
    ctx = b.new_context(viewport={'width': 412, 'height': 900}); ctx.add_init_script(f"sessionStorage.setItem('bmelder-session', {json.dumps(TOK)});")
    pg = ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(WEB); pg.wait_for_timeout(2500)
    pg.click('#nav button[data-r=settings]'); pg.wait_for_timeout(2500)
    t = pg.inner_text('#famCard')
    check('Cài đặt có thẻ “Người nhà nhận cảnh báo”, mặc định 20 phút', 'Người nhà nhận cảnh báo' in t and pg.eval_on_selector('#famMin', 'e => e.value') == '20')
    check('Hiện tùy chọn Zalo (máy chủ đã cấu hình), số người nhà đã lưu', 'Gửi tin Zalo cho Con gái Lan (0905111222)' in t, t[t.find('Tin Zalo'):][:160].replace('\n', ' '))
    pg.locator('#famCard').screenshot(path=f'{OUT}/f1_settings.png')
    pg.select_option('#famMin', '30'); pg.wait_for_timeout(800)
    check('Đổi thời gian báo → lưu trạng thái', 'quá 30 phút' in pg.inner_text('#famCard'))
    pg.click('#famInvite'); pg.wait_for_timeout(300); pg.click('#askOk'); pg.wait_for_timeout(1200)
    o = pg.inner_text('#overlay')
    code = re.search(r'Mã mời: ([2-9A-Z]{8})', o)
    check('Tạo mã mời: có mã, QR, link, nút SMS người nhà', code and pg.locator('#overlay .qr svg').count() == 1 and 'nguoinha=' in o and pg.locator('#overlay a[href^="sms:0905111222"]').count() == 1, o.replace('\n', ' ')[:160])
    pg.screenshot(path=f'{OUT}/f2_invite.png')
    link = re.search(r'(http\S+nguoinha=\S+)', o).group(1)
    # máy người nhà (không đăng nhập)
    ctx2 = b.new_context(viewport={'width': 412, 'height': 900}); pf = ctx2.new_page(); pf.on('pageerror', lambda e: errs.append('fam: ' + str(e)))
    pf.goto(link); pf.wait_for_timeout(2500)
    ft = pf.inner_text('#view')
    check('Mở link mời trên máy người nhà: không cần đăng nhập, hiện lời mời từ “Bà Nhắc”', 'Lời mời từ Bà Nhắc' in ft and 'Đồng ý nhận cảnh báo' in ft and 'không thấy tên thuốc' in ft, ft[:160].replace('\n', ' '))
    pf.screenshot(path=f'{OUT}/f3_family_join.png', full_page=True)
    pf.goto(WEB + '&nguoinha=canh-bao#n=B%C3%A0+Nh%E1%BA%AFc&p=0906358861&g=s%C3%A1ng+07%3A00'); pf.wait_for_timeout(2000)
    at = pf.inner_text('#view')
    check('Chạm thông báo cảnh báo → màn hình gọi / Zalo cho Bà Nhắc', '⚠️ Bà Nhắc chưa xác nhận uống thuốc' in at and pf.locator('a[href="tel:0906358861"]').count() == 1 and pf.locator('a[href="https://zalo.me/0906358861"]').count() == 1)
    pf.screenshot(path=f'{OUT}/f4_family_alert.png')
    pf.goto('http://localhost:8800/index.html?api=' + API + '&nguoinha=ZZZZ2222'); pf.wait_for_timeout(2000)
    check('Mã sai/hết hạn → báo rõ', 'hết hạn' in pf.inner_text('#view'))
    check('Không có lỗi JavaScript', not errs, '; '.join(errs)[:300])
    b.close()
print(f'\n{sum(res)}/{len(res)} PASS'); sys.exit(0 if all(res) else 1)
