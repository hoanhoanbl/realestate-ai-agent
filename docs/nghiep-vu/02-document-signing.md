# 02. Document signing: thương lượng, đặt cọc, ký và lưu trữ

Vế **Document signing** của đề tài (đề bài ghi *signature workflows and compliant archiving*): từ lúc khách muốn cọc đến lúc có hợp đồng đặt cọc đã ký, được quản lý duyệt và lưu trữ chống sửa. Đây là bước có rủi ro pháp lý và tiền, nên AI chỉ soạn và rà, **quản lý luôn là người duyệt**.

Thuộc hành trình: **giai đoạn 8 (thương lượng, làm nhẹ)** và **9 (đặt cọc, ký)**. Giai đoạn 10 (công chứng, sang tên) nằm ngoài hệ thống. Bản đồ hành trình và cách đọc nhãn: [vai-tro-va-trang-thai.md](vai-tro-va-trang-thai.md) mục 1. Trạng thái hợp đồng và căn: cùng file, mục 5.3 và 5.4.

Cập nhật lần cuối: 26/12/2026 (rút hợp đồng đã gửi, huỷ sau khi ký, tự đóng hợp đồng kẹt, gõ tên làm chữ ký).

## Tóm tắt các giai đoạn

| | GĐ8. Thương lượng | GĐ9a. Lập và duyệt hợp đồng | GĐ9b. Ký và lưu trữ | Sau ký |
|---|---|---|---|---|
| Mục tiêu | Ghi lại giá đã thoả thuận | Hợp đồng đúng căn, đúng tiền, đã được duyệt | Khách ký được từ xa; bản ký không sửa được | Chốt tiền cọc, khoá căn |
| Bắt đầu khi | Khách muốn cọc (cảm nhận "muốn đặt cọc" hoặc sale gọi) | Sale bấm "Lập hợp đồng" | Quản lý duyệt | Khách ký xong |
| Kết thúc khi | Có giá thoả thuận | Quản lý duyệt, từ chối, hoặc quá 48 giờ | Khách ký, quản lý rút, hoặc quá hạn | Căn "Đã bán", hoặc quản lý huỷ hợp đồng |
| Khách làm | Mặc cả với sale | | Ký trên `/ky/<mã>` | Xem lại, in bản ký `/hop-dong/<mã>` |
| Sale, quản lý làm | Sale thương lượng | Sale chọn căn, nhập tiền cọc. Quản lý duyệt hoặc từ chối | | Quản lý xác nhận "đã nhận tiền cọc", đánh dấu "đã bán" |
| Hệ thống tự động | | Giữ căn, AI soạn từ mẫu và rà nội dung, chờ quản lý, hết hạn tự trả căn | Gửi link ký, nhắc ký sau 48 giờ, hết hạn tự trả căn; tạo PDF, hash, lưu file | |
| Luồng n8n | | L3 | L3 | |
| Tình trạng | Ô giá thoả thuận **[Đang chạy]** | **[Đang chạy]** | Ký **[Đang chạy]**; lưu trữ **[Đang chạy]** (nền lưu file, mã băm, tải về từ FE-48; dựng PDF, luồng 3 tự lưu và nút "Lưu lại bản đã ký" từ FE-49) | **[Đang chạy]**, gồm huỷ sau khi ký |

```
 Lead VIEWED --sale Lập hợp đồng (chọn căn, tiền cọc)--> HĐ DRAFTING, căn RESERVED, lead DEPOSIT
                                                             |
                                  L3: AI soạn từ mẫu + rà nội dung (kẹt > 60s: Soạn lại / Huỷ)
                                                             v
                                                   HĐ PENDING_APPROVAL
                                       quản lý (tối đa 48 giờ)
                     +-----------------------+---------------------------+
                  duyệt                   từ chối                     quá 48 giờ
                     v                       v                           v
               HĐ SENT, link /ky       HĐ REJECTED                  HĐ EXPIRED
                     |                 lead về VIEWED, căn về AVAILABLE (nếu không còn HĐ khác)
        48 giờ chưa ký: nhắc; đủ 7 ngày: EXPIRED; quản lý rút: REJECTED
                     v
               HĐ SIGNED, lead SIGNED
                     |
          PDF + SHA-256 + lưu file + nhật ký (FE-49, trước khi gửi thư sau ký)
                     v
          Quản lý: "Đã nhận tiền cọc" -> đánh dấu căn SOLD
                     |
          Quản lý huỷ sau ký: HĐ CANCELLED, lead VIEWED, căn AVAILABLE
```

