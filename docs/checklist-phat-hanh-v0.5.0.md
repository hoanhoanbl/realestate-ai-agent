# Checklist phát hành `v0.5.0`

Đưa `dev` (từ `8e31632`, 22/12/2026) lên `main` và VPS. Server đang ở nhóm bản `v0.4.2` (`main` = `463e4df`, 14/11/2026).

Làm từ trên xuống, tick từng dòng. File này gom và sắp lại thứ tự các bước rải ở mục 9d-2, 9f đến 9k của [trien-khai.md](trien-khai.md). Chỗ nào hai file khác nhau thì theo file này, vì thứ tự ở đây đã diễn tập trên database tạm (xem [mục 8](#8-đã-kiểm-và-chưa-kiểm)).

**Người chạy trên VPS:** Hoàng. **Người kiểm luồng 2, 4, 5, 5b, 9:** Hậu.

## Đọc trước: bổ sung sau đợt rà soát 26/12

Đợt sửa lỗ hổng trước phát hành thêm cột, một luồng n8n mới và đổi hành vi. Các bước bên dưới đã cập nhật theo.

- **Deploy backend rồi import luồng ngay trong cùng một đợt.** Backend mới với luồng 1b cũ: khách không nhận thư chốt lịch. Luồng 1b mới với backend cũ: bấm Duyệt không có tác dụng.
- **SQL mới `backend/sql/ra-soat-v050.sql`** chạy sau `fe-43-journey.sql` và `harden-core-n8n.sql`, cả trước và sau deploy. Script dừng (tự hoàn tác) nếu một khách đang có hai hợp đồng hiệu lực; kiểm ở mục 2.
- **Chạy lại `backend/sql/readonly-role.sql`** trước khi import luồng 4 và 6 (thêm quyền đọc cột mới).
- **13 luồng** thay vì 12: thêm `backend-gui-thong-bao.json` (id `backendGuiThongBao`), phải bật.
- Biến mới, có thể để trống: `MANAGER_EMAIL`, `STAFF_EMAIL` (hộp thư nhận cảnh báo), `LOGIN_RATE_LIMIT`, `LOGIN_RATE_TTL_MS`.
- **Mật khẩu:** giá trị mẫu cũ trong `.env.example` đã lộ công khai. Đặt `SEED_USER_PASSWORD` mới (từ 10 ký tự), và sau deploy quản lý đặt lại mật khẩu các tài khoản còn dùng giá trị cũ ở trang Tài khoản (backend ghi cảnh báo số tài khoản vào log).

## Năm điều dễ làm hỏng lần phát hành này

1. **Merge ngay là job Deploy hỏng.** `dev` đã xoá `docker-compose.mautic.yml`, còn lệnh `DC` ghi trong `trien-khai.md` vẫn gọi file đó. Script deploy trên VPS nằm ngoài repo và nhiều khả năng cũng gọi như vậy. Phải sửa script trên VPS **trước** khi merge (bước 3.4).
2. **Không khởi động lại backend cũ sau khi chạy SQL.** Backend cũ có `synchronize: true`, khởi động lại là xoá các cột mới. Đã thử và đúng là mất.
3. **Phải chạy lại SQL sau khi deploy.** Backend mới tự tạo cột nhưng để trống `contacted_at` của khách cũ.
4. **Bật luồng 2 có thể gửi thư cho khách cũ.** Xem danh sách người nhận trước khi bật (bước 5.4).
5. **Không chạy `DC pull` trống.** Image n8n không ghim phiên bản: server đang 2.45.5, bản mới nhất đã là 3.x. Chỉ dùng `DC pull backend web`.

## 1. Trước ngày phát hành

- [ ] Bản sửa `backend/sql/harden-core-n8n.sql` (cột `error` thay cho `last_error`) đã merge vào `dev`. Thiếu bản sửa này thì script lỗi và tự hoàn tác toàn bộ.
- [ ] **Sửa ba lỗi luồng n8n tìm thấy khi chạy thử local 24/12** (đều vào từ `baafcad`, PR #102). Chưa merge đủ thì chưa phát hành:
  - Luồng 1b (**đã sửa và thử lại ở local 24/12, chờ merge**): hai node `Yêu cầu đổi giờ?` và `Duyệt hay đổi giờ?` đọc `$json.event`, nhưng node đứng trước giờ là `Chuẩn bị gửi L1b` và không trả trường này. Mọi lần duyệt lịch, khách nhận thư "Lịch xem nhà đã được đổi giờ" thay vì thư chốt lịch.
  - Luồng 5 đã sửa mẫu thư cảnh báo quản lý trong PR #105. Thử lại với phản hồi 1–2 sao và kiểm tra thư ở Mailpit.
  - Luồng 5 đã sửa prompt của `Basic LLM Chain` trong bản làm việc. Khi thử n8n, mở đầu vào Gemini và đối chiếu tên khách, căn, số sao, lựa chọn và góp ý với `Chuẩn bị`.
- [ ] **Trước khi import và bật L4**, kiểm tra DB đích có `contracts.deposit_received_at`. Nếu đã có role `n8n_readonly`, chạy `GRANT SELECT (deposit_received_at) ON contracts TO n8n_readonly;` bằng tài khoản quản trị. Nếu chưa có role, cấu hình theo `backend/sql/readonly-role.sql` và credential `Postgres readonly`. Dùng chính credential đó chạy cả `Số liệu tuần này` và `Số liệu tuần trước`.
- [x] Phạm vi mã nguồn v0.5.0 gồm FE-46 (#104) và FE-47 (#109, #110). FE-47 cần đối chiếu số tiền cọc và phiên giao trước demo.
- [ ] L2/FE-46 và L9/FE-45 chưa có biên bản E2E với n8n, email và Telegram thật. Giữ lịch tự động tắt. Kiểm trên dữ liệu cô lập, xem trước danh sách đến hạn trước khi quyết định bật. Lần rà trước ghi nhận khoảng 40 việc cũ, gồm nhắc sale và đóng lead.
- [ ] L5 đã được Hoàng xác nhận với Gemini và email local. Riêng email L4 có phần hiệu quả chăm sóc mới được dựng thử sau #110, còn chờ đối chiếu thư nhận.
- [ ] Hậu xem lại phần mình giữ mà PR #102 đã sửa (`followups`, `feedback`, `leads`, `reports`, luồng 2, 4, 5, 9). Trên GitHub PR này chưa có review.
- [ ] Chạy lại trọn hành trình trên n8n local bằng SMTP giả (Mailpit) sau khi sửa ba lỗi trên, lần này có key Gemini: đặt lịch, duyệt, điểm danh, phản hồi 1 sao, hợp đồng, ký, báo cáo. Lần chạy 24/12 chưa có Gemini.
- [ ] Mở PR `dev` → `main`, tên `Release v0.5.0`. CI `Kiem tra PR` xanh. **Chưa merge.**

## 2. Kiểm tra trên VPS (chỉ đọc)

- [ ] **Khách có hai hợp đồng hiệu lực.** Phải không có dòng nào, nếu có thì huỷ hoặc từ chối bớt trước (`ra-soat-v050.sql` sẽ dừng ở đây):

  ```bash
  docker exec -i realestate-db psql -U realestate -d realestate -At -c "select lead_id, count(*) from contracts where status in ('DRAFTING','PENDING_APPROVAL','SENT','SIGNED') group by 1 having count(*) > 1"
  ```

Không dán kết quả có mật khẩu hay thông tin khách vào chat, ảnh chụp hoặc PR.

```bash
cd /root/realestate-ai-agent
Q() { docker exec -i realestate-db psql -U realestate -d realestate -v ON_ERROR_STOP=1 "$@"; }
```

- [ ] **Bản đang chạy.** Phải là commit của `main`.

  ```bash
  cat .deployed-commit
  docker ps --format '{{.Names}} {{.Status}}' | grep realestate
  docker exec realestate-n8n n8n --version
  docker exec realestate-n8n n8n list:workflow --active=true
  ```

- [ ] **Chỗ còn gọi Mautic** trong các file chỉ có trên server. Mỗi file có số khác 0 là phải sửa ở bước 3.4.

  ```bash
  grep -ci mautic /root/realestate-ai-agent-deploy.sh /root/realestate-backup.sh docker-compose.server.yml
  ```

- [ ] **`WEBHOOK_SECRET` không phải giá trị mẫu.** Repo công khai và bản `.env.example` cũ có ghi giá trị mẫu. Kết quả phải là `0`; ra `1` thì đổi ở bước 3.3.

  ```bash
  grep -c '^WEBHOOK_SECRET=hoanghauQueen' .env
  ```

- [ ] **SQL của `v0.4.x` đã chạy chưa.** Chưa có ghi chép về bước này. Dòng đầu phải là `6`; dòng hai phải đủ ba tên bảng.

  ```bash
  Q -At -c "select count(*) from information_schema.columns where (table_name,column_name) in (('leads','phone_normalized'),('leads','assigned_user_id'),('leads','first_response_at'),('users','accepting_leads'),('lead_events','actor_user_id'),('chat_logs','lead_id'))" \
        -c "select to_regclass('feedback_work'), to_regclass('feedback_work_history'), to_regclass('feedback_work_alerts')" \
        -c "select count(*) from leads where phone is not null and phone_normalized is null"
  ```

  Dòng ba là số khách chưa có số điện thoại chuẩn hoá. Khác 0 thì nhiều khả năng `fe-33-intake.sql` chưa chạy, cần chạy script đó trước (chạy lặp được). Số điện thoại sai định dạng vẫn còn sót lại sau khi chạy là bình thường.

- [ ] **Tác vụ marketing cũ còn dang dở.**

  ```bash
  Q -c "select type, state, count(*) from followup_tasks where type in ('WARM_NUDGE','HOT_NUDGE','COLD_NURTURE') group by 1,2 order by 1,2"
  ```

  Có dòng `ACTION_STARTED` thì **ghi lại danh sách trước**: đó là việc đã bắt đầu gửi mà chưa rõ kết quả. Thiết kế yêu cầu đối soát riêng, nhưng script chuyển hết sang `CANCELLED`, nên sau khi chạy sẽ không còn phân biệt được.

  ```bash
  Q -c "select id, task_key, lead_id, type, updated_at, error from followup_tasks where type in ('WARM_NUDGE','HOT_NUDGE','COLD_NURTURE') and state='ACTION_STARTED'"
  ```

- [ ] **Credential n8n.** Mở trang Credentials trong giao diện n8n, phải có đủ năm mục: `SMTP account`, `Google Gemini(PaLM) Api account`, `Header Auth account`, `Postgres account`, `Postgres readonly`. ID phải khớp bảng ở mục 4 của [trien-khai.md](trien-khai.md). Thiếu hoặc sai ID thì n8n có thể từ chối bật luồng (`Cannot publish workflow: Credential ... no longer exists`).

- [ ] **Lịch trùng theo sale:** chạy câu SELECT ở mục 9d-2 của [trien-khai.md](trien-khai.md). Có dòng nào thì báo quản lý đổi giờ hoặc chuyển sale.

## 3. Chuẩn bị trên VPS (trước khi merge)

Từ bước này nên báo sale tạm ngừng thao tác trên trang admin.

- [ ] **3.1. Sao lưu.** Kiểm file có dung lượng khác 0 và chép một bản ra khỏi VPS.

  ```bash
  /root/realestate-backup.sh
  B=/root/backups/realestate/v0.5.0-$(date +%Y%m%d-%H%M); mkdir -p "$B/n8n"; echo "$B"
  docker exec realestate-db pg_dump -U realestate -d realestate -Fc > "$B/realestate.dump"
  docker exec -i realestate-db pg_restore -l < "$B/realestate.dump" | grep -c 'TABLE DATA'
  docker exec realestate-n8n sh -c 'rm -rf /home/node/bak-v050 && mkdir -p /home/node/bak-v050 && n8n export:workflow --backup --output=/home/node/bak-v050/'
  docker cp realestate-n8n:/home/node/bak-v050/. "$B/n8n/"
  cp .env docker-compose.server.yml /root/realestate-ai-agent-deploy.sh /root/realestate-backup.sh "$B/"
  ls -la "$B" "$B/n8n"
  ```

- [ ] **3.2. Tắt luồng 2, 7, 8.** Luồng 2 bản cũ có thể nhận lại tác vụ mà script vừa dừng.

  ```bash
  for id in luong2Realestat0 luong7Realestat0 luong8Realestat0; do docker exec realestate-n8n n8n unpublish:workflow --id=$id; done
  docker restart realestate-n8n
  docker exec realestate-n8n n8n list:workflow --active=true
  ```

- [ ] **3.3. Biến môi trường.** `nano .env`:
  - Thêm `LADDER_LINK_SECRET`: chuỗi ngẫu nhiên riêng, từ 32 byte, **khác** `WEBHOOK_SECRET`. Tạo bằng `openssl rand -hex 32`.
  - Nếu bước 2 báo `WEBHOOK_SECRET` là giá trị mẫu: tạo giá trị mới, sửa cả `.env` **và** credential `Header Auth account` trong n8n. Biến mới có hiệu lực khi container được tạo lại ở bước 4, nên sửa credential ngay sau khi deploy xong.
  - **Không** đổi `N8N_ENCRYPTION_KEY`: đổi là mất hết credential.
  - Chưa xoá các biến `MAUTIC_*`, để dành cho trường hợp quay lại. Dọn ở mục 7.

- [ ] **3.4. Gỡ Mautic khỏi các file của server.** Dừng container, **không xoá volume**:

  ```bash
  docker stop realestate-mautic-web realestate-mautic-worker realestate-mautic-cron realestate-mautic-db
  ```

  Rồi sửa ba file:
  - `docker-compose.server.yml`: xoá mọi service `mautic_*`. Còn sót một service thì compose báo `has neither an image nor a build context specified`.
  - `/root/realestate-ai-agent-deploy.sh`: bỏ `-f docker-compose.mautic.yml`. Kiểm luôn phần chờ địa chỉ trả 200 có gọi tên miền Mautic không.
  - `/root/realestate-backup.sh`: bỏ phần Mautic, thêm sao lưu file hợp đồng đã ký (dùng biến thư mục đích sẵn có của script thay cho `$B`):

    ```bash
    docker run --rm -v realestate-ai-agent_contract_files:/data:ro -v "$B":/out alpine tar czf /out/contract_files.tgz -C /data .
    ```

- [ ] **3.5. Thử lệnh compose mới.** Phải in `OK`. Chưa `OK` thì **không merge**.

  ```bash
  DC() { docker compose -p realestate-ai-agent -f docker-compose.prod.yml -f docker-compose.server.yml --env-file .env "$@"; }
  DC config -q && echo OK
  ```

- [ ] **3.6. Chạy SQL lần 1.** File chưa có trong thư mục server vì server còn ở `main`, nên lấy thẳng từ `dev`:

  ```bash
  git fetch origin dev
  for f in fe-43-journey harden-core-n8n ra-soat-v050; do git show origin/dev:backend/sql/$f.sql | Q && echo "== $f OK"; done
  ```

  Phải thấy `== fe-43-journey OK`, `== harden-core-n8n OK` và `== ra-soat-v050 OK`. Script cuối in các số điện thoại trùng giữa nhiều khách (cần xử lý tay, không chặn phát hành). Từ đây tới khi deploy xong **không khởi động lại backend**.

## 4. Merge và deploy

- [ ] 4.1. Hậu approve PR `Release v0.5.0`. Merge bằng **Create a merge commit**. Chờ `Build va push image` rồi `Deploy` xanh.
- [ ] 4.2. **Chạy SQL lần 2** ngay sau khi deploy xanh:

  ```bash
  for f in fe-43-journey harden-core-n8n ra-soat-v050; do Q < backend/sql/$f.sql && echo "== $f OK"; done
  Q -v pw="$N8N_READONLY_DB_PASSWORD" < backend/sql/readonly-role.sql && echo "== readonly-role OK"
  ```

- [ ] 4.3. Kiểm tra. Kết quả đúng: `0`, `6`, `3`, và hai số ở dòng cuối bằng nhau (ngay sau deploy, khi chưa ai ghi liên hệ mới).

  ```bash
  Q -At -c "select count(*) from followup_tasks where type in ('WARM_NUDGE','HOT_NUDGE','COLD_NURTURE') and state in ('CLAIMED','FAILED','ACTION_STARTED','ACTION_DONE')" \
        -c "select count(*) from information_schema.columns where (table_name,column_name) in (('leads','contacted_at'),('leads','care_email_consent'),('contracts','agreed_price'),('contracts','signed_file_path'),('contracts','signed_file_sha256'),('contracts','signed_file_stored_at'))" \
        -c "select count(*) from information_schema.tables where table_name in ('delivery_actions','viewing_reschedule_tasks','feedback_outbox_events')" \
        -c "select (select count(*) from leads where contacted_at is not null), (select count(distinct lead_id) from viewings where status='ATTENDED' and viewing_time is not null)"
  ```

- [ ] 4.3b. Cột của đợt rà soát. Kết quả đúng: `6`.

  ```bash
  Q -At -c "select count(*) from information_schema.columns where (table_name,column_name) in (('users','active'),('users','token_version'),('viewings','created_at'),('contracts','hold_until'),('contracts','approval_due_at'),('contracts','cancelled_at'))"
  ```

- [ ] 4.4. Backend và nơi lưu hợp đồng:

  ```bash
  cat .deployed-commit
  docker logs realestate-backend --since 15m 2>&1 | grep -iE 'error|warn' | tail -20
  docker exec realestate-backend sh -c 'touch /app/storage/contracts/.t && rm /app/storage/contracts/.t && echo ghi-duoc'
  ```

- [ ] 4.5. Nếu đã đổi `WEBHOOK_SECRET`: sửa credential `Header Auth account` trong n8n ngay bây giờ.

## 5. Import luồng n8n

Import cả 13 luồng, kể cả luồng không đổi, vì chưa có ghi chép về lần import của `v0.4.x`.

- [ ] **5.1. Khai báo hai hàm.** Khác với `import_wf` ở `trien-khai.md`: hàm import ở đây không tự bật luồng.

  ```bash
  imp() { docker cp "n8n-workflows/$1" realestate-n8n:/home/node/import.json && docker exec realestate-n8n n8n import:workflow --input=/home/node/import.json; }
  pub() { docker exec realestate-n8n n8n publish:workflow --id="$1"; }
  ```

- [ ] **5.2. Import, luồng con trước.** Mỗi lệnh n8n mất khoảng 10 giây, cả mục 5 mất vài phút:

  ```bash
  for f in error-workflow thong-bao-nhan-vien backend-gui-thong-bao luong-5-theo-doi-phan-hoi \
           luong-1b-chot-lich-thu-cong luong-1-dat-lich luong-3-hop-dong luong-4-bao-cao \
           luong-5-cam-nhan luong-6-telegram-agent luong-6b-nap-tri-thuc \
           luong-2-follow-up luong-9-follow-up-bac; do imp $f.json || { echo "LOI $f"; break; }; done
  ```

- [ ] **5.3. Bật 11 luồng, chừa luồng 2 và 9.** Giữ đúng thứ tự: n8n từ chối bật một luồng khi luồng con của nó chưa bật. Thấy dòng `Cannot publish workflow` thì xử lý rồi bật lại luồng đó.

  ```bash
  for id in errorWfRealestat thongBaoNhanVien backendGuiThongBao feedbackWorkNotifications luong1bRealestat prt5invo7qugQx74 \
            luong3Realestat0 luong4Realestat0 luong5Realestat0 luong6Realestat0 luong6bRagNap001; do pub $id; done
  docker restart realestate-n8n
  docker exec realestate-n8n n8n list:workflow --active=true
  ```

  Danh sách phải đúng 11 luồng. Thấy luồng 2, 7, 8 hoặc 9 thì `unpublish:workflow` ngay rồi restart lại n8n.

- [ ] **5.4. Xem trước luồng 2 sẽ gửi cho ai.** Chỉ đọc, chưa gửi gì:

  ```bash
  Q < backend/sql/preview-follow-up.sql
  ```

  Khách đã xem nhà từ lâu mà chưa được hỏi cảm nhận cũng nằm trong danh sách. Thấy khách không nên nhận thư thì xử lý xong mới bật.

- [ ] **5.5. Bật luồng 2** sau khi mục 6 đạt:

  ```bash
  pub luong2Realestat0 && docker restart realestate-n8n
  ```

- [ ] **5.6. Luồng 9 giữ tắt.** Chỉ bật khi đủ điều kiện ở mục 9i.3 của [trien-khai.md](trien-khai.md). Luồng này tự đóng khách im lặng 14 ngày, nên cần Hậu xác nhận trước.

## 6. Thử sau deploy

Dùng email `nhadn2457+test<ngày>@gmail.com`. Mỗi mốc chỉ được có **một** thư.

- [ ] Mở trang khách và một trang chi tiết nhà. `/nhan-tin` trả 404 (đã gỡ).
- [ ] Đặt lịch: luồng 1 chạy xong, AI có chấm điểm, khách nhận thư, sale được báo.
- [ ] Duyệt lịch: khách nhận thư chốt lịch, có sự kiện `VIEWING_CONFIRMATION_SENT`.
- [ ] Mở link `/lich/<mã>`: có nút huỷ và xin đổi giờ.
- [ ] Điểm danh "Khách đã đến", gửi phản hồi 1 sao: quản lý nhận đúng một cảnh báo.
- [ ] Hợp đồng có giá thoả thuận, duyệt, ký: có file PDF, trang chi tiết hiện "Khớp".
- [ ] Báo cáo tuần: chạy được, không có tỷ lệ chuyển đổi trên 100%.
- [ ] Bot Telegram trả lời được.
- [ ] Không có lần gửi nào treo:

  ```bash
  Q -c "select workflow, action_type, status, count(*) from delivery_actions group by 1,2,3 order by 1,2,3"
  ```

  `SENT` là đạt. `REVIEW` là chưa rõ kết quả, phải đối soát.

Dữ liệu thử vẫn nằm trong database thật; ghi lại mã khách thử để loại khỏi số liệu báo cáo.

## 7. Kết thúc

- [ ] Bật luồng 2 (bước 5.5), theo dõi Executions qua ít nhất một lượt chạy theo giờ.
- [ ] Hợp đồng đang chờ ký lúc import vẫn chạy bản luồng cũ: khi khách ký xong, quản lý bấm "Lưu lại bản đã ký".
- [ ] Chạy `/root/realestate-backup.sh`, kiểm có `contract_files.tgz`.
- [ ] Gắn tag `v0.5.0`. Cập nhật mục 4 và lệnh `DC` ở mục 1 của `trien-khai.md`, bảng mốc phát hành trong `danh-sach-task.md`, các dòng "chưa kiểm trên server" trong `docs/luong/`.
- [ ] Sau khoảng một tuần chạy ổn: xoá luồng 7, 8 và credential Mautic trong giao diện n8n, xoá biến `MAUTIC_*` và `N8N_LEAD_CHANGED_URL`. Rồi xoá hẳn container, volume và image Mautic (không hoàn tác được, phải có bản sao lưu ở bước 3.1 chép ra ngoài VPS):

  ```bash
  docker rm -v realestate-mautic-web realestate-mautic-worker realestate-mautic-cron realestate-mautic-db
  docker volume ls --format '{{.Name}}' | grep '^realestate-ai-agent_mautic_'
  docker volume rm $(docker volume ls --format '{{.Name}}' | grep '^realestate-ai-agent_mautic_')
  docker rmi mautic/mautic:5-apache mysql:8.0
  Q -c "delete from lead_events where type in ('MAUTIC_SYNCED','MAUTIC_SCORE_CHANGED')"
  ```

  Bỏ thêm bản ghi DNS và tuyến `mautic.<PUBLIC_HOST>` trên `javis-proxy`. Cột `mautic_contact_id`, `mautic_points` trong `leads` tự mất khi backend mới khởi động.

## Quay lại bản cũ

**Trước khi merge (mục 3):** chép lại `docker-compose.server.yml`, script deploy và script sao lưu từ `$B`, `docker start` các container Mautic, bật lại luồng 2, 7, 8. Cột mới không ảnh hưởng backend cũ.

**Sau khi merge:** ưu tiên sửa tiến lên bằng `hotfix/*`. Hạ backend về bản cũ sẽ **xoá** `contacted_at`, giá thoả thuận, thông tin file đã ký và quyền nhận thư. Bắt buộc phải hạ thì:

1. Tắt luồng 2 và 9.
2. Sao lưu lại database ngay lúc đó, vì bản ở bước 3.1 không có dữ liệu mới:

   ```bash
   docker exec realestate-db pg_dump -U realestate -d realestate -Fc > "$B/truoc-khi-ha.dump"
   ```

3. Đặt `IMAGE_TAG=sha-463e4df` trong `.env`, rồi `DC pull backend web && DC up -d backend web`.
4. Import lại các luồng trong `$B/n8n`, publish, restart n8n. Luồng 3 bản mới đọc cột `agreed_price` nên sẽ lỗi với database đã bị xoá cột.

Không xoá dòng trong `delivery_actions`, `followup_tasks`, `feedback_outbox_events`.

## 8. Đã kiểm và chưa kiểm

**Đợt rà soát 26/12:** chạy n8n 2.46.6 tách riêng với Gemini, SMTP, Telegram giả: đặt lịch, duyệt (cả khi thư lỗi), đổi giờ, huỷ, hợp đồng (ký, rút, huỷ sau ký, n8n chết), đã bán, phản hồi, báo cáo, bot gọi lại, luồng 2 và 9. Đã diễn tập nâng cấp từ `463e4df` bằng ba file SQL. **Chưa kiểm:** Gemini, SMTP, Telegram thật và bản n8n 2.45.5 trên server. Khi AI lỗi liên tục, luồng 1 mất khoảng 5 phút mới báo sale.

**Đã kiểm ngày 24/12/2026** trên PostgreSQL tạm, tách khỏi mọi database đang dùng: dựng cấu trúc bằng backend của `main` (`463e4df`), thêm dữ liệu giả, rồi nâng cấp bằng backend của `dev`.

| Thử | Kết quả |
|---|---|
| Script `harden-core-n8n.sql` trước khi sửa | Lỗi `column "last_error" does not exist`, tự hoàn tác |
| Script sau khi sửa, chạy hai lần | Đạt; lần hai không đổi dòng tác vụ nào; lỗi gốc của tác vụ cũ được giữ |
| Tác vụ `COMPLETED`, `REVIEW` và tác vụ không phải marketing | Giữ nguyên |
| Backend cũ khởi động lại sau khi chạy SQL | **Mất hết cột mới**, các bảng mới còn |
| Backend mới khởi động, chưa chạy lại SQL | Đủ cột, nhưng `contacted_at` trống |
| Chạy lại SQL sau deploy | `contacted_at` được điền lại, dữ liệu còn đủ |
| Cột sau nâng cấp so với cài mới | Giống hệt |
| Lệnh compose còn gọi file Mautic, hoặc `server.yml` còn service `mautic_*` | Lỗi, không chạy được |
| Các câu kiểm tra ở mục 2, 4, 5.4 | Chạy được |
| Import 12 luồng vào n8n 3.6.5 trống, không mạng | Đủ 12, không luồng nào tự bật |
| `export:workflow --backup` | Ra đủ 12 file |
| Bật luồng khi thiếu credential, hoặc khi luồng con chưa bật | n8n từ chối và báo lý do |
| Bật 8 luồng (Error, Thông báo, 5b, 1b, 1, 3, 5, 4) trên n8n local 3.6.5 có đủ credential | Đạt |
| Hành trình local qua Mailpit, **không có Gemini**: đặt lịch, duyệt, điểm danh, phản hồi 1 sao, hợp đồng giá thoả thuận, ký, lưu PDF | Chạy tới cuối; lộ ba lỗi ở mục 1 |
| Luồng 1b sau khi sửa: duyệt trên web, duyệt qua link, đổi giờ, xin đổi giờ | Mỗi lần đúng một thư, có biên nhận, không ghi trùng lịch sử |
| Luồng 1 khi AI lỗi | Lead chuyển `FAILED`, không kẹt `PENDING`, sale duyệt tay được. Không ai nhận thư báo |

**Chưa kiểm:**

- Nội dung thật của các file chỉ có trên VPS. Phần nói về script deploy và sao lưu suy ra từ `trien-khai.md`.
- Các lệnh n8n ở mục 3 và 5 trên phiên bản 2.45.5 của server. Luồng 6 và 6b chưa bật thử ở đâu.
- Mười hai luồng chạy thật với Gemini, SMTP, Telegram.
- Khôi phục database từ bản sao lưu của server.
