# quang-son-crm

Website doanh nghiệp, CMS và CRM cho Tạp hóa bán sỉ Quang Sơn. Dự án dùng Node.js, Express, EJS và Prisma với MySQL 8.0 hoặc MariaDB 10.11. Migration tạo cấu trúc database trống. Sản phẩm, bài viết, hồ sơ khách và tài khoản chỉ xuất hiện sau khi được tạo qua quy trình tương ứng.

## Cấu trúc

| Thư mục | Nhiệm vụ |
|---|---|
| `apps/client/` | Website khách hàng, danh mục, SEO, ảnh công khai và form báo giá. |
| `apps/admin/` | Đăng nhập, CMS, CRM, dashboard, API quản trị và xuất Excel. |
| `shared/` | Cấu hình Express, kết nối DB, phiên, nghiệp vụ dùng chung và tài nguyên chung. |
| `prisma/` | Schema và migration dùng chung. `npm run db:migrate` chọn collation phù hợp trên MariaDB. |
| `scripts/` | Tạo Admin đầu tiên và sao lưu cơ sở dữ liệu. |

## Chạy trên Windows với Visual Studio Code

1. Cài **Node.js 22.12+ hoặc 24 LTS** và MySQL 8.0. Giải nén ZIP rồi mở thư mục `quang-son-crm` bằng **File → Open Folder**.
2. Tạo database riêng `taphoacrm` trên MySQL Server 8.0, có thể dùng MySQL Workbench. Trong terminal PowerShell ở thư mục gốc dự án, tạo file môi trường và hai khóa ký phiên độc lập.

   ```powershell
   Copy-Item .env.example .env
   node -e "const fs=require('node:fs'); const crypto=require('node:crypto'); let env=fs.readFileSync('.env','utf8'); for(const name of ['CLIENT_SESSION_SECRET','ADMIN_SESSION_SECRET']) env=env.replace(new RegExp('^'+name+'=','m'),name+'='+crypto.randomBytes(32).toString('hex')); fs.writeFileSync('.env',env)"
   ```

3. Điền `DATABASE_URL` trong `.env` theo mẫu `mysql://user:password@127.0.0.1:3306/taphoacrm`. Dùng tài khoản có quyền trên database này và mã hóa URL cho ký tự đặc biệt trong mật khẩu. Hai ứng dụng dùng cùng database.
4. Từ thư mục gốc, cài dependencies, sinh Prisma Client và chạy migration một lần. Lệnh tạo Admin chỉ cần chạy nếu database chưa có tài khoản.

   ```powershell
   npm.cmd ci
   npm.cmd run db:generate
   npm.cmd run db:migrate
   npm.cmd run admin:create
   ```