## Các mốc thời gian

| Mốc | Giá trị | Ở đâu |
|---|---|---|
| Hợp đồng kẹt ở "Đang soạn" thì được bấm "Soạn lại" | Sau 60 giây từ lúc tạo hoặc lần soạn lại trước | `REDRAFT_AFTER_SECONDS` trong `backend/src/contracts/contracts.service.ts` |
| Quản lý duyệt hợp đồng | 48 giờ | `APPROVAL_MS` trong `contracts.service.ts`; luồng 3 chờ tới đúng giờ backend trả |
| Nhắc khách ký | 48 giờ sau khi gửi link | `REMIND_AFTER_MS`, như trên |
| Link ký hết hiệu lực, hợp đồng hết hạn | 7 ngày sau khi gửi link | `SIGN_VALID_DAYS`, như trên |
| Giữ căn cho khách | 30 ngày từ lúc tạo hợp đồng, ghi trong hợp đồng và hiện trên trang chi tiết | `HOLD_DAYS`, cột `contracts.hold_until` |
| Backend quét hợp đồng kẹt | Mỗi 15 phút: đóng hợp đồng chờ duyệt quá 49 giờ, chờ ký quá hạn link, đang soạn quá 24 giờ | `contract-sweep.service.ts` |

Lượt quét là lưới an toàn khi lần chạy n8n đã chết: đóng hợp đồng, trả khách và căn, báo sale phụ trách.

## 1. Thương lượng **[Đang chạy]**

Thương lượng giá, tiến độ thanh toán, nội thất, ngày bàn giao là việc của sale với khách, hệ thống không mô phỏng từng vòng mặc cả. Hệ thống chỉ ghi **kết quả**:

| Quy tắc | Nội dung |
|---|---|
| Ô "Giá thoả thuận" | Nhập khi lập hợp đồng. Không nhập thì hiểu là giá niêm yết của căn |
| Lưu ở đâu | Cột `contracts.agreed_price`; giá niêm yết của căn giữ nguyên |
| Nhật ký | Mỗi lần lập hợp đồng có giá thoả thuận ghi sự kiện `CONTRACT_PRICE_AGREED` nêu mã hợp đồng, hai mức giá và người lập. Không có API sửa giá: muốn đổi thì huỷ hợp đồng đang soạn rồi lập lại |
| Tiền cọc | Không lớn hơn giá thoả thuận khi có, không thì không lớn hơn giá căn. Sai thì `400` "Tiền đặt cọc không được lớn hơn giá thoả thuận" (hoặc "giá căn nhà"). Giá và tiền cọc tối đa 1.000 tỷ đồng |
| Báo cáo (đề xuất) | Chênh lệch giá niêm yết và giá thoả thuận dùng cho phân tích ([04-sales-analytics.md](04-sales-analytics.md)) |

Báo cáo chênh lệch giá **làm sau**, dựa vào sự kiện `CONTRACT_PRICE_AGREED`.

Văn bản hợp đồng do luồng 3 soạn: điều khoản giá có hai dòng "Giá thoả thuận" và "Giá niêm yết (đối chiếu)", phần trăm cọc tính theo giá thoả thuận; rà soát bằng quy tắc cố định cảnh báo khi giá thoả thuận lệch quá 20% so với giá niêm yết. Trang ký của khách, trang chi tiết hợp đồng của nhân viên hiện giá thoả thuận kèm giá niêm yết; hợp đồng không có giá thoả thuận hiện và soạn như trước. Chi tiết kỹ thuật: change `fe48-fe49-contract-price-archive`.

## 2. Lập hợp đồng **[Đang chạy]**

Sale hoặc quản lý bấm **Lập hợp đồng** trên trang chi tiết lead.

### 2.1. Chọn căn và tiền cọc

- Khách đã đến xem từ hai căn trở lên thì trang lead có **ô chọn căn**, liệt kê mỗi căn khách đã đến một dòng, buổi mới nhất trước. Mặc định là căn của buổi xem đã đến gần nhất.
- Tiền cọc gợi ý là **10% giá căn được chọn**; sale sửa được.
- Gọi API không kèm căn thì lấy căn của buổi xem đã đến gần nhất. Buổi xem sau đó bị huỷ hay không đến không đổi căn.

