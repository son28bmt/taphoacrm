# Triển khai Quang Sơn CRM trên một VPS Linux

Nếu VPS đã dùng aaPanel, xem [cấu hình Node.js Project và Mapping trên aaPanel](aaPanel.md).

Mẫu này dùng MySQL 8, Node.js 22 hoặc 24 LTS, Caddy cài trực tiếp trên VPS và hai dịch vụ systemd. Hai tên miền trỏ về cùng VPS. Caddy nhận HTTP và HTTPS trên cổng 80 và 443. Client và Admin lắng nghe trên loopback. [Caddy tự cấp HTTPS](https://caddyserver.com/docs/automatic-https)

## Chuẩn bị ứng dụng và MySQL

1. Giải nén gói mã nguồn vào `/opt/quang-son-crm`. Tạo tài khoản hệ thống `quangson`, cấp quyền đọc ứng dụng và `.env`, rồi xác nhận Node nằm ở `/usr/bin/node`. Nếu Node ở đường dẫn khác, sửa `ExecStart` trong tệp systemd.
2. Tạo database MySQL và tài khoản riêng cho ứng dụng. Nếu chuyển dữ liệu hiện có, phục hồi bản SQL đã kiểm tra vào database đích trước khi chạy migration. Giữ bản sao gốc ở nơi độc lập với VPS.
3. Chép `.env.example` thành `.env` trên VPS và đặt quyền `600` với chủ sở hữu `quangson`. Điền `DATABASE_URL`, tạo hai `CLIENT_SESSION_SECRET` và `ADMIN_SESSION_SECRET` mới độc lập, mỗi khóa dùng `openssl rand -hex 32`. Giữ đúng `MEDIA_STORAGE_KEY` từ môi trường cũ khi phục hồi cấu hình hoặc ảnh R2 đã mã hóa. Đặt `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` và `SMTP_FROM` theo nhà cung cấp email.

   ```dotenv
   NODE_ENV=production
   HOST=127.0.0.1
   CLIENT_PORT=3000
   ADMIN_PORT=3001
   TRUST_PROXY_HOPS=1
   CLIENT_ORIGIN=https://shop.example.com
   ADMIN_ORIGIN=https://admin.example.com
   ```

   Thay hai tên miền mẫu bằng tên miền thật. `TRUST_PROXY_HOPS=1` phù hợp khi Caddy là proxy duy nhất. Nếu đặt thêm CDN hoặc reverse proxy, cấu hình lại theo sơ đồ mạng thực tế. [Express sau reverse proxy](https://expressjs.com/en/guide/behind-proxies/)

4. Từ `/opt/quang-son-crm`, chạy các lệnh sau. Lệnh migration cần quyền sửa cấu trúc database. Tạo Admin đầu tiên chỉ áp dụng cho database chưa có tài khoản.

   ```sh
   npm ci --include=dev
   npm run db:generate
   npm run db:migrate
   ```

5. Sao chép `quang-son@.service` vào `/etc/systemd/system/` và chạy `sudo systemctl daemon-reload`, sau đó `sudo systemctl enable --now quang-son@client quang-son@admin`. Kiểm tra phản hồi tại `http://127.0.0.1:3000/` và `http://127.0.0.1:3001/quan-tri/dang-nhap` ngay trên VPS.
6. Trỏ DNS về VPS, mở cổng 80/443 cho Caddy, thay tên miền trong `Caddyfile.example` và cài cấu hình vào `/etc/caddy/Caddyfile`. Chạy `sudo caddy validate --config /etc/caddy/Caddyfile` rồi `sudo systemctl reload caddy`. Giữ 3000, 3001 và 3306 trong mạng nội bộ.

## Nghiệm thu

- Database trống dùng `npm run admin:create` để tạo tài khoản chính thức. Với database phục hồi, đăng nhập vào Admin, tạo tài khoản mới trong **Tài khoản**, thử đăng nhập bằng cửa sổ riêng rồi dùng tài khoản mới để khóa tài khoản mẫu.
- Chạy `npm run mail:check -- client <email-nhan-thu>` và lặp lại với `admin`. Gửi báo giá thử từ domain Website, đối chiếu từng mặt hàng trong CRM và xác nhận thư báo đến hộp nhận. Địa chỉ nhận yêu cầu được quản lý trong **Cấu hình website**.
- Trong **Thư viện ảnh → Cấu hình kho ảnh**, kiểm tra kết nối R2. Tải thử một ảnh và kiểm tra ảnh trên Website qua nội dung đã xuất bản trước khi mở cho khách.
- Nhập tồn đầu kỳ theo kho và đơn vị cơ sở, nhập giá vốn SKU, rồi kiểm tra luồng giữ hàng, xuất kho và đối soát. Đặt lịch sao lưu MySQL ngoài VPS. Nếu dùng R2, sao lưu cả object và giữ `MEDIA_STORAGE_KEY` trong kho bí mật của đơn vị.
