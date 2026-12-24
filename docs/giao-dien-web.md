# Quy ước giao diện web

Áp dụng cho cả web khách (`web/src/app/(khach)`) và web admin (`web/src/app/admin`). Các quy ước lấy theo checklist của skill ui-ux-pro-max và đã áp dụng cho mọi trang ở FE-26. Skill nằm trong repo ở `.claude/skills/ui-ux-pro-max/` (bản `v2.15.0`, CH-08), Claude Code tự dùng khi làm giao diện; script tra cứu của skill cần Python 3.

## 1. Dùng component có sẵn

Thư mục `web/src/components/ui`:

| Cần | Dùng | Ghi chú |
|---|---|---|
| Nút | `Button`, hoặc `buttonClass(...)` cho `<Link>` | Đã đủ cao 44px trên điện thoại |
| Ô nhập, ô chọn, ô văn bản | class `INPUT` (+ `Field` cho nhãn và gợi ý) | Chữ 16px trên điện thoại để iPhone không tự phóng to khi chạm vào ô |
| Link quay lại đầu trang | `BackLink` | Có icon, vùng bấm 44px |
| Icon | `Icon` | Thêm icon mới vào `PATHS` trong `Icon.tsx` (SVG nét 24×24) |
| Tiêu đề trang admin | `PageHeader` | |
| Bảng, danh sách nhiều dòng ở admin | `DataTable` (+ `TableTabs`, `TableSearch`, `TABLE_FIELD`, `rowActionClass`) | Xem mục 1a |
| Ô tên người, số tiền gọn trong bảng | `PersonCell`, `Avatar`, `Money` | "15 tỷ", rê chuột thấy số đầy đủ |
| Thẻ, cảnh báo, trạng thái trống, khung xương | `CARD`, `Alert`, `EmptyState`, `Skeleton` | |

Không tự viết lại class cho nút hoặc ô nhập. Nếu bắt buộc phải tự viết, vẫn giữ các mức tối thiểu ở mục 2.

### 1a. Bảng ở khu admin

Mọi bảng ở admin dùng chung `DataTable` (`components/ui/DataTable.tsx`), không viết `<table>` riêng ở từng trang. Trang chỉ khai báo cột và dữ liệu; màu, rê chuột, sắp xếp, phân trang, nền tối và dạng thẻ trên điện thoại đã có sẵn. Mẫu đầy đủ: trang Khách hàng; mẫu ngắn: trang Hợp đồng.

- **Sắp xếp**: cột có `sort` thì bấm được tiêu đề (lần 1 xếp, lần 2 đảo chiều, lần 3 về thứ tự gốc). Ô trống luôn nằm cuối. Trả về số cho cột số, đừng trả chuỗi đã định dạng.
- **Lọc**: tab trạng thái (`tabs`) và ô tìm, ô chọn (`toolbar`) nằm chung khung với bảng. Trang tự lọc dữ liệu, bảng chỉ hiện. Có `pageSize` thì truyền thêm `resetKey` gồm mọi giá trị lọc để đổi lọc là về trang 1.
- **Mở chi tiết**: `rowHref` cho bấm cả dòng, nhưng ô đầu vẫn phải có `<Link>` để dùng bằng bàn phím. Chỗ bấm riêng không phải nút hay link thì bọc `data-no-row-click`.
- **Điện thoại**: dưới `cardsBelow` bảng tự đổi sang thẻ ghép từ các cột; cần bố cục khác thì truyền `card`. `cardsBelow="none"` chỉ dùng cho bảng 4 cột trở xuống.
- **Chia nhóm** (lịch theo ngày, đội sale): truyền `groups` thay cho `rows`, bảng chia nhóm không phân trang.
- **Sửa một dòng**: mở popup (mục 1c), không nhét form vào ô.
- Phân trang và sắp xếp chạy trên trình duyệt vì các API danh sách đang trả hết dữ liệu một lần.

### 1b. Trang chi tiết khách

Trang `admin/leads/[id]` ghép từ `components/lead-detail/*` cùng `LeadActions`, `LeadContactPanel`, `LeadAssignmentPanel`. Bố cục co giãn theo bề ngang phần nội dung (class `.ld-*` trong `globals.css`): đủ rộng thì ba cột gọn trong một màn hình, hẹp hơn thì hai cột, điện thoại một cột kèm thanh nút ở đáy. Sự kiện hiển thị qua `lib/leadTimeline.ts`; thêm loại sự kiện mới thì thêm cả cách dọn ghi chú và biểu tượng ở đó, đừng để mã kỹ thuật lọt ra màn hình.

