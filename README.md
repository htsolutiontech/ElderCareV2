# BMElder Care 2.0

Ứng dụng chăm sóc sức khỏe người cao tuổi bằng tiếng Việt, có giọng nói. Chạy trên điện thoại, máy tính bảng, laptop và PC; có nền sáng/tối và 3 cỡ chữ.

**Tính năng:** nhắc uống thuốc (nhập tay, nói, hoặc chụp toa) · chỉ số sức khỏe (huyết áp, đường huyết, SpO2, nhiệt độ; nhập tay, nói, hoặc máy đo Bluetooth) · hỏi thăm triệu chứng mỗi ngày · đặt điều dưỡng tại nhà.

**Hai cách chạy:**
- **Demo/POC:** Google Sheet + Apps Script, miễn phí, không cần máy chủ (Phần 0).
- **Vận hành thật:** máy chủ Node + SQLite trên VPS tại Việt Nam (Phần 1).

Cùng một giao diện, chỉ đổi `apiBase` trong `config.json`.

**Cơ chế 2.0:**
- Đơn vị gửi **một link** (hoặc mã QR). Người dùng **tự đăng ký** bằng số điện thoại và mã PIN 6 số, rồi dùng đủ tính năng.
- Đăng nhập: gõ hoặc **nói** số điện thoại và mã PIN.
- **Admin** có toàn quyền hệ thống: xem danh sách người dùng, **nhật ký truy cập**, **khóa / mở khóa**, **cấp mã PIN tạm**, **xóa** tài khoản, sửa cài đặt.
- Admin **chỉ xem dữ liệu sức khỏe** của người dùng đã bật “Chia sẻ với đơn vị”. Mỗi lần xem đều được ghi nhật ký.
- Dữ liệu lưu trên **máy chủ riêng của đơn vị** (CSDL tự thiết kế, SQLite), không lưu trong repo GitHub.

```
Người dùng / Admin  ──HTTPS──▶  htsolutiontech.github.io/ElderCare  (giao diện, GitHub Pages)
                                         │  gọi API (HTTPS)
                                         ▼
                     api.<tên-miền>.vn  ──▶  VPS tại Việt Nam: Caddy → server.js → SQLite (mã hóa từng trường)
```

> **Vì sao không lưu dữ liệu trong repo GitHub?**
> - Repo công khai thì ai cũng đọc được.
> - Muốn ghi vào repo, trang web phải chứa token ghi; token đó lộ ngay cho bất kỳ ai mở trang.
> - Lịch sử git giữ lại mọi phiên bản, nên không xóa hẳn được dữ liệu. Điều này trái quyền yêu cầu xóa dữ liệu theo Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15.

---

# PHẦN 0 — DEMO / POC BẰNG GOOGLE SHEET (không cần VPS, không cài gì, khoảng 15 phút)

Dữ liệu lưu thật trong **một Google Sheet của anh**. “Máy chủ” là **Google Apps Script** chạy miễn phí trên Google. Link cố định, không phải bật máy tính.

```
Điện thoại / máy tính bảng ──HTTPS──▶ htsolutiontech.github.io/ElderCare (giao diện)
                                            │ gọi API
                                            ▼
                      script.google.com/macros/s/…/exec (Apps Script) ──▶ Google Sheet “BMElder Care – Dữ liệu”
```

## Bước 1. Tạo Google Sheet và dán mã
1. Mở https://sheets.google.com → tạo bảng tính trống, đặt tên `BMElder Care – Dữ liệu`.
2. Menu **Tiện ích mở rộng → Apps Script**. Xóa hết nội dung có sẵn, dán **toàn bộ** file `google-sheet/Code.gs` → bấm 💾 **Lưu**.
3. Quay lại tab Google Sheet → **tải lại trang (F5)**. Trên thanh menu xuất hiện **BMElder Care**.
4. **BMElder Care → 1. Thiết lập lần đầu**.
   - Google hỏi cấp quyền → chọn tài khoản → **Nâng cao → Đi tới … (không an toàn)** → **Cho phép**. Cảnh báo này xuất hiện vì đây là script do anh tự tạo, chưa qua xét duyệt của Google.
   - Sheet tự tạo các trang: `NguoiDung`, `PhienDangNhap`, `TrangThai`, `BanGhi`, `DongY`, `NhatKy`, `CaiDat`.
5. **BMElder Care → 2. Tạo tài khoản quản trị** → nhập số điện thoại và mật khẩu (≥ 12 ký tự).

## Bước 2. Xuất bản thành ứng dụng web
1. Trong Apps Script: **Triển khai → Tùy chọn triển khai mới** → biểu tượng ⚙️ → **Ứng dụng web**.
2. **Thực thi với tư cách: Tôi**. **Ai có quyền truy cập: Bất kỳ ai**. Bấm **Triển khai**.
3. Sao chép **URL ứng dụng web** (dạng `https://script.google.com/macros/s/AKfy…/exec`).

## Bước 3. Nối trang GitHub với Google Sheet
1. Đưa toàn bộ code lên repo `ElderCare` và bật GitHub Pages (Phần 1, bước 1).
2. Trên GitHub, sửa file **`config.json`** → dán URL vừa sao chép → **Commit**:
   ```json
   { "apiBase": "https://script.google.com/macros/s/AKfy…/exec" }
   ```
3. Mở `https://htsolutiontech.github.io/ElderCare/` → **Quản trị** → đăng nhập → tab **Cài đặt**: điền tên đơn vị, cơ sở điều dưỡng → **Lưu**.
4. Tab **Người dùng → In hướng dẫn / Hiện mã QR** để phát cho người dùng. Người dùng tự đăng ký và dùng ngay.

