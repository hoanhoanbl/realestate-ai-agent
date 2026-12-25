# Hợp đồng API giữa Backend, n8n và Web

File này là "luật chung" của cả nhóm (n8n, backend, web).

Đổi gì trong file này thì phải: (1) tạo nhánh `docs/...` riêng, (2) mở Pull Request, (3) người kia bấm Approve rồi mới merge, (4) ghi một dòng vào mục "Lịch sử thay đổi" ở cuối file. Không sửa thẳng trên `main`.

Tài liệu từng luồng n8n: [docs/luong/](luong/README.md). Quy tắc nghiệp vụ: [docs/nghiep-vu/](nghiep-vu/).

## Quy ước chung

- Backend NestJS chạy ở cổng **8081**, tiền tố `/api` (ví dụ `http://localhost:8081/api/leads`). Swagger: `/api/docs`.
- n8n chạy ở cổng `5678`. Web (Next.js) chạy ở cổng `3000`.
- JSON dùng **camelCase** (`createdAt`, `propertyId`, `automationStatus`). Tên cột trong database là snake_case, chỉ là chi tiết nội bộ của backend.
- `X-Webhook-Secret`: hai bên dùng chung một giá trị `WEBHOOK_SECRET`. Đặt trong `.env` của backend và trong credential Header Auth của n8n. Không đưa lên GitHub.
- Đặt `WEBHOOK_SECRET` là chuỗi ngẫu nhiên dài khi đưa lên host (giá trị dev chỉ để test).
- Cột "Quyền" trong các bảng bên dưới: **JWT** là header `Authorization: Bearer <accessToken>` từ `POST /api/auth/login`; **Quản lý** là JWT và vai trò `MANAGER` (sale nhận `403`); **Secret** là header `X-Webhook-Secret`; **Công khai** là không cần đăng nhập.

**Cập nhật gần đây (đã vào `dev`):**

