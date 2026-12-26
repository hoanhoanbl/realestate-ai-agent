# Luồng 2 · Chăm sóc theo lịch xem

[Workflow n8n](../../n8n-workflows/luong-2-follow-up.json) · `luong2Realestat0` · chạy mỗi giờ hoặc chạy tay, không có webhook riêng.

**Mốc FE-46.** Bản làm việc đã bổ sung thư mời hẹn lại. Cần thử với PostgreSQL, n8n và SMTP thử trước khi bật trên server. Nhắc khách im lặng do [L9](luong-9-follow-up-bac.md) phụ trách.

## 1. Làm gì trong thực tế

L2 quét các việc đến hạn của khách, sale và quản lý. Lịch mới cần được duyệt, lịch đã chốt có thể cần nhắc, buổi đã đến cần hỏi cảm nhận và buổi vắng chưa hẹn lại cần lời mời đặt lại. Quy tắc đầy đủ ở [tiếp nhận](../nghiep-vu/00-tiep-nhan.md), [xem nhà, mục 3 và 4](../nghiep-vu/01-visits.md) và [theo dõi khách](../nghiep-vu/03-lead-follow-up.md).

## 2. Ai tham gia

| Loại việc | Mốc xử lý | Người nhận |
|---|---|---|
| `REMINDER` | Trong 24 giờ tới, đã chốt hơn 15 phút, có email, chưa nhắc, không có yêu cầu đổi giờ mở và căn chưa bán. FE-54 bỏ nhắc nếu thư xác nhận đúng buổi và giờ đã gửi khi còn dưới 24 giờ. Thư xác nhận gửi lỗi thì vẫn nhắc. Vừa chốt dưới 15 phút thì đợi lượt sau, để khách không nhận hai thư liền nhau | Khách |
| `FEEDBACK` | Buổi **đã đến gần nhất** quá 2 giờ từ giờ hẹn, có email, chưa hỏi, chưa có phản hồi. Buổi đặt sau rồi huỷ không chặn | Khách |
| `REBOOK_INVITE` | Điểm danh vắng, không đổi giờ ngay, còn trong 2 giờ từ lúc điểm danh | Khách |
| `STAFF_NUDGE` | Quá hạn phản hồi đầu tiên của phiên giao | Quản lý |
| `ATTENDANCE_CHECK` | Hơn 2 giờ sau giờ hẹn đã chốt mà chưa điểm danh | Sale phụ trách |
| `ATTENDANCE_ESCALATE` | Quá 24 giờ sau khi nhắc điểm danh mà chưa xử lý | Quản lý |
| `EXPIRE_LEAD` | Yêu cầu NEW đã qua giờ hẹn mà chưa duyệt | Đóng yêu cầu quá hạn và báo quản lý |

## 3. Từng bước

1. `Cấu hình` tách hai nhánh. Một nhánh gọi [L5b](luong-5-theo-doi-sau-phan-hoi.md) ngay cả khi không có việc L2. Nhánh còn lại chạy [SQL chỉ đọc](../../backend/sql/preview-follow-up.sql), chọn mọi thư mời còn đủ điều kiện và tối đa 50 tác vụ khác. `NO_TASKS` là lượt quét trống hợp lệ.
2. `Loop Over Items` xử lý từng dòng. `Giữ tác vụ` gọi backend dưới khóa lead. Nếu đã hoàn tất hoặc không thể nhận, đi `Gom bỏ qua`. Nếu `resume=true` thì chỉ hoàn tất dữ liệu.
3. Khi cần gửi, đọc thông tin căn. `Mời hẹn lại?` đưa FE-46 tới `Thư mời hẹn lại`, dùng mẫu cố định và đường dẫn `PUBLIC_WEB_URL/nha/{propertyId}`. Hai loại REMINDER và FEEDBACK qua Gemini với nội dung dự phòng. Các việc nội bộ đi [Thông báo nhân viên](thong-bao-nhan-vien.md) và luôn kèm `assigneeId`: nhắc điểm danh gửi sale phụ trách, việc báo quản lý dùng `0` (email quản lý). Tin có dữ liệu khách không vào nhóm Telegram chung.
4. `Bắt đầu gửi` kiểm lại điều kiện ngay trước tác động bên ngoài. FE-46 lấy địa chỉ email mới nhất từ phản hồi thành công của bước này. Nếu có `skipped=true` thì kết thúc qua nhánh bỏ qua, không ghi lỗi SMTP.
5. Gửi thành công mới gọi `action-done` rồi `complete`. Ghi sự kiện lịch sử theo loại việc. Node `Tổng hợp` đếm riêng `rebook`. Số tác vụ hoàn tất có thể gồm lượt chỉ bù dữ liệu.