### 2.2. Điều kiện

| Điều kiện | Sai thì người dùng thấy |
|---|---|
| Lead "Đã xem nhà" | "Chỉ tạo hợp đồng cho khách đã xem nhà (trạng thái VIEWED)" |
| Khách có ít nhất một buổi xem "Khách đã đến" | "Khách chưa có buổi xem nào đã đến, chưa lập hợp đồng được" |
| Sale chọn căn nào thì khách phải đã đến xem đúng căn đó | "Khách chưa đến xem căn này, chưa lập hợp đồng cho căn này được" |
| Khách chưa có hợp đồng nào còn hiệu lực (kể cả khi hai người lập cùng lúc) | "Khách này đã có hợp đồng đang xử lý" |
| Khách không có lịch xem đang chờ | "Khách đang có lịch xem chờ xử lý" |
| Tiền cọc không lớn hơn giá căn | "Tiền đặt cọc không được lớn hơn giá căn nhà" |
| Căn đang "Đang bán" | "Căn này đang ẩn hoặc không còn mở bán, không lập hợp đồng được" |
| Căn chưa có hợp đồng còn hiệu lực của khách khác | "Căn này đang có hợp đồng #… (…) của khách …, không lập thêm hợp đồng được" |
| Hai người lập cùng lúc cho một căn | "Căn này vừa có hợp đồng khác được tạo, vui lòng tải lại trang" |

Lập xong trong một transaction: hợp đồng "Đang soạn", căn "Đang giữ cọc", lead "Đang làm hợp đồng cọc"; rồi backend gọi luồng 3.

### 2.3. Hợp đồng kẹt ở bước soạn

Nếu n8n tắt hoặc lỗi lúc lập, hợp đồng nằm ở "Đang soạn" mà không có bản nháp. Trên trang hợp đồng:

| Nút | Khi nào dùng được | Kết quả |
|---|---|---|
| Soạn lại | Hợp đồng "Đang soạn", đã qua 60 giây từ lúc tạo hoặc lần soạn lại trước | Gọi lại luồng 3, ghi `CONTRACT_REDRAFT_REQUESTED`. Sớm hơn 60 giây: 409. Không gọi được n8n: 502 |
| Huỷ hợp đồng | Hợp đồng còn "Đang soạn" | Hợp đồng "Bị từ chối", lead về "Đã xem nhà", căn về "Đang bán". Đã có bản nháp thì không huỷ được: "Chỉ huỷ được hợp đồng đang ở bước soạn. Hợp đồng đã có bản nháp thì để quản lý từ chối" |

## 3. Soạn và duyệt **[Đang chạy]**

1. Luồng 3 soạn hợp đồng từ mẫu với dữ liệu khách, căn, tiền cọc; AI rà nội dung và ghi nhận xét; lưu bản nháp. Hợp đồng chuyển "Chờ duyệt".
2. Quản lý nhận email có bản nháp, nhận xét của AI và link tới trang hợp đồng. Duyệt và từ chối **chỉ trên web admin** sau khi đăng nhập, vì bộ quét thư có thể tự mở link trong email.
3. Luồng 3 chờ quản lý tối đa **48 giờ**.

| Quản lý | Kết quả |
|---|---|
| Duyệt | Hợp đồng "Đã gửi khách ký", khách nhận email có link ký. Khách không có email hoặc thư không gửi được: trang báo quản lý sao chép link ký gửi cho khách |
| Từ chối, kèm lý do | Hợp đồng "Bị từ chối", lead về "Đã xem nhà", căn về "Đang bán" nếu không còn hợp đồng khác. Sale nhận email báo |
| Không làm gì trong 48 giờ | Hợp đồng "Hết hạn", lead và căn trả về như trên. Sale phụ trách và quản lý được báo |

Lần chạy n8n đã chết (bị xoá, hết hạn) không làm hợp đồng kẹt: backend tự từ chối, hoặc tự phát link ký và gửi thư cho khách.

**Sửa căn khi có hợp đồng.** Tên, địa chỉ, diện tích đã ghi trong hợp đồng, nên không đổi được khi căn có hợp đồng "Chờ duyệt", "Đã gửi khách ký" hoặc "Đã ký". Các thông tin khác vẫn sửa được.

