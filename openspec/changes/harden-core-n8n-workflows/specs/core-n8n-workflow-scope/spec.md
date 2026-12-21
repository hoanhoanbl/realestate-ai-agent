## ADDED Requirements

### Requirement: Vận hành đủ workflow nghiệp vụ

Release MUST cung cấp L1, L1b, L2, L3, L4, L5, L5b, L6, L6b, L9, Thông báo nhân viên và Error. Đặt lịch, ký hợp đồng, chăm sóc hồ sơ và phân tích bán hàng SHALL chạy với các phụ thuộc nghiệp vụ tương ứng khi dịch vụ marketing đã được gỡ.

#### Scenario: Hành trình xem nhà độc lập với marketing

- **WHEN** khách đặt lịch qua web hoặc Telegram, sale duyệt và điểm danh, khách gửi phản hồi và sale chọn xem tiếp
- **THEN** hệ thống SHALL giữ mã khách, tạo việc phản hồi và tạo đúng một mã buổi xem mới khi sale xác nhận
- **AND** L1 mới, L5b và báo cáo L4 SHALL xử lý được dữ liệu của hành trình này

#### Scenario: Nghiệp vụ ký và thông báo còn sử dụng được

- **WHEN** nhân viên lập hợp đồng hợp lệ và khách ký, hoặc một workflow lõi thất bại
- **THEN** hệ thống SHALL tiếp tục cập nhật trạng thái ký và phát cảnh báo vận hành qua các kênh đã cấu hình

### Requirement: Ngừng các hành động marketing

Hệ thống MUST ngừng L7/L8, đồng bộ và điểm Mautic, theo dõi hành vi, newsletter và nuôi dưỡng theo chiến dịch. Giao diện, endpoint, cấu hình triển khai và báo cáo vận hành SHALL loại phần tương ứng. Tác vụ marketing cũ SHALL dừng thực hiện hành động mới và dữ liệu lịch sử SHALL được bảo toàn.

#### Scenario: Hồ sơ thay đổi sau khi gỡ tích hợp

- **WHEN** điểm AI hoặc trạng thái hồ sơ thay đổi, kể cả với hồ sơ từng liên kết Mautic
- **THEN** workflow lõi SHALL lưu kết quả mà không gửi dữ liệu sang Mautic
- **AND** hồ sơ SHALL tiếp tục được theo dõi theo các quy tắc nghiệp vụ lõi

#### Scenario: Tác vụ chiến dịch cũ còn trong hàng chờ

- **WHEN** L2 chạy và gặp tác vụ marketing từ phiên bản cũ
- **THEN** tác vụ SHALL không tạo lượt gửi hoặc đồng bộ mới
- **AND** dữ liệu lịch sử và dấu vết cần để đối soát SHALL đọc được

### Requirement: Quyền nhận thư chăm sóc theo hồ sơ

Thư L9 do sale duyệt MUST có sự đồng ý riêng của khách, gắn với địa chỉ nhận hiện tại, được lưu cùng nguồn và thời điểm xác nhận. Lựa chọn mặc định SHALL là chưa đồng ý, kể cả với khách đã có cờ marketing. Khách SHALL có cách cấp và rút quyền. Thông báo nội bộ và những thư nghiệp vụ về lịch, phản hồi hoặc hợp đồng SHALL tiếp tục theo điều kiện của từng luồng.

#### Scenario: Khách có cờ marketing cũ

- **WHEN** một hồ sơ có cờ marketing cũ và chưa xác nhận quyền nhận thư chăm sóc
- **THEN** L9 SHALL tiếp tục giao việc nội bộ cho sale khi đến hạn
- **AND** thao tác gửi thư SHALL bị chặn

#### Scenario: Khách đổi địa chỉ hoặc rút quyền

- **WHEN** khách đã cấp quyền rồi đổi email hoặc rút quyền trước khi gửi
- **THEN** yêu cầu gửi cũ SHALL bị chặn
- **AND** địa chỉ mới SHALL cần xác nhận riêng trước khi nhận thư L9
