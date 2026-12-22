## Why

Báo cáo đánh giá n8n ngày 16/12/2026 khảo sát đúng bản `dev` tại `b190207`. Báo cáo ghi nhận nháp L9 đã lỗi thời vẫn được phép bắt đầu gửi, thư nhắc L2 có thể đi khi căn đã bán, lỗi thư cảm ơn làm mất cảnh báo L5, và phép tính L4 có thể cho tỷ lệ chuyển đổi 150%. Dự án cần xử lý các lỗi này và kết thúc phần tích hợp marketing theo phạm vi đã chốt.

## What Changes

- **P0 · L9 và L2.** Kiểm tra lại ngữ cảnh đã tạo thư tại thời điểm xử lý. Chặn nháp L9 hết căn cứ và nhắc lịch L2 khi căn đã bán, lịch đã đổi hoặc khách đang chờ xử lý yêu cầu đổi giờ. Tích hợp trang duyệt thư FE-56 (#93) và quy tắc bỏ nhắc thừa FE-54 (#101).
- **P0 · L5, L1b và L3.** Tách cảnh báo phản hồi xấu khỏi thư cảm ơn. Ghi kết quả từng hành động gửi để lần chạy sau có thể bù trạng thái L1b. L3 đọc lại hợp đồng trước khi nhắc ký hoặc xử lý hết hạn.
- **P1 · Khôi phục tác vụ.** Thử cơ chế lưu sự kiện cùng giao dịch nghiệp vụ ở L5 để phát lại khi n8n gián đoạn. Nhân viên có thể đối soát các lần gửi chưa rõ kết quả.
- **P1 · Báo cáo L4.** Tách số hồ sơ xử lý trong kỳ khỏi tỷ lệ chuyển đổi cùng nhóm khách. Báo cáo riêng mốc lập hợp đồng, ký và ghi nhận thực thu cọc.
- **BREAKING · Gỡ tích hợp marketing.** Gỡ L7/L8, đồng bộ và điểm Mautic, tracking, newsletter, chuỗi nuôi dưỡng và cấu hình phục vụ các phần này. Giữ 12 workflow gồm L1, L1b, L2, L3, L4, L5, L5b, L6, L6b, L9, Thông báo nhân viên và Error. L9 tiếp tục tạo việc cho sale. Thư chăm sóc do sale duyệt cần quyền nhận riêng của khách, được thu thập cho mục đích đó.

## Capabilities

### New Capabilities

- `core-n8n-workflow-scope` — Phạm vi 12 workflow, gỡ tích hợp marketing và xác định quyền nhận thư chăm sóc L9.
- `customer-notification-validity` — Kiểm tra điều kiện gửi thư L2 và L9 theo dữ liệu tại thời điểm hành động.
- `workflow-delivery-recovery` — Phục hồi và đối soát L1b, L3, L5, bao gồm phát lại sự kiện phản hồi.
- `sales-funnel-metrics` — Định nghĩa lượt xử lý, tỷ lệ cùng nhóm khách, và các mốc hợp đồng và thu cọc.

### Modified Capabilities

- `staff-customer-entry` — Bỏ trường nhận bản tin và gợi ý bất động sản trên form nhập khách.
- `bot-lead-capture` — Bỏ kỳ vọng tạo cờ marketing trong nghiệp vụ bot tiếp nhận khách. Cuộc hội thoại bot chỉ thu thông tin cần để nhân viên liên hệ.

## Impact

- Backend NestJS và PostgreSQL, tập trung ở `followups`, `viewings`, `feedback`, `contracts`, `leads` và `reports`. Có thay đổi dữ liệu bổ sung cho quyền nhận thư, đối soát và phát lại.
- Web khách và admin, gồm form đặt lịch, nhập khách, duyệt thư FE-56, dashboard, trang khách và báo cáo.
- n8n, Docker Compose, reverse proxy, biến môi trường mẫu, cấu hình build, tài liệu nghiệp vụ và triển khai. Các endpoint và webhook chuyên dùng cho marketing sẽ ngừng hoạt động.
- Tích hợp phần đã có trong `journey-followup-ladder` và `fe50-n8n-small-fixes`. FE-46 tiếp tục phụ trách mời hẹn lại sau vắng mặt. Việc soạn và lưu bản ký thuộc FE-48/49. Change này xử lý độ tin cậy của việc gửi và khôi phục.