**Tuỳ chọn [Làm sau]:** OCR căn cước công dân của khách trước khi soạn, để điền họ tên, số giấy tờ, địa chỉ vào hợp đồng (ô "Technology Challenge" của đề bài). Chỉ làm nếu còn thời gian trước 3/12.

## 4. Khách ký **[Đang chạy]**

- Link ký `/ky/<mã>` có hạn 7 ngày.
- Khách xem hợp đồng, nhập họ tên, ký trên màn hình bằng cách **vẽ chữ ký** hoặc **gõ tên làm chữ ký** (cho người không vẽ được). Hai cách cùng tạo ra ảnh PNG như nhau; ảnh trống hoặc không phải PNG bị từ chối. Hệ thống lưu tên người ký, chữ ký, giờ ký và IP.
- 48 giờ chưa ký: khách nhận email nhắc ký. Đủ 7 ngày vẫn chưa ký: hợp đồng "Hết hạn", lead và căn trả về như mục 3, sale phụ trách và quản lý được báo.
- **Quản lý rút hợp đồng đã gửi** (nút "Rút hợp đồng", bắt buộc lý do) khi khách chưa ký: hợp đồng "Bị từ chối", link ký ngừng hoạt động, lead và căn trả về như mục 3, khách nhận thư ngắn, sale được báo.
- Link đã ký: "Hợp đồng này đã được ký rồi". Link quá hạn: "Liên kết ký đã hết hạn".
- Ký xong: hợp đồng "Đã ký", lead "Đã ký hợp đồng cọc". Khách nhận email xác nhận kèm link `/hop-dong/<mã>` để xem lại, in hoặc lưu PDF từ trình duyệt; sale phụ trách và quản lý được báo.

## 5. Lưu trữ bản đã ký **[Đang chạy]**

**Nền đã có từ FE-48 [Đang chạy]:** dịch vụ lưu file của backend ghi PDF ra thư mục lưu trữ (volume Docker `contract_files`, biến `CONTRACT_ARCHIVE_DIR`), tính SHA-256, ghi `signed_file_path`, `signed_file_sha256`, `signed_file_stored_at` và sự kiện `CONTRACT_ARCHIVED`. Nhân viên đăng nhập tải được file (`GET /api/contracts/{id}/signed-file`); trang chi tiết hợp đồng hiện mã băm, giờ lưu và kết quả kiểm ("Khớp" hoặc cảnh báo "Bản lưu đã bị thay đổi hoặc mất"). Lưu lần hai khi file còn nguyên vẹn không đổi gì; file mất hoặc lệch thì lưu tự động bị `409` và chỉ quản lý phục hồi, file lệch được giữ lại làm chứng cứ. **Từ FE-49:** backend dựng PDF (`pdfkit`, phông Noto Sans để đủ dấu tiếng Việt) từ dữ liệu hợp đồng đã ký, và luồng 3 gọi lưu ngay sau khi khách ký. Khách vẫn xem lại hợp đồng ở `/hop-dong/<mã>`; file lưu trữ chỉ nhân viên tải được.

| Bước (luồng 3, sau khi khách ký) | Nội dung |
|---|---|
| Tạo PDF | `POST /api/contracts/{id}/archive` (webhook secret) dựng PDF từ bản hợp đồng đã ký: tiêu đề, nội dung, giá thoả thuận khi có, chữ ký, họ tên, giờ ký (giờ Việt Nam), IP. Ngày tạo trong file lấy theo giờ ký nên cùng dữ liệu cho cùng file |
| Lưu file | Ghi `HD-<mã 4 chữ số>.pdf` vào thư mục lưu trữ; tên do hệ thống đặt, đường dẫn ghi vào `contracts.signed_file_path` |
| Chống sửa | Tính SHA-256 của file, lưu `contracts.signed_file_sha256` và giờ lưu `signed_file_stored_at`. Mở lại file mà hash khác thì là file đã bị sửa |
| Nhật ký | Sự kiện `CONTRACT_ARCHIVED` kèm tên file và mã băm |
| Thứ tự | Lưu **trước** khi gửi các thư sau ký, để lỗi SMTP không chặn việc lưu |
| Lỗi | Node lưu thử 3 lần (cách 5 giây). Vẫn lỗi thì luồng **vẫn gửi thư** cho khách và sale, rồi dừng ở trạng thái lỗi để Error workflow báo quản lý. Hợp đồng vẫn "Đã ký", không bị trả về. Quản lý lưu lại bằng nút "Lưu lại bản đã ký" |

