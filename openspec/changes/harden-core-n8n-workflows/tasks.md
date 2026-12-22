## 1. Đối chiếu baseline và phần đang làm

- [x] 1.1 Đối chiếu `dev` với mốc `b190207`, xác nhận trạng thái FE-54 (#101), FE-56 (#93) và FE-46. Ghi phần đã merge và phần cần tích hợp vào ghi chú triển khai. Đồng bộ phạm vi với change `journey-followup-ladder` trước khi archive để hai change thống nhất về quyền nhận thư và việc gỡ marketing.
- [x] 1.2 Chuẩn bị fixture PostgreSQL/n8n cô lập và các kênh gửi giả lập. Ghi baseline cho năm ca L9 ở trang 9, các ca lịch L2, hai ca L1b/L5 ở trang 15 và đầu vào L4 có hai khách mới, ba khách được duyệt.

## 2. P0 · Kiểm tra gửi ở L9 và L2

- [x] 2.1 Thêm dữ liệu quyền nhận thư L9 theo `core-n8n-workflow-scope`. Chốt nội dung lựa chọn, thêm thao tác cấp/rút quyền qua web khách và chặn khi đổi địa chỉ. Thử nâng cấp DB có khách từng đồng ý marketing và xác nhận hồ sơ cũ mặc định chưa có quyền L9.
- [x] 2.2 Thống nhất kiểm tra căn cứ của REACH và QUIET ở mở link, duyệt, nhận việc gửi và bắt đầu gửi. Ghi lý do khi chặn và xử lý sự kiện `LADDER_APPROVED` của chính lần duyệt. Chạy năm ca trang 9 cùng các ca đổi sale, đổi email, ghi chú REACH và hợp đồng mới có hiệu lực.
- [x] 2.3 Tích hợp FE-56 và phần chuyển kết quả kiểm tra sang workflow L9. Thử ở 375 px các trạng thái còn hiệu lực, hết hiệu lực, thiếu quyền nhận, đã xử lý và bỏ qua. Hai tab duyệt đồng thời chỉ tạo một việc gửi. Thử mất phản hồi SMTP theo yêu cầu đối soát của mục 3.
- [x] 2.4 Tích hợp FE-54 với điều kiện căn và lịch ở cả selector và bước bắt đầu gửi. Chạy các ca `SOLD` trước quét, `SOLD` sau khi nhận việc, hủy, đổi giờ, dấu thư của giờ cũ và hai phía ranh giới 24 giờ. Giữ nhánh gọi L5b.
- [x] 2.5 Cho yêu cầu đổi giờ tạo hoặc cập nhật một việc mở theo buổi xem, gắn người phụ trách và hạn theo giờ làm việc. Thử yêu cầu lặp, hồ sơ chưa có sale, nhắc giờ cũ bị chặn và lịch hiện hành được xét lại sau khi xử lý.

## 3. P0 · Khôi phục gửi ở L1b, L3 và L5

- [x] 3.1 Mở rộng dấu kết quả gửi theo `workflow-delivery-recovery`, tái sử dụng các cơ chế hiện có khi đáp ứng yêu cầu. Ghi khóa hành động, mã nghiệp vụ, lần chạy, trạng thái và biên nhận. Cập nhật thao tác đối soát. Thử lỗi trước gửi, mất phản hồi sau khi tiếp nhận và ghi bù khi đã có biên nhận.
- [x] 3.2 Sửa L1b để lưu kết quả gửi theo buổi và giờ hẹn rồi bù `CONFIRMED`, `APPROVED` và dấu gửi còn thiếu. Chạy lỗi sau SMTP, lỗi ghi dấu gửi, chạy lại sau đổi giờ, duyệt từ trang quản trị và click link của buổi cũ. Hộp thư thử chỉ ghi một lượt cho mỗi phiên bản hợp lệ.
- [x] 3.3 Sửa L3 để đọc lại trạng thái trước nhắc ký hoặc hết hạn. Thử khách đã ký nhưng mất tín hiệu tiếp tục, khách còn chờ nhưng liên kết hết hạn và gửi lại trên hợp đồng còn hiệu lực sau lỗi gửi rõ ràng.
- [x] 3.4 Tách phân tích, cảnh báo quản lý và thư cảm ơn trong L5. Giữ L5b theo dõi việc phản hồi. Thử phản hồi một sao với AI lỗi hoặc thư cảm ơn lỗi và chứng minh chỉ có một cảnh báo nghiệp vụ từ mỗi phản hồi.

## 4. Gỡ tích hợp marketing

- [x] 4.1 Loại L7/L8, webhook đồng bộ, route và logic riêng của Mautic. Phối hợp FE-46 để gỡ nhánh nuôi dưỡng L2, dừng tác vụ marketing cũ còn chờ, giữ lịch sử và đối soát tác vụ cũ đang dở. Chạy thử nâng cấp trên bản sao DB có đủ các trạng thái lịch sử.
- [x] 4.2 Gỡ newsletter, tracking, điểm Mautic và cờ chọn nhận bản tin trên giao diện khách và admin. Cập nhật API web và đường nhập khách của bot/sale theo hai delta spec. Thử tiếp nhận bot, lưu lead thủ công và đặt lịch khi các cấu hình marketing vắng mặt.
- [x] 4.3 Dọn Compose, Caddy, Dockerfile, biến môi trường, CI và script dành riêng cho marketing. Xác nhận stack lõi dựng được từ cấu hình sạch và danh mục n8n đang dùng có đúng 12 workflow đã chốt.

## 5. P1 · Phát lại sự kiện phản hồi

- [x] 5.1 Lưu sự kiện chờ phát trong cùng giao dịch tạo phản hồi và việc `feedback_work`. Thử rollback giữa chừng và khởi động lại backend sau commit. Kiểm tra một phản hồi có đúng một việc và một mã sự kiện.
- [x] 5.2 Bổ sung bộ phát và dấu tiếp nhận bền vững cho L5. Dùng lại mã sự kiện khi thử lại và tiếp tục theo tiến độ từng hành động. Thử tắt n8n, mất phản hồi khi chuyển giao, phát trùng và lần gửi cần đối soát.

## 6. P1 · Chỉ số L4 và dữ liệu kiểm tra

- [x] 6.1 Tách lượng khách xử lý trong kỳ khỏi tỷ lệ cùng nhóm theo cửa sổ bảy ngày. Thử ví dụ hai khách mới, ba khách được duyệt trong kỳ với kết quả 50% cho nhóm có đúng một khách mới được duyệt. Bao phủ kỳ trống, kỳ chưa đủ ngày, duyệt lặp, biên kỳ và khách đổi sale.
- [x] 6.2 Tách ba mốc lập, ký và xác nhận thu cọc. Gỡ số liệu chiến dịch khỏi API và giao diện báo cáo. Đối chiếu L4, email báo cáo và web khi có hợp đồng đã ký chưa thu cọc và khi AI trả rỗng.
- [x] 6.3 Cập nhật fixture và script L2 theo quy tắc hiện hành. Tách ca tác vụ lịch sử khỏi ca chọn việc mới. Duy trì kiểm tra nhánh L5b và không khôi phục kỳ vọng WARM_NUDGE cũ.

## 7. Nghiệm thu và bàn giao

- [x] 7.1 Chạy lint, build, test backend và các kiểm tra JSON n8n trên bản tích hợp. Chạy hành trình đặt lịch, duyệt, điểm danh, phản hồi, việc sale, xem tiếp và hợp đồng. Giữ dấu vết theo mã khách, buổi xem, việc, lần chạy n8n và số lượt gửi giả lập.
- [x] 7.2 Cập nhật tài liệu nghiệp vụ, API, danh mục workflow và triển khai. Ghi điều kiện mở kênh thật, bước tắt marketing, thứ tự import và cách đối soát trước rollback. Thử quy trình nâng cấp hoặc phục hồi bằng dữ liệu sao lưu trước khi phát hành.
