# Luồng 1b: Chốt lịch, báo giờ mới và báo hẹn lại giờ

File: `n8n-workflows/luong-1b-chot-lich-thu-cong.json` (26 node, không tính ghi chú; id `luong1bRealestat`).
Kích hoạt: `POST /webhook/viewing-admin-action`, có header `X-Webhook-Secret` (credential Header Auth). **Chỉ backend gọi**, không ai gọi tay.

Khung chung của các tài liệu luồng: [README.md](README.md).

## 1. Làm gì trong thực tế

Sau khi [luồng 1](luong-1-dat-lich.md) báo sale, người thật quyết định. Backend chốt lịch hoặc lưu giờ mới **trước**, rồi gọi luồng 1b. Luồng 1b chỉ là phần **gửi email cho khách** sau quyết định đó, không đổi trạng thái khách, theo ba việc:

| Việc của nhân viên | Sự kiện | Khách nhận gì |
|---|---|---|
| Duyệt lịch | `approved` | Thư "Xác nhận lịch xem nhà" có giờ xem và link quản lý lịch |
| Đổi giờ trên web admin | `rescheduled` | Thư "Lịch xem nhà đã được đổi giờ" |
| Bấm "Đổi giờ" trong thông báo | `reschedule_requested` | Thư "Cần hẹn lại giờ xem nhà": nhân viên sẽ liên hệ để hẹn giờ khác |

Tên "thủ công" vì khác luồng 1 (tự động hoàn toàn), luồng này chạy theo hành động của người.

Quy tắc nghiệp vụ: [nghiep-vu/01-visits.md](../nghiep-vu/01-visits.md) mục 2.1 (duyệt) và 2.2 (đổi giờ).

## 2. Ai tham gia

| Bên | Vai trò |
|---|---|
| Nhân viên | Bấm Duyệt hoặc Đổi giờ (qua link thông báo hoặc web admin) |
| Backend | Kiểm tra quyền và trạng thái, chốt lịch (`CONFIRMED`, `APPROVED`), rồi gọi luồng 1b |
| Khách | Nhận email |
| SMTP | Gửi email |

## 3. Từng bước

```
Backend đã chốt lịch / lưu giờ mới, gọi webhook (approved | rescheduled | reschedule_requested)
      |
[1 Tiếp nhận] Webhook -> Cấu hình -> Chuẩn hoá -> Lấy dữ liệu lịch -> Có khách?
      |  không -> Không tìm thấy khách (dừng, báo lỗi)
      v
[2 Kiểm tra lịch] Chuẩn bị -> Chuẩn bị gửi L1b (backend trả SEND, SKIP, REVIEW, FINALIZE_ONLY hoặc TELL_STAFF)
      |                                  |                          |
      | SEND                             | FINALIZE_ONLY            | TELL_STAFF (không gửi thư được)
      v                                  v                          |
[3] Email chốt lịch / báo giờ mới    Hoàn tất L1b                   |
    / báo hẹn lại giờ                                               |
      |  gửi được -> Ghi log sự kiện -> Hoàn tất L1b                |
      |  lỗi                                                        v
      +------------> Ghi lỗi gửi L1b -> Báo sale gọi khách -> Kiểm tra đã báo sale
```

`SKIP` và `REVIEW` đi tới `Bỏ qua (lịch đã huỷ hoặc đã xử lý)`: không gửi gì.

**1. Tiếp nhận hành động duyệt.**
`Chuẩn hoá` kiểm tra `leadId` là số nguyên dương, `event` thuộc ba giá trị trên và `viewingId` hợp lệ. Sai thì luồng dừng báo lỗi. `Lấy dữ liệu lịch` đọc trực tiếp từ database: khách, buổi xem, căn nhà, và mã buổi xem mới nhất của khách. Không có khách thì `Không tìm thấy khách`.

**2. Kiểm tra lịch.**
`Chuẩn bị` dựng nội dung email (tên, căn nhà, địa chỉ, giờ xem theo múi giờ Việt Nam, link quản lý lịch `/lich/<mã>`). `Chuẩn bị gửi L1b` (`l1b-prepare`) hỏi backend có được gửi không, kèm giờ hẹn mà thư đang ghi:

