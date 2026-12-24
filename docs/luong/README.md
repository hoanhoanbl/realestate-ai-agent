# Tài liệu các luồng n8n

Hệ thống có **12 workflow n8n lõi** (đã gỡ bỏ hoàn toàn phần mở rộng marketing/Mautic L7 và L8 trong change `harden-core-n8n-workflows`), file JSON ở `n8n-workflows/`. Mỗi workflow có một tài liệu trong thư mục này, viết theo cùng một khung để người đọc biết tìm thông tin ở đâu.

Quy tắc nghiệp vụ (khi nào áp dụng, ai xử lý, khách thấy gì) nằm ở [docs/nghiep-vu/](../nghiep-vu/). Tài liệu luồng **chỉ link sang đó**, không chép lại. Cách đưa workflow lên server, credential và biến `.env` nằm ở [trien-khai.md](../trien-khai.md); mục "Triển khai lên server" của mỗi luồng chỉ ghi phần riêng của luồng đó.

## Bảng các luồng (12 workflow lõi)

Toàn bộ 12 workflow sau phục vụ trực tiếp 4 vế đề tài (Visits, Document signing, Lead follow-up, Sales analytics) và hạ tầng thông báo/báo lỗi. Các luồng Mautic (L7, L8) và nhánh nuôi dưỡng marketing trong L2 đã được gỡ bỏ hoàn toàn; dữ liệu lịch sử trong database vẫn được giữ nguyên để đối chiếu.

| Luồng | Việc chính | Kích hoạt | Id trên server | Tài liệu | Ghi chú hiện trạng |
|---|---|---|---|---|---|
| 1 | Nhận đặt lịch, chấm điểm AI, báo sale duyệt | Webhook `viewing-requested` | `prt5invo7qugQx74` | [luong-1-dat-lich.md](luong-1-dat-lich.md) | Ổn định |
| 1b | Chốt hoặc đổi giờ xem nhà do nhân viên làm tay | Webhook `viewing-admin-action` | `luong1bRealestat` | [luong-1b-chot-lich-thu-cong.md](luong-1b-chot-lich-thu-cong.md) | Đã tích hợp `l1b-prepare` / `l1b-finalize`, dấu gửi theo buổi & giờ hẹn (`delivery_actions`) và bù `CONFIRMED` / `APPROVED` / `VIEWING_CONFIRMATION_SENT` |
| 2 | Follow-up tự động theo giờ | Mỗi giờ (và chạy tay) | `luong2Realestat0` | [luong-2-follow-up.md](luong-2-follow-up.md) | Đã tích hợp FE-54 (24h), chặn căn `SOLD`, tạm hoãn khi có yêu cầu đổi giờ mở, gỡ toàn bộ nhánh Mautic, giữ nhánh L5b. FE-46 mời hẹn lại đang chờ nghiệm thu |
| 3 | Hợp đồng và đặt cọc | Webhook `contract-requested` | `luong3Realestat0` | [luong-3-hop-dong.md](luong-3-hop-dong.md) | Đã đọc lại `GET /contracts/:id/l3-state` trước khi nhắc ký hoặc đóng hết hạn; ghi nhận `delivery_actions` chống gửi lặp. FE-49: tạo PDF, tính mã băm và lưu bản ký trước thư sau ký ([02 mục 5](../nghiep-vu/02-document-signing.md)) |
| 4 | Báo cáo tuần bằng AI | 8 giờ sáng thứ Hai, webhook `report-requested` | `luong4Realestat0` | [luong-4-bao-cao.md](luong-4-bao-cao.md) | Đã tách sản lượng kỳ khỏi tỷ lệ cùng nhóm 7 ngày (`POST /reports/funnel-metrics`), tách 3 mốc lập/ký/xác nhận thu cọc, gỡ mục Mautic |
| 5 | Phân tích cảm nhận sau buổi xem | Webhook `feedback-submitted` | `luong5Realestat0` | [luong-5-cam-nhan.md](luong-5-cam-nhan.md) | Đã nhận `eventId` từ outbox bền vững, tách song song 4 nhánh (AI, L5b, cảnh báo quản lý, thư cảm ơn) và đối soát `delivery_actions` |
| 6 | Bot Telegram tư vấn khách (AI Agent) | Webhook `telegram-khach` | `luong6Realestat0` | [luong-6-telegram-agent.md](luong-6-telegram-agent.md) | Đã bỏ mọi thu thập đồng ý marketing |
| 6b | Nạp tri thức vào kho vector cho bot | 2 giờ sáng mỗi ngày (và chạy tay) | `luong6bRagNap001` | [luong-6b-nap-tri-thuc.md](luong-6b-nap-tri-thuc.md) | Ổn định (đã bật retry) |
| 9 | Chăm khách theo bậc, sale duyệt thư, đóng STALE | Mỗi giờ 08:00–20:00; webhook khi sale duyệt | `luong9FollowupLadder` | [luong-9-follow-up-bac.md](luong-9-follow-up-bac.md) | Đã thống nhất kiểm tra REACH/QUIET, dùng quyền nhận thư L9 riêng gắn email, tích hợp FE-56 (`/duyet-thu/[token]`) và đối soát SMTP |
| Thông báo | Gửi tin cho nhân viên (email, Telegram, push) | Luồng khác gọi | `thongBaoNhanVien` | [thong-bao-nhan-vien.md](thong-bao-nhan-vien.md) | Sub-workflow lõi — phải import và publish trước các luồng gọi |
| Theo dõi phản hồi (L5b) | Giao thông báo việc mới, nhắc sale, báo quản lý | L2/L5 gọi; chạy tay để test | `feedbackWorkNotifications` | [luong-5-theo-doi-sau-phan-hoi.md](luong-5-theo-doi-sau-phan-hoi.md) | Sub-workflow lõi — phải import và publish trước L2 và L5 |
| Error | Báo quản lý khi một luồng khác lỗi | Luồng khác lỗi | `errorWfRealestat` | [error-workflow.md](error-workflow.md) | Sub-workflow lõi — báo email và Telegram độc lập |

