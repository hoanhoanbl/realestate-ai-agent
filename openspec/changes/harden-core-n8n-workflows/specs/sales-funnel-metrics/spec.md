## ADDED Requirements

### Requirement: Báo cáo tách số xử lý và tỷ lệ cùng nhóm khách

L4 SHALL hiển thị số khách đã đạt từng mốc trong kỳ và tỷ lệ chuyển đổi cùng nhóm như hai chỉ tiêu riêng. Tỷ lệ SHALL dùng các mã khách tạo trong kỳ làm mẫu số và chỉ đếm các mã thuộc nhóm đó đạt mốc trong bảy ngày kể từ lúc tạo. Mỗi khách SHALL được tính một lần cho mỗi chỉ tiêu. Giao diện SHALL hiển thị trạng thái chưa có dữ liệu hoặc chưa đủ thời gian quan sát khi tương ứng.

#### Scenario: Khách từ kỳ trước được duyệt trong kỳ này

- **WHEN** kỳ đã đủ thời gian quan sát có hai khách mới và ba khách được duyệt trong kỳ, trong đó đúng một khách mới được duyệt trong cửa sổ bảy ngày
- **THEN** báo cáo SHALL hiển thị ba khách được duyệt trong kỳ và tỷ lệ chuyển đổi cùng nhóm là 50%

#### Scenario: Kỳ trống hoặc nhóm chưa đủ ngày

- **WHEN** kỳ không có khách mới hoặc có khách còn trong cửa sổ quan sát
- **THEN** báo cáo SHALL hiển thị trạng thái tương ứng thay cho tỷ lệ cuối

### Requirement: Báo cáo tách lập hợp đồng, ký và thực thu cọc

L4 SHALL dùng mốc lập, mốc ký và mốc xác nhận thu cọc theo dữ liệu hợp đồng để thống kê riêng ba chỉ tiêu. Giá trị cọc ghi trên hợp đồng ký SHALL có nhãn riêng với giá trị ghi nhận thực thu.

#### Scenario: Đã ký hợp đồng và chưa ghi nhận thu

- **WHEN** hợp đồng đã ký, có số tiền cọc và chưa có thời điểm xác nhận thu
- **THEN** báo cáo SHALL tính hợp đồng vào mốc ký của kỳ tương ứng
- **AND** khoản tiền SHALL không được tính vào phần thực thu