- Thư chốt lịch và thư báo giờ mới chỉ gửi khi lead đã "Đã chốt lịch"; thư hẹn lại giờ chỉ gửi khi lead còn "Mới". Buổi xem phải còn mở và là buổi mới nhất của khách. Không đạt: `SKIP`.
- Giờ hẹn vừa đổi lần nữa nên thư đang ghi giờ cũ: `SKIP`, lần đổi sau có lần chạy riêng.
- Đã gửi rồi: `SKIP`. SMTP đã nhận thư nhưng chưa ghi xong: `FINALIZE_ONLY`. Lần gửi trước chưa rõ kết quả: `REVIEW`, chờ đối soát, không gửi trùng.
- Khách không có email, đã tới giờ hẹn, hoặc căn vừa bán hay bị ẩn: `TELL_STAFF`.

Khoá chống gửi trùng là `L1B_<SỰ KIỆN>:<buổi xem>:<giờ hẹn>`; riêng đổi giờ thêm mã của sự kiện `VIEWING_RESCHEDULED`, nên đổi 10:00 sang 14:00 rồi về 10:00 khách vẫn nhận đủ hai thư, còn chạy lại thì không gửi thêm.

**3. Gửi thư, hoặc báo sale gọi khách.**

- Gửi được: ghi sự kiện `VIEWING_CONFIRMATION_SENT` (thư chốt lịch, thư báo giờ mới) hoặc `RESCHEDULE_REQUESTED` (thư hẹn lại), rồi `Hoàn tất L1b` lưu biên nhận.
- Thư lỗi hoặc `TELL_STAFF`: `Ghi lỗi gửi L1b` (`l1b-fail`) ghi kết quả và sự kiện `VIEWING_CONFIRMATION_FAILED`, trả sẵn nội dung; `Báo sale gọi khách` gửi qua sub-workflow [thong-bao-nhan-vien](thong-bao-nhan-vien.md) cho người phụ trách (chưa có thì quản lý). Lịch vẫn được chốt.
- Backend phân loại lỗi SMTP: không kết nối được, sai tài khoản, sai tên miền, mã 4xx/5xx là **chắc chắn chưa gửi** (`FAILED_BEFORE_SEND`). Còn lại, như mất kết nối giữa chừng, là **không rõ** (`REVIEW`), hiện ở trang `/admin/can-doi-soat` của quản lý.

**Sự kiện `VIEWING_CONFIRMATION_SENT` (FE-50).** Chỉ có khi thư đã gửi thành công. Ghi chú dạng `viewing=<mã buổi xem>;time=<giờ hẹn ISO 8601 UTC>`, ví dụ `viewing=42;time=2026-11-20T03:00:00.000Z`. Luồng 2 (FE-54) dựa vào sự kiện này để không nhắc lịch thừa; thư lỗi thì không có sự kiện, nên khách vẫn nhận thư nhắc. Thư "đã nhận yêu cầu" của [luồng 1](luong-1-dat-lich.md) không ghi sự kiện này vì chưa khẳng định lịch.

## 4. Nối với hệ thống

| Hướng | Gọi gì | Khi nào |
|---|---|---|
| Backend → 1b | `POST /webhook/viewing-admin-action` với `event: approved` | Sau khi đã chốt lịch: duyệt từ web admin, bấm xác nhận link Duyệt, hoặc nhân viên đặt lịch hộ khách |
| Backend → 1b | `event: rescheduled` | Nhân viên đổi giờ trên web admin khi lead đã "Đã chốt lịch" (`viewings.service`) |
| Backend → 1b | `event: reschedule_requested` | Bấm xác nhận link "Đổi giờ" trong thông báo (`viewings.service`, kèm `viewingId`); bấm lại trong 10 phút thì backend không gọi lần hai |
| 1b → database | Đọc trực tiếp `leads`, `viewings`, `properties` | `Lấy dữ liệu lịch` |
| 1b → backend | `POST /api/viewings/:id/l1b-prepare`, `l1b-finalize`, `l1b-fail` | Xin gửi, hoàn tất, ghi lỗi |
| 1b → `thong-bao-nhan-vien` | Execute Workflow | Báo sale gọi khách khi không gửi được thư |
| 1b → backend | `POST /api/leads/:id/events` | Ghi `VIEWING_CONFIRMATION_SENT` (sau thư chốt lịch và thư báo giờ mới) hoặc `RESCHEDULE_REQUESTED` |