Bảng "Kích hoạt" và id lấy từ [trien-khai.md](../trien-khai.md) mục 4. Nếu hai nơi khác nhau, file JSON trong repo là bản đúng.

L4 mở rộng local 12/11/2026: [hiệu suất sale gọn và hiệu quả từng căn nhà](luong-4-sale-va-can-nha.md), có API `/reports/breakdowns`, cấu trúc dữ liệu và checklist cho bạn n8n. Cần deploy backend trước khi import JSON mới; chưa nghiệm thu server.

## Khung chung

Mỗi tài liệu luồng mở đầu bằng tên file JSON và cách kích hoạt, rồi có các mục sau (luồng nào không có nội dung cho một mục thì ghi "Không có" thay vì bỏ mục, để người đọc không phải đoán):

1. **Làm gì trong thực tế.** Vài dòng cho người chưa biết hệ thống: việc ngoài đời mà luồng thay cho người làm.
2. **Ai tham gia.** Khách, sale, quản lý, hệ thống ngoài (Gemini, Mautic, Telegram, email).
3. **Từng bước.** Theo thứ tự chạy, bám theo các nhóm node trong workflow. Quy tắc nghiệp vụ thì link sang `nghiep-vu/`.
4. **Nối với hệ thống.** Ai gọi luồng này, luồng này gọi endpoint backend nào, gọi workflow con nào. Chi tiết hợp đồng API ở [api-contract.md](../api-contract.md).
5. **Khi lỗi thì sao.** Luồng dừng ở đâu, ai biết, làm sao chạy lại.
6. **Triển khai lên server.** Id workflow, credential và biến `.env` luồng cần, việc làm tay khi import lại, trạng thái đã kiểm tra hay chưa.
7. **Cách chạy thử.** Lệnh hoặc thao tác thử trên local, kèm kết quả mong đợi.

Điều gì chưa chạy thử trên n8n thật hoặc trên server thì ghi rõ "chưa kiểm trên server" ở mục 6, không viết như đã chắc chắn.

Các tài liệu cũ của luồng 2, 4, 5, 7, 8 có thêm mục riêng (ví dụ ca kiểm thử, giới hạn còn lại). Giữ các mục đó, đặt sau 7 mục chung.

## Quy ước trình bày

- Tên node trong tài liệu giống hệt tên hiển thị trong n8n (có dấu), để tìm được trong giao diện.
- Workflow chia thành các nhóm bằng sticky note ("Nhóm 1: ...") theo quy ước ở mục 6 của [tong-quan-du-an.md](../tong-quan-du-an.md). Phần "Từng bước" đi theo các nhóm này.
- Đường dẫn endpoint ghi dạng `/api/...` khi gọi backend, `/webhook/...` khi gọi n8n.