### FE-46 và trường hợp vắng mặt

Khi sale chọn `NO_SHOW + CLOSE`, backend ghi `viewings.no_show_at` cùng trạng thái buổi xem, trạng thái lead và lịch sử trong một giao dịch. `NO_SHOW + RESCHEDULE` đổi giờ ngay và không tạo lời mời. Dữ liệu cũ thiếu mốc vắng không được gửi bù. Nếu có buổi khác đã đến, lead trở về VIEWED, còn lại về CONSULTING.

Lượt quét ưu tiên những lời mời còn hạn, cũ trước. Các buổi cần ghi lý do bỏ qua cũng đi qua `claim`, được xếp sau việc gửi. Dòng do SQL trả về chưa phải quyền gửi. Trước khi gửi phải còn đúng buổi vắng, không có lịch NEW khác, căn AVAILABLE, lead ngoài LOST/DEPOSIT/SIGNED, có email và chưa gửi cho buổi này. Đây là thư dịch vụ gắn với lịch cụ thể, không dùng quyền nhận thư L9.

Ví dụ, khách hẹn lúc 09:00, sale ghi vắng 12:15. Lượt 13:00 có thể gửi. Đúng 14:15 vẫn còn hạn. Sau đó chỉ ghi bỏ qua, không gửi trễ. Nếu workflow dừng hoặc SMTP xử lý chậm, thư ở cuối hàng đợi vẫn có thể hết hạn trước bước gửi. Theo dõi lý do quá hạn và xử lý thủ công nếu cần.

## 4. Nối với hệ thống

[Hợp đồng API](../api-contract.md) dùng tiền tố `/api/followups`, xác thực n8n bằng `X-Webhook-Secret`. Các thao tác `claim`, `:id/start`, `:id/action-done`, `:id/complete`, `:id/fail` đều dùng POST. L2 đọc `GET /api/properties/:id` và chỉ tạo link cảm nhận qua `POST /api/feedback/link/:leadId` cho FEEDBACK.

Khóa `REBOOK_INVITE:{leadId}:{viewingId}:{giờ-hẹn-ISO-UTC}` tách các buổi của cùng một khách. Chỉ sau khi hoàn tất mới có `REBOOK_INVITE_SENT`. Loại trừ nghiệp vụ ghi `REBOOK_INVITE_SKIPPED` cùng lý do và trạng thái CANCELLED để lượt sau không lặp nhật ký.

## 5. Khi lỗi thì sao

| Trạng thái | Cách xử lý |
|---|---|
| `CLAIMED` | Giữ việc 30 phút. Chưa bắt đầu gửi thì lượt khác có thể nhận sau khi hết hạn giữ |
| `ACTION_STARTED` | Đã cho phép tác động bên ngoài. Mất phản hồi thì đối soát, không tự gửi lại |
| `ACTION_DONE` | Đã có xác nhận thành công. Chỉ hoàn tất nhật ký kể cả khi khách đã đổi trạng thái |
| `COMPLETED` hoặc `CANCELLED` | Kết thúc việc. Không cấp lại cùng khóa |
| `FAILED` | Lỗi trước gửi thường chờ 6 giờ. FE-46 được xét lại ở lượt tiếp theo nếu còn trong hạn 2 giờ |
| `REVIEW` | Đối chiếu lịch sử nhà cung cấp trước khi quyết định. Mất phản hồi không chứng minh thư chưa gửi |

Nếu đã đóng EXPIRED nhưng thông báo quản lý lỗi, lượt phục hồi tiếp tục phần báo cho đúng lịch, không ghi lặp LEAD_EXPIRED. Lỗi không xử lý được chuyển sang [Error workflow](error-workflow.md).

### Xử lý REVIEW

