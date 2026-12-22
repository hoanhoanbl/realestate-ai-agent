## ADDED Requirements

### Requirement: L9 kiểm tra hiệu lực của bản nháp

L9 SHALL đối chiếu căn cứ tạo nháp ở các bước mở liên kết, sale duyệt, nhận việc gửi và bắt đầu gửi. Việc thay đổi phiên phân công, bậc chăm sóc, trạng thái hồ sơ, địa chỉ hoặc quyền nhận SHALL vô hiệu yêu cầu không còn phù hợp. Với REACH, việc khách đã được liên hệ hoặc đã chốt lịch SHALL vô hiệu nháp cũ. Với QUIET, việc phát sinh lịch mở, việc phản hồi mở, hợp đồng hiệu lực hoặc hoạt động nghiệp vụ làm mất căn cứ SHALL vô hiệu nháp. Hệ thống SHALL báo trạng thái và lý do chặn.

#### Scenario: Hồ sơ thay đổi trước hoặc sau khi duyệt

- **WHEN** khách đã liên hệ hoặc đã chốt lịch trước khi duyệt nháp REACH, hay đã chốt sau khi duyệt và trước khi nhận việc gửi
- **THEN** L9 SHALL chặn bắt đầu gửi và trả lý do tương ứng

#### Scenario: Quyền gửi không còn hợp lệ

- **WHEN** khách rút quyền hoặc hồ sơ sang `DEPOSIT` trước khi duyệt
- **THEN** yêu cầu gửi SHALL bị chặn

#### Scenario: Bản nháp hợp lệ được duyệt lại từ hai tab

- **WHEN** một nháp còn căn cứ và có quyền nhận, bao gồm REACH chỉ có thêm ghi chú nội bộ, được xác nhận đồng thời
- **THEN** L9 SHALL tạo đúng một việc gửi và ghi một kết quả duyệt
- **AND** sự kiện duyệt của chính việc đó SHALL không làm nháp mất hiệu lực

### Requirement: L2 kiểm tra buổi xem trước khi nhắc

L2 SHALL kiểm tra lịch, căn và giờ hẹn khi chọn việc và trước khi bắt đầu gửi. Lịch hủy, giờ hẹn cũ hoặc căn `SOLD` MUST bị chặn. L2 SHALL áp dụng FE-54 với sự kiện thư chốt đúng mã buổi và giờ hẹn. Yêu cầu đổi giờ còn mở SHALL tạm hoãn nhắc lịch cũ, có người xử lý và thời hạn.

#### Scenario: Căn bán hoặc lịch thay đổi giữa các bước

- **WHEN** căn đã bán trước lượt quét hoặc chuyển `SOLD` sau khi nhận việc, hay buổi xem bị hủy hoặc đổi giờ
- **THEN** hệ thống SHALL chặn gửi cho lịch không còn hợp lệ
- **AND** lịch mới hợp lệ SHALL được xét riêng

#### Scenario: Dùng dấu gửi đúng buổi tại ranh giới 24 giờ

- **WHEN** thời điểm ghi nhận thư chốt nằm ngay trong hoặc ngay ngoài cửa sổ 24 giờ trước lịch
- **THEN** L2 SHALL cho kết quả theo FE-54
- **AND** sự kiện của giờ cũ hoặc buổi xem khác SHALL không chặn nhắc lịch hiện hành

#### Scenario: Khách xin đổi giờ nhiều lần

- **WHEN** khách gửi lại yêu cầu đổi giờ trong lúc yêu cầu cùng buổi đang mở
- **THEN** hệ thống SHALL giữ một việc điều phối có hạn và tạm hoãn thư nhắc giờ cũ
- **AND** sau khi việc được xử lý, L2 SHALL xét lịch hiện hành theo điều kiện nhắc thông thường