## Dùng và quản lý
- Mở Google Sheet là thấy dữ liệu: người dùng (`NguoiDung`), sự kiện (`BanGhi`), đồng ý (`DongY`), nhật ký truy cập (`NhatKy`, có cột giờ Việt Nam).
- **Không sửa tay** các trang này khi app đang dùng. Khóa, xóa, cấp PIN tạm đều làm trong trang Quản trị.
- **Sửa `Code.gs` về sau:** **Triển khai → Quản lý các lần triển khai → ✏️ → Phiên bản: Phiên bản mới → Triển khai**. Làm đúng cách này thì URL `/exec` giữ nguyên, không phải sửa `config.json`.
- **Quên mật khẩu quản trị:** trong Sheet chọn **BMElder Care → Đặt lại mật khẩu quản trị**.
- **Làm lại demo từ đầu:** tạo Google Sheet mới, lặp lại các bước trên.

## Giới hạn của bản Google Sheet — đọc kỹ trước khi demo
| Giới hạn | Ý nghĩa thực tế |
| --- | --- |
| **Dữ liệu nằm dạng đọc được trong Sheet.** Mã PIN, mật khẩu và phiên đăng nhập đã băm; còn lại (tên, SĐT, chỉ số, thuốc) không mã hóa | **Không chia sẻ Sheet** cho ai. Chỉ dùng **dữ liệu giả** hoặc dữ liệu người tình nguyện đã ký đồng ý. Bật xác minh 2 bước cho tài khoản Google |
| Ai mở được Sheet thì xem được mọi dữ liệu | Quy tắc “Admin chỉ xem khi người dùng đồng ý chia sẻ” chỉ áp dụng **trong app**. Chủ Sheet vẫn thấy hết. Bản máy chủ Node (Phần 1) mới mã hóa từng trường |
| Dữ liệu lưu trên máy chủ Google (nước ngoài) | Phù hợp demo/POC. Vận hành thật với người bệnh: chuyển sang VPS tại Việt Nam (Phần 1) |
| Mỗi thao tác mất khoảng 1–3 giây (Apps Script khởi động và đọc Sheet) | Chấp nhận được khi demo. Không phù hợp hàng trăm người dùng đồng thời |
| Hạn mức Google cho tài khoản Gmail: khoảng 30 lượt xử lý đồng thời, mỗi lượt tối đa 6 phút | Đủ cho demo vài chục người dùng |
| Nhật ký không có địa chỉ IP (Apps Script không cung cấp); loại thiết bị do trình duyệt tự khai | Ghi rõ điều này nếu dùng nhật ký làm bằng chứng |
| Chuyển dữ liệu demo sang bản VPS | Hai bản dùng cách băm mã PIN khác nhau → người dùng phải đăng ký lại trên bản VPS |

> **Cách khác (nâng cao):** máy chủ Node chạy được ngay trên một máy tính bằng lệnh `node server/server.js demo`. Lệnh này phục vụ luôn giao diện và tự mở đường hầm HTTPS nếu máy có `cloudflared` hoặc `ngrok`.

---

# PHẦN 1 — TRIỂN KHAI (làm một lần, khoảng 45 phút)

## Bước 1. Đưa giao diện lên GitHub Pages

1. Mở `https://github.com/htsolutiontech/ElderCare` → **Add file → Upload files**. Kéo **toàn bộ nội dung bên trong** thư mục giải nén vào (không kéo cả thư mục ngoài cùng) → **Commit**.
   - Có thể kéo cả thư mục `server/`: mã nguồn không chứa bí mật, và file `.gitignore` chặn `.env` và dữ liệu.
2. **Settings → Pages** → *Deploy from a branch* → `main` / `(root)` → **Save**.

## Bước 2. Thuê VPS và trỏ tên miền

- VPS đặt tại Việt Nam (Viettel IDC, VNPT, FPT, CMC…). Cấu hình tối thiểu: Ubuntu 24.04, 1 vCPU, 1–2 GB RAM, 20 GB SSD. Đủ cho vài nghìn người dùng.
- Tạo bản ghi DNS **A**: `api.<tên-miền>.vn` → IP của VPS.

## Bước 3. Cài máy chủ API trên VPS

Đăng nhập VPS bằng SSH rồi chạy lần lượt:

```bash
# 3.1 Cài Node.js 24 LTS và Caddy (HTTPS tự động)
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs git debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy

# 3.2 Lấy mã nguồn và tạo người dùng hệ thống riêng
sudo useradd --system --home /opt/bmelder --shell /usr/sbin/nologin bmelder
sudo git clone https://github.com/htsolutiontech/ElderCare /opt/bmelder
cd /opt/bmelder/server
sudo -u bmelder mkdir -p data && sudo chown -R bmelder:bmelder /opt/bmelder

# 3.3 Tạo khóa bí mật và cấu hình
sudo -u bmelder node server.js init
sudo nano .env        # kiểm tra ALLOWED_ORIGINS=https://htsolutiontech.github.io

# 3.4 Tạo tài khoản quản trị (mật khẩu ≥ 12 ký tự)
sudo -u bmelder node --disable-warning=ExperimentalWarning server.js create-admin 09xxxxxxxx

# 3.5 Chạy như dịch vụ hệ thống
sudo cp bmelder-api.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now bmelder-api
sudo systemctl status bmelder-api

# 3.6 Bật HTTPS
sudo cp Caddyfile.example /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile   # thay api.ten-mien-cua-ban.vn bằng tên miền thật
sudo systemctl reload caddy
curl https://api.<tên-miền>.vn/api/health   # phải ra {"ok":true,...}

# 3.7 Tường lửa: chỉ mở SSH và HTTPS
sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw enable
```

> **Cất `DATA_KEY` (trong file `.env`) ra ngoài máy chủ**, ví dụ in ra giấy cất két hoặc lưu vào trình quản lý mật khẩu của đơn vị. Mất `DATA_KEY` thì không đọc được dữ liệu đã lưu, kể cả từ bản sao lưu.

## Bước 4. Nối giao diện với máy chủ

Trên GitHub, sửa file `config.json` ở thư mục gốc (bấm ✏️) thành:

```json
{ "apiBase": "https://api.<tên-miền>.vn" }
```

Bấm **Commit**. Mở `https://htsolutiontech.github.io/ElderCare/`, màn hình đăng nhập hiện ra là xong.

## Bước 5. Admin hoàn tất cài đặt