### 1c. Popup và hộp xác nhận ở khu admin

Mọi form thêm, sửa và thao tác ở admin mở bằng popup dùng chung `Modal` (`components/ui/Modal.tsx`), không làm trang riêng hay form mở ra giữa trang. Mẫu ngắn: `components/AccountModals.tsx`; mẫu nhiều bước: `components/PropertyFormModal.tsx`.

- **Dựng popup**: `<Modal open onClose title icon>` bọc một component form riêng; form dùng `ModalForm` để có thân cuộn và chân popup cố định. Nội dung chỉ dựng khi mở nên lần mở sau luôn là form mới, không cần tự xoá dữ liệu.
- **Truyền `busy` và `dirty`** cho `ModalForm`: đang lưu thì không đóng được, đã nhập dở thì popup tự hỏi trước khi đóng.
- **Màu**: xanh cho thêm và sửa, đỏ (`tone="red"`) cho đóng hồ sơ, từ chối, huỷ; xanh lá cho xác nhận đã nhận tiền.
- **Ô nhập** dùng class `MODAL_INPUT` trong `ModalField` (nhãn, icon, gợi ý, lỗi). Chọn một trong vài mục thì dùng `ChoiceTiles` thay cho `select`.
- **Xác nhận**: dùng `useConfirm`, không gọi `window.confirm`. Nhớ đặt `{dialog}` vào phần giao diện trả về.
- **Giờ xem nhà**: dùng `SlotPicker`. Khung giờ có sẵn theo luật của khách; nhân viên được chọn giờ sát hơn nên phải giữ mục "Giờ khác, tự nhập".

Trang chi tiết hợp đồng ghép từ `components/contract-detail/*`, bố cục dùng chung nhóm class `.ld-*` với trang chi tiết khách, phần riêng là `.ct-*`.

### 1d. Trang Lịch xem

Trang `admin/lich-xem` có ba kiểu xem: Tuần, Tháng (ghép từ `components/schedule/*`) và Danh sách (dùng `DataTable`). Phép tính ngày, tình trạng và cách xếp các buổi trùng giờ nằm ở `lib/calendar.ts`, luôn theo giờ Việt Nam.

- **Màu theo tình trạng**: đặt `data-state` lên phần tử, màu lấy từ `--cal-c`, `--cal-bg`, `--cal-ink` trong `globals.css`. Luôn kèm chữ hoặc nhãn, không chỉ dùng màu.
- **Bấm vào một buổi** mở `ViewingModal`; đổi giờ dùng `RescheduleModal`. Không kéo thả ô để đổi giờ, vì khách đã chốt lịch sẽ nhận email ngay.
- **Điện thoại**: lưới giờ được thay bằng hàng bảy ngày và danh sách của ngày đang chọn.

### 1e. Trang gọn trong một màn hình

Theo dõi phản hồi, Báo cáo và Tài khoản dùng chung khung `.pg-root` > `.pg` trong `globals.css`: `.pg-fit` là đúng một màn hình (phần dài cuộn trong khối), `.pg-min` là ít nhất một màn hình. Cột cuối cùng của mỗi hàng nở ra để các cột kết thúc bằng nhau.

- **Ô số đầu trang** dùng `StatTile`. Có `onClick` thì ô là nút lọc.
- **Tiêu đề khối** dùng `PanelTitle`, sao chấm điểm dùng `Stars`.
- **Theo dõi phản hồi** (`components/feedback/*`): tải riêng việc còn mở và việc đã xong, vì API trả tối đa 200 dòng xếp theo hạn cũ trước. Trang tự tải lại mỗi 15 giây, nên popup giữ việc lúc bấm mở.
- **Báo cáo** (`components/report/*`, kiểu dữ liệu ở `lib/report.ts`): không xếp hạng sale và không tự tính tỉ lệ từ các cột đếm, theo `nghiep-vu/04-sales-analytics.md` mục 1.1.
- **Tài khoản** (`components/account/*`): đổi quyền của vai trò thì sửa bảng ở `PermissionCard` cùng `nghiep-vu/vai-tro-va-trang-thai.md`.

## 2. Mức tối thiểu

