# Quang Sơn CRM trên aaPanel

## Chạy Node.js bằng PM2 sau mỗi lần pull

Trỏ hai **Proxy Project** của aaPanel vào `http://127.0.0.1:3000` và `http://127.0.0.1:3001`, rồi cấp SSL cho hai domain. Dùng một tài khoản hệ thống để chạy deploy và quản lý hai tiến trình PM2. Client và Admin cần hai cổng riêng dành cho chúng. [Tài liệu aaPanel Proxy Project](https://www.aapanel.com/docs/Function/proxy.html)

Lần đầu, cài Node.js 24 LTS và PM2 cho tài khoản chạy ứng dụng. Từ thư mục gốc của repo đã clone, tạo `.env` từ `.env.example`, áp dụng `deploy/aapanel.env.example` và điền domain, MySQL cùng các bí mật của VPS. Mỗi lần cập nhật, chạy hai lệnh này bằng cùng tài khoản.

```sh
git pull --ff-only
npm run deploy
```

Lệnh deploy lấy mã đã commit tại `HEAD`, cài dependencies đi theo lockfile, sinh Prisma Client, chạy migration rồi nạp hai tiến trình `taphoacrm-client` và `taphoacrm-admin`. Cấu hình cả hai proxy theo `CLIENT_PORT` và `ADMIN_PORT` nếu bạn đổi cổng trong `.env`. Giữ một bản sao lưu MySQL trước các phiên có migration. Khi bản mới không qua kiểm tra HTTP, lệnh sẽ nạp lại bản mã nguồn trước nếu có. Để phục hồi thay đổi database, dùng bản sao lưu theo quy trình phát hành.

### MariaDB 10.11 trên aaPanel

Vẫn dùng `DATABASE_URL=mysql://...` trong `.env`. Chạy `npm run deploy` hoặc `npm run db:migrate` để dự án tự chọn collation theo máy chủ. Nếu lần deploy trước dừng ngay migration khởi tạo với lỗi `Unknown collation: 'utf8mb4_0900_as_ci'` và database chỉ có `_prisma_migrations`, lệnh sẽ đánh dấu lần thất bại đã được khôi phục và chạy lại. Các lỗi migration khác cần xử lý theo trạng thái của database. [Khôi phục migration trong Prisma](https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/patching-and-hotfixing)

`pm2 save` lưu danh sách tiến trình. Để tự chạy lại sau khi reboot, cấu hình khởi động PM2 một lần cho tài khoản này. [Tài liệu PM2 Startup](https://pm2.keymetrics.io/docs/usage/startup/)

## Chạy bằng Node.js Project của aaPanel

Tạo hai **Default Project** trong **Website → Node.js Project**, cùng trỏ vào thư mục gốc của mã nguồn trên VPS, nơi có `package.json` và `prisma.config.js`. Chọn Node.js 24 LTS và tài khoản chạy có quyền đọc mã nguồn cùng `.env`. [Tài liệu aaPanel Node.js Project](https://www.aapanel.com/docs/Function/Node.html)

| Project | Lệnh khởi động | Project Port | Domain ví dụ |
| --- | --- | --- | --- |
| Quang Sơn Website | `npm run start:client` | `3000` | `shop.example.com` |
| Quang Sơn Admin | `npm run start:admin` | `3001` | `admin.example.com` |

1. Trên VPS, giữ các thiết lập MySQL, khóa phiên, SMTP và khóa mã hóa R2 trong `.env` hiện có. Với bản cài mới, bắt đầu từ `.env.example`. Áp dụng các dòng trong `deploy/aapanel.env.example` và thay hai domain mẫu bằng domain thực tế. `TRUST_PROXY_HOPS=1` dành cho sơ đồ trình duyệt → aaPanel → Node.js.
2. Chạy `npm ci --include=dev`, `npm run db:generate` và `npm run db:migrate` một lần từ thư mục gốc trước khi chạy hai project. Cả hai dùng chung MySQL. Trong aaPanel, giữ cổng Node và MySQL nội bộ.
3. Trong mỗi project, thêm đúng domain trong **Domain Manager**, bật **Mapping** và cấp SSL. Domain Website trỏ tới `127.0.0.1:3000`, domain Admin tới `127.0.0.1:3001`. Nếu giao diện aaPanel có mục `PORT` riêng trong biến môi trường, để giá trị khớp **Project Port**.
4. Nếu dùng Nginx trực tiếp trong aaPanel, kiểm tra cấu hình proxy chuyển giao thức bên ngoài bằng `proxy_set_header X-Forwarded-Proto $scheme;`. Đặt dòng này tại location của proxy nếu chưa có thiết lập tương đương. [Tài liệu proxy header của Nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)
5. Khởi động lại hai project. Mở Website qua HTTPS, thử form báo giá và đăng nhập Admin tại `/quan-tri/dang-nhap`. Kiểm tra `/sitemap.xml` dùng đúng domain Website.

## Bật xác nhận Cloudflare Turnstile

Trong Cloudflare, tạo widget Turnstile loại **Managed** cho hostname đang đặt trong `CLIENT_ORIGIN`. Điền Site Key và Secret Key vào `TURNSTILE_SITE_KEY` và `TURNSTILE_SECRET_KEY` trong `.env` trên VPS. Nạp lại Website sau khi cập nhật mã nguồn, rồi gửi thử từ trang Liên hệ. Nếu hai biến để trống, biểu mẫu dùng các kiểm tra sẵn có. [Tạo widget Turnstile](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/)

## Email tên miền OxMail

Sau khi trỏ DNS và tạo hộp thư, mở **Cài đặt → Kết nối thiết bị** trong OxMail để kiểm tra SMTP và JMAP. Tạo mật khẩu ứng dụng cho CRM rồi điền các giá trị trong `.env` trên VPS. Dùng địa chỉ hộp thư thực tế thay cho địa chỉ mẫu. [Thông số OxMail](https://developers.inet.vn/docs/oxmail/ket-noi-ung-dung-thu)

```dotenv
SMTP_HOST=mail.taphoa.io.vn
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=baogia@taphoa.io.vn
SMTP_PASSWORD=mat_khau_ung_dung_smtp
SMTP_FROM=baogia@taphoa.io.vn
MAILBOX_ORIGIN=https://mail.taphoa.io.vn
MAILBOX_USER=baogia@taphoa.io.vn
MAILBOX_PASSWORD=mat_khau_ung_dung_jmap
```

Chạy `npm run mail:check -- client <email-nhận-thử>` và `npm run mail:check -- admin <email-nhận-thử>` trong thư mục bản chạy để thử gửi. Nạp lại cả hai ứng dụng để áp dụng cấu hình. Để nhận thông báo nội bộ tại hộp thư mới, đặt **Email nhận yêu cầu** trong **Cấu hình website**. Vào **Hộp thư** bằng tài khoản Admin để xem thư đến. Nếu JMAP từ chối xác thực, CRM thử IMAP qua TLS trên cổng 993 của cùng máy chủ. Mở webmail để trả lời, xem thư định dạng đầy đủ hoặc tải tệp đính kèm.
