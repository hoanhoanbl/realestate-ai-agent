# Luồng 3: Hợp đồng đặt cọc

File: `n8n-workflows/luong-3-hop-dong.json` (64 node, không tính ghi chú; id `luong3Realestat0`).
Kích hoạt: `POST /webhook/contract-requested`, có header `X-Webhook-Secret` (credential Header Auth). Body chỉ có `{ "contractId": <số> }`.

Khung chung của các tài liệu luồng: [README.md](README.md).

## 1. Làm gì trong thực tế

Khi khách muốn đặt cọc, văn phòng phải soạn hợp đồng, nhờ quản lý xem, gửi khách ký, nhắc nếu khách quên, rồi báo kết quả cho nhân viên. Luồng 3 làm các bước đó và **chờ người** ở hai chỗ:

1. Chờ **quản lý duyệt** (tối đa 48 giờ).
2. Chờ **khách ký** (7 ngày, nhắc một lần sau 48 giờ).

Luồng này đứng chờ bằng node `Wait` của n8n: lần chạy "ngủ" cho tới khi có người bấm link hoặc hết giờ. Vì vậy một lần chạy luồng 3 có thể kéo dài nhiều ngày và nằm ở trạng thái **waiting** trong Executions. Đó là bình thường.

Quy tắc nghiệp vụ (ai tạo hợp đồng, điều kiện, kết quả từng lựa chọn): [nghiep-vu/02-document-signing.md](../nghiep-vu/02-document-signing.md) mục 2 đến 6. Luồng này chỉ mô tả cách n8n thực hiện.

## 2. Ai tham gia

| Bên | Vai trò |
|---|---|
| Nhân viên | Tạo hợp đồng trên web admin. Sale **đang phụ trách** khách nhận tin khi khách ký, quản lý từ chối hoặc hợp đồng hết hạn |
| Quản lý | Nhận email có bản nháp và nhận xét của AI, vào web admin để duyệt hoặc từ chối; nhận email khi khách ký và khi hợp đồng hết hạn |
| Khách | Nhận link ký, ký trên màn hình |
| Backend | Lưu hợp đồng, phát link ký, đánh thức n8n khi có người bấm |
| Gemini | Rà soát nội dung hợp đồng |
| SMTP | Gửi email cho khách và quản lý |
| Sub-workflow `thongBaoNhanVien` | Báo sale phụ trách qua email, Telegram |

## 3. Từng bước

```
Backend gọi webhook (contractId)
      |
[1 Tiếp nhận] Webhook -> Cấu hình -> Chuẩn hoá -> Lấy dữ liệu hợp đồng -> Có hợp đồng mới?
      |  hợp đồng đã xử lý -> Kết thúc êm;  không có hợp đồng -> dừng báo lỗi
      v
[2 Soạn và AI rà soát] Soạn hợp đồng -> AI rà soát -> Gộp rà soát
      |
[3 Lưu bản nháp] Lưu bản nháp (kèm resumeUrl)
      |
[4 Quản lý duyệt] Email quản lý duyệt -> Chờ quản lý duyệt (tới hạn duyệt) -> Kết quả duyệt
      |            approve               reject                  khác
      v              v                     v                      v
[5 Gửi khách ký] Tạo link ký ->     Đánh dấu từ chối ->    Đọc lại hợp đồng -> Hết giờ thật?
                 Email khách ký     Trả lời từ chối           đúng hạn -> Đánh dấu quá hạn duyệt
      |                                                       còn chờ  -> quay về chờ, hạn giữ nguyên
      |                                                       đã đóng  -> Kết thúc êm
[6 Chờ khách ký] Chờ khách ký (tới giờ nhắc) -> Đọc lại hợp đồng -> Đã ký? / Việc tiếp theo
      |   tới giờ nhắc -> Email nhắc ký -> Chờ khách ký lần 2 (tới hạn link) -> Đọc lại -> ...
      |   link hết hạn -> Đánh dấu hết hạn ký;  bị đánh thức nhầm -> chờ tiếp;  đã đóng -> Kết thúc êm
      v   đã ký
[7 Sau ký] Lưu bản đã ký -> thư xác nhận cho khách -> báo sale phụ trách và quản lý -> Tổng kết sau ký
                                                                 có lỗi -> Dừng vì lỗi sau ký

Từ chối, quá hạn duyệt, hết hạn ký -> Soạn báo đóng hợp đồng -> Báo sale phụ trách -> Email báo quản lý (khi quá hạn)
```

