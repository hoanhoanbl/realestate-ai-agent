## ADDED Requirements

### Requirement: Đối soát theo từng hành động gửi

Hệ thống SHALL lưu khóa tác vụ, mã đối tượng nghiệp vụ, mã lần chạy, người nhận đã che thông tin, trạng thái, lý do và biên nhận khi có. Hệ thống SHALL ghi nhận kết quả chưa xác định dưới trạng thái `REVIEW` và yêu cầu ghi kết quả đối soát trước khi cho gửi lại nếu kênh không hỗ trợ chống gửi trùng.

#### Scenario: Nhà cung cấp có thể đã nhận nhưng mất phản hồi

- **WHEN** kết nối ngắt sau khi bắt đầu gửi và chưa có bằng chứng kết quả
- **THEN** hệ thống SHALL đưa việc vào danh sách đối soát và giữ bằng chứng lần gọi
- **AND** việc SHALL không tự động gửi lại khi chưa có căn cứ an toàn

### Requirement: L1b bù trạng thái sau khi thư đã được tiếp nhận

L1b SHALL gắn kết quả gửi với đúng mã buổi xem và phiên bản giờ hẹn. Khi đã xác nhận thư được tiếp nhận, chạy lại SHALL hoàn tất cập nhật nghiệp vụ còn thiếu cho phiên bản còn hợp lệ.

#### Scenario: Cập nhật CONFIRMED thất bại sau gửi

- **WHEN** thư chốt lịch đã được tiếp nhận và cập nhật `CONFIRMED` hoặc ghi lịch sử thất bại
- **THEN** lần phục hồi SHALL ghi bù trạng thái và sự kiện còn thiếu đúng một lần
- **AND** không có lượt gửi thứ hai cho cùng phiên bản

### Requirement: L3 đối chiếu trạng thái ký sau điểm chờ

L3 MUST đọc lại trạng thái hợp đồng, thời hạn và kết quả gửi trước khi nhắc hoặc xử lý hết hạn. Lần gửi lại hợp lệ SHALL dùng cùng hợp đồng và liên kết hiện hành còn hiệu lực.

#### Scenario: Backend lưu chữ ký trong lúc n8n chờ

- **WHEN** hợp đồng đã ký và tín hiệu tiếp tục tới n8n thất bại
- **THEN** lần chạy tiếp theo SHALL nhận ra hợp đồng đã ký
- **AND** hệ thống SHALL không gửi thư nhắc ký hoặc đánh dấu hợp đồng hết hạn

### Requirement: L5 cảnh báo và gửi cảm ơn độc lập

L5 SHALL ghi kết quả riêng cho phân tích, cảnh báo và thư cảm ơn, mỗi kết quả gắn với mã phản hồi. Phản hồi từ hai sao trở xuống MUST tạo cảnh báo quản lý kể cả khi AI hay thư cảm ơn gặp lỗi.

#### Scenario: Phản hồi một sao và hỏng kênh thư cảm ơn

- **WHEN** khách gửi phản hồi một sao và thư cảm ơn thất bại
- **THEN** quản lý SHALL nhận đúng một cảnh báo với kênh cảnh báo đang hoạt động
- **AND** trạng thái thư cảm ơn SHALL được lưu để xử lý riêng

### Requirement: L5 phát lại phản hồi đã lưu

Hệ thống SHALL ghi phản hồi, việc chăm sóc và sự kiện chờ phát trong cùng giao dịch. Khi dịch vụ trở lại, hệ thống SHALL dùng lại cùng mã sự kiện và phục hồi các bước còn thiếu dựa vào trạng thái từng hành động.

#### Scenario: n8n tắt khi nhận phản hồi

- **WHEN** một phản hồi được lưu lúc n8n không chạy và n8n sau đó hoạt động lại
- **THEN** hệ thống SHALL có đúng một việc chăm sóc cho phản hồi
- **AND** sự kiện SHALL được phát lại, có dấu tiếp nhận, và hoàn thành các bước còn thiếu mà không tạo tác vụ trùng