Body gồm `event`, `leadId`, `by` (tên người làm) và `viewingId`. Chi tiết hợp đồng: [api-contract.md](../api-contract.md). Backend gọi webhook qua `N8nService.callWebhook`; link duyệt ở thông báo xem [FE-35](../fe-35-thong-bao-phu-trach.md).

## 5. Khi lỗi thì sao

| Lỗi | Điều xảy ra |
|---|---|
| `leadId`, `event` hoặc `viewingId` sai | `Chuẩn hoá` ném lỗi, luồng dừng ở trạng thái lỗi, Error workflow chạy |
| Không có khách hoặc buổi xem | `Không tìm thấy khách` (dừng báo lỗi), Error workflow chạy |
| Lịch đã huỷ, đã duyệt hoặc không phải buổi xem mới nhất | Bỏ qua im lặng, luồng kết thúc thành công và không gửi thư |
| Gửi thư lỗi, hoặc khách không có email | Lịch vẫn chốt. Ghi `VIEWING_CONFIRMATION_FAILED` và báo sale gọi khách. Báo được thì lần chạy là **thành công** |
| Thư lỗi và không báo được sale lẫn quản lý | `Kiểm tra đã báo sale` ném lỗi, [Error workflow](error-workflow.md) báo quản lý |
| Backend không trả lời khi xin gửi hoặc ghi lỗi | Thử lại 3 lần, vẫn lỗi thì lần chạy thất bại, Error workflow chạy |
| Ghi `VIEWING_CONFIRMATION_SENT` lỗi (sau 3 lần) | Không dừng: `Hoàn tất L1b` ghi bù sự kiện |
| Backend không gọi được n8n | Luồng không chạy. Backend vẫn chốt lịch, ghi `VIEWING_CONFIRMATION_FAILED` và trang web nhắc ngay người vừa bấm gọi khách |

## 6. Triển khai lên server

| Mục | Giá trị |
|---|---|
| Workflow id | `luong1bRealestat` |
| Credential | Header Auth `iYLrhsH8b8dDkZ0n`, SMTP `hfJ9bBGUGsjH8qDP`, Postgres `postgres_account_id` (chỉ đọc ở node `Lấy dữ liệu lịch`) |
| Biến `.env` | `PUBLIC_WEB_URL` (link quản lý lịch trong thư), `WEBHOOK_SECRET` |
| Error workflow | Chọn `errorWfRealestat` trong Settings |

**Phát hành cùng backend:** bản luồng này chỉ gửi thư khi lead **đã** `CONFIRMED`, còn bản cũ chỉ gửi khi lead còn `NEW`. Deploy backend trước, import luồng 1b ngay sau đó. Backend mới với luồng cũ: lịch vẫn chốt nhưng khách không nhận thư chốt lịch. Luồng mới với backend cũ: bấm Duyệt không có tác dụng.

Hiện trạng:

