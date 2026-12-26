// Rà soát v0.5.0: chạy thử vòng đời hợp đồng trên đồ thị luồng 3 (duyệt, ký, nhắc, hết hạn, rút, lỗi thư).
// Chạy: node scripts/check-contract-lifecycle.cjs  (không cần n8n, backend hay mạng)
const assert = require('node:assert/strict');
const { startRun, HOUR } = require('./lib/contract-flow-sim.cjs');

const expired = (r) => r.backend.count('/expired');
const mailsOf = (r, node) => r.mails.filter((m) => m.node === node);

const approved = (options) => {
  const r = startRun(options);
  assert.equal(r.waiting?.name, 'Chờ quản lý duyệt', r.error?.message);
  r.wake({ action: 'approve' });
  return r;
};

// 1. Thư quản lý chỉ dẫn tới trang web: máy quét thư mở link không duyệt hay từ chối được
{
  const r = startRun();
  const [mail] = mailsOf(r, 'Email quản lý duyệt');
  assert(mail.html.includes('/admin/hop-dong/7"'));
  assert(!/webhook-waiting|resumeUrl|action=/.test(mail.html), 'Thư quản lý không được chứa link đánh thức luồng');
  assert.equal((mail.html.match(/<a /g) || []).length, 1);
}

// 2. Đang chờ duyệt: gọi link không có action, action lạ hay "signed" đều quay lại chờ tới đúng mốc cũ
{
  const r = startRun();
  const { until } = r.waiting;
  for (const query of [{}, { action: '' }, { action: 'xoa' }, { action: 'signed' }]) {
    r.clock.now += HOUR;
    r.wake(query);
    assert.deepEqual([r.waiting?.name, r.waiting?.until], ['Chờ quản lý duyệt', until], 'Không được tính lại 48 giờ');
  }
  assert.equal(expired(r), 0);
  assert.equal(r.responses.at(-1), 'Trả lời link sai');
  // Hết 48 giờ thật thì đóng, báo sale phụ trách và quản lý
  r.timeout();
  assert.equal(r.status, 'success', r.error?.message);
  assert.equal(r.backend.c.status, 'EXPIRED');
  assert.equal(r.staff.length, 1);
  assert.equal(r.staff[0].assigneeId, 4);
  assert(/quá hạn duyệt/.test(r.staff[0].title));
  assert.equal(mailsOf(r, 'Email báo quản lý').length, 1);
}

// 3. Đã duyệt, bấm lại link cũ: không nhắc, không hết hạn, không tính lại giờ
{
  const r = approved();
  const { until } = r.waiting;
  assert.equal(r.waiting.name, 'Chờ khách ký');
  assert.equal(mailsOf(r, 'Email khách ký')[0].to, 'lan@example.test', 'Thư mời ký gửi email hiện tại của khách');
  for (const action of ['approve', 'approve', 'reject', '']) {
    r.clock.now += 60_000;
    r.wake({ action });
    assert.deepEqual([r.status, r.waiting?.name, r.waiting?.until], ['waiting', 'Chờ khách ký', until]);
  }
  assert.equal(mailsOf(r, 'Email nhắc ký').length, 0, 'Bấm lại link không được gửi thư nhắc');
  assert.equal(expired(r), 0);
  assert.equal(r.backend.c.status, 'SENT');

  // Đủ 48 giờ mới nhắc; bấm lại ở lần chờ hai cũng không đóng hợp đồng
  r.timeout();
  assert.equal(mailsOf(r, 'Email nhắc ký').length, 1);
  assert.equal(r.waiting.name, 'Chờ khách ký lần 2');
  const second = r.waiting.until;
  r.clock.now += HOUR;
  r.wake({ action: 'approve' });
  assert.deepEqual([r.waiting?.name, r.waiting?.until], ['Chờ khách ký lần 2', second]);
  assert.equal(expired(r), 0);
  assert.equal(mailsOf(r, 'Email nhắc ký').length, 1, 'Chỉ nhắc một lần');

  // Link ký hết hạn thật thì đóng
  r.timeout();
  assert.equal(r.status, 'success', r.error?.message);
  assert.equal(r.backend.c.status, 'EXPIRED');
  assert(/không ký/.test(r.staff[0].title));
  assert.equal(mailsOf(r, 'Email báo quản lý').length, 1);
  assert(!mailsOf(r, 'Email báo quản lý')[0].html.includes('Lan <b>'), 'Tên khách phải được thoát HTML');
}