- **Vùng bấm** (nút, link hành động, tab, chip lọc): cao tối thiểu 44px trên điện thoại (`min-h-11`); trên máy tính được nhỏ hơn (`sm:min-h-0`, `sm:min-h-9`, ...).
- **Ô nhập**: chữ 16px trên điện thoại (`text-base sm:text-sm`).
- **Không tràn ngang** ở bề ngang 375px:
  - Cột trong lưới (`grid`) có nội dung dài (dải ảnh cuộn ngang, email, số tiền) phải có `min-w-0`.
  - Chữ dài không có khoảng trắng (email, link) dùng `[overflow-wrap:anywhere]`.
  - Bảng rộng: trên điện thoại đổi sang dạng thẻ. `DataTable` (mục 1a) đã làm sẵn việc này.
- **Chữ**: không nhỏ hơn 12px (`text-xs`). Chữ phụ tối thiểu `text-slate-500`; không dùng `text-slate-400` cho chữ cần đọc.
- **Icon**: không dùng emoji hay ký tự (🔥 🚀 ★ ✓ ✕ ← → ↗) làm icon, dùng `Icon`. Mũi tên trong câu chữ có nghĩa (ví dụ "Khách mới → chốt lịch") thì giữ.
- **Nút chỉ có icon**: phải có `aria-label`.
- **Màu không phải tín hiệu duy nhất**: trạng thái có cả chữ hoặc icon, không chỉ đổi màu.

## 3. Font, màu, hiệu ứng

- **Font**: Be Vietnam Pro, tự lưu qua gói `@fontsource/be-vietnam-pro` (nạp ở `app/layout.tsx`). Không tải font từ Google Fonts lúc chạy hay lúc build, vì build Docker không có mạng.
- **Màu thương hiệu**: biến `--color-brand-*` trong `app/globals.css`. Đổi màu chủ đạo thì chỉ sửa ở đó, dùng `bg-brand-600`, `text-brand-700`, ...
- **Hiệu ứng**: ngắn (150–500ms), chỉ đổi `opacity` và `transform`. `globals.css` đã tự tắt hiệu ứng khi người dùng bật "giảm chuyển động" trong hệ điều hành. Hiệu ứng viết bằng JavaScript (ví dụ ảnh 360° tự xoay) phải tự kiểm tra `prefers-reduced-motion`.
- **Nền sáng và nền tối (chỉ khu admin)**: nút ở góc phải trên của `AdminShell`, lựa chọn lưu trong trình duyệt (`lib/adminTheme.ts`). Trang khách, trang đăng nhập và trang in hợp đồng luôn nền sáng.
  - Nền tối đổi giá trị của chính bảng màu Tailwind trong `globals.css`, nên trang admin cứ dùng `bg-white`, `text-slate-900`, `bg-emerald-50`, `text-rose-700`... là tự đổi theo. **Không** viết class `dark:` ở từng trang.
  - Dùng một tông màu mới (ví dụ `teal`, `indigo`) làm nền nhạt hoặc chữ đậm ở admin thì thêm tông đó vào khối nền tối trong `globals.css`.
  - Tờ hợp đồng (`.contract-paper`) và ảnh chữ ký luôn là giấy trắng.
- **Thẻ ở trang Tổng quan**: class `adm-card` (rê chuột nhấc 2px, bóng hiện dần), bọc ngoài bằng `adm-enter` cho hiệu ứng vào trang. Trang tự tải lại mỗi 15 giây nên hiệu ứng vào trang chỉ được chạy một lần.
- **Ảnh**: mọi `<img>` có `alt` (ảnh trang trí để `alt=""`).

## 4. Chỉ dựng giao diện cho chức năng đã có

Không thêm nút, cột, khối giao diện cho chức năng chưa làm xong ở backend hoặc n8n. Ví dụ:
- Cột trạng thái app điện thoại ở trang Phân quyền được ẩn đến khi làm app (FE-27).

Khi chức năng xong thì thêm giao diện trong cùng task đó.

Số liệu của trang Tổng quan tính ở `web/src/lib/overview.ts` từ các API danh sách sẵn có (khách, lịch xem, hợp đồng). Ô số, biểu đồ và danh sách phải cùng lấy từ đó để không lệch nhau.

## 5. Tự kiểm trước khi mở PR

- Mở trang ở bề ngang 375px (chế độ điện thoại của trình duyệt): không có thanh cuộn ngang, nút bấm vừa ngón tay.
- Mở lại ở bề ngang máy tính.
- Chạy `npx tsc --noEmit`, `npx eslint src` và `npm run build` trong `web/`.