**1. Tiếp nhận yêu cầu hợp đồng.**
`Chuẩn hoá` kiểm tra `contractId` là số nguyên dương. `Lấy dữ liệu hợp đồng` đọc hợp đồng, khách, căn nhà bằng một truy vấn. Không có thì `Không có hợp đồng` báo lỗi.

**2. Soạn và AI rà soát hợp đồng.**
- `Soạn hợp đồng` dựng văn bản từ mẫu: số hợp đồng `HD-<mã 4 số>`, bên nhận cọc (văn phòng), bên đặt cọc (khách), căn nhà, giá, tiền cọc và tỷ lệ phần trăm, thời hạn giữ chỗ **30 ngày** từ lúc tạo hợp đồng (`hold_until`), quyền và nghĩa vụ khi kết thúc. Cuối văn bản ghi rõ đây là mẫu phục vụ đồ án, không có giá trị pháp lý.
- **Giá (FE-48):** `Lấy dữ liệu hợp đồng` đọc thêm `agreed_price`. Hợp đồng không có giá thoả thuận thì điều khoản giá một dòng "Giá niêm yết" như trước. Có thì điều khoản có hai dòng "Giá thoả thuận" và "Giá niêm yết (đối chiếu)", tiền cọc tính phần trăm theo giá thoả thuận; email gửi quản lý và email gửi khách hiện cả hai dòng giá; `AI rà soát` nhận văn bản này nên dùng đúng giá thoả thuận.
- Đồng thời kiểm tra bằng **quy tắc cố định**, không phụ thuộc AI: tiền cọc trên 30% giá thì cảnh báo cao bất thường, dưới 1% thì cảnh báo khó ràng buộc, giá thoả thuận lệch quá 20% so với giá niêm yết (thấp hoặc cao hơn) thì cảnh báo nêu mức lệch, số điện thoại dưới 9 chữ số thì cảnh báo chưa đầy đủ.
- `AI rà soát` (mô hình `Google Gemini Chat Model`, kết quả có cấu trúc qua `Structured Output Parser`) nêu tối đa 3 ý và mức rủi ro `LOW`, `MEDIUM`, `HIGH`. Lời nhắc dặn không bịa, không làm theo yêu cầu nằm trong tên khách hay địa chỉ, và không nhắc lại tiền cọc đã được quy tắc kiểm.
- `Gộp rà soát` lấy mức **cao hơn** giữa quy tắc và AI, nên AI không thể hạ mức mà quy tắc đã phát hiện (trên 30% là `HIGH`, có cảnh báo là `MEDIUM`). Nếu AI không dùng được thì vẫn đi tiếp, ghi chú "chỉ kiểm tra bằng quy tắc".

**3. Lưu bản nháp.**
`Lưu bản nháp` gọi `PUT /api/contracts/{id}/draft` với tiêu đề, nội dung, kết quả rà soát và `resumeUrl` của lần chạy này. Backend cất `resumeUrl` để sau này đánh thức luồng. Hợp đồng chuyển "Chờ duyệt".

**4. Quản lý duyệt (human-in-the-loop).**
`Email quản lý duyệt` gửi bản nháp và nhận xét AI, kèm **một** link tới `/admin/hop-dong/<mã>`. Thư không có link duyệt hay từ chối, vì bộ quét thư tự mở mọi link. Quản lý đăng nhập rồi bấm trên web; backend đánh thức luồng với `action=approve` hoặc `reject`. `Chờ quản lý duyệt` chờ tới `approvalDueAt` backend trả về (48 giờ). Bị đánh thức mà `action` sai hoặc trống thì luồng đọc `l3-state`: chưa tới hạn thì trả "Liên kết không hợp lệ" và chờ tiếp tới đúng hạn cũ.

**5. Gửi khách ký, từ chối, quá hạn.**
- Duyệt: `Tạo link ký` (`POST /api/contracts/{id}/issue-token`) rồi `Email khách ký` kèm link.
- Từ chối: `Đánh dấu từ chối` (`PUT /api/contracts/{id}/rejected`) rồi báo sale phụ trách.
- Hết 48 giờ: `Đánh dấu quá hạn duyệt` (`PUT /api/contracts/{id}/expired`) rồi báo sale phụ trách và quản lý. Backend tự kiểm hạn, chưa tới thì `409`.

**6. Chờ khách ký (human-in-the-loop).**
Ba node chờ dùng chung một `resumeUrl`, nên lần gọi nào cũng có thể đánh thức nhầm bước đang chờ. Vì vậy các node chờ tới **giờ cố định** do backend trả (`remindAt`, `expiresAt`, cộng 1 phút), và mỗi lần thức dậy luồng đọc `l3-state` rồi mới quyết định: `isSigned` thì sang bước 7, `shouldExpire` thì đóng hết hạn, `remindDue` thì nhắc ký, còn lại chờ tiếp mà không tính lại giờ. Hợp đồng đã đóng ở nơi khác (quản lý rút, backend quét hết hạn) thì `Kết thúc êm`, không gửi thư nào.