1. Trên màn đăng nhập, bấm **Quản trị** → nhập số điện thoại và mật khẩu đã tạo ở bước 3.4.
2. Mở tab **⚙️ Cài đặt**, nhập:
   - tên đơn vị (xuất hiện trong nội dung đồng ý) và số hỗ trợ;
   - danh sách **cơ sở điều dưỡng tại nhà** (chỉ cơ sở có giấy phép).

   Tắt *Chế độ trình diễn* → **Lưu**.
3. Mở tab **👥 Người dùng** → **In hướng dẫn**. Bản in có mã QR và 4 bước đăng ký, dùng để phát cho người dùng.

## Sao lưu hằng ngày (bắt buộc)

```bash
sudo crontab -u bmelder -e
# thêm dòng: sao lưu 2 giờ sáng, giữ 30 bản gần nhất
0 2 * * * cd /opt/bmelder/server && node --disable-warning=ExperimentalWarning server.js backup data/backup-$(date +\%F).db && ls -1t data/backup-*.db | tail -n +31 | xargs -r rm
```

Mỗi tuần chép một bản `data/backup-*.db` ra nơi khác, ví dụ ổ lưu trữ của đơn vị. Bản sao lưu đã mã hóa từng trường; chỉ mở được khi có `DATA_KEY`.

**Khôi phục:**
```bash
sudo systemctl stop bmelder-api
cp data/backup-YYYY-MM-DD.db data/bmelder.db
rm -f data/bmelder.db-wal data/bmelder.db-shm
sudo systemctl start bmelder-api
```

## Cập nhật phiên bản mới

1. **Giao diện:** upload các file mới lên repo. Tăng `APP_VERSION` trong `app.js` và `CACHE` trong `sw.js`.
2. **Máy chủ:**
   ```bash
   cd /opt/bmelder && sudo -u bmelder git pull && sudo systemctl restart bmelder-api
   ```
   Cấu trúc CSDL tự nâng cấp khi khởi động.

---

# PHẦN 2 — HƯỚNG DẪN DÙNG

## Người dùng (người cao tuổi hoặc người nhà giúp)

| Việc | Cách làm |
| --- | --- |
| **Đăng ký** (2 phút) | Mở link hoặc quét mã QR → **Đăng ký tài khoản mới**. Có 3 bước:<br>① họ tên, năm sinh, cách xưng hô, giọng vùng miền;<br>② số điện thoại và mã PIN 6 số (gõ hai lần);<br>③ nghe hoặc đọc từng mục đồng ý rồi chọn → **Hoàn tất** |
| **Đăng nhập** | Gõ số điện thoại → bấm 6 số mã PIN trên bàn phím lớn. Đủ 6 số là app tự đăng nhập. Hoặc bấm 🎤 rồi **nói** số điện thoại, nói mã PIN. Máy nhớ đăng nhập 30 ngày |
| **Dùng hằng ngày** | Bấm các ô lớn, hoặc bấm 🎤 và nói, ví dụ: “uống thuốc rồi”, “huyết áp 130 trên 80”, “hôm nay uống thuốc gì”. Đến giờ, app đọc to nhắc uống thuốc |
| **Nhiều máy** | Đăng nhập cùng số điện thoại trên điện thoại và máy tính bảng; dữ liệu dùng chung |
| **Mất mạng** | App vẫn nhắc thuốc và ghi chỉ số. Khi có mạng, dữ liệu tự gửi lên hệ thống |
| **Đổi chữ, màu** | Nút **A / A+ / A++** và **🌙 / ☀️** trên thanh trên cùng |
| **Quyền của người dùng** | Mục ⚙️ Cài đặt:<br>• bật/tắt chia sẻ với đơn vị;<br>• đổi mã PIN;<br>• **tải toàn bộ dữ liệu** về máy;<br>• **xóa tài khoản** |
| **Quên mã PIN** | Gọi đơn vị để được cấp **mã tạm**. Đăng nhập bằng mã tạm thì app yêu cầu đặt mã mới |

## Admin

| Tab | Dùng để |
| --- | --- |
| **Thống kê** (đầu trang) | Tổng người dùng, số người hoạt động hôm nay, số lần đăng nhập, số tài khoản bị khóa, số lần đăng nhập lỗi, số người đồng ý chia sẻ |
| 👥 **Người dùng** | • Link và mã QR cho người dùng; in hướng dẫn.<br>• Tìm theo tên, mã, số điện thoại; lọc theo trạng thái.<br>• Mỗi người dùng có các nút: **Xem dữ liệu** (khi người đó đã đồng ý chia sẻ) · **Nhật ký** · **Khóa / Mở khóa** · **Cấp PIN tạm** · **Xóa** |
| 📜 **Nhật ký truy cập** | • Đăng ký, đăng nhập (kể cả nhập sai), mở app, đổi PIN, cập nhật đồng ý, tự xóa tài khoản.<br>• Mọi thao tác của Admin.<br>• Lọc theo mã người dùng, loại hành động, chỉ lỗi, khoảng ngày → **tải CSV** |
| ⚙️ **Cài đặt** | Tên đơn vị, số hỗ trợ, cơ sở điều dưỡng, mở/đóng đăng ký, bật/tắt giọng nói, chế độ trình diễn, đổi mật khẩu quản trị |

**Quy tắc bảo vệ tài khoản:**
- Sai mã PIN 5 lần: khóa tạm 15 phút.
- Sai tổng cộng 15 lần: khóa hẳn, chờ Admin mở.
- Admin khóa một tài khoản: người đó bị đăng xuất ngay trên mọi máy.
- Phiên quản trị tự khóa sau 30 phút không thao tác, và hết hạn sau 8 giờ.

**Quên mật khẩu quản trị:** trên VPS chạy
```bash
sudo -u bmelder node --disable-warning=ExperimentalWarning server.js admin-password 09xxxxxxxx
```

---

# PHẦN 3 — PHỤ LỤC KỸ THUẬT

## A. Thiết kế cơ sở dữ liệu (`server/server.js`, SQLite)