- **Bản chốt lịch trước, gửi thư sau (25/12):** đã kiểm bằng `node scripts/check-confirmation-note.cjs` (đi hết đồ thị với kết quả giả: gửi được thì đúng một thư; thư lỗi hoặc không có email thì ghi lại và báo sale) và test backend trên PostgreSQL thật. **Chưa chạy trong n8n thật.** Các mục dưới đây là kết quả của những bản trước.
- **Server:** [trien-khai.md mục 4](../trien-khai.md) ghi luồng 1b đã bật (5/11), là bản trước FE-35. Bản mô tả ở đây (có `viewingId` và `reschedule_requested`) **chưa lên server**.
- **Phát hành:** cùng `v0.4.0`. Import **trước luồng 1**, vì luồng 1 phát link gọi sang các sự kiện mới. Thứ tự: `thong-bao-nhan-vien.json`, `luong-1b-chot-lich-thu-cong.json`, `luong-1-dat-lich.json`. Xem [trien-khai.md mục 9d](../trien-khai.md#9d-thông-báo-theo-sale-và-duyệt-lịch-qua-link-fe-35).
- **Đã kiểm:** `node scripts/check-confirmation-note.cjs` (FE-50: sự kiện nằm sau thư, ghi chú đúng định dạng, luồng 1 không ghi) và `node scripts/check-approval-links-workflow.cjs` (cấu trúc luồng 1 và 1b) và import vào n8n cô lập thành công.
- **Đã chạy thử trên n8n cô lập (20/11, bản n8n `latest`, backend và PostgreSQL cục bộ, SMTP giả):** import cả ba file không lỗi; webhook `viewing-admin-action` chạy đủ bốn tình huống. (a) Duyệt: một thư "Xác nhận lịch xem nhà", đúng một sự kiện `VIEWING_CONFIRMATION_SENT` có ghi chú `viewing=1;time=2026-11-24T03:00:00.000Z`, nằm trước `STATUS_CHANGED` sang `CONFIRMED` và `APPROVED`. (b) Đổi giờ sang 07:00 UTC: thêm một thư và một sự kiện giờ mới, sự kiện cũ còn nguyên. (c) SMTP tắt: không có thư, không có sự kiện, lead vẫn `NEW`, lần chạy lỗi như cũ. (d) Backend từ chối ghi sự kiện (400): thư vẫn đi, lead vẫn thành `CONFIRMED`.
- **Đã chạy lại trên n8n local 3.6.5 (24/12, Mailpit):** bản của PR #102 gửi nhầm thư "đã được đổi giờ" khi duyệt lịch, vì hai node rẽ nhánh đọc `$json.event` từ kết quả của `Chuẩn bị gửi L1b`. Đã sửa để đọc từ `Chuẩn bị`. Duyệt trên web, duyệt qua link, bấm lại link, đổi giờ và xin đổi giờ: mỗi lần đúng một thư, đúng tiêu đề, có biên nhận và không có sự kiện trùng.
- **Chưa kiểm trên server:** gửi thư chốt lịch thật tới hộp thư khách sau khi duyệt bằng link.

## 7. Cách chạy thử

1. Import và bật luồng 1b trên n8n local cùng sub-workflow `thong-bao-nhan-vien` và luồng 1.
2. Đặt một lịch xem bằng email của bạn (xem [luồng 1](luong-1-dat-lich.md) mục 7), đợi thông báo tới.
3. **Duyệt:** mở link Duyệt, bấm xác nhận. Mong đợi: lead chuyển "Đã chốt lịch", bạn nhận thư "Xác nhận lịch xem nhà", lịch sử có `APPROVED`, n8n Executions của luồng 1b là success.
4. **Hẹn lại giờ:** với một lịch mới, bấm "Đổi giờ" trong thông báo. Mong đợi: thư "Cần hẹn lại giờ xem nhà", lịch sử có `RESCHEDULE_REQUESTED`, lead vẫn "Mới". Bấm lại trong 10 phút thì không gửi thư thứ hai.
5. **Đổi giờ:** trên web admin, đổi giờ của lead "Đã chốt lịch". Mong đợi: thư "Lịch xem nhà đã được đổi giờ".
6. **Thư lỗi:** tắt SMTP rồi duyệt. Mong đợi: lead vẫn "Đã chốt lịch", lịch sử có "Chưa gửi được thư xác nhận lịch", sale nhận thông báo gọi khách. Làm lại với khách không có email.
7. **Bỏ qua:** duyệt lại link đã dùng. Mong đợi: backend từ chối ngay, luồng 1b không chạy (hoặc chạy và bỏ qua nếu gọi thẳng webhook).
8. **Sự kiện thư (FE-50):** sau bước 3 và bước 5, xem lịch sử khách. Mong đợi đúng một sự kiện `VIEWING_CONFIRMATION_SENT` mỗi lần thư đi, ghi chú `viewing=<mã>;time=<giờ UTC>` khớp giờ hẹn hiện tại; bước 5 thêm sự kiện mới và giữ sự kiện cũ. Tắt SMTP rồi duyệt: không có sự kiện này.