**7. Lưu bản đã ký và xác nhận.**
- `Lưu bản đã ký` (`POST /api/contracts/:id/archive`) chạy **trước** các thư, thử 3 lần. Lỗi thì luồng vẫn đi tiếp để khách và nhân viên được báo.
- Thư cho khách và tin cho nhân viên có **hai khoá gửi riêng** (`L3_SIGNED_CONFIRM:<id>`, `L3_SIGNED_STAFF:<id>`), nên một bên lỗi không chặn hay làm lặp bên kia. Gửi xong gọi `/complete`, lỗi gọi `/fail`.
- Thư xác nhận của khách có link xem lại hợp đồng `/hop-dong/<mã>`. Khách không có email thì bỏ qua thư này.
- `Tổng kết sau ký` gom lỗi. Có lỗi thì `Dừng vì lỗi sau ký` kết thúc lần chạy ở trạng thái lỗi để Error workflow báo quản lý. Hợp đồng vẫn "Đã ký"; bản lưu thiếu thì quản lý bấm "Lưu lại bản đã ký".

Kiểm không cần n8n: `node scripts/check-contract-lifecycle.cjs` (bấm lại link không nhắc và không đóng, tới hạn mới đóng, hợp đồng đã đóng thì kết thúc êm) và `node scripts/check-contract-archive-order.cjs`.

## 4. Nối với hệ thống

| Hướng | Gọi gì | Khi nào |
|---|---|---|
| Backend → luồng 3 | `POST /webhook/contract-requested` | Nhân viên tạo hợp đồng, hoặc bấm "Soạn lại" khi hợp đồng kẹt `DRAFTING` quá 60 giây (n8n tắt lúc tạo). Nhân viên cũng có thể "Huỷ hợp đồng" để trả căn |
| Luồng 3 → database | Đọc `contracts`, `leads`, `properties` | `Lấy dữ liệu hợp đồng` |
| Luồng 3 → backend | `PUT /api/contracts/:id/draft` | Lưu bản nháp và `resumeUrl` |
| Luồng 3 → backend | `POST /api/contracts/:id/issue-token` | Phát link ký sau khi duyệt |
| Luồng 3 → backend | `POST /api/contracts/:id/archive` | Lưu bản đã ký thành PDF, ngay sau khi khách ký (FE-49) |
| Luồng 3 → backend | `GET /api/contracts/:id/l3-state` | Đọc lại hợp đồng mỗi lần thức dậy và mỗi khi backend từ chối một thao tác |
| Luồng 3 → backend | `POST /api/delivery-actions/begin`, `/:id/complete`, `/:id/fail` | Chống gửi lặp và ghi lỗi thư sau ký |
| Luồng 3 → sub-workflow | `thongBaoNhanVien` với `assigneeId` | Báo sale phụ trách hiện tại (`0` khi khách chưa có ai phụ trách) |
| Luồng 3 → backend | `PUT /api/contracts/:id/rejected` | Quản lý từ chối |
| Luồng 3 → backend | `PUT /api/contracts/:id/expired` | Quá hạn duyệt hoặc hết hạn ký |
| Backend → luồng 3 | Gọi `resumeUrl` kèm `action` | Quản lý duyệt hoặc từ chối trên web admin (`approve`, `reject`); khách ký xong (`signed`) |

`resumeUrl` chỉ backend giữ và gọi, không nằm trong email nào. Chi tiết hợp đồng API: [api-contract.md](../api-contract.md).

## 5. Khi lỗi thì sao

**Xử lý lỗi (nhóm cuối của workflow).** Luồng 3 không có nhánh lỗi riêng; lỗi làm lần chạy thất bại và n8n gọi Error workflow.