5. Mở hai terminal tại thư mục gốc.

   | Terminal | Lệnh | Địa chỉ |
   |---|---|---|
   | Website khách | `npm.cmd run dev:client` | [localhost:3000](http://localhost:3000/) |
   | Admin | `npm.cmd run dev:admin` | [localhost:3001/quan-tri](http://localhost:3001/quan-tri) |

   Dùng `npm.cmd run start:client` và `npm.cmd run start:admin` để chạy chế độ thường. Trên Linux hoặc macOS, dùng `cp .env.example .env` và thay `npm.cmd` bằng `npm`.

### Triển khai hai dịch vụ

**aaPanel và PM2:** Trên VPS, cấu hình `.env` một lần, sau đó chạy `git pull --ff-only` và `npm run deploy` ở thư mục gốc. Xem [cấu hình aaPanel](deploy/aaPanel.md) và [các biến môi trường dành cho VPS](deploy/aapanel.env.example).

### Kiểm tra SEO

Sau khi deploy thành công, script quét website công khai và lưu `.deploy/seo-latest.json`. Lượt quét có giới hạn 300 URL và không quyết định kết quả deploy. Chạy riêng để xem tóm tắt hoặc tạo báo cáo chi tiết cho người rà soát.

```bash
npm run seo:check -- https://taphoa.io.vn
npm run --silent seo:check -- https://taphoa.io.vn 404.csv canonical.csv --json > seo-report.json
```

Với dữ liệu Search Console, tải CSV từ bảng **Ví dụ** của từng nhóm trong báo cáo lập chỉ mục. Đặt tên file theo nhóm vấn đề. Công cụ đọc URL ở cột đầu và so sánh phản hồi hiện tại với sitemap. Tùy chọn `--gsc` đọc trạng thái tối đa 20 URL từ URL Inspection API, ưu tiên URL trong CSV. Tùy chọn này cần access token OAuth ngắn hạn trong `SEO_GSC_ACCESS_TOKEN` với quyền đọc property. Dùng `SEO_GSC_PROPERTY` nếu property khác mặc định `sc-domain:<tên miền>`. Không lưu access token vào Git.

Đưa báo cáo JSON cho AI để nhóm URL theo nguyên nhân, ưu tiên URL có trong sitemap và đề xuất sửa. Khi xem đề xuất, kiểm tra URL chuyển hướng, trang thay thế và trang đã gỡ theo mục đích xuất bản của chúng.

Xem [hướng dẫn VPS Linux](deploy/README.md) để cấu hình hai dịch vụ systemd, HTTPS bằng Caddy và chạy nghiệm thu.

- Tạo hai service từ cùng repo và dùng **thư mục gốc repo làm build context**. Cả hai cần mã trong `shared/`, Prisma Client và lockfile gốc.
- Build mỗi service với `npm ci` và `npm run db:generate`. Chạy `npm run db:migrate` một lần cho database trong bước phát hành.
- Service **Client** chạy `npm run start:client`. Service **Admin** chạy `npm run start:admin`. Có thể triển khai lại một service khi thay đổi chỉ nằm trong thư mục của service đó.
- Cấu hình `CLIENT_ORIGIN` và `ADMIN_ORIGIN` thành hai origin HTTPS riêng. Khai báo cùng `DATABASE_URL` cho cả hai service. Đặt `CLIENT_SESSION_SECRET` ở Client và `ADMIN_SESSION_SECRET` ở Admin. Nếu nền tảng cấp `PORT`, ứng dụng dùng cổng đó trước giá trị mặc định. Đặt `HOST=0.0.0.0` nếu nền tảng yêu cầu bind ra mạng trong container.
- Cấu hình SMTP cho cả hai service nếu dùng email. Client gửi thông báo yêu cầu mới. Admin gửi thông báo phân công và xử lý gửi lại. Đường dẫn CRM trong email trỏ đến `ADMIN_ORIGIN`.
- Khi chuyển từ PostgreSQL, tạo database MySQL mới, áp dụng migration rồi chuyển dữ liệu và tài khoản sang database mới trước khi đổi kết nối của hai ứng dụng. Người dùng đăng nhập lại sau khi chuyển.

## Website và CMS

- Trang chủ lấy slider, giới thiệu, thành tựu, sản phẩm, dự án, tin và đối tác từ nội dung được xuất bản. Trang sản phẩm có tìm theo tên hoặc mã hàng, lọc danh mục, quy cách, ảnh và báo giá nhanh. Giá được bật hoặc tắt từ cấu hình.
- Các mục giới thiệu, dịch vụ, dự án, tin tức, tuyển dụng và đối tác có trang danh sách và chi tiết. Để mở form ứng tuyển, bật tuyển dụng và nhập email HR. Nhân sự hỗ trợ, vị trí Maps, kênh liên hệ và video lấy từ CMS.
- Nháp, nội dung ẩn và mục thuộc danh mục ẩn bị chặn ở trang chi tiết, danh sách, form và sitemap. Ảnh chỉ công khai nếu được dùng bởi nội dung công khai hoặc logo đã cấu hình.
- Meta title, mô tả và tag có thể biên tập cho từng nội dung. Cấu hình website quản lý SEO mặc định và SEO từng trang danh sách. Sitemap có tại `/sitemap.xml`.

## CRM và API

- Khách hàng được nhận diện bằng điện thoại Việt Nam sau chuẩn hóa. Form lưu dấu thời gian và phiên bản chính sách đã đồng ý. Thông tin khác hồ sơ được đánh dấu để Admin đối chiếu. Mã gửi được dùng để chống tạo trùng khi cùng biểu mẫu được gửi lại.
- Admin phân công Sale, đối chiếu thông tin khách và mở lại yêu cầu đã kết thúc. Sale chỉ thấy yêu cầu được giao, kể cả trong lịch sử của hồ sơ khách chung. Ghi chú, phân công và đổi trạng thái lưu người thực hiện và thời điểm trong lịch sử.
- Trang **Tài khoản** hiển thị quyền vận hành theo chi nhánh, kho hoặc đội. Có thể cấp quyền ban đầu khi tạo tài khoản, hoặc cấp và thu hồi quyền cho tài khoản hiện có trong **Thiết lập vận hành**.
- Quản trị viên có quyền vận hành toàn hệ thống và có thể duyệt giá, xác nhận tiền trả trước rồi duyệt đơn do chính mình lập. Hệ thống lưu tài khoản thực hiện từng bước. Với nhân viên và luồng hoàn tiền, quy tắc tách người theo chứng từ vẫn áp dụng.
- Quản trị viên xem toàn bộ nhân viên trên Tổng quan, kể cả người chưa có yêu cầu hoặc đã bị khóa. Từ Tài khoản có thể mở yêu cầu, đơn bán, chuyến giao hoặc đối soát theo người. Đối soát cho Quản trị viên hiển thị mọi trạng thái chuyến và chỉ ghi nhận tiền khi chuyến đã bàn giao đủ kết quả giao.
- Dashboard dùng ngày tạo yêu cầu theo giờ Việt Nam. Tỷ lệ chốt lấy số yêu cầu có trạng thái **Đã chốt đơn** chia tổng yêu cầu trong cùng kỳ và phạm vi quyền. Admin có thể xuất Excel theo bộ lọc đang dùng.
- API trên dịch vụ Admin dùng phiên đăng nhập và đường dẫn gốc `/api/v1`. Phiên hợp lệ gọi `GET /session` để lấy token, sau đó gửi token trong header `X-CSRF-Token` cho thao tác ghi. Các endpoint chính gồm `GET /requests`, `GET /requests/:id`, `POST /requests/:id/status`, `POST /requests/:id/notes`, `POST /requests/:id/assignment`, `GET /customers`, `GET /customers/:id`, `PATCH /customers/:id`, `GET /dashboard`, `GET /requests/export.xlsx` và `GET/POST /content`.

## Kiểm kho và danh mục sản phẩm

- Vào **Kho và giao nhận → Chuyển kho** để chọn kho gửi, kho nhận và nhiều SKU đang được quản lý tại kho gửi. Phiếu **Đang soạn** chưa tác động đến tồn. **Xác nhận gửi** trừ tồn khả dụng tại kho gửi và chuyển phiếu sang **Đã gửi**.
- Kho nhận ghi số đếm thực tế theo đơn vị cơ sở. Nhận đủ sẽ cộng tồn tại kho nhận. Khi nhận thiếu, kho nhận được cộng số đã nhận và phiếu xuất hiện trong danh sách **Lệch cần đối chiếu** trên Tổng quan. Kho gửi kiểm lại và xác nhận số hàng còn tại kho hoặc đã quay về để cộng lại đúng số đó. Phần nhận thừa được ghi trên phiếu để kiểm tra riêng.
- Admin xử lý được ở cả hai kho. Nhân viên kho thực hiện thao tác theo kho được phân quyền. Có thể mở phiếu gốc từ **Sổ biến động kho** để đối chiếu các lần xuất, nhập và hoàn.

- Vào **Kho và giao nhận → Kiểm kho** để chọn kho, ghi số thực đếm và xem chênh lệch theo SKU. Số thực đếm gồm hàng cách ly còn trong kho. Có thể lưu nháp và mở lại. **Cân bằng kho** tạo biến động tăng hoặc giảm, đồng thời kiểm tra tồn sổ có thay đổi và bảo vệ số lượng đang giữ, đang cách ly.
- **Điều chỉnh tồn** cho phép ghi nhiều SKU trên một phiếu với lý do chung và nghiệp vụ riêng theo dòng. Sổ biến động liên kết về phiếu gốc. Ô danh mục có thể dùng khi chọn hàng cho phiếu nhập, kiểm kho và đơn bán trực tiếp.
- **Hàng hóa → Sản phẩm** hiển thị tồn sổ và tồn khả dụng theo chi nhánh. Trạng thái bán của SKU điều khiển luồng lập đơn, còn trạng thái Website được quản lý trong nội dung sản phẩm.
- Chọn **Kho** trong **Hàng hóa → Sản phẩm** để xem riêng các SKU đã có số dư tại kho đó và mở phiếu kiểm đúng kho. Lần nhập đầu hoặc điều chỉnh tăng sẽ bổ sung SKU vào kho. Lập đơn bán trực tiếp và kiểm kho dùng danh sách SKU của kho đã chọn. Tồn khả dụng bằng tồn sổ trừ hàng đang giữ và hàng cách ly.

## Báo cáo tài chính

- Mở **Kế toán và báo cáo** để xem Doanh thu, Lợi nhuận gộp và Lãi/lỗ vận hành theo kỳ và chi nhánh. Doanh thu lấy số lượng thực giao theo ngày xác nhận giao và giá sau chiết khấu.
- Quản trị viên cập nhật **Giá vốn SKU** theo đơn vị cơ sở. Hệ thống chốt giá vốn ở thời điểm xác nhận giao. Kỳ có dòng giao thiếu giá vốn vẫn hiển thị doanh thu và báo phần cần bổ sung để xác định lợi nhuận.
- Quản trị viên và kế toán trong phạm vi được cấp quyền có thể ghi hoặc hủy chi phí tại **Lãi/lỗ vận hành**. Báo cáo lấy lợi nhuận gộp trừ chi phí vận hành đã ghi trong kỳ.

## SMTP, triển khai và sao lưu

### Kho ảnh S3 tương thích

- Tạo khóa một lần bằng `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Đặt cùng giá trị `MEDIA_STORAGE_KEY` cho Client và Admin. Lưu khóa riêng trong hệ thống quản lý bí mật để có thể khôi phục ảnh.
- Vào **Thư viện ảnh → Cấu hình kho ảnh**. Nhập endpoint HTTPS của S3 API, bucket, region và cặp khóa S3 có quyền ghi, đọc, xóa object trong bucket. Với Cloudflare R2, chọn region `auto`. Nút **Lưu và dùng S3** kiểm tra kết nối trước khi kích hoạt. Các biến `MEDIA_S3_*` chỉ điền sẵn thông số trong form.
- Trong Cloudflare Dashboard, mở **Storage & databases → R2 → Overview** để xem tên bucket và endpoint S3 API. Vào **API Tokens → Manage → Create Account API token**, chọn **Object Read & Write** và cấp quyền cho đúng bucket. Sao chép **Access Key ID** và **Secret Access Key** từ trang xác nhận. Admin có hướng dẫn này ngay phía trên biểu mẫu. [Tài liệu Cloudflare R2](https://developers.cloudflare.com/r2/get-started/s3/)
- Khi kích hoạt, lần tải ảnh tiếp theo lưu tệp đã mã hóa ở S3 và lưu thông tin ảnh trong MySQL. Website vẫn phục vụ ảnh qua `/media/:id`. Ảnh đã tải giữ nguyên nơi lưu. Khi sao lưu hoặc bàn giao, giữ bản SQL, các object và khóa `MEDIA_STORAGE_KEY` cùng khả năng truy cập các bucket đã sử dụng.

### SMTP, HTTPS và sao lưu MySQL

- Điền `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, thông tin đăng nhập nếu cần và `SMTP_FROM` trong `.env`. Nhập email nhận yêu cầu trong CMS. Email phân công dùng email tài khoản Sale. Khi gửi lỗi hoặc SMTP chưa cấu hình, yêu cầu vẫn được lưu và Admin có thể gửi lại từ chi tiết yêu cầu. Lần thử ghi trong nhật ký gửi. Ứng dụng kiểm tra quyền của người dùng khi mở liên kết CRM.
- Khi triển khai chính thức, đặt `NODE_ENV=production`, cấu hình HTTPS trên máy chủ hoặc reverse proxy, đặt `CLIENT_ORIGIN` và `ADMIN_ORIGIN` thành origin HTTPS đã duyệt và cấu hình `TRUST_PROXY_HOPS` theo số proxy thực tế. Dùng database và bí mật riêng cho từng môi trường. Cấu hình email, nội dung chính sách, thời hạn lưu dữ liệu, kiểm thử phân quyền và xác nhận phục hồi trước khi nhận dữ liệu thật.
- Các trường Maps, Search Console, Google Analytics hoặc Meta Pixel nằm trong cấu hình website. Các mã đo lường chỉ chạy trên trang công khai sau khi đồng ý cookie. Chỉ bật Pixel khi đã được duyệt.
- Thêm thư mục chứa `mysqldump` vào `PATH`. Dùng phiên bản tương thích với MySQL Server. Lệnh sao lưu đọc kết nối `DATABASE_URL`.

  ```powershell
  npm.cmd run db:backup
  ```

  Tệp mặc định có đuôi `.sql` trong thư mục `backups`. Để kiểm thử phục hồi, tạo database riêng `taphoacrmrestore` rồi nhập tệp SQL vào đó bằng MySQL Workbench hoặc lệnh `SOURCE` trong MySQL CLI. Sau đó chạy ứng dụng với `DATABASE_URL` của database thử để đối chiếu yêu cầu, lịch sử và ảnh. Lập lịch sao lưu và chọn nơi lưu riêng theo quy trình vận hành.

### Nghiệm thu trước khi mở cho khách

1. Chốt danh mục, đơn vị cơ sở, hệ số đóng gói, giá theo nhóm và ngày chốt với phụ trách kho và kế toán. Trong **Tồn kho → Nhập kho**, ghi **Tồn đầu kỳ** theo từng kho và SKU bằng đơn vị cơ sở. Giữ mã chứng từ chốt để tra lại trong sổ biến động.
2. Admin tạo hạn mức theo khách và chi nhánh. Kế toán vào **Báo cáo vận hành → Công nợ hiện tại theo khách → Xem đầu kỳ** để ghi ngày chốt, số phải thu và mã chứng từ. Dư đầu kỳ còn lại được tính vào hạn mức và số phải thu. Phiếu thu đầu kỳ lưu riêng với phiếu thu theo đơn bán.
3. Trên môi trường từng dịch vụ, thử SMTP bằng `npm run mail:check -- client <email-nhận-thử>` hoặc `npm run mail:check -- admin <email-nhận-thử>`. Dùng mã đối chiếu để xác nhận thư đã vào hộp nhận. Sau đó gửi một yêu cầu báo giá từ điện thoại và kiểm tra CRM lưu đủ mặt hàng, thông báo tới hộp thư nhận yêu cầu và liên kết mở đúng tên miền Admin.
4. Đặt lịch gọi `npm run db:backup -- <đường-dẫn-sql-có-ngày>` trên hạ tầng chính thức. Đưa tệp sang nơi lưu độc lập với máy chủ và giới hạn quyền đọc. Thử phục hồi vào database riêng rồi đối chiếu danh mục, tồn kho, công nợ, yêu cầu và ảnh trước khi mở cho khách.
5. Chạy thử một ca kho với Sale, thủ kho, điều phối, tài xế và kế toán. Ghi số tồn trước ca, lượng xuất, lượng giao, hàng hoàn bán được và hàng cách ly. Chốt riêng số tiền phải thu, tài xế khai và kế toán thực nhận. Đối chiếu các con số với chứng từ thực tế trước khi ký xác nhận.

## Kiểm thử

Tạo database MySQL 8.0 riêng, ví dụ `taphoacrmtest`, và đặt `TEST_DATABASE_URL` trỏ đến database này. Mỗi nhóm kiểm thử tạo rồi xóa database tạm với tên gồm tên database gốc, dấu gạch dưới và chuỗi ngẫu nhiên. Cấp cho tài khoản kiểm thử quyền kết nối vào database gốc và quyền tạo, áp dụng migration và xóa các database tạm có cùng tiền tố.

```powershell
npm.cmd test
```

Bộ kiểm thử kiểm tra migration rỗng, Admin đầu tiên, xác thực, quyền theo truy vấn và API, CMS và sitemap, chống gửi trùng, log email và gửi lại, chuyển trạng thái, ghi chú, dashboard theo kỳ và dữ liệu trong file Excel.