Quản lý dùng `GET /api/followups/review` và `POST /api/followups/review/:id/resolve` với JWT, ghi căn cứ vào `note`. Người vận hành dùng `POST /api/followups/:id/resolve` với khóa webhook và token tác vụ khi cần. Chọn `delivered` khi đã có bằng chứng gửi, hoặc `not-delivered` khi chắc chắn chưa gửi. Lượt thử mới vẫn phải qua mọi điều kiện. Không xóa checkpoint để ép gửi lại.

## 6. Triển khai lên server

1. Tạm dừng bản L2 cũ, sao lưu DB và JSON n8n. Kiểm tra nền ở [mục 9i](../trien-khai.md). Chạy [fe-46-rebook-invite.sql](../../backend/sql/fe-46-rebook-invite.sql) trên DB đích trước backend và workflow mới. Script chỉ thêm cột nullable, không backfill. Nếu quay lại phiên bản cũ, giữ bản sao mốc vắng và kiểm tra TypeORM synchronize trước khi hạ backend.
2. Deploy backend và web. Kiểm tra `PUBLIC_WEB_URL`, `WEBHOOK_SECRET`, `BACKEND_URL` và địa chỉ nhận thư quản lý trong `Cấu hình`. Dùng URL khách có thể mở được.
3. Publish Error, Thông báo nhân viên và L5b trước. Import L2, chọn lại credential Postgres, Gemini, SMTP. Kiểm tra `errorWfRealestat` và đích gọi workflow con. Chỉ để một bản L2 hoạt động.
4. Thử bằng DB cô lập, SMTP giả và người dùng nội bộ. Chỉ bật lịch thật sau khi đã xem danh sách chờ và xác nhận đúng người nhận. Không dùng danh sách khách thật để chạy thử.

## 7. Cách chạy thử

Từ thư mục gốc, build trước khi đồng bộ selector nếu có thay đổi [followup-sql.ts](../../backend/src/followups/followup-sql.ts).

```powershell
npm.cmd --prefix backend run build
if ($LASTEXITCODE -ne 0) { throw 'Backend chưa build được' }
node scripts/sync-followup-sql.cjs
node scripts/check-followup-workflow.cjs
npm.cmd --prefix backend run test:followups
npm.cmd --prefix backend test -- --runTestsByPath src/viewings/no-show.spec.ts
```

SQL fixture dùng bảng tạm, cuối bài ROLLBACK. `--sql` chỉ sinh SQL. Ví dụ dưới đây sử dụng container PostgreSQL thử của [L5b, mục 7](luong-5-theo-doi-sau-phan-hoi.md). Chỉ chạy bộ integration test trên `localhost:55433/fe33_test` có thể tạo lại vì test có TRUNCATE.

```powershell
if (-not $env:FE33_TEST_DATABASE_URL) { throw 'Cần cấu hình DB thử cô lập theo hướng dẫn L5b trước khi chạy' }
node scripts/check-followup-workflow.cjs --sql | docker exec -i realestate-l5-test-db psql -U postgres -d fe33_test -v ON_ERROR_STOP=1
if ($LASTEXITCODE -ne 0) { throw 'Kiểm tra SQL không thành công' }
npm.cmd --prefix backend test -- --runTestsByPath src/followups/harden-l2-l9.integration.spec.ts
```

| Thử trên môi trường cô lập | Kết quả cần kiểm |
|---|---|
| Điểm danh vắng không hẹn lại rồi chạy hai lần | Một thư, một link đúng căn, một sự kiện SENT |
| Đổi giờ ngay, lịch cũ thiếu mốc, khách có lịch khác | Không gửi thư mời |
| Thiếu email, hết hạn, căn đã bán, lead đang cọc | Không gửi. Kiểm một lý do bỏ qua cho mỗi buổi vắng có mốc |
| Chuyển trạng thái sau claim nhưng trước start | Chặn thư, không gọi SMTP |
| Lỗi SMTP không rõ kết quả | REVIEW, lần quét sau không gửi lại |
| 101 buổi hợp lệ trong DB thử | Cả 101 thư được chọn trong lượt đầu. Sau khi ghi hoàn tất, lượt kế tiếp trả về NO_TASKS |
| Thư chốt gửi đúng 24 giờ hoặc muộn hơn 1 ms | Đúng 24 giờ vẫn xét nhắc, muộn hơn 1 ms thì bỏ nhắc |
| Lượt quét L2 trống, L5b có việc | L5b vẫn nhận lời gọi |