| Bảng | Nội dung | Bảo vệ |
| --- | --- | --- |
| `users` | Mã BN, vai trò (`user`/`admin`), trạng thái khóa, số lần sai, cờ bắt đổi PIN, cờ chia sẻ, các mốc thời gian | Số điện thoại tra cứu bằng **HMAC-SHA256**. Số điện thoại và hồ sơ (tên, năm sinh…) **mã hóa AES-256-GCM**. Mã PIN/mật khẩu băm **scrypt (N=32768) + pepper bí mật** |
| `sessions` | Phiên đăng nhập | Chỉ lưu **mã băm SHA-256** của token. Người dùng hết hạn sau 30 ngày (nếu chọn ghi nhớ) hoặc 12 giờ; quản trị 8 giờ |
| `user_state` | Lịch thuốc, giờ sinh hoạt, chỉ số, hỏi thăm (trạng thái làm việc) | AES-256-GCM. Có số phiên bản để phát hiện ghi đè khi dùng nhiều máy |
| `records` | Sự kiện: uống thuốc, chỉ số, hỏi thăm, điều dưỡng… | AES-256-GCM, gắn với `user_id\|id` (AAD); id chống trùng |
| `consents` | Mỗi lần đồng ý hoặc thay đổi: phiên bản, câu trả lời, cách xác nhận, nguyên văn nội dung đã hiển thị | Nội dung nguyên văn được mã hóa |
| `access_log` | Thời điểm, tài khoản thực hiện, hành động, đối tượng, kết quả, IP, loại thiết bị | Không chứa tên hay số điện thoại. Tự xóa sau `LOG_RETENTION_DAYS` ngày (mặc định 365) |
| `settings` | Cài đặt đơn vị | — |

- Khóa mã hóa (`DATA_KEY`) nằm trong `.env`, **không nằm trong CSDL**.
- Khi xóa tài khoản, dữ liệu bị xóa theo dây chuyền. SQLite bật `secure_delete` (ghi đè vùng đã xóa) và dọn WAL ngay sau đó.
- Bản sao lưu cũ vẫn còn dữ liệu cho tới khi bị xoay vòng xóa (30 ngày). Cần nêu rõ điều này trong chính sách quyền riêng tư.

## B. API

| Nhóm | Đường dẫn |
| --- | --- |
| Công khai | `GET /api/health`, `GET /api/public/settings` |
| Xác thực | `POST /api/auth/register`, `/login`, `/admin-login`, `/logout` |
| Người dùng | `GET /api/me`, `PUT /api/me/state`, `POST`/`GET /api/me/records`, `PUT /api/me/profile`, `POST /api/me/consent`, `POST /api/me/pin`, `GET /api/me/export`, `DELETE /api/me` |
| Quản trị | `GET /api/admin/overview`, `/users`, `/users/:code/data`, `/logs`, `/logs.csv`, `GET`/`PUT /api/admin/settings`, `POST /api/admin/users/:code/lock`, `/unlock`, `/reset-pin`, `DELETE /api/admin/users/:code`, `POST /api/admin/password` |

**Kiểm soát chung của API:**
- **CORS** chỉ cho các địa chỉ trong `ALLOWED_ORIGINS`.
- Giới hạn tần suất theo IP: đăng nhập 30 lần/15 phút, đăng ký 10 lần/giờ.
- Thân yêu cầu tối đa 1 MB, bắt buộc `Content-Type: application/json`.
- Có các header bảo mật; HSTS bật khi chạy sau Caddy.

## C. Bảo mật — rủi ro còn lại và cách giảm

| Rủi ro | Cách giảm |
| --- | --- |
| Mã PIN 6 số dễ bị dò nếu kẻ gian lấy được cả CSDL lẫn `.env` | Đã có pepper bí mật (lấy CSDL mà không có `.env` thì không dò được), scrypt, và khóa sau 5/15 lần sai. Cất `.env` cẩn thận; chỉ mở SSH bằng khóa (tắt đăng nhập SSH bằng mật khẩu) |
| Đọc mã PIN bằng giọng nói: âm thanh được Google xử lý ở nước ngoài, người bên cạnh có thể nghe thấy | Phải bấm đồng ý riêng mới dùng được micro; nội dung đồng ý đã ghi rõ. Khuyên bấm phím ở nơi đông người. Admin tắt được giọng nói trong Cài đặt |
| Trang `htsolutiontech.github.io` dùng chung nguồn với các repo khác của tài khoản | Bản 2.0 chỉ lưu trên máy: token phiên, hàng đợi gửi, bản đệm đã mã hóa bằng khóa không xuất được. Tuy vậy, mã độc ở repo khác cùng tài khoản vẫn đọc được token phiên. **Khi chạy thật nên dùng tên miền riêng cho giao diện** (Settings → Pages → Custom domain), rồi sửa `ALLOWED_ORIGINS` |
| Đăng ký không xác minh số điện thoại (chưa có OTP qua SMS) | Người dùng khai trùng số người khác thì bị báo “đã đăng ký”. Có thể đóng đăng ký tự do và chỉ mở khi phát tờ hướng dẫn. Muốn thêm OTP cần ký với nhà cung cấp SMS brandname (có phí) |
| `connect-src https:` trong CSP để gọi được mọi tên miền API | Khi đã có tên miền API cố định, sửa CSP trong `index.html` thành `connect-src 'self' https://api.<tên-miền>.vn` |
| Dùng nhiều máy cùng lúc có thể ghi đè nhau | Có kiểm tra phiên bản: máy cũ nhận bản mới nhất và báo cho người dùng. Thay đổi chưa gửi trên máy cũ có thể mất |

## D. Pháp lý Việt Nam — việc phải làm trước khi chạy thật

> Đây là danh sách việc, **không phải ý kiến pháp lý**. Cần luật sư rà soát.