// 4. Hợp đồng đã đóng hoặc đã xử lý ở nơi khác: kết thúc êm, không thư, không lỗi
for (const status of ['REJECTED', 'EXPIRED', 'CANCELLED']) {
  for (const stage of ['duyệt', 'ký', 'ký lần 2']) {
    const r = stage === 'duyệt' ? startRun() : approved();
    if (stage === 'ký lần 2') r.timeout();
    const before = [r.mails.length, r.staff.length];
    r.backend.c.status = status;
    r.timeout();
    assert.equal(r.status, 'success', `${status}/${stage}: ${r.error?.message}`);
    assert.equal(r.order.at(-1), 'Kết thúc êm');
    assert.deepEqual([r.mails.length, r.staff.length], before, `${status}/${stage}: không được gửi thêm thư`);
    assert.equal(expired(r), 0);
  }
}
{
  // Quản lý duyệt trực tiếp trên web vì tưởng lần chạy đã mất: lần chạy cũ thức dậy thì thôi
  const r = startRun();
  Object.assign(r.backend.c, { status: 'SENT', expiresAt: r.clock.now + 9 * 24 * HOUR });
  r.timeout();
  assert.deepEqual([r.status, r.order.at(-1), expired(r)], ['success', 'Kết thúc êm', 0]);
}
// Bị huỷ, hoặc lần chạy khác đã lưu nháp: trước khi soạn, hay đúng lúc sắp lưu bản nháp
for (const status of ['REJECTED', 'PENDING_APPROVAL']) {
  for (const at of ['Chuẩn hoá', 'Lưu bản nháp']) {
    const r = startRun({ beforeNode: (name, backend) => { if (name === at) backend.c.status = status; } });
    assert.deepEqual([r.status, r.order.at(-1), r.mails.length], ['success', 'Kết thúc êm', 0], `${status} trước "${at}": ${r.error?.message}`);
  }
}
{
  // Backend từ chối vì hợp đồng vừa đổi trạng thái ngay lúc bấm duyệt hoặc từ chối: êm
  for (const action of ['approve', 'reject']) {
    const r = startRun();
    r.backend.c.status = 'REJECTED';
    r.wake({ action });
    assert.deepEqual([r.status, r.order.at(-1)], ['success', 'Kết thúc êm']);
    assert.equal(mailsOf(r, 'Email khách ký').length, 0);
  }
  // Backend lỗi thật khi hợp đồng còn chờ duyệt: phải dừng ở trạng thái lỗi
  const r = startRun();
  r.backend.failing.add('/issue-token');
  r.wake({ action: 'approve' });
  assert.equal(r.status, 'error');
  assert.equal(r.order.at(-1), 'Dừng vì backend lỗi');
  const late = approved();
  late.timeout();
  late.backend.failing.add('/expired');
  late.timeout();
  assert.deepEqual([late.status, late.order.at(-1)], ['error', 'Dừng vì backend lỗi']);
}

// 5. Từ chối: báo đúng sale phụ trách hiện tại, kể cả chưa có ai (0); không báo được thì lỗi
{
  const r = startRun();
  r.backend.c.assigneeId = 9;
  r.wake({ action: 'reject', reason: 'Sai giá' });
  assert.equal(r.status, 'success', r.error?.message);
  assert.equal(r.staff[0].assigneeId, 9);
  assert(r.staff[0].message.includes('Sai giá'));
  assert.equal(mailsOf(r, 'Email báo quản lý').length, 0);
  const none = startRun({ staffResult: () => ({ emailSent: false, telegramSent: false, emailError: 'hỏng' }) });
  none.backend.c.assigneeId = 0;
  none.wake({ action: 'reject', reason: 'x' });
  assert.equal(none.staff[0].assigneeId, 0);
  assert.equal(none.status, 'error');
}