**Giới hạn của mã băm.** SHA-256 chỉ phát hiện file bị sửa sau khi lưu; nó không chứng minh ai ký và không chống được người có quyền sửa cả file lẫn database. Đây không phải chữ ký số hay dấu thời gian của bên thứ ba, và văn bản hợp đồng đã ghi rõ không có giá trị pháp lý (đồ án môn học).

**Bản lưu hỏng.** Luồng 3 gọi lưu lại khi bản lưu đã có: file còn và khớp thì không ghi gì (an toàn khi n8n thử lại). File mất hoặc lệch thì lưu tự động bị `409` và không đổi gì, vì một file đã bị sửa không bao giờ được âm thầm coi là bản đúng. Chỉ quản lý phục hồi được bằng nút "Lưu lại bản đã ký" (`POST /api/contracts/{id}/archive-retry`): file lệch được giữ lại cạnh file mới với tên `HD-<mã>.pdf.hong-<giờ UTC>` làm chứng cứ, và lịch sử khách ghi tên người phục hồi, lý do (mất hay lệch), mã băm cũ và mới. Nút này cũng dùng để lưu lần đầu cho hợp đồng đã ký trước khi có FE-49 hoặc khi luồng 3 lưu lỗi.

## 6. Sau khi ký **[Đang chạy]**

| Việc | Ai | Điều kiện |
|---|---|---|
| "Đã nhận tiền cọc" | Quản lý | Hợp đồng đã ký, chưa xác nhận lần nào. Sai: "Chỉ xác nhận nhận cọc được khi hợp đồng đã ký" / "Hợp đồng này đã được xác nhận nhận cọc rồi" |
| Đánh dấu căn "Đã bán" | Quản lý | Căn "Đang giữ cọc", hợp đồng đã ký **và đã nhận tiền cọc**. Chưa đủ thì nút bị khoá kèm lý do |
| Huỷ hợp đồng đã ký | Quản lý | Hợp đồng "Đã ký", kể cả khi căn đã bán. Bắt buộc lý do và cách xử lý tiền cọc |

### 6.1. Bán căn thì dọn lịch xem

Đánh dấu "Đã bán" huỷ luôn mọi lịch xem đang chờ của **khách khác** ở căn đó, và đóng yêu cầu đổi giờ đang mở. Lead của họ về "Đã xem nhà" nếu từng đến xem buổi khác, không thì về "Đang tư vấn". Khách có email nhận thư "căn đã bán, mời xem căn khác". Sale phụ trách được báo, kèm lời nhắc gọi điện khi khách không có email hoặc thư không gửi được. **Ẩn căn** thì không huỷ lịch nào; hộp xác nhận nêu số lịch đang chờ.

### 6.2. Huỷ sau khi ký

| Cách xử lý tiền cọc | Dùng khi | Trả lại khách |
|---|---|---|
| Chưa nhận cọc | Chưa xác nhận "Đã nhận tiền cọc" (lựa chọn duy nhất trong trường hợp này) | Không có |
| Khách mất cọc | Khách từ chối mua | 0 đ |
| Hoàn cọc | Hai bên thoả thuận | Từ 1 đ đến bằng tiền cọc, quản lý nhập |
| Hoàn cọc và bồi thường | Bên bán từ chối bán (Điều 4) | Đúng hai lần tiền cọc, hệ thống tự tính |

Kết quả: hợp đồng "Đã huỷ", lead "Đã xem nhà", căn "Đang bán" (kể cả đang "Đã bán"), lập được hợp đồng mới. Bản PDF, chữ ký và mã băm giữ nguyên; trang `/hop-dong/<mã>` và bản in ghi rõ "Đã huỷ". Sale phụ trách được báo; hệ thống **không** gửi thư cho khách, quản lý hoặc sale gọi báo. Hệ thống chỉ ghi lại số tiền, việc trả tiền làm ngoài hệ thống.

Hệ thống dừng ở đây. Thanh toán, hợp đồng mua bán công chứng, sang tên nằm ngoài phạm vi.

**Hạn chế đã biết [Làm sau]** (LH-23): chưa có lời nhắc tự động khi quản lý quên xác nhận "Đã nhận tiền cọc".