- **FE-39:** `GET /api/users/me/routing` có JWT trả cấu hình nhận khách của chính người đăng nhập (`id, name, email, role, telegramChatId, acceptingLeads`), không trả hash. Sale vẫn không được xem `/users` hay sửa routing của người khác. Xem [FE-39](fe-39-admin-phu-trach.md).
- **FE-38:** `POST /feedback/link/:leadId` nhận body tùy chọn `{viewingId}` cho buổi ATTENDED; mỗi buổi có link riêng, link hex cũ thuộc buổi đầu. `/stats` thêm `bySource`, `byAssignee`, `overdueResponses`. `/followups/claim` dùng `type: STAFF_NUDGE, viewingId: 0, viewingTime: assignedAt` cho cảnh báo phản hồi theo phiên; lịch xem vẫn dùng ID và giờ thật. Triển khai, quyền readonly và checkpoint cũ: [FE-38](fe-38-han-phan-hoi.md).
- **FE-33:** [Hợp đồng API tiếp nhận và phân công sale](fe-33-nen-tiep-nhan.md#hợp-đồng-api) bổ sung `POST /leads`, `POST /leads/intake`, lookup theo số điện thoại, chuyển người phụ trách, ghi chú và cấu hình nhận khách. Lead có trạng thái `CONSULTING`; email và ngân sách có thể `null` với khách chưa đặt lịch. Các API đặt lịch cũ giữ đầu vào bắt buộc; phần chuyển tiếp chống trùng số được ghi tại tài liệu FE-33.

## Tổng quan luồng

```
Khách đăng ký xem nhà (web khu khách)
  -> Backend lưu lead + viewing (lead.status = NEW, automationStatus = PENDING)
  -> Backend POST webhook sang n8n (luồng 1)
  -> n8n: AI chấm điểm, gửi email "đã nhận yêu cầu" cho khách,
          báo sale phụ trách (email, Telegram; kèm link Duyệt / Đổi giờ)
  -> n8n gọi ngược Backend để cập nhật điểm (automationStatus = COMPLETED); luồng 1 kết thúc, không chờ duyệt
  -> Nhân viên bấm Duyệt (link /duyet/<mã> hoặc web admin) -> Backend gọi luồng 1b
     -> n8n gửi email chốt lịch, PUT status = CONFIRMED
  -> Nếu n8n hỏng giữa chừng (trước khi cập nhật điểm): n8n báo Backend automationStatus = FAILED
Luồng 2 chạy mỗi giờ, nhắc lịch, hỏi cảm nhận, mời hẹn lại và theo dõi việc của nhân viên.
Luồng 9 chăm khách theo bậc, có quy tắc riêng cho việc duyệt và gửi thư.
```

### Luồng 2 · Mời khách vắng hẹn lại (FE-46)

Các lệnh dưới đây dùng `POST /api/followups` kèm đường dẫn con và `X-Webhook-Secret`. L2 chỉ xét lịch `NO_SHOW` có `viewings.no_show_at`. Xem [quy tắc và khôi phục](luong/luong-2-follow-up.md).

1. `/claim` nhận `type=REBOOK_INVITE`, `leadId`, `viewingId`, `viewingTime` và `owner`. Khi `claimed=false`, đọc `reason` rồi bỏ qua. Khi nhận việc, giữ `taskId` và `token`. Nếu `resume=true` chỉ gọi `complete`.
2. `/:id/start` nhận `token` và có thể kèm `executionId`. Chỉ gửi khi `allowed=true`, dùng `email` vừa trả về. Nếu `skipped=true` thì backend đã hủy tác vụ và ghi `REBOOK_INVITE_SKIPPED`. Không gọi `fail` cho trường hợp này.
3. SMTP xác nhận thành công thì gọi `/:id/action-done` rồi `/:id/complete` với token để ghi `REBOOK_INVITE_SENT`. Nếu không xác định SMTP đã nhận thư hay chưa, báo `/:id/fail` để đối soát, không tự gửi lại.

## 1. Backend → n8n (webhook)

- Method: `POST`
- Local test: `http://localhost:5678/webhook-test/viewing-requested` (chỉ nhận 1 request mỗi lần bấm Listen)
- Production (workflow đã Publish): `http://localhost:5678/webhook/viewing-requested`
- Trong Docker Compose, backend gọi: `http://n8n:5678/webhook/viewing-requested`
- Header: `X-Webhook-Secret: <WEBHOOK_SECRET>`; n8n kiểm tra header này, **sai thì trả 403**.
- n8n trả `200` ngay (Respond Immediately), sau đó mới xử lý AI.
- Từ FE-35 payload thêm `assignedUserId` (sale phụ trách, `null` nếu chưa có); luồng 1 dùng để báo đúng sale.

Body:

```json
{
  "event": "viewing_requested",
  "eventId": "b7f3c1a2-0f4e-4a55-9d1e-1c2f3a4b5c6d",
  "leadId": 12,
  "viewingId": 7,
  "name": "Nguyen Van A",
  "email": "a@example.com",
  "phone": "0900000000",
  "budget": 3000000000,
  "needs": "Can ho 2 phong ngu gan Da Nang",
  "propertyId": 5,
  "viewingTime": "2026-10-12T09:00:00+07:00",
  "source": "facebook",
  "manageToken": "…",
  "assignedUserId": 3
}
```

- `eventId`: UUID duy nhất mỗi sự kiện (để truy vết; chống xử lý trùng là tùy chọn).
- `viewingId`: buổi xem vừa tạo; luồng 1 dùng để xin link Duyệt / Đổi giờ và để nút cũ không chốt nhầm buổi xem mới.
- `budget`: đơn vị VND, số nguyên (kiểu **số**).
- `needs`: chuỗi rỗng nếu khách không nhập.
- `viewingTime`: ISO 8601, giờ Việt Nam. Backend tự thêm `+07:00` nếu web gửi không kèm múi giờ, nên n8n luôn nhận được chuỗi có múi giờ.
- `source`: nguồn khách (`facebook`, `zalo`, `google`, `direct`...).
- `manageToken`: mã link quản lý lịch của khách (`/lich/<mã>`).

Các webhook khác backend gọi sang n8n (cùng header `X-Webhook-Secret`):

| Webhook | Luồng | Khi nào |
|---|---|---|
| `viewing-admin-action` | [1b](luong/luong-1b-chot-lich-thu-cong.md) | Duyệt, đổi giờ hoặc yêu cầu hẹn lại: `{event: approved \| rescheduled \| reschedule_requested, leadId, viewingId?, by}` |
| `contract-requested` | [3](luong/luong-3-hop-dong.md) | Nhân viên lập hợp đồng: `{contractId}` |
| `feedback-submitted` | [5](luong/luong-5-cam-nhan.md) | Khách gửi cảm nhận (qua outbox bền vững): `{eventId, feedbackId, leadId}` |
| `report-requested` | [4](luong/luong-4-bao-cao.md) | Quản lý bấm "Tạo báo cáo ngay" |


## 2. n8n → Backend (callback)

Chung cho mọi callback:

- Header: `X-Webhook-Secret: <WEBHOOK_SECRET>`; **sai hoặc thiếu thì Backend trả 401**.
- Dev (backend chạy trên máy thật, n8n trong Docker): `http://host.docker.internal:8081/api/...`
- Trong Docker Compose, n8n gọi: `http://backend:8081/api/...` (compose đã đặt sẵn biến `BACKEND_URL=http://backend:8081` cho n8n; workflow nên đọc địa chỉ từ biến này để không phải sửa file khi đổi môi trường).

### 2.1. Kết quả AI (thành công)

`PUT /api/leads/{leadId}/ai-result`

```json
{
  "score": 85,
  "level": "HOT",
  "reason": "Ngan sach ro rang, co lich xem nha cu the",
  "aiReply": "Noi dung email xac nhan da soan",
  "emailSent": true,
  "staffNotified": true
}
```

- `level`: `HOT` | `WARM` | `COLD` (HOT khi score >= 70, WARM 40-69, COLD < 40)
- `score`: số nguyên 0-100
- `staffNotified`: `true` nếu ít nhất một kênh (email hoặc Telegram) báo được cho nhân viên; `false` nếu không kênh nào gửi được. Luồng 1 báo sale phụ trách ở **mọi** mức, nên thường là `true`.
- `approvalUrl` (tùy chọn, **bỏ từ FE-35**): luồng 1 không còn chờ duyệt nên không gửi nữa; backend vẫn nhận trường này cho các lần chạy cũ đang chờ lúc deploy.
- Backend lưu các trường trên và đặt `automationStatus = COMPLETED`. Riêng `emailSent: false` (thư cho khách không gửi được) thì lưu điểm nhưng đặt `FAILED`, giữ `automationError` đã báo trước đó.

### 2.2. Báo lỗi (n8n hỏng giữa chừng)

`PUT /api/leads/{leadId}/automation-status`

```json
{
  "status": "FAILED",
  "error": "Gemini 503 sau 3 lan thu lai"
}
```

- `status`: n8n chỉ gửi `FAILED`.
- `error`: mô tả ngắn (tùy chọn). Backend lưu vào cột `automationError` của lead.
- Backend đặt `automationStatus = FAILED`.

### 2.3. Đổi trạng thái bán hàng của lead (tuần 2)

`PUT /api/leads/{leadId}/status`

```json
{
  "status": "CONFIRMED",
  "note": "Nhan vien duyet lich qua email"
}
```

- `status`: `CONSULTING` | `NEW` | `CONFIRMED` | `VIEWED` | `DEPOSIT` | `SIGNED` | `LOST`. Giá trị khác: `400`.
- `note`: tùy chọn.
- FE-44 (đã triển khai local, chưa merge): khi đóng `LOST`, nhận `lostReason?` và chỉ chấp nhận `MANUAL_LOST_REASONS`; bỏ trống là `OTHER`. `STALE`, `NO_SHOW`, `EXPIRED`, `CUSTOMER_CANCELLED`, mã cũ `NOT_INTERESTED` và giá trị lạ trả `400` trước khi đổi lead/lịch. Các đường xử lý hệ thống tự ghi lý do của chúng trong transaction riêng.
- Backend lưu `leads.status` và **tự ghi** một dòng `lead_events` với `type = STATUS_CHANGED`, `note = "<cũ> -> <mới>: <note>"`.
- Nếu trạng thái mới **trùng** trạng thái cũ: không đổi gì, không ghi `STATUS_CHANGED`, vẫn trả `200`.
- Lead đang `DEPOSIT` không chuyển thẳng sang `LOST` được: trả `400` (BF-06). Quản lý phải từ chối hợp đồng trước, lead tự về `VIEWED`. Áp dụng cả cho `PUT /api/leads/{leadId}/admin-status` của web admin.

### 2.4. Ghi sự kiện của lead (tuần 2)

`POST /api/leads/{leadId}/events`

```json
{
  "type": "REMINDER_SENT",
  "note": "Nhac lich xem 12/10 09:00"
}
```

- `type`: một trong các giá trị ở bảng `lead_events` (mục 4). Giá trị khác: `400`.
- Trả `201` và dòng vừa tạo `{ "id", "leadId", "type", "note", "createdAt" }`. Lead không tồn tại: `404`.

## 3. API backend

Bảng tóm tắt các API chính; chi tiết từng nhóm ở các mục 3.1 đến 3.9 và trong Swagger (`/api/docs`).

| Method | Đường dẫn | Mô tả |
|---|---|---|
| POST | `/api/viewings` | Khách đăng ký xem nhà; tạo lead + viewing, gọi webhook n8n (nhận kèm `source`). Trả đúng `{viewing: {id, viewingTime}, lead: {id}}`, không trả thông tin khách |
| GET | `/api` | Công khai. Kiểm tra backend đang chạy |
| GET | `/api/leads` | Danh sách khách (lọc theo `?level=HOT`), mới nhất trước; sale chỉ nhận khách của mình (mục 3.11) |
| GET | `/api/leads/{id}` | Chi tiết một khách (trả thêm viewing, property, source) |
| PUT | `/api/leads/{id}/ai-result` | n8n cập nhật kết quả AI (mục 2.1) |
| PUT | `/api/leads/{id}/automation-status` | n8n báo lỗi (mục 2.2) |
| GET | `/api/properties` | Danh sách bất động sản (bản gọn: không có `images`, `panoramas`, thay bằng `imageCount`, `panoramaCount`) |
| GET | `/api/stats` | Đếm lead theo mức, trả `{ "total": 0, "hot": 0, "warm": 0, "cold": 0 }` (thêm trường ở mục 3.8) |
| GET | `/api/viewings` | Danh sách lịch xem nhà |
| GET | `/api/viewings/slots?propertyId={id}` | Công khai. Các khung giờ khách đặt được của một căn, đánh dấu khung đã kín (mục 3.1) |
| GET | `/api/properties/{id}` | Một bất động sản (tuần 2). Không có: `404`. Căn `HIDDEN`: `404` với người ngoài; nhân viên đăng nhập (JWT) hoặc n8n (`X-Webhook-Secret`) vẫn đọc được. Căn `SOLD` vẫn trả để web ghi "Đã bán" |
| PUT | `/api/leads/{id}/status` | n8n đổi trạng thái bán hàng (mục 2.3, cần `X-Webhook-Secret`) |
| POST | `/api/leads/{id}/events` | n8n ghi sự kiện (mục 2.4, cần `X-Webhook-Secret`) |
| GET | `/api/leads/{id}/events` | Dòng thời gian của lead, cũ nhất trước |

### 3.1. Khung giờ đặt lịch xem nhà (FE-34)

`GET /api/viewings/slots?propertyId=5` (không cần đăng nhập, không trả dữ liệu khách):

```json
{
  "earliest": "2026-11-11T03:00:00.000Z",
  "latest": "2026-11-24T12:16:17.655Z",
  "days": [
    {
      "date": "2026-11-11",
      "slots": [
        { "time": "10:00", "start": "2026-11-11T03:00:00.000Z", "available": true },
        { "time": "11:00", "start": "2026-11-11T04:00:00.000Z", "available": false }
      ]
    }
  ]
}
```

- `date`, `time`: ngày và giờ Việt Nam (UTC+7). `start`: giờ bắt đầu dạng ISO UTC, gửi lại nguyên giá trị này vào `viewingTime` khi đặt lịch.
- `available: false`: đã có khách hẹn căn này trong vòng dưới 60 phút.
- Căn không nhận đặt lịch (đã giữ cọc, đã bán, ẩn): `400`. Không có căn: `404`. `propertyId` không phải số: `400`.

Quy tắc giờ cho `POST /api/viewings` (khách, bot) và `PUT /api/viewings/{id}` (nhân viên). Sai thì trả `400`, không lưu gì:

| Quy tắc | Áp dụng | Thông báo |
|---|---|---|
| Trong khoảng 08:00-19:00 giờ Việt Nam | Mọi người | `Giờ xem nhà phải trong khoảng 08:00–19:00` |
| Tròn giờ (phút và giây bằng 0) | Khách, bot | `Giờ xem nhà phải tròn giờ (ví dụ 09:00, 10:00)` |
| Đặt trước ít nhất 3 giờ làm việc (08:00-21:00), làm tròn lên giờ chẵn | Khách, bot | `Cần đặt trước ít nhất 3 giờ làm việc. Khung sớm nhất còn đặt được: 10:00 11/11/2026` |
| Không quá 14 ngày tới | Khách, bot | `Chỉ nhận đặt lịch trong vòng 14 ngày tới` |
| Ở tương lai | Nhân viên | `viewingTime phải ở trong tương lai` |

Hai lịch cùng một căn vẫn phải cách nhau ít nhất 60 phút, sai thì trả `409` như trước.

Chặn đặt trùng và lạm dụng cho `POST /api/viewings` (khách, bot):

| Tình huống | Mã | Thông báo (rút gọn) |
|---|---|---|
| Ô ẩn `website` (honeypot) có chữ. Form web luôn gửi rỗng; không lưu gì | `400` | `Yêu cầu không hợp lệ` |
| Căn không còn `AVAILABLE` (đã giữ cọc, đã bán, ẩn), kể cả khi vừa đổi trạng thái lúc đặt | `400` | `Căn nhà này hiện không nhận đặt lịch xem` |
| Căn đã có lịch cách dưới 60 phút (kiểm tra có khoá theo căn nên hai yêu cầu cùng lúc không cùng lọt) | `409` | `Khung giờ này đã có khách hẹn xem căn này (lúc …)` |
| Số điện thoại đang có buổi xem mở, đang làm hoặc đã ký hợp đồng cọc | `409` | `Số điện thoại này đang có lịch hoặc hồ sơ đang xử lý; nhân viên sẽ liên hệ với anh/chị.` Cùng một câu, không nêu giờ hay loại hồ sơ |
| Quá giới hạn theo IP | `429` | Mặc định 5 lần mỗi 10 phút (`BOOKING_RATE_LIMIT`, `BOOKING_RATE_TTL_MS`) |

- Request có header `X-Webhook-Secret` đúng (luồng 6) được miễn giới hạn `429`, vì mọi khách Telegram đi chung IP của n8n.
- IP khách là `req.ip` sau khi backend tin `TRUST_PROXY_HOPS` proxy (mặc định 1). Đặt sai số này thì mọi khách bị tính chung một IP, hoặc IP bị giả được.
- `PUT /api/viewings/{id}` (đổi giờ) cũng kiểm tra `409` khung 60 phút, bỏ qua chính buổi xem đó.
- Chống trùng lịch theo sale (FE-53): sale phụ trách lead không được có buổi xem ở **căn khác** cách giờ mới dưới 90 phút (`SALE_GAP_MINUTES`; buổi huỷ và khách không đến không tính, buổi đã đến vẫn tính). Đặt lịch (`POST /api/viewings`) không bao giờ bị từ chối vì việc này: chia sale bỏ qua sale đang bận. Các thao tác sau trả `409` `Sale <tên> đã có lịch xem căn <căn> lúc <giờ>. Hãy đổi giờ hoặc nhờ quản lý chuyển sale.` và không đổi gì: `PUT /api/viewings/{id}`, ghi "không đến" kèm hẹn lại (`PUT /api/viewings/{id}/attendance`), `POST /api/viewings/staff-links/{token}/confirm` với link duyệt, `POST /api/leads/{id}/approve`, và `POST /api/feedback-work/{id}/result` với `NEXT_VIEWING`. `PUT /api/leads/{id}/assignee` trả `409` `Sale <tên> đã có lịch xem căn <căn> lúc <giờ>; chọn sale khác hoặc đổi giờ trước.` khi sale mới bận với một buổi xem đang mở của lead, hoặc khi lead có buổi đã điểm danh "Có đến" mà giờ hẹn mới qua chưa tới 90 phút (`Sale <tên> đang dẫn buổi xem căn <căn> lúc <giờ>. Chuyển người phụ trách sau <giờ>.`).

### 3.2. Link Duyệt / Đổi giờ cho nhân viên (FE-35)

| Method | Đường dẫn | Quyền | Kết quả |
|---|---|---|---|
| POST | `/api/viewings/{id}/staff-links` | Secret | `{approveUrl, rescheduleUrl}` trỏ tới `/duyet/<mã>` trên web; 404 nếu buổi xem không có |
| GET | `/api/viewings/staff-links/{token}` | Công khai (token có chữ ký) | Tóm tắt `{action, leadName, propertyName, propertyAddress, viewingTime, leadStatus, viewingStatus, canAct, refusal}`; không trả SĐT/email, không đổi gì. Token sai: 404 |
| POST | `/api/viewings/staff-links/{token}/confirm` | Công khai (token có chữ ký) | `{ok, action, already?, mail?}`; `mail`: `SENDING` / `NO_EMAIL` / `FAILED` (mục 3.9). 400 kèm lý do khi khách đã hủy, đã duyệt, có buổi xem mới hơn, quá giờ hẹn, khách đã chuyển người phụ trách; riêng duyệt còn 400 khi căn `SOLD`/`HIDDEN` hoặc AI chưa chấm trong 10 phút đầu. Duyệt chốt lịch cả khi n8n lỗi; chỉ đổi giờ trả 502 nếu n8n lỗi |
| GET | `/api/users/{id}/notify-target` | Secret | `{id, name, email, role, telegramChatId}` cho sub-workflow thông báo; không trả hash |

Token là `base64url({v: viewingId, a: approve|reschedule, u: assigneeId}).HMAC-SHA256(WEBHOOK_SECRET)`; `u` là người phụ trách lúc cấp (0 là chưa có), khác người phụ trách hiện tại thì bị từ chối, token cũ không có `u` vẫn dùng được; hạn dùng tính theo giờ hẹn hiện tại của buổi xem lúc bấm, không nằm trong token. Xác nhận gọi webhook `viewing-admin-action` với `event` = `approved` | `reschedule_requested` và `viewingId` (luồng 1b). Xem [FE-35](fe-35-thong-bao-phu-trach.md).

### 3.3. Lịch sử chat Telegram của lead (FE-36)

| Method | Đường dẫn | Nội dung |
|---|---|---|
| GET | `/api/leads/{id}/chat-logs` | Cần đăng nhập (JWT). Trả `[{id, createdAt, route, question, reply, escalated}]`, cũ nhất trước, tối đa 200 log mới nhất; không có `chatId` và `executionId`. Lead không tồn tại: 404 |
| POST | `/api/leads/intake` | Thêm `chatId?` (chuỗi, tối đa 40 ký tự). Sau khi lead lưu xong, mọi log cũ của chat đó chưa thuộc lead nào được gắn vào lead. Chỉ đọc khi có `X-Webhook-Secret`; `POST /api/leads` (JWT) bỏ qua `chatId` |
| POST | `/api/viewings` | Thêm `chatId?` (chuỗi, tối đa 40 ký tự). Chỉ gắn chat khi request có `X-Webhook-Secret` (bot Telegram); form web công khai gửi `chatId` thì bị bỏ qua |

Log đã thuộc lead khác giữ nguyên. Lỗi khi gắn chỉ ghi log ở backend, không làm thất bại lead hay lịch xem.

### 3.4. Đăng nhập

| Method | Đường dẫn | Quyền | Nội dung |
|---|---|---|---|
| POST | `/api/auth/login` | Công khai | `{email, password}`; trả `200` với `{accessToken, user}` |
| GET | `/api/auth/me` | JWT | Thông tin người đang đăng nhập |

- Đăng nhập sai email hay sai mật khẩu đều trả `401` "Email hoặc mật khẩu không đúng". Tài khoản bị khoá mà nhập đúng mật khẩu trả `401` "Tài khoản đã bị khoá, liên hệ quản lý".
- Mỗi IP + email thử tối đa `LOGIN_RATE_LIMIT` lần (mặc định 10) trong `LOGIN_RATE_TTL_MS` (mặc định 10 phút), tính cả lần đúng; quá thì `429`.
- Token sống 8 giờ, mang `ver = users.token_version`. Mỗi lần gọi API, backend đọc lại tài khoản: bị khoá, bị xoá hoặc `ver` cũ thì `401`; vai trò và tên lấy theo DB. Token cấp trước v0.5.0 không có `ver`, tính là 0.

### 3.5. Khách, người phụ trách và nhân viên

Quy tắc nghiệp vụ: [nghiep-vu/00-tiep-nhan.md](nghiep-vu/00-tiep-nhan.md). Chi tiết FE-33: [fe-33-nen-tiep-nhan.md](fe-33-nen-tiep-nhan.md).

| Method | Đường dẫn | Quyền | Nội dung |
|---|---|---|---|
| POST | `/api/leads` | JWT | Nhân viên thêm khách ngoài hệ thống (FE-33, FE-37) |
| POST | `/api/leads/intake` | Secret | Bot và n8n tạo khách; tra trùng theo số điện thoại; nhận thêm `chatId?` (mục 3.3). Trả `{lead: {id, name, phone, needs, assignedUserId}, created, reopened}`; `name`, `phone`, `needs` là điều vừa gửi lên, không phải dữ liệu đã lưu |
| GET | `/api/leads/lookup?phone=` | JWT | Tra khách theo số điện thoại; trả `{lead}` (`null` nếu chưa có). `lead` có `canOpen`; khách của người khác thì `name`, `status` là `null` |
| PATCH | `/api/leads/{id}` | JWT, người phụ trách hoặc quản lý | `{name?, email?, budget?, needs?, phone?}`: chỉ sửa ô được gửi; `email`, `budget`, `needs` nhận `null` để xoá. Trả lead. `phone` chỉ quản lý (`403`), trùng khách khác `409`. Có hợp đồng `PENDING_APPROVAL`/`SENT`/`SIGNED` thì đổi tên, email, số trả `409`. Đổi email thì rút quyền nhận thư chăm sóc. Ghi `LEAD_UPDATED` |
| POST | `/api/leads/{id}/reopen` | JWT, người phụ trách hoặc quản lý | `{note?, assignedUserId?}`: `LOST` → `CONSULTING`, xoá `lost_reason`, hạn phản hồi mới, ghi `LEAD_REOPENED`. `assignedUserId` chỉ quản lý (`403`). Không còn `LOST`: `409`. Trả lead (`201`) |
| PUT | `/api/leads/{id}/assignee` | Quản lý | `{assignedUserId, note?}`: chuyển khách sang sale khác; người mới nhận thông báo (luồng `backend-gui-thong-bao`) |
| POST | `/api/leads/{id}/notes` | JWT | `{note}`: ghi chú kết quả liên hệ vào dòng thời gian |
| POST | `/api/leads/{id}/contacted` | JWT, người phụ trách hoặc quản lý | FE-44: body rỗng, trả lead có `contactedAt` (lần đầu, lịch sử) và `sessionContactedAt` (mốc của phiên phụ trách hiện tại). Mỗi phiên một `CONTACTED`; lặp lại trong phiên không thêm. `GET /api/leads/{id}` cũng trả `sessionContactedAt`, `null` khi vừa chuyển sale hoặc mở lại |
| POST | `/api/leads/{id}/contact-attempts` | JWT, người phụ trách hoặc quản lý | FE-44 local: `{result: NO_ANSWER \| BUSY \| CALL_BACK \| WRONG_NUMBER}`; trả lead (kèm `sessionContactedAt`), ghi `CONTACT_ATTEMPTED`, không đặt `contactedAt` |
| POST | `/api/leads/{id}/approve` | JWT | Duyệt lịch từ web admin: chốt lịch (`CONFIRMED`) rồi mới nhờ luồng 1b gửi thư. Trả `{ok, mail}`. 400 khi không có buổi xem đang mở, đã tới giờ hẹn, căn `SOLD`/`HIDDEN`, hoặc AI chưa chấm trong 10 phút đầu |
| POST | `/api/leads/{id}/viewings` | JWT | `{propertyId, viewingTime}`: nhân viên đặt lịch hộ khách, chốt luôn. Trả `{viewing, mail}`. 403 không phụ trách; 409 khách đang có lịch mở, đang có hợp đồng cọc, đã đóng, căn không `AVAILABLE`, trùng căn 60 phút hoặc trùng sale 90 phút; 400 giờ không hợp lệ |
| PUT | `/api/leads/{id}/admin-status` | JWT | Đổi trạng thái từ web admin; cùng quy tắc mục 2.3 |
| GET | `/api/users` | Quản lý | Danh sách tài khoản |
| POST | `/api/users` | Quản lý | `{email, name, password, role: MANAGER \| SALE}` tạo tài khoản; mật khẩu theo quy tắc bên dưới |
| PUT | `/api/users/{id}/active` | Quản lý | `{active}` khoá hoặc mở khoá; trả `{id, active, acceptingLeads, openLeads}` (`openLeads`: khách còn mở, chưa `SIGNED`/`LOST`). Không tự khoá mình, không khoá quản lý cuối cùng (`400`) |
| PUT | `/api/users/{id}/password` | Quản lý | `{password}` đặt lại mật khẩu cho người khác; trả `{id}`; token cũ của người đó hết hiệu lực |
| PUT | `/api/users/me/password` | JWT | `{currentPassword, newPassword}`; trả `{accessToken, user}` mới, token cũ hết hiệu lực; sai mật khẩu hiện tại trả `400` |
| GET | `/api/users/assignees` | JWT | `[{id, name, role, acceptingLeads, active}]` mọi tài khoản, để hiện tên; bộ chọn người phụ trách chỉ đưa người `active` |
| GET | `/api/users/me/routing` | JWT | Cấu hình nhận khách của chính mình (FE-39) |
| PUT | `/api/users/{id}/routing` | JWT | `{acceptingLeads?, telegramChatId?}`; chỉ sửa được của mình, quản lý sửa được của người khác (FE-39) |

Mật khẩu mới (tạo, đặt lại, đổi, tài khoản mẫu): từ 10 ký tự, tối đa 72 byte, khác mật khẩu hiện tại, không phải giá trị mẫu đã lộ; sai trả `400`. Tài khoản đã có không bị ép đổi. `GET /api/users/{id}/notify-target` của tài khoản bị khoá trả `email` và `telegramChatId` là `null` để luồng thông báo chuyển cho quản lý.

**Ghi nhận liên hệ FE-44 (local, chưa merge):** hai route mới trả `201`; thiếu JWT `401`, sale khác người phụ trách `403`, lead không tồn tại `404`, kết quả không hợp lệ hoặc lead `LOST`/`SIGNED` trả `400`. Actor và thời điểm lấy ở server, không nhận từ body. Cả hai ghi `firstResponseAt` khi đang trống. Khoá dòng lead và lưu mốc/event trong cùng transaction. Điểm danh `ATTENDED` tự ghi mốc liên hệ nếu chưa có, cùng transaction đổi trạng thái buổi xem; `NO_SHOW` không đánh dấu đã liên hệ. `admin-status` dùng trường `reason`, cũng chỉ chấp nhận sáu lý do thủ công như `lostReason` của `PUT status`; lịch đang mở được huỷ trong cùng transaction khi đóng lead, và giữ chặn `DEPOSIT -> LOST`.

### 3.6. Hợp đồng đặt cọc (luồng 3)

Quy tắc nghiệp vụ và điều kiện lập hợp đồng: [nghiep-vu/02-document-signing.md](nghiep-vu/02-document-signing.md) mục 2 đến 6. Cách luồng n8n chạy: [luong-3-hop-dong.md](luong/luong-3-hop-dong.md).

| Method | Đường dẫn | Quyền | Nội dung |
|---|---|---|---|
| POST | `/api/contracts` | JWT | `{leadId, depositAmount, propertyId?, agreedPrice?}`: lập hợp đồng. `agreedPrice` (FE-48) là giá đã thoả thuận, số nguyên từ 1; `null` hoặc bỏ trống là theo giá niêm yết (sai thì `400`). Tiền cọc không được lớn hơn giá thoả thuận khi có, không thì không lớn hơn giá niêm yết (`400`). Có giá thoả thuận thì ghi thêm sự kiện `CONTRACT_PRICE_AGREED`. Có `propertyId` thì khách phải có buổi xem đã đến của đúng căn đó (không thì `400`); bỏ trống thì lấy căn của buổi xem đã đến gần nhất. Giá và tiền cọc tối đa 1.000 tỷ. Sau khi lập, gọi webhook `contract-requested`. Sai điều kiện: `400` hoặc `409` kèm lý do. Căn đã có hợp đồng còn hiệu lực (`DRAFTING`, `PENDING_APPROVAL`, `SENT`, `SIGNED`), hoặc khách đã có hợp đồng còn hiệu lực: `409` (cả khi hai người bấm cùng lúc). Căn không còn `AVAILABLE`: `400`. Tạo xong, căn chuyển sang `RESERVED` |
| GET | `/api/contracts` | JWT | Danh sách hợp đồng; sale chỉ nhận hợp đồng của khách mình phụ trách |
| GET | `/api/contracts/{id}` | JWT | Chi tiết hợp đồng (không trả `resumeUrl` và đường dẫn file lưu trữ). Có `agreedPrice` (`null` nếu theo giá niêm yết) và `archive`: `null` khi chưa lưu, không thì `{sha256, storedAt, verified, problem}` với `problem` là `null`, `MISSING` (file mất) hoặc `MODIFIED` (mã băm tính lại khác mã đã lưu); mỗi lần gọi backend đọc file và tính lại SHA-256. Có thêm `holdUntil`, `approvalDueAt`, và khi đã huỷ sau ký: `cancelledAt`, `cancelledBy`, `cancelReason`, `settlement`, `refundAmount` |
| GET | `/api/contracts/{id}/signed-file` | JWT | Tải bản đã ký (PDF), `Content-Type: application/pdf`, header `X-Archive-Verified: true/false` (kết quả kiểm mã băm lúc tải; file lệch vẫn tải được với `false`). Hợp đồng chưa lưu: `404`; file đã mất: `404` "Bản lưu đã bị thay đổi hoặc mất" |
| POST | `/api/contracts/{id}/redraft` | JWT | Hợp đồng kẹt ở `DRAFTING` (n8n lỗi): gọi lại webhook `contract-requested`. Chưa đủ 60 giây từ lúc tạo hoặc lần soạn lại trước: `409`. Không gọi được n8n: `502`. Trạng thái khác `DRAFTING`: `400` |
| POST | `/api/contracts/{id}/cancel` | JWT | Huỷ hợp đồng còn ở `DRAFTING`: chuyển `REJECTED`, khách về `VIEWED`, căn về `AVAILABLE`. Đã có bản nháp: `400` hoặc `409` (khi n8n lưu bản nháp đúng lúc đó) |
| POST | `/api/contracts/{id}/archive-retry` | Quản lý | Nút "Lưu lại bản đã ký" (FE-49): lưu lần đầu hoặc phục hồi bản lưu mất/lệch. Cùng kết quả như `/archive`, `restoredBecause` là `MISSING` hoặc `MODIFIED` khi đây là phục hồi. File lệch được giữ lại làm `HD-<mã>.pdf.hong-<giờ UTC>`, sự kiện `CONTRACT_ARCHIVED` nêu tên quản lý, lý do và hai mã băm. Sale: `403`. Chưa ký: `409` |
| POST | `/api/contracts/{id}/approve` | Quản lý | Duyệt (đánh thức luồng 3; lần chạy đã chết hoặc khách không có email thì backend tự phát link và gửi thư). Trả `{ok, emailSent, signUrl}`; `emailSent=false` thì quản lý tự gửi `signUrl` cho khách. Không còn chờ duyệt: `400` hoặc `409` |
| POST | `/api/contracts/{id}/reject` | Quản lý | `{reason}` bắt buộc. `PENDING_APPROVAL`: từ chối. `SENT`: rút lại, link ký ngừng hoạt động, trả thêm `emailSent` (đã báo khách chưa). Khách vừa ký: `409` |
| POST | `/api/contracts/{id}/cancel-signed` | Quản lý | Huỷ hợp đồng đã ký: `{settlement, refundAmount?, reason}`, `settlement` là `NOT_RECEIVED`, `FORFEITED`, `REFUNDED` (cần `refundAmount` từ 1 đến tiền cọc) hoặc `COMPENSATED` (backend tự tính gấp đôi tiền cọc). `NOT_RECEIVED` chỉ khi chưa nhận cọc, ba giá trị kia chỉ khi đã nhận: sai thì `400`. Không phải `SIGNED`: `409`. Trả chi tiết hợp đồng. Hợp đồng `CANCELLED`, khách `VIEWED`, căn `AVAILABLE` |
| POST | `/api/contracts/{id}/deposit-received` | Quản lý | Xác nhận đã nhận tiền cọc; chỉ khi hợp đồng đã ký, và chỉ một lần |
| PUT | `/api/contracts/{id}/draft` | Secret | Luồng 3 lưu bản nháp: `{title, content, aiReview, resumeUrl}`, trả thêm `approvalDueAt`. Gửi lại cùng `resumeUrl` thì không đổi gì; đã có bản nháp của lần chạy khác: `400` |
| POST | `/api/contracts/{id}/issue-token` | Secret | Luồng 3 phát link ký sau khi duyệt: `{token, signUrl, expiresAt, remindAt, customerEmail, reused}` |
| POST | `/api/contracts/{id}/archive` | Secret | Luồng 3 lưu bản đã ký (FE-49): dựng PDF từ dữ liệu hợp đồng và lưu. Trả `{ok, written, restoredBecause, fileName, sha256, storedAt}`. Bản lưu còn nguyên vẹn thì `written=false`, không ghi gì. Hợp đồng chưa ký: `409`. Bản lưu đã có nhưng file mất hoặc lệch: `409` "Bản lưu đã bị thay đổi hoặc mất, cần quản lý phục hồi", không đổi file, mã băm hay sự kiện. Không có hợp đồng: `404` |
| PUT | `/api/contracts/{id}/rejected` | Secret | Luồng 3 đánh dấu từ chối: `{reason}`, trả thêm `assigneeId` |
| PUT | `/api/contracts/{id}/expired` | Secret | Luồng 3 đánh dấu hết hạn: `{reason?}`, trả thêm `assigneeId`. Chưa quá 48 giờ duyệt hoặc link ký còn hạn: `409` |
| GET | `/api/sign/{token}` | Công khai | Khách xem hợp đồng để ký. Có `propertyPrice` (niêm yết) và `agreedPrice` (`null` nếu không có giá thoả thuận). Hợp đồng đã huỷ sau ký vẫn trả bản đã ký, kèm `cancelledAt` |
| POST | `/api/sign/{token}` | Công khai | `{signerName, signature, agree}`: khách ký; `signature` phải là ảnh PNG dạng data URL có nội dung, tối đa 90.000 ký tự; backend lưu thêm giờ ký và IP |

### 3.7. Cảm nhận sau buổi xem (luồng 5)

Cách luồng n8n chạy: [luong-5-cam-nhan.md](luong/luong-5-cam-nhan.md).

| Method | Đường dẫn | Quyền | Nội dung |
|---|---|---|---|
| GET | `/api/feedback/{token}` | Công khai | Tên khách, căn nhà, giờ xem; không lộ email, SĐT |
| POST | `/api/feedback/{token}` | Công khai | `{rating, interest, comment?}`; chỉ gửi được một lần, lần hai trả `409` |
| POST | `/api/feedback/link/{leadId}` | Secret | Luồng 2 xin link cảm nhận; body tùy chọn `{viewingId}` (FE-38) |
| PUT | `/api/feedback/{id}/ai-result` | Secret | Luồng 5 lưu `{sentiment, summary, nextAction}` |
| GET | `/api/feedback/lead/{leadId}` | JWT | Cảm nhận gần nhất của khách (thẻ trên trang chi tiết) |

### 3.8. Báo cáo và thống kê (luồng 4)

Cách luồng n8n chạy: [luong-4-bao-cao.md](luong/luong-4-bao-cao.md).

| Method | Đường dẫn | Quyền | Nội dung |
|---|---|---|---|
| POST | `/api/reports` | Secret | Luồng 4 lưu báo cáo: `{periodStart, periodEnd, metrics, analysis, alerts}` |
| POST | `/api/reports/breakdowns` | Secret | L4 mới (local 12/11): `{periodStart, periodEnd}` ISO8601, khoảng đầu gồm/cuối loại, tối đa 93 ngày và không tương lai. Trả `{version:1, periodStart, periodEnd, asOf, responseScope, sales[], properties[], dataQuality}`; thành công 201, thiếu/sai secret 401, kỳ sai 400. [Hợp đồng n8n và cách tính](luong/luong-4-sale-va-can-nha.md). Lưu nguyên kết quả tại `metrics.breakdowns`; báo cáo cũ không có trường này vẫn hợp lệ |
| GET | `/api/reports` | Quản lý | Danh sách báo cáo |
| GET | `/api/reports/{id}` | Quản lý | Một báo cáo. Không có: `404` |
| POST | `/api/reports/run` | Quản lý | Tạo báo cáo ngay (gọi webhook `report-requested`) |
| GET | `/api/stats` | JWT | `{total, hot, warm, cold, bySource, byAssignee, overdueResponses}` |
| GET | `/api/stats/tasks` | JWT | `{pendingAttendance, wantsDeposit, notInterested, reservedBackups, customerRequests, customerCancelled, depositUnconfirmed, holdExpired}`: việc cần làm trên trang tổng quan, sale chỉ thấy khách mình phụ trách. `reservedBackups`: còn lịch xem mở trên căn `RESERVED`/`SOLD`/`HIDDEN`, kèm `propertyStatus`. `customerCancelled`: khách tự huỷ lịch trong 2 ngày qua, chưa đặt lại và sale chưa liên hệ (`cancelledAt`). `depositUnconfirmed`: đã ký quá 48 giờ chưa xác nhận cọc. `holdExpired`: quá `hold_until` mà căn còn `RESERVED`, chỉ quản lý (sale nhận mảng rỗng). Hai nhóm hợp đồng kèm `contractId, signedAt, holdUntil` |
| GET | `/api/stats/funnel` | JWT | `{total, byStatus, signedLeads, noShow, conversionRate, pendingApproval, failedAutomation, viewingsToday}`: phễu bán hàng. `signedLeads` là khách từng ký, kể cả hợp đồng sau đó bị huỷ; `conversionRate` tính theo số này |
| GET | `/api/stats/team?period=now\|week\|month` | Quản lý | Trang Đội sale: `{period, from, to, acceptingSales, totalSales, owners[], totals}`. Mỗi phần tử `owners`: `{id, name, role, acceptingLeads, open:{CONSULTING, NEW, CONFIRMED, VIEWED, DEPOSIT, total}, overdue, idle, assigned, attended, signed, lost}`. `now` (mặc định) điền `open`, `overdue` (quá hạn phản hồi), `idle` (khách mở không có liên hệ hay hoạt động chăm sóc quá 7 ngày, nhắc tự động không tính); `week`/`month` điền `assigned`, `attended`, `signed` (theo ngày ký), `lost` theo người đang phụ trách, mốc 00:00 thứ Hai hoặc ngày 1 giờ Việt Nam. Mọi sale đều có dòng; quản lý và `id: null` (chưa phân công) chỉ hiện khi có số. `period` khác ba giá trị trên trả `400`, sale trả `403` |

### 3.9. Lịch xem và nhà (web admin, khách tự quản lý)

`mail` trong các endpoint đổi lịch: `SENDING` là luồng 1b đã nhận việc gửi thư, `NO_EMAIL` là khách không có email, `FAILED` là không gọi được n8n. Hai giá trị sau: lịch vẫn được lưu, nhân viên phải gọi điện báo khách.

| Method | Đường dẫn | Quyền | Nội dung |
|---|---|---|---|
| GET | `/api/viewings/schedule` | JWT | Lịch xem kèm khách và căn: `[{id, viewingTime, viewingStatus, canOpen, assignedUserId, assignedUserName, leadId, leadName, leadPhone, leadLevel, leadStatus, propertyId, propertyName, propertyAddress, propertyStatus}]`, theo giờ xem tăng dần |
| PUT | `/api/viewings/{id}` | JWT | `{viewingTime}`: nhân viên đổi giờ (quy tắc mục 3.1). Trả buổi xem kèm `mail` (`null` khi lịch chưa duyệt) |
| PUT | `/api/viewings/{id}/attendance` | JWT | `{outcome: ATTENDED \| NO_SHOW, next?, viewingTime?, note?}`. Với `NO_SHOW`: `next` là `RESCHEDULE` (kèm `viewingTime`) hoặc `CLOSE`. `ATTENDED` ghi được từ 30 phút trước giờ hẹn, `NO_SHOW` chỉ từ giờ hẹn; `NO_SHOW` chỉ ghi nhận được khi khách đã chốt lịch (`CONFIRMED`). Hẹn lại trả thêm `mail`. Buổi xem đã ghi nhận rồi: `400` |
| GET | `/api/viewings/manage/{token}` | Công khai | Khách xem thông tin lịch qua link trong email (`/lich/<mã>`) |
| POST | `/api/viewings/manage/{token}/cancel` | Công khai | Khách tự hủy lịch; báo người phụ trách |
| POST | `/api/viewings/manage/{token}/reschedule-request` | Công khai | `{note?}`: khách xin đổi lịch; báo người phụ trách (một lần trong 10 phút) |
| GET | `/api/properties/admin/all` | JWT | Mọi căn kể cả căn ẩn, cho trang Quản lý nhà. Mỗi căn có `openViewings` (số lịch đang chờ) và `sellBlockedReason` (vì sao chưa đánh dấu "Đã bán" được, `null` là được) |
| POST | `/api/properties` | Quản lý | Thêm căn. `status` chỉ nhận `AVAILABLE` hoặc `HIDDEN` (mặc định `AVAILABLE`); `SOLD`: `400` |
| PUT | `/api/properties/{id}` | Quản lý | Sửa căn, chỉ ghi các trường được gửi; gồm đổi `status` (quy tắc bên dưới) |
| DELETE | `/api/properties/{id}` | Quản lý | Ẩn căn (xoá mềm, đặt `HIDDEN`); cùng quy tắc đổi trạng thái |

Trạng thái căn (`properties.status`): `AVAILABLE` (mở bán), `RESERVED` (đang giữ cọc), `SOLD` (đã bán), `HIDDEN` (ẩn). Danh sách công khai không trả căn `HIDDEN` và `SOLD`; căn `RESERVED` vẫn hiện nhưng không nhận đặt lịch.

- `RESERVED` do hợp đồng quyết định: tạo hợp đồng đặt căn sang `RESERVED`; hợp đồng bị từ chối, rút, hết hạn thì trả về `AVAILABLE` nếu không còn hợp đồng nào khác. Huỷ hợp đồng đã ký đưa cả căn `SOLD` về `AVAILABLE`.
- Căn có hợp đồng `PENDING_APPROVAL`, `SENT` hoặc `SIGNED` không đổi được `name`, `address`, `area`: `409`.
- Căn đang có hợp đồng còn hiệu lực không đổi trạng thái thủ công được: `409` `Căn này đang có hợp đồng #<id> (<trạng thái>), không đổi trạng thái được`.
- `SOLD` chỉ đặt được khi căn đang `RESERVED`, hợp đồng đã `SIGNED` và đã nhận tiền cọc; sai thì `400` kèm lý do. Thành công thì ghi sự kiện `PROPERTY_SOLD` cho lead của hợp đồng, huỷ lịch xem đang chờ của khách khác ở căn đó (`VIEWING_CANCELLED`) và trả `cancelledViewings`.
- Đặt `HIDDEN` không huỷ lịch xem nào; response có `openViewings`.
- Những lịch xem đã đặt trước khi căn thành `RESERVED` vẫn giữ nguyên; nhân viên gọi báo khách.

### 3.10. Link duyệt thư của luồng 9 (FE-45, FE-56) **[Đã triển khai local, chưa phát hành]**

Chốt ở DC-16 để trang `/duyet-thu/<mã>` (FE-56) làm song song với backend (FE-45, việc 4.4). Quy tắc nghiệp vụ: [lead follow-up mục 4.3](nghiep-vu/03-lead-follow-up.md); thiết kế: change `journey-followup-ladder`, design D5.

| Method | Đường dẫn | Quyền | Kết quả |
|---|---|---|---|
| POST | `/api/followups/{id}/ladder-link` | Secret | `{approveUrl}` trỏ tới `/duyet-thu/<mã>` trên web. `{id}` là việc nhắc `LADDER_REACH` hoặc `LADDER_QUIET` của luồng 9. 404 nếu không có việc đó |
| GET | `/api/followups/ladder-links/{token}` | Công khai (token có chữ ký) | Tóm tắt, không đổi gì (bảng dưới). Token sai: 404 |
| POST | `/api/followups/ladder-links/{token}/confirm` | Công khai (token có chữ ký) | Body `{decision: "SEND" \| "SKIP", text?}`. Trả `{ok, decision, already?}` |

Token là `base64url({t: taskId, p: "ladder-email-approval", exp: unixSeconds}).HMAC-SHA256(LADDER_LINK_SECRET)`. Khóa backend riêng ngẫu nhiên ít nhất 32 byte và phải khác WEBHOOK_SECRET; không fallback sang khóa webhook. Link có hạn 7 ngày từ lúc cấp; hết hạn/sai chữ ký/sai purpose trả 404, không cho xem hay confirm. Token không chứa hành động: một link, hai nút trên trang. Token cũ định dạng `{t}`/ký bằng WEBHOOK_SECRET bị vô hiệu; cấp lại qua endpoint secret nếu cần. FE-56 dùng token như chuỗi opaque nên không đổi helper web.

**Tóm tắt trả về** (`GET`):

```json
{
  "state": "OPEN",
  "refusal": null,
  "leadName": "Nguyễn Văn A",
  "leadStatus": "CONSULTING",
  "assigneeName": "Sale An",
  "kind": "REACH",
  "step": 3,
  "propertyName": "Căn Sơn Trà 2PN",
  "suggestion": {
    "action": "CALL",
    "reason": "Khách chưa nghe máy 2 lần, nên gọi buổi chiều",
    "emailDraft": "Chào anh A, ..."
  },
  "canSend": true,
  "retryPending": false,
  "approvedText": null
}
```

| Trường | Giá trị |
|---|---|
| `state` | `OPEN` (còn dùng được), `HANDLED` (đã gửi hoặc đã bỏ qua), `EXPIRED` (lead đã đóng, hoặc đã có việc nhắc mới hơn cho lead) |
| `refusal` | `null`, hoặc lý do không gửi được thư: `NO_CONSENT` (khách chưa đồng ý nhận tin), `NO_EMAIL` (khách không có email) |
| `kind`, `step` | `REACH` kèm `step` 1, 3 hoặc 7; `QUIET` thì `step` là `null` |
| `propertyName` | Căn của buổi xem gần nhất, `null` nếu khách chưa đặt lịch |
| `suggestion` | `action` là `CALL`, `SEND_EMAIL`, `OFFER_VIEWING` hoặc `WAIT`. `emailDraft` là `null` khi AI lỗi hoặc nháp bị guardrail bỏ |
| `canSend` | `true` khi `state = OPEN`, `refusal = null` và action khác `WAIT`. `false` thì trang chỉ hiện gợi ý và nút "Bỏ qua" |
| `retryPending`, `approvedText` | `true` kèm nội dung đã duyệt khi lần gửi trước chưa tới được n8n: trang hiện nội dung đó chỉ đọc với "Gửi lại" và "Bỏ qua". `SEND` lúc này luôn gửi `approvedText`, bỏ qua `text` trong body |

Không trả số điện thoại, email của khách hay token việc.

**Xác nhận** (`POST .../confirm`):

| Trường hợp | Trả về |
|---|---|
| `SEND` hợp lệ | Lưu nội dung sale đã sửa, tạo việc `LADDER_EMAIL` (khoá `LADDER_EMAIL:{taskId}`), ghi `LADDER_APPROVED`, gọi lối vào thứ hai của luồng 9 để gửi. Trả `{ok: true, decision: "SEND"}` |
| `SKIP` | Không gửi gì, ghi `LADDER_SKIPPED` (không tính là hoạt động chăm sóc), link hết hiệu lực. Trả `{ok: true, decision: "SKIP"}` |
| Bấm lại sau khi đã gửi hoặc đã bỏ qua, kể cả hai tab cùng lúc | `{ok: true, decision, already: true}`; không gửi thêm thư |
| `text` rỗng sau khi bỏ khoảng trắng, hoặc dài quá 1500 ký tự (chỉ xét với `SEND`) | 400 |
| Lead đã đóng, đã có việc nhắc mới hơn, khách chưa đồng ý nhận tin, khách không có email | 400 kèm lý do, cùng mã với `state`/`refusal` ở trên |
| Gọi n8n lỗi | 502. Trang báo "Chưa gửi được, thử lại sau". Preview còn OPEN để thử dispatch lại cùng LADDER_EMAIL, giữ nội dung đã duyệt lần đầu. Worker định kỳ khôi phục thư chưa bắt đầu; gửi ngoài không rõ thành công vào REVIEW, không tự gửi trùng |

Link cũng hết hiệu lực khi đổi sale/phiên nhận khách hoặc lead sang DEPOSIT. SEND với action WAIT trả 400. SKIP không đòi consent hay email vì không gửi gì. Preview có `Cache-Control: no-store`, chỉ SELECT và không lấy khóa ghi; confirm/claim/start vẫn đọc lại có khóa trước thay đổi dữ liệu hoặc cho gửi.

Sau lỗi dispatch, sale có thể SKIP nếu worker chưa nhận thư: email task được đóng với `result.cancelled=true`, không gửi hoặc ghi log gửi thư. SKIP và claim dùng cùng khóa lead; nếu worker đã nhận/gửi hoặc đang REVIEW thì trả quyết định SEND đã xử lý, không báo huỷ thành công. Preview kiểm cả checkpoint thư để tránh hiện OPEN khi phản hồi webhook bị mất. Email/điện thoại được ẩn cả trong reason/emailDraft của phản hồi public, kể cả thông tin cũ trong gợi ý; context secret của worker giữ recipient thật.

Với LADDER_EMAIL, `POST /api/followups/{id}/start` trả `{allowed:true,delivery:{email,text}}` sau khi kiểm lại điều kiện và đọc recipient/nội dung dưới khóa lead. Worker chỉ dùng `delivery` này để dựng thư, không dùng email từ context đọc trước đó. Đây là mốc chốt dữ liệu trước bước gửi ngoài, không phải cam kết hủy được thư sau khi start đã cho phép. Suggestion phải là một object; array (kể cả array rỗng) bị từ chối 400 trước khi lưu.

**API worker FE-45** (đều Header Secret, chưa phát hành):

| Method | Route | Body/kết quả |
|---|---|---|
| GET | `/api/followups/ladder-due` | Tối đa 50 `{leadId,kind,step,anchor,assigneeId,taskId?}`; REACH/QUIET/STALE; có cả checkpoint cần hoàn tất/khôi phục |
| GET | `/api/followups/ladder-email-due` | Tối đa 50 `{taskId,leadId,ladderTaskId,viewingTime}` để khôi phục thư được duyệt; start vẫn kiểm điều kiện |
| POST | `/api/followups/{id}/ladder-context` | `{token}` của worker; ngữ cảnh lead, 12 sự kiện cuối, tên sale/căn; với LADDER_EMAIL trả text đã duyệt |
| POST | `/api/followups/{id}/ladder-suggestion` | `{token,suggestion:{action,reason,emailDraft}}`; chỉ sửa trong lease CLAIMED/ACTION_STARTED; WAIT luôn lưu nháp null |

Ladder dùng lifecycle claim/start/action-done/complete/fail/resolve hiện có. Claim: `viewingId=0`, `viewingTime=anchor`, `type=LADDER_REACH/QUIET/STALE`, `step=1/3/7` chỉ cho REACH. LADDER_EMAIL cần `ladderTaskId` (task cha); backend chỉ cho claim email đã được confirm tạo trước. action-done giữ suggestion. STALE đóng lead trong claim cùng transaction với sự kiện; ACTION_STARTED hết lease sang REVIEW để người vận hành đối chiếu trước resolve.

`text` là chữ thường (không HTML); web và thư đều escape khi hiển thị.

### 3.11. Quyền theo người phụ trách khách

Người phụ trách là `leads.assigned_user_id`. Backend kiểm tra ở từng endpoint JWT, web chỉ ẩn cho gọn. Khách chưa phân công chỉ quản lý xem được. Quyền theo người phụ trách hiện tại: chuyển khách sang sale khác thì sale cũ mất quyền ngay.

| Nhóm | Sale với khách của mình | Sale với khách của người khác | Quản lý |
|---|---|---|---|
| Danh sách khách, buổi xem (`GET /viewings`), hợp đồng, số liệu `/stats`, `/stats/tasks`, `/stats/funnel` | Có | Không có trong kết quả | Tất cả |
| Hồ sơ, dòng thời gian, lịch sử chat, cảm nhận, chi tiết hợp đồng, bản đã ký | Xem | `403` | Xem |
| Sửa thông tin (trừ số điện thoại), mở lại, duyệt, đổi giờ, điểm danh, đổi trạng thái, ghi chú, liên hệ, lập / soạn lại / huỷ hợp đồng, đóng việc đổi giờ | Làm | `403` | Làm |
| Lịch chung `GET /viewings/schedule` | Đủ thông tin, `canOpen: true` | Chỉ giờ, căn, `assignedUserName`; `canOpen: false`, `leadId`, `leadName`, `leadPhone`, `leadLevel` là `null` | Đủ thông tin |

Với dòng `canOpen: false`, `leadStatus` chỉ là `NEW` / `CONFIRMED` (để biết buổi đã chốt chưa) hoặc `null`; buổi đã huỷ và buổi chờ duyệt của khách đã `LOST` không được trả về. Báo lỗi trùng số điện thoại hoặc trùng căn cũng không nêu tên khách của người khác.

Không đổi: endpoint dùng `X-Webhook-Secret` và link có mã riêng của khách, nhân viên.

## 4. Dữ liệu (bảng chính)

| Bảng | Trường chính |
|---|---|
| `properties` | id, name, address, price, area, type, status, imageUrl, description; chi tiết (FE-31): bedrooms, bathrooms, floors, landArea, floorArea, roadWidth, direction, legalStatus, furnishing, occupancy (mã trong `backend/src/properties/property-options.ts`); mảng: images (link), features, furniture, nearby (`{ category, name, distance }`), panoramas (`{ title, url }`). Mảng `null` = chưa nhập, `[]` = đã xoá hết |
| `leads` | id, name, email, phone, budget, needs, score, level, reason, aiReply, emailSent, staffNotified, status, source, automationStatus, automationError, eventId, createdAt, approvalUrl; FE-33: phone_normalized, assigned_user_id, assigned_at, response_due_at, first_response_at; lost_reason (lý do mất khách, `null` nếu chưa mất) |
| `viewings` | id, propertyId, leadId, viewingTime, status, manage_token |
| `contracts` | Ngoài các trường lập và ký hợp đồng: `deposit_received_at`, `deposit_received_by` (ai nhận cọc, lúc nào). `agreed_price` (giá thoả thuận, FE-48), `signed_file_path`, `signed_file_sha256`, `signed_file_stored_at` (bản lưu đã ký, FE-48 làm nền, FE-49 ghi tự động). `approval_due_at`, `hold_until`; `cancelled_at`, `cancelled_by`, `cancel_reason`, `settlement`, `refund_amount` (huỷ sau ký). Trạng thái: `DRAFTING`, `PENDING_APPROVAL`, `SENT`, `SIGNED`, `REJECTED`, `EXPIRED`, `CANCELLED`. Chỉ mục duy nhất một phần `uq_contracts_active_property` trên `property_id` khi trạng thái là `DRAFTING`, `PENDING_APPROVAL`, `SENT` hoặc `SIGNED`: mỗi căn tối đa một hợp đồng còn hiệu lực; chỉ mục tương tự trên `lead_id` cho mỗi khách |
| `lead_events` | id, leadId, type, note, createdAt |

Các bảng khác do backend tự tạo khi khởi động (TypeORM `synchronize`): `users`, `contracts`, `feedbacks`, `followup_tasks` (mục 6), `chat_logs` (mục 7), `weekly_reports`. Hai bảng `kb_documents` và `rag_chunks` phục vụ luồng 6 và 6b (xem [luong-6b-nap-tri-thuc.md](luong/luong-6b-nap-tri-thuc.md)).

Giá trị `viewings.status`: `NEW` (chờ xử lý), `ATTENDED` (khách đã đến), `NO_SHOW` (khách không đến), `CANCELLED` (đã huỷ). Lead chuyển `VIEWED` chỉ khi nhân viên ghi nhận `ATTENDED`; luồng 2 không tự chuyển.

Giá trị `leads.status`: `CONSULTING`, `NEW`, `CONFIRMED`, `VIEWED`, `DEPOSIT`, `SIGNED`, `LOST`. Lý do mất khách (`LOST`): `NO_SHOW`, `NOT_INTERESTED`, `CUSTOMER_CANCELLED`, `EXPIRED`, `OTHER`.

Giá trị `lead_events.type` (danh sách đầy đủ ở `backend/src/leads/lead.constants.ts`):
- Tiếp nhận và phân công: `LEAD_CREATED`, `LEAD_ASSIGNED`, `LEAD_REASSIGNED`, `LEAD_REOPENED`, `LEAD_UPDATED`, `NOTE_ADDED`, `RESPONSE_OVERDUE`
- Luồng 1: `AI_SCORED`, `APPROVED`, `RESCHEDULE_REQUESTED`, `APPROVAL_TIMEOUT`
- Luồng 2: `REMINDER_SENT`, `FEEDBACK_ASKED`, `WARM_NUDGE_SENT`, `WARM_NURTURE_STARTED`, `HOT_NUDGE_SENT`, `COLD_NURTURE_STARTED`, `LEAD_EXPIRED`, `LEAD_EXPIRED_NOTIFIED`, `STAFF_NUDGE_SENT`, `FOLLOWUP_FAILED`, `ATTENDANCE_CHECK_SENT`, `ATTENDANCE_ESCALATED`
- Lịch xem: `VIEWING_RESCHEDULED`, `VIEWING_NO_SHOW`, `VIEWING_CANCELLED`, `CUSTOMER_RESCHEDULE_REQUESTED`, `VIEWING_CONFIRMATION_SENT`, `VIEWING_CONFIRMATION_FAILED` (ghi chú `viewing=..;time=..;reason=..`)
- Cảm nhận: `FEEDBACK_RECEIVED`, `FEEDBACK_ANALYZED`, `FEEDBACK_WORK_CREATED`, `FEEDBACK_WORK_UPDATED`, `FEEDBACK_ALERT_RESOLVED`
- Hợp đồng: `CONTRACT_CREATED`, `CONTRACT_REDRAFT_REQUESTED`, `CONTRACT_DRAFTED`, `CONTRACT_SENT`, `CONTRACT_SIGNED`, `CONTRACT_REJECTED`, `CONTRACT_EXPIRED`, `CONTRACT_CANCELLED`, `DEPOSIT_RECEIVED`, `PROPERTY_RESERVED`, `PROPERTY_SOLD`, `PROPERTY_REOPENED`
- Trạng thái: `STATUS_CHANGED`

## 5. Xử lý lỗi

- Backend: nếu gọi n8n thất bại, thử lại tối đa 3 lần (cách nhau 2 giây), vẫn lỗi thì đặt `automationStatus = FAILED` và ghi log.
- n8n: bật Retry On Fail (3 lần, chờ 5 giây) cho **mọi** node có thể lỗi. Lỗi không được bắt sẽ kích hoạt [Error workflow](luong/error-workflow.md) báo quản lý; xem cách hai cơ chế bổ trợ nhau ở tài liệu đó.

## 6. L2: giữ tác vụ và checkpoint gửi

Tất cả endpoint sau cần `X-Webhook-Secret`. Chỉ deploy workflow L2 mới sau khi backend đã có module Followups và bảng `followup_tasks`.

| Method | Đường dẫn | Nội dung |
|---|---|---|
| POST | `/api/followups/claim` | `{leadId, viewingId, viewingTime, type, owner}`; backend kiểm tra điều kiện và trả `{claimed, taskId?, token?, resume?}` |
| POST | `/api/followups/{id}/start` | `{token}`; trả `{allowed}`; ghi ACTION_STARTED trước khi gọi dịch vụ ngoài |
| POST | `/api/followups/{id}/action-done` | `{token}`; checkpoint sau khi dịch vụ ngoài xác nhận |
| POST | `/api/followups/{id}/complete` | `{token}`; transaction lưu event, trạng thái tác vụ và contact ID; không tự đổi khách sang VIEWED; lặp lại không tạo thêm event |
| POST | `/api/followups/{id}/fail` | `{token, error}`; FAILED trước khi gửi, REVIEW khi không chắc kết quả gửi, giữ ACTION_DONE để chỉ thử lại metadata |
| POST | `/api/followups/{id}/resolve` | Xử lý REVIEW sau khi kiểm tra nhà cung cấp: `{token, resolution: "delivered" / "not-delivered"}` |

`owner` là execution ID n8n. Token tác vụ là bí mật quyền sở hữu, không trả về API công khai. REMINDER, ATTENDANCE_CHECK và ATTENDANCE_ESCALATE dùng khóa theo lead + viewing + thời gian xem; các loại còn lại theo lead + loại. FEEDBACK chỉ chọn VIEWED + viewing ATTENDED; lịch quá giờ chưa ghi nhận được nhắc xác nhận, không tự xem là đã đến. Hai execution cùng nhận một tác vụ bị chặn bằng row lock và unique task key. SMTP không hỗ trợ giao dịch chung với PostgreSQL: mất phản hồi sau khi gửi thì giữ REVIEW, không tự gửi lại. Chỉ state ACTION_DONE được tự tiếp tục hoàn tất database.

Chi tiết cấu hình và cách kiểm tra: [luong/luong-2-follow-up.md](luong/luong-2-follow-up.md).

## 7. L6: ghi log hội thoại bot Telegram

Cần `X-Webhook-Secret`. Bảng `chat_logs` tự tạo khi backend khởi động (TypeORM `synchronize`). FE-36: log mới của một chat đã gắn lead tự mang `lead_id` của log gắn gần nhất (không cần gửi).

| Method | Đường dẫn | Nội dung |
|---|---|---|
| POST | `/api/chat-logs` | `{chatId, route, question, reply, channel?, usedFallback?, escalated?, staffNotified?, executionId?}`; trả `{id}` |
| GET | `/api/chat-logs/owner?chatId=` | `{leadId, assignedUserId}` của lead gắn với chat Telegram này gần nhất. Chat chưa gắn lead: cả hai `null`; lead chưa có người phụ trách hoặc người đó đã khoá: `assignedUserId` là `null` (n8n báo quản lý) |

`route`: `COMMAND` (lệnh /start, tin không phải chữ), `BLOCKED` (Guardrails chặn), `AGENT` (AI Agent trả lời), `STAFF` (khách muốn gặp nhân viên), `OUT_OF_SCOPE` (ngoài phạm vi). Backend che email và dãy số bắt đầu bằng 0 hoặc +84 dài 9-12 chữ số (số điện thoại, CCCD) trong `question`, `reply` trước khi lưu. Cách luồng 6 chạy: [luong/luong-6-telegram-agent.md](luong/luong-6-telegram-agent.md).

## 8. L5: theo dõi sau phản hồi

Quy tắc: [lead follow-up mục 3](nghiep-vu/03-lead-follow-up.md). Bàn giao n8n và test: [L5 theo dõi](luong/luong-5-theo-doi-sau-phan-hoi.md).

Backend tạo `feedback_work` cùng transaction nhận phản hồi; một dòng duy nhất/feedback. Event mới: `FEEDBACK_WORK_CREATED`, `FEEDBACK_WORK_UPDATED`, `FEEDBACK_ALERT_RESOLVED`. Bảng `feedback_work_history` ghi kết quả; `feedback_work_alerts` giữ checkpoint giao thông báo. Không backfill phản hồi cũ.

| Method | Đường dẫn | Quyền và hợp đồng |
|---|---|---|
| GET | `/api/feedback-work?filter=OPEN` | JWT; sale chỉ thấy việc khách đang phụ trách, quản lý thấy tất cả. OPEN/PENDING/IN_PROGRESS/TODAY/OVERDUE/COMPLETED/ALL; tối đa 200 dòng, hạn cũ trước |
| GET | `/api/feedback-work/lead/{leadId}` | JWT chủ khách/quản lý; tất cả việc của khách, có lịch sử |
| POST | `/api/feedback-work/{id}/result` | JWT chủ khách/quản lý; `{version,outcome,note,complete?,nextDueAt?,propertyId?,viewingTime?,lostReason?}`. `lostReason` chỉ đi với `NOT_BUYING`, một trong sáu `MANUAL_LOST_REASONS`, bỏ trống thì ghi `NOT_INTERESTED` |
| GET | `/api/feedback-work/context/{feedbackId}` | `X-Webhook-Secret`; dữ liệu phẳng phục vụ AI L5, đúng buổi xem của phản hồi |
| GET | `/api/feedback-work/alerts/due` | `X-Webhook-Secret`; mảng tối đa 200 `{workId,version,assigneeId,kind}` |
| POST | `/api/feedback-work/alerts/start` | `X-Webhook-Secret`; body một item từ due. Kiểm tra lại hạn, chủ khách, phiên bản, khóa lead/việc; trả `{allowed:false}` hoặc `{allowed:true,alertId,token,kind,leadId,assigneeId?,title,message,actions}` |
| POST | `/api/feedback-work/alerts/{id}/finish` | `X-Webhook-Secret`; `{token,delivered,error?}`. delivered chỉ true khi nhà cung cấp xác nhận; false giữ REVIEW |
| GET | `/api/feedback-work/alerts/review` | JWT MANAGER; REVIEW và STARTED hết lease, không trả token |
| POST | `/api/feedback-work/alerts/{id}/resolve` | JWT MANAGER; `{delivered,note}` sau đối soát provider. true -> SENT; false xóa checkpoint để lần quét sau thử lại nếu còn đủ điều kiện; event lưu người/lý do |

`outcome`: CONTACTED/NEXT_VIEWING/NEEDS_TIME/UNREACHABLE/NOT_BUYING. `note` bắt buộc, trim không rỗng, tối đa 2.000 ký tự; version là số nguyên dương. Ngày dùng ISO8601 có múi giờ; UI gửi +07:00. CONTACTED hoàn tất chỉ khi complete=true; còn lại cần nextDueAt tương lai. NEEDS_TIME/UNREACHABLE luôn cần hạn tương lai. NEXT_VIEWING cần propertyId và viewingTime, trả lỗi nếu không tạo được lịch thật; không nhận nextDueAt. NOT_BUYING áp dụng quy tắc đóng khách, chặn hợp đồng đang hiệu lực. Chưa có phiên bản mới nhất/đã hoàn tất: 409. Khác sale phụ trách: 403. Không lộ token cảm nhận hoặc thông tin kênh thông báo trong danh sách việc.

Danh sách trả `id,feedbackId,leadId,viewingId,version,status,dueAt,completedAt,leadName,leadStatus,assignedUserId,assignedUserName,propertyName,viewingTime,rating,interest,comment,aiSummary,submittedAt,overdue,history[]`. History gồm actorName, outcome, note, nextDueAt, nextViewingId, createdAt. Trạng thái việc khác trạng thái lead; không tự đặt cọc khi khách chọn DEPOSIT trong phản hồi.

Thông báo NEW chỉ cho phiên bản đầu trước hạn; REMIND từ hạn tới mốc escalateAt; ESCALATE sau thêm 2 giờ làm việc. Mỗi `(workId,version,kind,assigneeId)` chỉ một checkpoint. STARTED có lease 30 phút; hết lease giữ REVIEW, không nhận lại để gửi. Finish lặp lại sau SENT trả ok; token sai trả 409. Khi khách được đóng/ký, việc dừng và các lần gửi chưa bắt đầu bị chặn. Thông báo đã bắt đầu giao dịch ngoài trước thao tác đóng/chuyển sale có thể đang trên đường giao, không thể thu hồi bằng DB.

## 9. Củng cố 12 workflow lõi (`harden-core-n8n-workflows`)

Các endpoint bổ sung phục vụ quyền nhận thư L9, việc đổi giờ, dấu kết quả gửi & đối soát, outbox L5 và phễu L4:

| Method | Đường dẫn | Quyền | Hợp đồng tóm tắt |
|---|---|---|---|
| POST | `/api/viewings/manage/{token}/care-email-consent` | Công khai (token lịch) | `{granted: boolean}`; khách tự cấp hoặc rút quyền nhận thư chăm sóc L9 gắn với địa chỉ email hiện tại của hồ sơ (mặc định tắt, tách biệt `consent_marketing`) |
| GET | `/api/viewings/reschedule-tasks` | JWT | Danh sách việc xử lý yêu cầu đổi giờ (`status=OPEN\|RESOLVED\|ALL`), sale chỉ thấy việc của khách mình phụ trách |
| POST | `/api/viewings/{id}/reschedule-task/resolve` | JWT | `{note}`; đóng việc đổi giờ khi khách đồng ý giữ giờ cũ, gửi khách thư báo lịch không đổi (trả thêm `mail`); L2 tiếp tục xét nhắc lịch hiện hành |
| POST | `/api/viewings/{id}/l1b-prepare` | Secret | `{event, by?, executionId?, viewingTime?}`; lịch phải đã chốt trước. Trả `{action, actionId, actionKey, reason?}`, `action`: `SEND` / `SKIP` / `REVIEW` / `FINALIZE_ONLY` / `TELL_STAFF` (lịch còn hiệu lực nhưng không gửi thư được: không email, tới giờ hẹn, căn đã bán hoặc ẩn). `viewingTime` khác giờ hiện tại: `SKIP`. Khoá gửi của `rescheduled` kèm mã sự kiện `VIEWING_RESCHEDULED` |
| POST | `/api/viewings/{id}/l1b-fail` | Secret | `{event, actionId?, executionId?, error}`; ghi kết quả gửi (`FAILED_BEFORE_SEND` khi chắc chưa gửi, `REVIEW` khi không rõ), ghi `VIEWING_CONFIRMATION_FAILED`, trả `{assigneeId, leadId, title, message, note, fields, actions}` để báo sale gọi khách. Gọi lại không ghi trùng |
| POST | `/api/viewings/{id}/l1b-finalize` | Secret | `{event, actionId, viewingTime, by?, executionId?, receipt?}`; hoàn tất `delivery_actions` và ghi `VIEWING_CONFIRMATION_SENT` nếu còn thiếu. Không đổi trạng thái lead |
| GET | `/api/contracts/{id}/l3-state` | Secret | Luồng 3 đọc mỗi lần thức dậy: `status`, `isSigned`, `isClosed`, `canRemind`, `remindAt`, `remindDue` (đã tới giờ nhắc ký), `approvalDueAt`, `expiresAt`, `linkExpired`, `shouldExpire` (đã tới hạn thật; chỉ khi `true` mới được đóng), `signUrl`, `copyUrl`, `assigneeId` (`0` khi chưa có sale), `lead`, `property` |
| POST | `/api/feedback/{id}/l5-ack` | Secret | `{eventId, executionId}`; xác nhận n8n L5 đã tiếp nhận sự kiện từ `feedback_outbox_events` |
| POST | `/api/feedback/{id}/l5-complete` | Secret | `{eventId, executionId}`; đánh dấu outbox L5 hoàn tất |
| POST | `/api/feedback/outbox/process` | Secret | Chủ động chạy bộ phát lại các sự kiện phản hồi đang chờ (`PENDING`/`FAILED`) |
| POST | `/api/delivery-actions/begin` | Secret | Giữ khóa hành động gửi duy nhất theo `actionKey` (trả `{proceed, needsFinalize, state, actionId, receipt?}`) |
| POST | `/api/delivery-actions/{id}/delivered` | Secret | Ghi nhận nhà cung cấp đã tiếp nhận (kèm `receipt`) trước khi cập nhật DB phụ |
| POST | `/api/delivery-actions/{id}/complete` | Secret | Hoàn tất hành động gửi (kèm `receipt`) |
| POST | `/api/delivery-actions/{id}/fail` | Secret | Ghi kết quả lỗi `BEFORE_SEND` (cho phép thử lại) hoặc `AFTER_SEND` (đưa sang `REVIEW` để đối soát) |
| GET | `/api/delivery-actions/review` | Quản lý (JWT) | Danh sách hành động cần đối soát (`REVIEW` hoặc `STARTED` quá 30 phút), kèm `leadName`. Trang `/admin/can-doi-soat` |
| POST | `/api/delivery-actions/review/{id}/resolve` | Quản lý (JWT) | `{resolution, receipt?, note}`; đối soát thủ công trước khi thử lại hay rollback. L1B `delivered`: ghi `VIEWING_CONFIRMATION_SENT` theo lúc gửi; L1B `not-delivered`: không tự gửi lại |
| GET | `/api/followups/review` | Quản lý (JWT) | Danh sách tác vụ `followup_tasks` ở trạng thái `REVIEW` (kèm biên nhận và thông tin đối soát) |
| POST | `/api/followups/review/{id}/resolve` | Quản lý (JWT) | `{resolution: 'delivered' \| 'not-delivered', note?}`; đối soát tác vụ L2/L9 |
| POST | `/api/reports/funnel-metrics` | Secret | `{periodStart, periodEnd}`; trả chỉ số L4 `version: 2` tách sản lượng trong kỳ (`activity`), tỷ lệ chuyển đổi cùng nhóm 7 ngày (`cohort`: `READY`/`NO_DATA`/`INCOMPLETE_WINDOW`) và 3 mốc hợp đồng (lập, ký theo `signed_at` kể cả đã huỷ, xác nhận thực thu cọc theo `deposit_received_at`). `viewedLeads` chỉ đếm buổi `ATTENDED`. L4 gọi hai lần: kỳ hiện tại lấy `activity`, tuần trước lấy `cohort` |

Các event mới trên `lead_events`: `CARE_EMAIL_CONSENT_GRANTED`, `CARE_EMAIL_CONSENT_REVOKED`, `LADDER_BLOCKED`, `RESCHEDULE_TASK_RESOLVED`.

## Lịch sử thay đổi

| Ngày | Ai sửa | Nội dung |
|---|---|---|
| 09/10/2026 | Cả nhóm | Đồng bộ code trên `main` |
| 12/10/2026 | Hoàng (Hậu duyệt) | Tuần 2: thêm `PUT /leads/{id}/status`, `POST`/`GET /leads/{id}/events`, `lead_events` |
| 21/10/2026 | Hậu | Thêm cột `source`, `mautic_contact_id`, `mautic_points`, endpoint `PUT /api/leads/{id}/mautic`, webhook `lead-changed` |
| 06/11/2026 | Hoàng | FE-32: `POST /api/chat-logs`, bảng `chat_logs` cho log hội thoại luồng 6 |
| 10/11/2026 | Hậu | FE-33: API tiếp nhận/tra trùng theo SĐT, gán/chuyển sale, ghi chú, cấu hình nhận khách; CONSULTING, email/ngân sách nullable; chi tiết trong `fe-33-nen-tiep-nhan.md` |
| 10/11/2026 | Hoàng | FE-34: `GET /api/viewings/slots`, quy tắc khung giờ đặt lịch (mục 3.1) |
| 11/11/2026 | Hoàng | FE-35: link Duyệt/Đổi giờ (mục 3.2), `GET /api/users/{id}/notify-target`, payload `viewing_requested` thêm `assignedUserId`, bỏ `approvalUrl` |
| 11/11/2026 | Hoàng | FE-36: `GET /api/leads/{id}/chat-logs` (mục 3.3), `chatId?` cho `POST /api/leads/intake` và `POST /api/viewings` (chỉ đọc khi có `X-Webhook-Secret`), log mới của chat đã gắn lead tự theo lead |
| 10/11/2026 | Hậu | FE-40: `GET /api/leads/{id}/mautic-context` (mục 2.7) |
| 11/11/2026 | Hoàng | DC-03: chuyển toàn bộ sang tiếng Việt có dấu, sắp lại số mục (3.2, 3.3 lên mục 3), thêm các mục 3.4 đến 3.9 (đăng nhập, khách và người phụ trách, hợp đồng, cảm nhận, báo cáo và thống kê, lịch xem), bảng webhook backend gọi n8n, danh sách đầy đủ `lead_events.type` và trạng thái lead |
| 12/11/2026 | Hoàng | Đội sale: `GET /api/stats/team` (chỉ quản lý), số khách và kết quả theo từng người phụ trách |
| 12/11/2026 | Hậu (local, chờ review) | L4 mở rộng: `POST /api/reports/breakdowns` có webhook secret; snapshot hiệu suất sale gọn và hiệu quả căn nhà tại `metrics.breakdowns`, hiển thị web/email; không đổi schema |
| 13/11/2026 | Hoàng | Hợp đồng: `POST /api/contracts` nhận `propertyId?` (sale chọn căn, LH-22); `POST /api/contracts/{id}/redraft` và `/cancel` cho hợp đồng kẹt ở `DRAFTING`; sự kiện `CONTRACT_REDRAFT_REQUESTED`; `GET /api/leads/{id}` thêm `propertyPrice`, `propertyStatus` vào từng buổi xem |
| 18/11/2026 | Hoàng (Hậu duyệt) | DC-16: thêm mục 3.10, hình dạng API link duyệt thư của luồng 9 (chưa có code, FE-45 làm backend, FE-56 làm trang) |
| 20/11/2026 | Hoàng | FE-49: thêm `POST /api/contracts/{id}/archive` (luồng 3, secret) và `POST /api/contracts/{id}/archive-retry` (quản lý) |
| 20/11/2026 | Hoàng | FE-48: `POST /api/contracts` nhận `agreedPrice?`; `GET /api/contracts/{id}` thêm `agreedPrice`, khối `archive` và bỏ đường dẫn file; `GET /api/sign/{token}` thêm `agreedPrice`; thêm `GET /api/contracts/{id}/signed-file`; `Content-Disposition` và `X-Archive-Verified` được expose cho CORS |
| 21/12/2026 | Nhóm phát triển | `harden-core-n8n-workflows`: thêm mục 9 (quyền nhận thư L9, `viewing_reschedule_tasks`, `delivery_actions`, `feedback_outbox_events`, `l1b-prepare/finalize`, `contracts/:id/l3-state`, `reports/funnel-metrics`) và gỡ toàn bộ endpoint/webhook Mautic |
| 25/12/2026 | Hoàng | Quyền theo người phụ trách (mục 3.11): sale chỉ xem và xử lý khách của mình; `GET /viewings/schedule` thêm `canOpen`, `assignedUserId`, `assignedUserName` và che khách của người khác; `GET /leads/lookup` thêm `canOpen` |
| 25/12/2026 | Hoàng | Rà soát tiếp nhận: `POST /api/viewings` và `POST /api/leads/intake` không trả dữ liệu đã lưu của khách, `409` theo số điện thoại chỉ còn một câu trung tính; thêm `PATCH /api/leads/{id}`, `POST /api/leads/{id}/reopen`, `GET /api/chat-logs/owner`; số điện thoại nhận thêm `84…`, `0084…`, `+840…`; `ai-result` với `emailSent: false` giữ `FAILED` |
| 25/12/2026 | Hoàng | Lịch xem: duyệt chốt lịch trước, thư gửi sau (`approve`, `staff-links/confirm`, `PUT /viewings/{id}`, `attendance` trả `mail`); thêm `POST /leads/{id}/viewings`, `POST /viewings/{id}/l1b-fail`; token link duyệt có `u`; `GET /leads/{id}` thêm `approvalBlocked`, `confirmationMail`, `rescheduleRequest`; `NO_SHOW` chỉ từ giờ hẹn |
| 26/12/2026 | Hoàng | Rà soát hợp đồng và căn: thêm `POST /contracts/{id}/cancel-signed`; `reject` rút được hợp đồng `SENT`; `approve` trả `emailSent`, `signUrl`; `expired` trả `409` khi chưa tới hạn; `l3-state` thêm `shouldExpire`, `linkExpired`, `remindDue`; căn `HIDDEN` trả `404` cho người ngoài; `SOLD` cần đã nhận cọc và huỷ lịch xem của khách khác |