// 6. Khách ký (lần chờ một, lần chờ hai, hoặc mất tín hiệu ký): lưu PDF trước, một thư khách có link bản hợp đồng, một tin sale, một thư quản lý
for (const how of ['ký lần 1', 'ký lần 2', 'mất tín hiệu']) {
  const r = approved();
  if (how === 'ký lần 2') r.timeout();
  r.backend.c.status = 'SIGNED';
  r.backend.c.assigneeId = 6;
  if (how === 'mất tín hiệu') r.timeout();
  else r.wake({ action: 'signed' });
  assert.equal(r.status, 'success', r.error?.message);
  const [confirm] = mailsOf(r, 'Email xác nhận đã ký');
  assert(confirm.html.includes('http://web/hop-dong/tok'), 'Thư xác nhận phải có link bản hợp đồng');
  assert(r.order.indexOf('Lưu bản đã ký') < r.order.indexOf('Email xác nhận đã ký'));
  assert.equal(r.staff.length, 1);
  assert.equal(r.staff[0].assigneeId, 6);
  assert.equal(mailsOf(r, 'Email báo đã ký').length, 1);
  assert.deepEqual([...r.backend.actions].map(([k, a]) => [k, a.status]), [['L3_SIGNED_CONFIRM:7', 'COMPLETED'], ['L3_SIGNED_STAFF:7', 'COMPLETED']]);
}

// 7. Lỗi sau ký: thư khách hỏng vẫn báo sale, ghi /fail đúng khoá, và lần chạy kết thúc lỗi
{
  const signedRun = (options, tweak = () => {}) => {
    const r = approved(options);
    r.backend.c.status = 'SIGNED';
    tweak(r);
    r.wake({ action: 'signed' });
    return r;
  };
  const statuses = (r) => Object.fromEntries([...r.backend.actions].map(([k, a]) => [k, a.status]));

  let r = signedRun({ mailFails: (n) => n === 'Email xác nhận đã ký' });
  assert.equal(r.status, 'error');
  assert(/thư xác nhận/.test(r.error.message) && /#7/.test(r.error.message));
  assert.deepEqual(statuses(r), { 'L3_SIGNED_CONFIRM:7': 'REVIEW', 'L3_SIGNED_STAFF:7': 'COMPLETED' });
  assert(r.staff[0].note.includes('0900000001'), 'Sale phải được nhắc gọi khách');

  r = signedRun({ staffResult: () => ({ emailSent: false, telegramSent: false }) });
  assert.equal(r.status, 'error');
  assert.deepEqual(statuses(r), { 'L3_SIGNED_CONFIRM:7': 'COMPLETED', 'L3_SIGNED_STAFF:7': 'REVIEW' });

  r = signedRun({ mailFails: (n) => n === 'Email báo đã ký' });
  assert.deepEqual([r.status, statuses(r)['L3_SIGNED_STAFF:7']], ['error', 'REVIEW']);

  r = signedRun({}, (x) => x.backend.failing.add('/archive'));
  assert.equal(r.status, 'error');
  assert(/Lưu lại bản đã ký/.test(r.error.message));
  assert.equal(mailsOf(r, 'Email xác nhận đã ký').length, 1, 'Lưu PDF lỗi không chặn thư');

  // Khách không còn email: bỏ qua thư khách, vẫn báo sale và không tính là lỗi
  r = signedRun({}, (x) => { x.backend.c.email = null; });
  assert.equal(r.status, 'success', r.error?.message);
  assert.deepEqual(statuses(r), { 'L3_SIGNED_STAFF:7': 'COMPLETED' });

  // Backend đã tự gửi thay (đã có khoá): không gửi lặp
  r = signedRun({}, (x) => { x.backend.actions.set('L3_SIGNED_CONFIRM:7', { id: 1, status: 'COMPLETED' }); x.backend.actions.set('L3_SIGNED_STAFF:7', { id: 2, status: 'COMPLETED' }); });
  assert.equal(r.status, 'success', r.error?.message);
  assert.deepEqual([mailsOf(r, 'Email xác nhận đã ký').length, r.staff.length], [0, 0]);
}

// 8. Không có hợp đồng thì vẫn báo lỗi
{
  const missing = startRun({ existing: false });
  assert.equal(missing.status, 'error');
  assert.equal(missing.order.at(-1), 'Không có hợp đồng');
}

console.log('PASS: vòng đời hợp đồng luồng 3 (bấm lại link, hết hạn, kết thúc êm, sau ký)');