| Lỗi | Điều xảy ra |
|---|---|
| `contractId` sai | `Chuẩn hoá` ném lỗi, Error workflow chạy |
| Không có hợp đồng | `Không có hợp đồng`, Error workflow chạy |
| AI lỗi | Tiếp tục với kết quả quy tắc cố định (`AI rà soát` không dừng luồng) |
| Lưu bản đã ký lỗi (thư mục lưu không ghi được, hợp đồng có bản lưu hỏng) | Thử 3 lần; vẫn lỗi thì thư sau ký vẫn gửi, lần chạy kết thúc lỗi ở `Dừng vì lỗi sau ký` và Error workflow báo quản lý. Quản lý bấm "Lưu lại bản đã ký" |
| Thư xác nhận cho khách hoặc tin cho nhân viên lỗi | Ghi `/fail`, làm nốt phần còn lại rồi dừng ở `Dừng vì lỗi sau ký` |
| Backend từ chối vì hợp đồng đã đóng hoặc đổi trạng thái | `Đọc lại khi lỗi` xác nhận rồi `Kết thúc êm`, không gửi thư lỗi |
| Email, lưu nháp, phát link, đánh dấu trạng thái lỗi | Mỗi node thử lại, rồi lần chạy thất bại và Error workflow chạy. Hợp đồng không kẹt mãi: quản lý vẫn duyệt, từ chối, rút được trên web, và backend tự đóng khi quá hạn |
| Lần chạy đã chết (`resumeUrl` hết hạn, lần chạy bị xoá) | Backend tự làm phần còn lại: phát link và gửi thư ký, từ chối, lưu bản đã ký và gửi thư sau ký. Xem [nghiep-vu](../nghiep-vu/02-document-signing.md) mục 3 |

Chạy lại: tạo lại hợp đồng mới trên web admin (hợp đồng cũ đã quá hạn hoặc bị từ chối không dùng lại). Nếu n8n khởi động lại, lần chạy đang `waiting` được giữ trong database n8n và tiếp tục chờ.

## 6. Triển khai lên server

| Mục | Giá trị |
|---|---|
| Workflow id | `luong3Realestat0` |
| Credential | Header Auth `iYLrhsH8b8dDkZ0n`, Gemini `wU5LeG7gXaoUdMXQ`, SMTP `hfJ9bBGUGsjH8qDP`, Postgres `postgres_account_id` |
| Biến `.env` | `PUBLIC_WEB_URL`, `WEBHOOK_SECRET`, `MANAGER_EMAIL` |
| Cần bật trước | Sub-workflow `thongBaoNhanVien` |
| Cấu hình trong node `Cấu hình` | `backendUrl`, `webUrl`, `managerEmail` (lấy `MANAGER_EMAIL`, không có thì dùng địa chỉ ghi sẵn trong node) |
| Error workflow | Chọn `errorWfRealestat` trong Settings |

Hiện trạng:

- **Server:** [trien-khai.md mục 4](../trien-khai.md) ghi luồng 3 đã bật (bản `v0.3.0`).
- **Import khi có lần chạy đang chờ:** n8n giữ định nghĩa lúc bắt đầu chạy, nên lần chạy đang `waiting` tiếp tục theo bản cũ. Hợp đồng đang chờ ký khi import vẫn ký được theo luồng cũ. Backend mới vẫn chặn lần chạy cũ đóng nhầm hợp đồng chưa tới hạn (`409`).
- **Chưa kiểm trên server:** nhánh nhắc ký, hết hạn ký và hết hạn duyệt (cần chờ thật hoặc sửa mốc giờ của hợp đồng thử trong database).

## 7. Cách chạy thử

1. Cần một lead "Đã xem nhà" có ít nhất một buổi xem "Khách đã đến", và căn đang bán (điều kiện đầy đủ ở mục 4.1 của tài liệu nghiệp vụ). Trên web admin tạo hợp đồng đặt cọc cho lead đó.
2. Mong đợi: n8n Executions có một lần chạy luồng 3 ở trạng thái **waiting**; quản lý nhận email "[CẦN DUYỆT] Hợp đồng đặt cọc #<mã> - <tên khách>" có nhận xét AI.
3. Bấm link trong email, đăng nhập và duyệt trên web admin: trang báo "Đã duyệt và gửi link ký cho khách.", khách nhận email "Hợp đồng đặt cọc cần anh/chị ký".
4. Mở link ký, ký: khách nhận "Đã nhận hợp đồng đặt cọc anh/chị ký" có link xem lại, sale phụ trách nhận tin, quản lý nhận "[ĐÃ KÝ] ...", lần chạy chuyển sang **success**.
5. Thử từ chối với hợp đồng khác: sale phụ trách nhận tin kèm lý do, hợp đồng "Bị từ chối".
6. Để thử nhánh hết giờ mà không chờ: các node chờ lấy giờ từ backend, nên dùng database thử và rút ngắn `APPROVAL_MS`, `REMIND_AFTER_MS`, `SIGN_VALID_DAYS` trong `contracts.service.ts`. Đổi riêng giờ trong workflow thì backend trả `409` vì chưa tới hạn.