1. **Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 và Nghị định 356/2025/NĐ-CP** (dữ liệu sức khỏe là dữ liệu nhạy cảm):
   - lập hồ sơ đánh giá tác động xử lý dữ liệu;
   - chỉ định nhân sự bảo vệ dữ liệu;
   - có quy trình thông báo khi lộ lọt;
   - luật sư duyệt nội dung `CONSENTS` trong `app.js`.

   App đã làm sẵn:
   - không chọn sẵn mục đồng ý; bỏ qua là không đồng ý;
   - lưu nguyên văn nội dung đã hiển thị và phiên bản;
   - người dùng tự xem, tải về, rút đồng ý, xóa tài khoản;
   - Admin chỉ xem dữ liệu sức khỏe khi người dùng đồng ý chia sẻ, và mỗi lần xem đều ghi nhật ký.
2. **Đặt máy chủ tại Việt Nam** để tránh thủ tục chuyển dữ liệu ra nước ngoài cho phần lưu trữ. Nhận dạng giọng nói (Google) vẫn là chuyển dữ liệu ra nước ngoài: chưa có hồ sơ thì tắt trong Cài đặt.
3. **Người dưới 18 tuổi:** máy chủ từ chối đăng ký. Trường hợp người giám hộ đăng ký giúp người mất năng lực hành vi cần quy trình riêng.
4. **Khám bệnh, chữa bệnh:**
   - chỉ đưa vào danh sách cơ sở điều dưỡng có giấy phép;
   - app không chẩn đoán, không kê đơn;
   - Hội đồng chuyên môn duyệt các ngưỡng cảnh báo (hàm `assess`) và bộ kiểm tra thuốc. Ngưỡng hiện tại: huyết áp tại nhà ≥ 135/85; báo động khi ≥ 180/110 hoặc tâm thu < 90; đường huyết < 70 / < 54 mg/dL; SpO2 < 94 / < 90%; sốt ≥ 37,8 °C.
5. **AI tiên lượng:** chưa có trong app. Muốn đưa vào cần:
   - đề cương được Hội đồng đạo đức duyệt (Thông tư 43/2024/TT-BYT);
   - phân loại theo Luật Trí tuệ nhân tạo 134/2025/QH15;
   - đánh giá có phải trang thiết bị y tế theo Nghị định 98/2021/NĐ-CP hay không.

## E. Giới hạn kỹ thuật

| Giới hạn | Cách xử lý |
| --- | --- |
| Nhắc thuốc chỉ chạy khi app đang mở (kể cả chạy nền) | Máy tính bảng đặt cố định, cắm sạc, bật “Giữ màn hình luôn sáng”. Nhắc qua SMS/cuộc gọi cần thêm dịch vụ trên máy chủ |
| iPhone không đo được qua Bluetooth từ trình duyệt | Dùng Android + Chrome; iPhone nhập tay hoặc nói |
| Chỉ đọc máy đo theo chuẩn Bluetooth GATT, không đọc CGM trực tiếp | Thử máy trước khi khuyến nghị |
| OCR tốt với toa in, kém với toa viết tay | Bắt buộc kiểm tra từng dòng trước khi lưu |
| `node:sqlite` vẫn được Node.js gắn nhãn thử nghiệm | Đã kiểm thử trên Node 22.23. Khuyên dùng Node 24 LTS; luôn sao lưu hằng ngày |

## F. Chạy thử trên máy tính trước

```bash
# Cửa sổ dòng lệnh 1 — máy chủ API
cd server
node server.js init
#   sửa .env: ALLOWED_ORIGINS=http://localhost:8000  và  TRUST_PROXY=0
node server.js create-admin 0905123456
node --disable-warning=ExperimentalWarning server.js

# Cửa sổ dòng lệnh 2 — giao diện (thư mục gốc)
#   sửa config.json: { "apiBase": "http://localhost:8787" }
python -m http.server 8000
```

Mở `http://localhost:8000` bằng Chrome:
- **cửa sổ thường** đóng vai người dùng (Đăng ký);
- **cửa sổ ẩn danh** đóng vai Admin (Quản trị).

**Đã kiểm thử tự động:**
- **API: 66/66 mục.**
  - CORS chặn trang lạ.
  - Kiểm tra đầu vào: PIN yếu, số điện thoại sai, dưới 18 tuổi, thiếu đồng ý.
  - CSDL không chứa tên, số điện thoại, PIN hay dữ liệu sức khỏe ở dạng chữ rõ.
  - Khóa tạm sau 5 lần sai.
  - Tách quyền user/admin.
  - Admin bị chặn xem dữ liệu khi chưa có đồng ý.
  - Khóa / mở khóa / PIN tạm / xóa: phiên cũ vô hiệu, dữ liệu xóa sạch, nhật ký còn lại.
  - Xuất CSV; người dùng tự xuất và tự xóa dữ liệu.
- **Trải nghiệm đầu–cuối: 37/37 mục.**
  - Admin cài đặt.
  - Người dùng đăng ký 3 bước trên điện thoại.
  - Thuốc, OCR toa in tiếng Việt (3/3 thuốc), nhắc thuốc, chỉ số, hỏi thăm, điều dưỡng.
  - Mất mạng → tự gửi khi có mạng lại.
  - Máy thứ hai thấy cùng dữ liệu.
  - Bộ đọc số nói tiếng Việt (“không chín một hai…”, “bốn tám hai chín một lăm”).
  - Tắt chia sẻ → Admin hết xem được.
  - Khóa → bị đăng xuất; cấp PIN tạm → bắt đặt mã mới.
  - Nhật ký theo người dùng.
  - Không vi phạm CSP, không có lỗi trang.
- **Hiển thị: 91 màn hình** (4 cỡ màn hình × sáng/tối, cùng cỡ chữ lớn nhất).
  - Không tràn ngang.
  - Mọi chữ đạt tương phản WCAG AA.
  - Cỡ chữ nhỏ nhất ≥ 16 px.

- **Bản Google Sheet**, chạy trên bộ giả lập Apps Script (mô phỏng Sheet tự đổi chuỗi số thành số, chuyển hướng 302, chặn preflight CORS):
  - 64/64 mục API;
  - 37/37 mục trải nghiệm đầu–cuối;
  - SĐT giữ số 0 đầu; không có mã PIN chữ rõ trong Sheet.

  **Chưa chạy trên Google thật**, nên cần thử lần đầu theo Phần 0.
