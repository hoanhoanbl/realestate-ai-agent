## Context

Báo cáo ngày 16/12/2026 kiểm tra commit `b190207`. Các ca L2/L9 ở trang 9 quan sát quyết định bắt đầu gửi, còn các ca L1b/L5 ở trang 15 dùng kênh giả lập. Trang 14 tái hiện tỷ lệ 150% từ dữ liệu mẫu. Thiết kế này dùng các tình huống đó làm ca hồi quy.

Backend giữ trạng thái nghiệp vụ. L2 và L9 dùng `followup_tasks` để nhận việc và lưu tiến độ, L5b dùng `feedback_work` và `feedback_work_alerts`. FE-50 đã ghi `VIEWING_CONFIRMATION_SENT` ở L1b. FE-54 (#101) bổ sung điều kiện dùng sự kiện đó ở L2 và FE-56 (#93) cung cấp giao diện duyệt thư L9.

## Goals / Non-Goals

**Goals**

- Giữ đủ L1, L1b, L2, L3, L4, L5, L5b, L6, L6b, L9, Thông báo nhân viên và Error. Gỡ mã, cấu hình và hành vi marketing đang phục vụ trực tiếp.
- Cho backend quyết định điều kiện gửi theo trạng thái mới nhất và giúp người vận hành khôi phục sau lỗi dựa trên bằng chứng của từng lần gửi.
- Kiểm chứng các luồng bằng tình huống giả lập lỗi, và dùng dữ liệu nghiệp vụ có định nghĩa nhất quán cho báo cáo.

**Non-Goals**

- Thay đổi lịch chăm sóc theo bậc của FE-45, quy tắc mời đặt lại của FE-46 hoặc nghiệp vụ giá và lưu bản ký của FE-48/49.
- Mở rộng hàng chờ sự kiện ngoài L5 trong đợt này, tích hợp cổng thanh toán, thay đổi điều kiện đánh dấu `SOLD`, hoặc mở kênh gửi mới.
- Xóa vật lý dữ liệu marketing lịch sử, chỉnh sửa PDF gốc hoặc đánh giá lại độ chính xác mô hình AI.

## Decisions

### 1. Tách quyền nhận thư chăm sóc khỏi marketing

L9 tiếp tục tạo việc nội bộ ngay cả khi khách chưa đồng ý nhận thư. Việc gửi thư cần một lựa chọn riêng, mặc định tắt, do chính khách xác nhận cho mục đích chăm sóc hồ sơ tại địa chỉ hiện tại. Dùng form đặt lịch và đường tự phục vụ có xác thực phù hợp để ghi nhận hoặc rút quyền. Lưu thời điểm, nguồn, phiên bản nội dung đồng ý và địa chỉ đã xác nhận. Khi email đổi hoặc khách rút quyền, lần duyệt cũ mất hiệu lực. Khách hiện có bắt đầu ở trạng thái chưa cấp quyền mới. Cờ `consent_marketing` cũ chỉ phục vụ lưu trữ lịch sử. Giữ quyền xử lý dữ liệu cá nhân và thư nghiệp vụ đặt lịch/hợp đồng theo quy tắc hiện hành.

Gỡ workflow và webhook L7/L8, điểm và tracking Mautic, form/route newsletter, các nhánh nuôi dưỡng trong L2, số liệu chiến dịch ở L4, API chuyên dùng, và phụ thuộc Compose, Caddy, CI, Dockerfile, env mẫu và script kiểm tra. Phối hợp FE-46 khi sửa L2 để giữ nhánh L5b. Dừng nhận và gửi các tác vụ marketing lịch sử còn chờ. Đối soát riêng ca đã bắt đầu mà chưa rõ kết quả, bảo toàn lịch sử và kiểu dữ liệu cần để đọc các bản ghi cũ. Cách này cho phép tháo tích hợp khỏi hệ thống đang chạy và vẫn tra được lịch sử.

### 2. Dùng quy tắc backend chung ở thời điểm quyết định gửi

- **L9:** lưu căn cứ theo loại nháp, phiên phân công và ngữ cảnh nghiệp vụ đã dùng để tạo nháp. Kiểm tra nhất quán lúc mở link, duyệt, nhận việc gửi và ngay trước gọi SMTP. Với REACH, chặn khi đã liên hệ được hoặc đã chốt lịch. Với QUIET, chặn khi sự kiện nghiệp vụ mới làm mất căn cứ, có lịch mở, việc phản hồi mở hoặc hợp đồng hiệu lực. Giữ các điều kiện người phụ trách, bậc mới hơn, trạng thái hồ sơ, địa chỉ và quyền nhận. Khi so sánh căn cứ, bỏ qua đúng sự kiện `LADDER_APPROVED` do chính lần duyệt đó tạo ra. Ghi chú nội bộ đơn thuần trong ca REACH đối chứng vẫn cho phép gửi. Dùng kiểm tra trong giao dịch ở các điểm ghi và đưa lý do về FE-56 để sale có thể xử lý.
- **L2:** dùng cùng điều kiện tại truy vấn chọn việc và lúc bắt đầu gửi. Mỗi lần nhắc gắn với `viewingId` và giờ hẹn. Đọc lại tình trạng căn và lịch. Căn `SOLD`, lịch hủy, giờ cũ và yêu cầu đổi lịch còn mở phải bị loại. Lưu việc đổi giờ theo buổi xem, có người phụ trách và hạn xử lý theo giờ làm việc. Yêu cầu trùng đang mở dùng lại cùng việc. Khi xử lý xong, lịch hiện hành được xét lại theo quy tắc FE-54. Dùng `VIEWING_CONFIRMATION_SENT` đúng buổi và giờ, với mốc 24 giờ theo FE-54. Thư báo đã nhận yêu cầu của L1 giữ ý nghĩa hiện tại.

Đặt chính sách ở backend giúp n8n lấy quyết định và lý do từ cùng nguồn nghiệp vụ. Phép kiểm tra cuối diễn ra ngay trước gửi. Mọi thay đổi phát sinh sau khi nhà cung cấp đã tiếp nhận được xử lý theo quy trình đối soát.

### 3. Lưu kết quả gửi theo từng hành động

Tận dụng trạng thái và màn hình đối soát đang có của follow-up tasks và feedback work. Mỗi hành động cần một khóa chống xử lý trùng, ví dụ loại thư cùng mã buổi xem và phiên bản giờ hẹn. Lưu mã đối tượng, mã lần chạy n8n, kênh, người nhận đã che thông tin, thời điểm gọi, biên nhận nếu có, và trạng thái/lý do. Hoàn tất lần ghi dữ liệu còn thiếu khi nhà cung cấp đã xác nhận tiếp nhận. Chỉ thử gửi lại một cách tự động khi đủ bằng chứng yêu cầu trước chưa được tiếp nhận hoặc kênh có cơ chế nhận diện yêu cầu trùng. Trường hợp mất phản hồi SMTP sau khi bắt đầu gửi chuyển `REVIEW`. Người đối soát cần ghi kết quả và căn cứ trước khi cho phép gửi lại.

- **L1b:** sau khi thư được tiếp nhận, dùng kết quả đã lưu để bù `CONFIRMED`, `APPROVED` và dấu gửi còn thiếu theo đúng buổi, giờ và phiên bản còn hợp lệ. Lịch đã thay đổi cần đối soát kết quả cũ. Nhánh duyệt bằng liên kết và nhánh quản trị đều gắn với buổi xem cụ thể.
- **L3:** đọc lại hợp đồng theo `contractId` sau khi thoát điểm chờ, trước nhắc ký hoặc hết hạn. Nếu đã ký, hoàn tất phần xác nhận còn thiếu theo trạng thái backend. Khi đã duyệt nhưng lần gửi thư ký thất bại rõ ràng, dùng lại hợp đồng và liên kết còn hiệu lực. Nhánh còn chờ ký kiểm tra hạn liên kết hiện hành trước khi gửi.
- **L5:** kết quả phân tích, cảnh báo quản lý và thư cảm ơn có trạng thái riêng theo phản hồi. Điểm từ hai sao trở xuống đủ để tạo cảnh báo quản lý kể cả nếu AI hoặc thư cảm ơn lỗi. L5b vẫn dùng phiên bản việc và người phụ trách hiện tại cho các thông báo nội bộ.

### 4. Thử hàng chờ sự kiện cho L5

Ghi phản hồi, `FEEDBACK_RECEIVED`, đúng một việc `feedback_work` và bản ghi chờ phát trong một giao dịch PostgreSQL. Backend phát sự kiện sau commit và phục hồi khi tiến trình khởi động lại. Dùng mã sự kiện ổn định gắn với mã phản hồi. Đánh dấu đã chuyển giao sau khi bên nhận có dấu tiếp nhận bền vững. Bên nhận phân biệt tác vụ đang xử lý, kết quả đã hoàn tất và kết quả gửi cần đối soát, để chạy lại chỉ hoàn tất phần còn thiếu. Giới hạn lượt phát, khoảng thử lại và ghi thời gian chờ cùng lý do khi việc cần người xử lý. Cách này bổ sung phần phát lại phân tích, cảnh báo và thư cảm ơn mà lượt quét L5b hiện chưa thực hiện.

### 5. Tách số xử lý trong kỳ khỏi chuyển đổi cùng nhóm

L4 đếm số khách được duyệt trong kỳ theo sự kiện, mỗi khách một lần cho từng chỉ tiêu. Đo tỷ lệ trên nhóm khách tạo trong kỳ, theo cùng mã khách trong cửa sổ bảy ngày tính từ lúc tạo. Chỉ hiển thị tỷ lệ cuối khi cả nhóm đã có đủ thời gian quan sát. Mẫu số bằng 0 hoặc nhóm chưa đủ ngày hiển thị trạng thái tương ứng. Giữ quy ước kỳ theo giờ Việt Nam và kiểm tra các trường hợp duyệt lại, biên kỳ và chuyển sale. Báo cáo hiệu suất theo sự kiện tiếp tục dùng người phụ trách tại thời điểm phát sinh.

Dùng thời điểm lập hợp đồng, thời điểm ký và `contracts.deposit_received_at` cho ba chỉ tiêu riêng. Số cọc ghi trên hợp đồng đã ký được gắn nhãn theo chứng từ ký. Chỉ tính số cọc ghi nhận thực thu khi có mốc xác nhận thu, và gọi rõ đây là số liệu ghi nhận trong hệ thống. Giữ phần tổng hợp số liệu và nội dung dự phòng khi AI không trả kết quả.

## Risks / Trade-offs

- **Thay đổi schema với `synchronize: true`** — Dùng nâng cấp bổ sung và thử trên DB có dữ liệu cũ. Giữ ánh xạ hoặc sao lưu dữ liệu bị ngừng dùng trước khi đổi entity. Thử đường nâng cấp và phục hồi bản sao trước khi phát hành.
- **Mất phản hồi sau khi hệ thống ngoài tiếp nhận** — Cơ chế nhận việc giảm xử lý trùng giữa các worker. Biên nhận và trạng thái `REVIEW` xử lý trường hợp kênh gửi chưa trả kết quả rõ ràng.
- **L9 tự mất hiệu lực do mốc duyệt** — Lưu liên kết giữa lần duyệt và sự kiện do lần đó tạo. Có ca đối chứng ngay trước và sau duyệt.
- **Báo cáo mới lệch với số cũ** — Gắn nhãn, kỳ quan sát và nguồn cho từng chỉ tiêu. Bảo toàn báo cáo đã lưu và ghi rõ định nghĩa ở báo cáo mới.
- **Thay đổi đồng thời cùng FE-46/54/56** — Reconcile trên `dev` trước khi triển khai. Bổ sung phần thiếu vào cùng điểm xử lý, rồi chạy chung ca hồi quy.

## Migration Plan

1. Kiểm kê cấu hình và bản workflow đang triển khai. Xuất bản sao cấu hình và sao lưu dữ liệu cần cho rollback. Tắt L7/L8 và các lịch/đăng ký chiến dịch liên quan trước khi phát hành bản đã gỡ tích hợp.
2. Chạy nâng cấp dữ liệu theo thứ tự backend cần. Kiểm tra dữ liệu nghiệp vụ và các tác vụ cũ trước khi deploy backend và web. Import bản workflow cập nhật trong trạng thái tắt theo thứ tự luồng con trước, luồng gọi sau.
3. Chạy toàn bộ ca chặn gửi, khôi phục và báo cáo bằng dữ liệu giả với kênh thử. Kiểm tra hành trình khách qua các luồng lõi và tích hợp FE-54/56. Sau đó mới bật tác vụ định kỳ và kênh gửi của release.
4. Nếu cần rollback, tạm dừng workflow bị ảnh hưởng. Đối soát các lần gửi dở trước khi khôi phục bản workflow tương thích. Giữ marketing ở trạng thái tắt và bảo toàn dấu gửi, hàng chờ cùng dữ liệu mới. Kiểm tra tác động schema trước khi chạy lại backend cũ.

## Open Questions

- Trước khi nghiệm thu trên VPS, xác nhận kênh SMTP đang dùng trả loại biên nhận nào và người phụ trách sẽ đối soát bằng màn hình hoặc nhật ký nào.
- Đối chiếu với chủ nghiệp vụ nội dung lựa chọn nhận thư chăm sóc và người nhận việc đổi lịch khi sale vắng. Thiết kế mặc định giao cho sale hiện tại, chuyển quản lý khi hồ sơ chưa có sale.
