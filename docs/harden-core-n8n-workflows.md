# Ghi chú triển khai: `harden-core-n8n-workflows`

## 1. Đối chiếu `dev` với mốc báo cáo `b190207`

- **Nhánh `dev` hiện tại:** đang ở đúng commit `b190207` (`Merge pull request #98 from hoanhoanbl/codex/fe45-followup-ladder`), khớp mốc khảo sát ngày 16/12/2026.
- **Phần đã merge trên `dev`:**
  - FE-43 (schema & hằng số), FE-44 (theo dõi liên hệ & lý do mất khách chi tiết), FE-45 (backend & workflow L9 bậc chăm sóc), FE-50 (ghi `VIEWING_CONFIRMATION_SENT` ở L1b, sửa nhỏ L1/L6b/Error), FE-51 (báo cáo theo sale & căn nhà), FE-52 (theo dõi sau phản hồi `feedback_work` & L5b), FE-53 (tránh trùng lịch theo sale).
- **Phần chưa merge cần tích hợp trong change này:**
  - **FE-54 (#101 — `origin/codex/fe54-skip-redundant-reminder`, commit `b287e42`):** chưa merge vào `dev`. Sẽ tích hợp trực tiếp vào `followup-policy.ts`, `followup-sql.ts`, `preview-follow-up.sql`, `luong-2-follow-up.json` và bộ test trong mục 2.4, bổ sung thêm kiểm tra căn `SOLD`, lịch hủy/đổi giờ và yêu cầu đổi giờ đang mở.
  - **FE-56 (#93 — `origin/feature/FE-56-trang-duyet-thu`, commit `ed90d57`, `487cc8c`):** chưa merge vào `dev` (tách từ nền cũ hơn FE-44/45 nên tích hợp có chọn lọc các file giao diện `web/src/app/duyet-thu/[token]/page.tsx` và `web/src/lib/api.ts`). Sẽ mở rộng hiển thị lý do chặn hiệu lực và quyền nhận thư L9 riêng trong mục 2.3.
  - **FE-46 (nhóm 7 của `journey-followup-ladder`):** chưa có code trên `dev` hay nhánh remote. Change này giữ nguyên nhánh gọi L5b và hằng số `REBOOK_INVITE` trong `FOLLOWUP_TYPES`, đồng thời gỡ toàn bộ nhánh nuôi dưỡng & node Mautic khỏi L2 (mục 4.1) để FE-46 có thể gắn phần mời hẹn lại sau vắng mặt trên L2 sạch.
- **Đồng bộ phạm vi với `openspec/changes/journey-followup-ladder`:**
  - Đã cập nhật `proposal.md`, `design.md` và `specs/lead-followup-ladder/spec.md` của `journey-followup-ladder` để thống nhất:
    1. Thư L9 do sale duyệt dùng quyền nhận thư chăm sóc riêng theo hồ sơ và địa chỉ email hiện tại (mặc định tắt), không dùng `consent_marketing`.
    2. Toàn bộ tích hợp marketing/Mautic (L7/L8, webhook, tracking, newsletter, nhánh nuôi dưỡng L2) được gỡ bỏ hoàn toàn thay vì giữ đóng băng như extension.

## 2. Baseline kiểm thử cô lập (mục 1.2)

- **PostgreSQL tạm:** `postgres:16-alpine` chạy trên `127.0.0.1:55433/fe33_test` (cô lập hoàn toàn với DB chính).
- **SMTP giả lập:** `axllent/mailpit` (`127.0.0.1:11025` SMTP / `127.0.0.1:18025` HTTP API) + stub HTTP/SMTP trong test tích hợp Node 24 (`node:24-alpine`).
- **Ghi nhận lỗi baseline tại `b190207`:**
  1. **5 ca L9 (trang 9):** `LadderService.isCurrent()` chỉ kiểm tra trạng thái `LOST`/`SIGNED`/`DEPOSIT`, phiên phân công và tác vụ ladder mới hơn; **chưa** kiểm tra `contacted_at`/lịch mới (REACH), hoạt động mới/lịch mở/feedback mở/hợp đồng hiệu lực (QUIET), và đang dùng `consent_marketing` cũ thay vì quyền nhận thư L9 riêng gắn với email.
  2. **Các ca lịch L2:** `FOLLOWUP_SELECTOR_SQL` và `isFollowupDue()` tại `b190207` **chưa** kiểm tra `properties.status = 'SOLD'`, **chưa** tích hợp `confirmation_covers_reminder` (FE-54), và **chưa** tạm hoãn nhắc khi khách có yêu cầu đổi giờ đang mở (`CUSTOMER_RESCHEDULE_REQUESTED`).
  3. **2 ca L1b/L5 (trang 15):**
     - L1b gửi SMTP xong mới gọi `PUT /status` → `POST /events` (`APPROVED`, `VIEWING_CONFIRMATION_SENT`) mà không có dấu kết quả gửi theo buổi và giờ hẹn, nên lỗi giữa chừng hoặc chạy lại gây mất trạng thái hoặc gửi trùng.
     - L5 gọi AI → gửi email cảm ơn → kiểm tra rating <= 2 báo quản lý trên cùng nhánh nối tiếp; lỗi AI hoặc lỗi SMTP cảm ơn làm mất cảnh báo quản lý, và `FeedbackService.submit()` gọi webhook fire-and-forget không có outbox phát lại.
  4. **Đầu vào L4 (2 khách mới, 3 khách duyệt trong kỳ):** `luong-4-bao-cao.json` tính tỷ lệ chuyển đổi bằng cách chia số khách được duyệt trong kỳ (3) cho số khách mới trong kỳ (2) → cho kết quả `150%`, đồng thời gộp mốc ký hợp đồng với thực thu cọc và còn chứa chỉ số Mautic.

## 3. Kết quả nghiệm thu sau tích hợp (mục 7.1 & 7.2)

> Cập nhật 25/12/2026: L1b không còn đổi trạng thái khách. Backend ghi `CONFIRMED` và `APPROVED` khi nhân viên bấm Duyệt, trước khi gọi n8n; `l1b-finalize` chỉ bù `VIEWING_CONFIRMATION_SENT`, `l1b-fail` ghi lỗi gửi và trả nội dung báo sale gọi khách. Các số liệu dưới đây là của lần nghiệm thu 21/12. Xem [luồng 1b](luong/luong-1b-chot-lich-thu-cong.md).

- **Danh mục workflow n8n:** giữ đúng **12 workflow lõi** (`error-workflow`, `thong-bao-nhan-vien`, `luong-5-theo-doi-phan-hoi`, `L1`, `L1b`, `L2`, `L3`, `L4`, `L5`, `L6`, `L6b`, `L9`); toàn bộ 12 JSON hợp lệ, ID duy nhất, không có liên kết node hỏng. Đã gỡ bỏ hoàn toàn `L7`, `L8`, Compose/Caddy/env/UI/API marketing/Mautic; giữ nguyên cột và enum lịch sử trong database.
- **Backend (`backend/`):**
  - `npm run lint`: 0 lỗi, 0 cảnh báo.
  - `npm run build`: thành công.
  - `npm test` (Node 24.9+ với PostgreSQL 16 `127.0.0.1:55433/fe33_test`): **29/29 suites, 394/394 test PASS**, bao gồm các bộ kiểm thử mới `harden-l2-l9.integration.spec.ts`, `harden-delivery-recovery.integration.spec.ts`, `harden-journey-e2e.integration.spec.ts` và `funnel-metrics.spec.ts` / `report-breakdowns.integration.spec.ts`.
- **Web (`web/`):**
  - `npm run lint`: 0 lỗi.
  - `npm run build`: thành công (bao gồm `/duyet-thu/[token]`, `/lich/[token]` cấp/rút quyền L9, `/admin/bao-cao` với phễu cùng nhóm 7 ngày & 3 mốc hợp đồng/thu cọc; đã gỡ `/nhan-tin`, newsletter, Mautic tracking & điểm Mautic).
- **Script kiểm tra workflow & SQL fixture (PostgreSQL 16):**
  - Toàn bộ 9 script `scripts/check-*.cjs` đạt PASS (`check-followup-report`, `check-approval-links-workflow`, `check-bot-lead-capture`, `check-confirmation-note`, `check-feedback-work`, `check-followup-workflow`, `check-ladder-guardrail`, `check-notification-routing`, `check-workflow-monitoring`).
  - SQL fixture L2 (`check-followup-workflow.cjs --sql`) và SQL fixture L4 (`check-followup-report.cjs --sql`) đạt EXIT 0 trên PostgreSQL 16.
- **Nâng cấp SQL & sao lưu/phục hồi (`backend/sql/harden-core-n8n.sql`):**
  - Đã kiểm trên DB mô phỏng chứa khách cũ `consent_marketing = true` và các tác vụ marketing lịch sử ở đủ trạng thái (`COMPLETED`, `FAILED`, `REVIEW`): chạy script **2 lần liên tiếp** (idempotent), xác nhận khách cũ mặc định `care_email_consent = false`, tác vụ `FAILED` dừng an toàn sang `CANCELLED`, tác vụ `COMPLETED`/`REVIEW` lịch sử được giữ nguyên, và quy trình `pg_dump` → `pg_restore` khôi phục trọn vẹn.
- **Điều kiện mở kênh thật, bước tắt marketing, thứ tự import và đối soát trước rollback:** xem chi tiết tại [docs/trien-khai.md](trien-khai.md#9i-củng-cố-12-workflow-lõi-và-gỡ-tích-hợp-marketing-harden-core-n8n-workflows).