- **Chế độ demo** (giao diện do chính máy chủ phục vụ, đường hầm được giả lập):
  - đủ 37/37 mục trải nghiệm đầu–cuối;
  - link `?api=` hoạt động, máy chủ lạ phải xác nhận;
  - dữ liệu còn sau khi khởi động lại;
  - service worker không lưu đệm dữ liệu API;
  - không truy cập được `server/.env` và mã máy chủ qua web, chặn `../`.

  Chưa chạy được cloudflared thật trong môi trường kiểm thử (không có Internet), nên cần thử lần đầu trên laptop của anh.

**Cần thử thêm trên thiết bị thật:**
- [ ] Android phổ biến; iPhone/Safari.
- [ ] Nhận dạng giọng nói 3 miền, đặc biệt khi đọc số.
- [ ] Máy đo Bluetooth định khuyến nghị.
- [ ] Toa in của bệnh viện trong vùng.
- [ ] Mở link từ Zalo.
- [ ] VPS thật với HTTPS.

## G. Cấu trúc thư mục

```
index.html · app.js · theme.js · styles.css · sw.js · manifest.webmanifest · config.json · icons/ · vendor/qrcode.js · .nojekyll
google-sheet/Code.gs                                (máy chủ demo bằng Google Apps Script + Google Sheet)
server/  server.js · package.json · .env.example · bmelder-api.service · Caddyfile.example · .gitignore
```

**Địa chỉ máy chủ API**, giao diện tìm theo thứ tự:
1. `?api=…` trên link: nhớ lại trên máy. Máy chủ lạ (không phải `trycloudflare`/`ngrok`/`localhost`) phải được người dùng xác nhận.
2. `apiBase` trong `config.json`.
3. Địa chỉ đã nhớ.
4. Cùng nguồn, khi giao diện do chính `server.js` phục vụ (chế độ demo).

| Thư viện | Phiên bản | Giấy phép | Ghi chú |
| --- | --- | --- | --- |
| qrcode-generator | 2.0.4 | MIT | Có sẵn trong `vendor/` |
| tesseract.js (+ core, dữ liệu tiếng Việt) | 7.0.0 | Apache-2.0 | Tải từ jsdelivr kèm SRI, chỉ khi scan toa |
| Máy chủ | Node.js ≥ 22.13 | — | Không dùng thư viện ngoài (`node:http`, `node:crypto`, `node:sqlite`) |

---

