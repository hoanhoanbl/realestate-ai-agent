// FE-50: kiểm luồng 1b ghi sự kiện VIEWING_CONFIRMATION_SENT đúng chỗ và đúng định dạng ghi chú.
// Chạy: node scripts/check-confirmation-note.cjs  (không cần n8n, backend hay mạng)
// Định dạng ghi chú chốt ở design D10 của change journey-followup-ladder:
//   viewing=<mã buổi xem>;time=<ISO 8601 UTC có mili giây, hậu tố Z>
// Hàm dựng ghi chú của backend (buildViewingConfirmationNote, FE-43) có test riêng; ở đây so với chuỗi mẫu của spec.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const flow = JSON.parse(fs.readFileSync(path.join(__dirname, '../n8n-workflows/luong-1b-chot-lich-thu-cong.json'), 'utf8'));
const get = (name) => flow.nodes.find((n) => n.name === name);
const next = (from) => (flow.connections[from]?.main ?? []).map((group) => group.map((e) => e.node));

const EVENT_NODES = ['Ghi log VIEWING_CONFIRMATION_SENT', 'Ghi log VIEWING_CONFIRMATION_SENT (đổi giờ)'];

// ---- Cấu trúc: sự kiện ghi ngay SAU thư thành công, có nhánh bù trạng thái và nhánh đối soát lỗi gửi L1b
assert.deepEqual(next('Email chốt lịch')[0], [EVENT_NODES[0]], 'Thư chốt lịch phải nối tới node ghi sự kiện');
assert.deepEqual(next('Email chốt lịch')[1], ['Ghi lỗi gửi L1b'], 'Lỗi SMTP của thư chốt lịch phải ghi lỗi đối soát REVIEW');
assert.deepEqual(next(EVENT_NODES[0]), [['Hoàn tất L1b']], 'Ghi sự kiện xong phải hoàn tất L1b');
// Backend chốt lịch trước khi gọi luồng: luồng không được đổi trạng thái khách hay ghi APPROVED lần nữa
assert(!flow.nodes.some((n) => /\/status$|APPROVED"/.test(JSON.stringify([n.parameters.url, n.parameters.jsonBody]))), 'Luồng 1b không đổi trạng thái khách');
assert.deepEqual(next('Email báo giờ mới')[0], [EVENT_NODES[1]], 'Thư báo giờ mới phải nối tới node ghi sự kiện');
assert.deepEqual(next('Email báo giờ mới')[1], ['Ghi lỗi gửi L1b'], 'Lỗi SMTP của thư báo giờ mới phải ghi lỗi đối soát REVIEW');
assert.deepEqual(next(EVENT_NODES[1]), [['Hoàn tất L1b']], 'Node ghi sự kiện của nhánh đổi giờ phải nối tới Hoàn tất L1b');
assert(get('Chuẩn bị gửi L1b'), 'Thiếu node Chuẩn bị gửi L1b');
assert(get('Chỉ cần bù L1b?'), 'Thiếu node Chỉ cần bù L1b?');
assert(get('Hoàn tất L1b'), 'Thiếu node Hoàn tất L1b');
for (const name of EVENT_NODES) {
  const n = get(name);
  assert(n, `Thiếu node ${name}`);
  assert.equal(n.onError, 'continueRegularOutput', `${name}: lỗi ghi sự kiện không được chặn chốt lịch`);
  assert.equal(n.retryOnFail, true, `${name}: phải thử lại`);
  assert.equal(n.maxTries, 3);
  assert.equal(n.waitBetweenTries, 5000);
  assert.match(n.parameters.url, /\/api\/leads\/.*\/events$/);
}
// thư không khẳng định lịch (đã nhận yêu cầu) ở luồng 1 không được ghi sự kiện này
const flow1 = JSON.parse(fs.readFileSync(path.join(__dirname, '../n8n-workflows/luong-1-dat-lich.json'), 'utf8'));
assert(!JSON.stringify(flow1).includes('VIEWING_CONFIRMATION_SENT'), 'Luồng 1 không ghi VIEWING_CONFIRMATION_SENT (design D1)');
// nhánh hẹn lại giờ không phải thư xác nhận lịch
assert(!JSON.stringify(flow.connections['Email báo hẹn lại giờ']).includes('VIEWING_CONFIRMATION_SENT'));

// ---- Chạy node "Chuẩn bị" để lấy viewingTimeIso, rồi chạy biểu thức dựng ghi chú
const prepare = get('Chuẩn bị').parameters.jsCode;
const run = (viewingTime, viewingId) => {
  const cfg = { publicWebUrl: 'https://x.test' };
  const k = { leadId: 7, event: 'approved', by: 'Sale A' };
  const q = { viewing_time: viewingTime, viewing_id: viewingId, latest_viewing_id: viewingId, email: 'a@b.test', name: 'A', phone: '0', property_name: 'N', property_address: 'D', status: 'CONFIRMED', viewing_status: 'NEW', manage_token: '' };
  const DateTime = { fromISO: () => ({ setZone: () => ({ toFormat: () => 'giờ mẫu' }) }) };
  const $ = (name) => ({ first: () => ({ json: name === 'Chuẩn hoá' ? k : cfg }) });
  const $input = { first: () => ({ json: q }) };
  const out = new Function('$', '$input', 'DateTime', prepare)($, $input, DateTime)[0].json;
  const results = EVENT_NODES.map((name) => {
    const expr = get(name).parameters.jsonBody.replace(/^=\{\{/, '').replace(/\}\}$/, '');
    const $$ = (n) => ({ first: () => ({ json: n === 'Chuẩn bị' ? out : cfg }) });
    return new Function('$', `return (${expr});`)($$);
  });
  return { out, results };
};

// giờ UTC, giờ có offset Postgres trả về dạng chuỗi, và Date
for (const [input, expected] of [
  ['2026-11-20T03:00:00.000Z', 'viewing=42;time=2026-11-20T03:00:00.000Z'],
  ['2026-11-20T10:00:00+07:00', 'viewing=42;time=2026-11-20T03:00:00.000Z'],
  [new Date('2026-11-20T07:00:00.000Z'), 'viewing=42;time=2026-11-20T07:00:00.000Z'],
]) {
  const { out, results } = run(input, 42);
  assert.match(out.viewingTimeIso, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, 'viewingTimeIso phải là ISO UTC có mili giây');
  for (const r of results) {
    assert.equal(r.type, 'VIEWING_CONFIRMATION_SENT');
    assert.equal(r.note, expected);
  }
}

// ---- Đi hết đồ thị với kết quả giả của từng node ngoài, đếm thư và lời báo sale
// replies: kết quả giả theo tên node; { fail: '...' } là node đi nhánh lỗi. Trả thứ tự node đã chạy.
function walk({ event = 'approved', leadStatus = 'CONFIRMED', replies }) {
  const ran = {};
  const order = [];
  const $ = (name) => ({ isExecuted: name in ran, first: () => ({ json: ran[name] }) });
  const DateTime = { fromISO: () => ({ setZone: () => ({ toFormat: () => 'giờ mẫu' }) }) };
  const expr = (text, $json) => new Function('$', '$json', '$execution', `return (${text.replace(/^=\{\{/, '').replace(/\}\}$/, '')});`)($, $json, { id: 77 });
  const base = {
    Webhook: { body: { event, leadId: 7, viewingId: 42, by: 'Sale A' } },
    'Cấu hình': { backendUrl: 'http://backend:8081', publicWebUrl: 'https://nha.test' },
    'Lấy dữ liệu lịch': { lead_id: 7, viewing_id: 42, latest_viewing_id: 42, viewing_time: '2026-11-20T03:00:00.000Z', email: 'a@b.test', name: 'A', phone: '0', status: leadStatus, viewing_status: 'NEW' },
  };
  let name = 'Webhook';
  let input = {};
  let error = null;
  while (name) {
    const n = get(name);
    order.push(name);
    let port = 0;
    let out = input;
    const reply = { ...base, ...replies }[name];
    if (n.type === 'n8n-nodes-base.if') {
      const ok = n.parameters.conditions.conditions.every((c) => {
        const left = expr(c.leftValue, input);
        return c.operator.operation === 'exists' ? left != null : c.operator.operation === 'true' ? left === true : left === c.rightValue;
      });
      port = ok ? 0 : 1;
    } else if (n.type === 'n8n-nodes-base.code') {
      try {
        out = new Function('$', '$input', '$json', 'DateTime', n.parameters.jsCode)($, { first: () => ({ json: input }) }, input, DateTime)[0].json;
      } catch (e) {
        error = e.message;
        break;
      }
    } else if (reply?.fail) {
      out = { error: reply.fail };
      if (n.onError === 'continueErrorOutput') port = 1;
      else if (n.onError !== 'continueRegularOutput') { error = reply.fail; break; }
    } else if (reply !== undefined) out = reply;
    else if (n.type !== 'n8n-nodes-base.noOp') throw new Error(`Thiếu kết quả giả cho node ${name}`);
    if (n.type === 'n8n-nodes-base.httpRequest') order.sent = { ...order.sent, [name]: expr(n.parameters.jsonBody, input) };
    ran[name] = out;
    input = out;
    name = flow.connections[name]?.main?.[port]?.[0]?.node;
  }
  return { order, sent: order.sent ?? {}, error, mails: order.filter((x) => get(x).type === 'n8n-nodes-base.emailSend') };
}
const staff = { assigneeId: 5, leadId: 7, title: 'Chưa gửi được thư, hãy gọi khách: A', message: 'Hãy gọi khách' };
const http = { [EVENT_NODES[0]]: {}, [EVENT_NODES[1]]: {}, 'Ghi log RESCHEDULE_REQUESTED': {}, 'Hoàn tất L1b': { ok: true }, 'Ghi lỗi gửi L1b': staff };
const send = { action: 'SEND', actionId: 9 };
const TELL = ['Ghi lỗi gửi L1b', 'Báo sale gọi khách', 'Kiểm tra đã báo sale'];

for (const [event, mail, leadStatus] of [['approved', 'Email chốt lịch', 'CONFIRMED'], ['rescheduled', 'Email báo giờ mới', 'CONFIRMED'], ['reschedule_requested', 'Email báo hẹn lại giờ', 'NEW']]) {
  // Gửi được: đúng một thư, hoàn tất, không báo sale
  const ok = walk({ event, leadStatus, replies: { ...http, 'Chuẩn bị gửi L1b': send, [mail]: { messageId: '<m1>' } } });
  assert.equal(ok.error, null);
  assert.deepEqual(ok.mails, [mail], `${event}: đúng một thư`);
  assert.equal(ok.order.at(-1), 'Hoàn tất L1b');
  assert.equal(ok.sent['Hoàn tất L1b'].receipt, '<m1>');
  assert(!ok.order.some((x) => TELL.includes(x)), `${event}: gửi được thì không báo sale gọi`);
  assert.equal(ok.sent['Chuẩn bị gửi L1b'].viewingTime, '2026-11-20T03:00:00.000Z', 'Backend cần giờ đã đọc để bỏ thư soạn theo giờ cũ');

  // SMTP lỗi: ghi lỗi, báo sale, không ghi sự kiện "đã gửi", không gửi lại, lần chạy vẫn thành công
  const down = walk({ event, leadStatus, replies: { ...http, 'Chuẩn bị gửi L1b': send, [mail]: { fail: 'connect ECONNREFUSED 127.0.0.1:1025' }, 'Báo sale gọi khách': { emailSent: false, telegramSent: true } } });
  assert.equal(down.error, null, `${event}: báo được sale thì lần chạy không lỗi`);
  assert.deepEqual(down.mails, [mail]);
  assert.deepEqual(down.order.slice(-3), TELL);
  assert(!down.order.some((x) => EVENT_NODES.includes(x) || x === 'Hoàn tất L1b'), `${event}: thư lỗi không được ghi là đã gửi`);
  assert.deepEqual(down.sent['Ghi lỗi gửi L1b'], { event, actionId: 9, executionId: '77', error: 'connect ECONNREFUSED 127.0.0.1:1025' });

  // Không báo được ai: lần chạy lỗi để Error workflow báo quản lý
  for (const reply of [{ emailSent: false, telegramSent: false, emailError: 'SMTP down' }, { fail: 'sub-workflow lỗi' }]) {
    const lost = walk({ event, leadStatus, replies: { ...http, 'Chuẩn bị gửi L1b': send, [mail]: { fail: 'Timeout' }, 'Báo sale gọi khách': reply } });
    assert.match(lost.error, /không báo được nhân viên gọi khách: (SMTP down|sub-workflow lỗi)/);
  }

  // Không có email: không gửi thư nào, sale được báo gọi khách
  const none = walk({ event, leadStatus, replies: { ...http, 'Chuẩn bị gửi L1b': { action: 'TELL_STAFF', actionId: null, reason: 'Khách không có địa chỉ email' }, 'Báo sale gọi khách': { emailSent: true } } });
  assert.equal(none.error, null);
  assert.deepEqual(none.mails, []);
  assert.deepEqual(none.order.slice(-3), TELL);
  assert.equal(none.sent['Ghi lỗi gửi L1b'].error, 'Khách không có địa chỉ email');
  assert.equal(none.sent['Ghi lỗi gửi L1b'].actionId, undefined, 'Chưa thử gửi thì không có mã lần gửi');

  // Đã gửi, đang gửi hoặc chờ đối soát: không gửi thêm, không báo thêm
  for (const action of ['SKIP', 'REVIEW']) {
    const skip = walk({ event, leadStatus, replies: { ...http, 'Chuẩn bị gửi L1b': { action, actionId: 9 } } });
    assert.deepEqual([skip.error, skip.mails, skip.order.at(-1)], [null, [], 'Bỏ qua (lịch đã huỷ hoặc đã xử lý)']);
  }
  const finalize = walk({ event, leadStatus, replies: { ...http, 'Chuẩn bị gửi L1b': { action: 'FINALIZE_ONLY', actionId: 9, receipt: '<cu>' } } });
  assert.deepEqual([finalize.error, finalize.mails, finalize.order.at(-1)], [null, [], 'Hoàn tất L1b']);
}
assert.equal(get('Ghi lỗi gửi L1b').retryOnFail, true, 'Ghi lỗi gọi lại được vì backend không ghi trùng');
assert.equal(get('Báo sale gọi khách').parameters.workflowId.value, 'thongBaoNhanVien');
console.log('PASS: luồng 1b gửi đúng một thư; thư lỗi hoặc không có email thì ghi lại và báo sale gọi khách');
console.log('PASS: luồng 1b ghi VIEWING_CONFIRMATION_SENT sau thư chốt lịch và thư báo giờ mới, ghi chú đúng định dạng');