Thiết kế: [Mr Thuong AgenticAI](https://htsolutiontech.github.io/AIConsulting/)

## G. Máy đo Bluetooth (bản 2.2)

Ứng dụng đọc huyết áp **tâm thu, tâm trương, mạch** trực tiếp từ máy đo qua **Web Bluetooth**, không cần cài app hay máy tính trung gian. Logic lấy từ bản PILOT (`app.py`) và viết lại để chạy trong trình duyệt trên GitHub Pages: nhận diện hãng, giải mã 0x2A35, phân độ theo `TieuchuanWHO.xlsx`.

**Thiết bị chạy được:** Android + Chrome/Edge; máy tính Windows/Mac/ChromeOS + Chrome/Edge. iPhone/iPad: Safari và Chrome không hỗ trợ Web Bluetooth, phải dùng trình duyệt **Bluefy** hoặc nhập tay. Trang bắt buộc chạy HTTPS (GitHub Pages đáp ứng).

**Giao thức:** Bluetooth SIG Blood Pressure Profile, gồm dịch vụ `0x1810`, đặc tính `0x2A35` (kết quả) và `0x2A36` (áp lực băng quấn lúc đo). App giải mã đủ các trường:
- Đơn vị mmHg hoặc kPa (kPa tự đổi sang mmHg).
- Thời điểm đo, mạch, mã người dùng.
- Trạng thái đo: nhịp không đều, cử động, băng lỏng, sai tư thế.

**Luồng đo:**
1. Bấm **Chỉ số → Đo bằng Bluetooth** rồi chọn máy.
2. App kết nối (tự thử lại tối đa 3 lần), đọc Device Information để nhận diện model trong danh mục, rồi ghi giờ hiện tại vào máy (`0x2A08` hoặc `0x2A2B`).
3. Màn hình hiện áp lực băng quấn trong lúc máy đo.
4. Máy thường gửi kèm các lần đo cũ còn trong bộ nhớ. App lấy lần mới nhất làm kết quả chính và nhập thêm các lần cũ có thời điểm hợp lệ (trong 90 ngày), bỏ bản ghi trùng.
5. Số đo cũ không phát báo động lại. Nếu máy báo nhịp không đều, mạch dưới 50 hoặc trên 100, hoặc có lỗi khi đo, app nâng mức cảnh báo.

**Danh mục 27 model** lấy từ `ListTB BLE no BLE.xlsx`, xem ở **Chỉ số → Chọn / đổi máy**:

| Nhóm | Model | Cách lấy số |
|---|---|---|
| Chuẩn `0x1810` | A&D UA-651CNBLE | Tự động |
| Có BLE, **cần kiểm thử trên máy thật** | Omron HEM-7156T/7361T, Evolv, HEM-6232T, HBP-1320; Microlife BP A6/A3 BT; Yuwell YE680B BLE/YE690AR, “YÊ80B”; Beurer BM54/BM81 | App thử đọc theo chuẩn. Nếu máy không có `0x1810`, app báo rõ và chuyển sang nhập tay |
| Oxy kế Viatom (thử nghiệm) | O2 Ring, Sleep02 | Đọc SpO2 + mạch theo giao thức riêng của hãng. Luôn hỏi xác nhận trước khi lưu |
| Giao thức riêng hãng | Withings BPM Connect (cloud API), iHealth KN-550BT (SDK), Contec ABPM50-BT, SunTech/Schiller, Welch Allyn ProBP 3400/CSM | Nhập tay. Muốn tự động phải tích hợp SDK/API của hãng |
| Không Bluetooth | Omron HEM-7121/7120/7156/6161/HBP-1120/HBP-9030; Microlife A2/B2/A6 Basic; Yuwell YE660D; Beurer BM28/40; A&D TM-2655P | Nhập tay hoặc nói “huyết áp 130 trên 80 mạch 72” |

**Kiểm thử máy mới:** vào **Chọn / đổi máy → Kiểm tra kỹ thuật**. App liệt kê dịch vụ và đặc tính, ghi dữ liệu thô 60 giây trong lúc đo rồi xuất JSON. Dùng tệp này để chuyển một model từ “cần kiểm thử” sang “chuẩn”, sửa trường `proto` trong mảng `DEVICES` ở `app.js`.

**Ghép nối lần đầu:**
- A&D: giữ nút START đến khi màn hình hiện “Pr”.
- Omron: giữ nút Bluetooth đến khi chữ “P” nhấp nháy.
- Hãng khác: làm theo sách hướng dẫn của máy.

**Không** ghép nối máy trong phần Cài đặt Bluetooth của Android; để Chrome tự ghép khi được hỏi.


## H. Tiên lượng huyết áp và chỉ báo đột quỵ (bản 2.3)

Mở tại **Chỉ số → thẻ “Tiên lượng huyết áp” → Xem chi tiết**. Bộ tính nằm riêng trong `risk.js` (hàm thuần, kiểm thử được bằng Node). Dữ liệu đầu vào gồm mọi số đo huyết áp và mạch: tự động qua Bluetooth, nhập tay hoặc nói.

**Mục đích:** theo tài liệu *Cơ sở khoa học* (21/11/2026), đây là công cụ **phân tầng theo dõi**. Công cụ chỉ xác định ai cần đo lại đúng quy trình và ai cần bác sĩ xem xét sớm. Công cụ không chẩn đoán và không đổi thuốc.

| Lớp | Nội dung | Bằng chứng | Mức tin cậy |
|---|---|---|---|
| 1. Đợt đo 7 ngày | Trung bình tại nhà ≥135/85. Đủ dữ liệu khi có ≥12 lượt trên ≥3 ngày, ≥4 lượt sáng và ≥4 lượt tối. Loại số đo máy báo lỗi. | ESH 2021, ESC 2024, VSH/VNHA 2022 | Cao. Quyết định hành động chính |
| 2. Dự phóng 1/2/3/6 tháng | Theil–Sen trên trung bình ngày, co về 0 theo số ngày đo, giới hạn ±5 mmHg/tháng, tắt dần (τ = 60 ngày), khoảng dự phóng 80% và P(trung bình tuần ≥135/85) | Thống kê trên dữ liệu của chính người dùng | **Thăm dò.** Tham số giả định, chưa hiệu chuẩn |
| 3. Ca tăng huyết áp mới | Framingham (Parikh 2008) cho 6 tháng (ngoại suy), 12 tháng và 4 năm. Chỉ áp dụng cho người chưa chẩn đoán, 20–69 tuổi (70–79 tuổi chỉ để tham khảo, ≥80 tuổi không tính). | Ann Intern Med 2008; Whitehall II 2009 | Trung bình. Chưa hiệu chuẩn cho người Việt |
| Đột quỵ | Mức tương đối so với HA 115 (PSC 2002), lợi ích khi hạ về 130 (Ettehad 2016), cờ nhịp không đều lặp lại thì đề nghị ECG, BE-FAST, yếu tố nguy cơ | Lancet 2002; Lancet 2016 | **Không** tính xác suất đột quỵ 1–6 tháng, vì chưa có mô hình được kiểm định |

**Phân tầng:**
- 🚨 **Khẩn:** có số đo ≥180/110 trong 48 giờ.
- 🩺 **Gặp bác sĩ sớm:** đợt 7 ngày đạt chuẩn mà vượt ngưỡng, hoặc nhịp không đều ≥2 lần trong 30 ngày, hoặc dự phóng 1 tháng ≥50% khi chưa đủ đợt đo.
- 👀 **Theo dõi chặt:** dự phóng 3 tháng ≥30%, hoặc xu hướng tăng ≥3 mmHg/tháng, hoặc Framingham 4 năm ≥20%.
- ✅ **Ổn định.**
- 📋 **Chưa đủ dữ liệu:** có số đo dưới 3 ngày trong 14 ngày gần nhất.

**Theo dõi lâu dài:** ứng dụng lưu mỗi ngày một bản tóm tắt tiên lượng (`riskLog`) trong dữ liệu đã mã hóa. Bản này phục vụ đánh giá kiểu "quan sát im lặng": so dự báo với diễn tiến thật, theo đề cương kiểm định trong tài liệu (đích 365 ngày, phụ 90/180/730 ngày; AUROC, Brier, hiệu chuẩn; TRIPOD+AI). Admin xem được thẻ tiên lượng trong trang dữ liệu người dùng nếu người dùng đã đồng ý chia sẻ.

**Kiểm thử:** `node tests/risk_test.js risk.js` (24 kịch bản, gồm mô phỏng 400 người để kiểm tra hiệu chuẩn nội bộ của lớp 2).

## I. Nhắc uống thuốc đúng giờ (bản 2.4)

**Kênh nhắc** (dùng kết hợp; bảng kiểm ở trang **Thuốc** cho biết kênh nào đã bật trên từng máy):

| Kênh | Khi nào kêu | Yêu cầu | Ghi chú |
|---|---|---|---|
| Trong app: chuông, rung, cửa sổ chữ to, đọc to tiếng Việt | App đang mở (kể cả chạy nền ngắn) | Chạm vào app 1 lần sau mỗi lần mở trang. Chrome chặn âm thanh và giọng đọc nếu chưa chạm (Chrome 71+) | Gộp các thuốc cùng giờ thành 1 lần nhắc. Chuông và rung mỗi phút, đọc lại mỗi 3 phút. Sau 10 phút hiện nút gọi/nhắn người nhà |
| Thông báo đẩy (Web Push) | **Cả khi đã đóng app**, màn hình khóa | Máy chủ **Node** (`server/server.js` ≥ 2.1.0), quyền thông báo. iPhone phải “Thêm vào Màn hình chính” (iOS 16.4+) | Máy chủ tự tính giờ uống từ lịch thuốc, gửi đúng giờ, nhắc lại +5 và +15 phút nếu chưa xác nhận. Nội dung trung tính, không có tên thuốc. **Google Sheet không hỗ trợ** (Apps Script không có ký ECDSA cho VAPID) |
| Lịch điện thoại (.ics) | Cả khi đã đóng app, không cần mạng và máy chủ | Mở tệp `.ics` để thêm vào Lịch của máy (Samsung Calendar, iPhone; Google Calendar trên Android không nhập .ics trực tiếp, phải nhập qua calendar.google.com trên máy tính) | Mỗi buổi 1 sự kiện lặp hằng ngày, chuông lúc 0 phút và +10 phút. Thuốc có số ngày dùng tự hết hạn. **Đổi thuốc thì phải tạo lại tệp** |
| Chế độ trực (máy đặt cố định) | Giữ app không bị “đóng băng” khi tắt màn hình | Cắm sạc. Tắt tối ưu pin cho Chrome | Phát vòng lặp âm thanh rất nhỏ kèm khóa màn hình sáng. Hiệu quả tùy hãng máy, cần thử trên máy thật |

**Xử lý liều trễ:**
- 0–60 phút sau giờ uống: nhắc bình thường.
- 60 phút đến 4 giờ (máy ngủ hoặc app đóng lúc đến giờ): khi mở app sẽ hỏi “đã uống chưa”. App **không** khuyên uống bù và nhắc không uống gấp đôi liều.
- Quá 4 giờ: ghi “bỏ lỡ” và báo một lần.

**Thiết lập khuyến nghị cho người cao tuổi:**
1. Cài app lên màn hình chính.
2. Bấm **🔔 Bật nhắc thuốc**. Thao tác này mở âm thanh và giọng đọc, xin quyền thông báo và đăng ký nhận thông báo đẩy.
3. Tải giọng đọc tiếng Việt cho máy (Google TTS).
4. Tạo **lịch .ics** dự phòng.
5. Lưu số người nhà ở Cài đặt.
6. Nếu có máy tính bảng đặt cố định: bật **Chế độ trực** và **Giữ màn hình sáng**, cắm sạc.

**Máy chủ Node:** khóa VAPID tự sinh khi chạy lần đầu và được mã hóa trong cơ sở dữ liệu. Đặt `VAPID_SUBJECT=mailto:<email>` trong `.env`. Bộ lập lịch quét mỗi 30 giây.

**Kiểm thử:**
- `tests/push_test.js`: mã hóa khớp từng byte vector RFC 8291, thư viện `http_ece` giải mã được, chữ ký VAPID hợp lệ, chặn endpoint lạ.
- `tests/e2e_remind.py`: 20 kịch bản với đồng hồ ảo.

## J. Người nhà nhận cảnh báo + Zalo (bản 2.5, máy chủ 2.2.0)

**Máy người nhà (miễn phí, dùng Web Push):**
1. Người cao tuổi vào **Cài đặt → Người nhà nhận cảnh báo → Mời máy người nhà**. Việc này cần đã đồng ý mục “Liên hệ người nhà”.
2. App tạo mã mời 8 ký tự kèm QR và link, dùng 1 lần, hết hạn sau 48 giờ. Gửi link qua Zalo, SMS hoặc chia sẻ.
3. Người nhà mở link rồi bấm **Đồng ý nhận cảnh báo**. Không cần tài khoản và không xem được hồ sơ sức khỏe.
4. Khi quá N phút (15/20/30/45, mặc định 20) mà chưa xác nhận uống thuốc, máy người nhà nhận thông báo “⚠️ Bà Nhắc chưa xác nhận uống thuốc — Liều sáng 07:00”. Chạm vào thì mở màn hình **Gọi** hoặc **Zalo**.
5. Khi bác uống sau đó, máy người nhà nhận thông báo “✅ đã xác nhận”.

Thêm vài điểm:
- Mỗi người cao tuổi có tối đa 5 máy người nhà, và một máy người nhà có thể theo dõi nhiều người.
- Người cao tuổi gỡ máy người nhà được bất cứ lúc nào. Người nhà tự rút được.
- Rút đồng ý “Liên hệ người nhà” sẽ gỡ toàn bộ máy người nhà.

**Zalo (tùy chọn, có phí theo tin):** dùng Zalo ZBS Template Message (trước đây là ZNS). Cần 4 thứ:
- Zalo OA đã xác thực.
- App trên developers.zalo.me.
- Refresh token ban đầu.
- 2 mẫu tin đã được Zalo duyệt, với **đúng tên tham số** như bảng dưới.

| Biến `.env` | Mẫu tin | Tham số bắt buộc |
|---|---|---|
| `ZALO_TPL_PATIENT` | Nhắc người dùng lúc đến giờ | `ten`, `buoi`, `gio`, `so_thuoc` |
| `ZALO_TPL_FAMILY` | Báo người nhà khi quá N phút | `ten_nguoi_benh`, `buoi`, `gio`, `so_phut` |

Các biến khác: `ZALO_APP_ID`, `ZALO_SECRET_KEY`, `ZALO_REFRESH_TOKEN`, `ZALO_DAILY_CAP` (mặc định 8 tin/người/ngày), `ZALO_API_BASE` (mặc định `https://business.openapi.zalo.me`; đổi nếu Zalo hướng dẫn địa chỉ khác).

Quy tắc gửi:
- Máy chủ tự làm mới token và lưu refresh token mới (Zalo cấp refresh token mới mỗi lần làm mới).
- Chỉ gửi trong 06:00–22:00.
- Không gửi tên thuốc.
- Người dùng phải bật từng lựa chọn trong Cài đặt.
- Tin cho người nhà gửi tới số đã lưu khi đăng ký.

Nhật ký gửi xem ở Cài đặt (người dùng) và `/api/admin/notify/stats` (quản trị).

**Kiểm thử:**
- `tests/family_e2e.js`: 18 kịch bản phía máy chủ, gồm máy nhận push giả và API Zalo giả qua HTTPS.
- `tests/e2e_family_ui.py`: 8 kịch bản giao diện.
