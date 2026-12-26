// FE-49: kiểm luồng 3 lưu bản đã ký TRƯỚC các thư sau ký, ở cả hai đường "đã ký lần 1" và "lần 2".
// Chạy: node scripts/check-contract-archive-order.cjs  (không cần n8n, backend hay mạng)
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '../n8n-workflows/luong-3-hop-dong.json'), 'utf8'));
const get = (name) => {
  const node = wf.nodes.find((n) => n.name === name);
  assert(node, `Thiếu node "${name}"`);
  return node;
};

const SAVE = 'Lưu bản đã ký';
const READ = 'Đọc hợp đồng đã ký';
const HAS_MAIL = 'Khách có email?';
const MAILS = ['Email xác nhận đã ký', 'Báo sale đã ký', 'Email báo đã ký'];
const SUMMARY = 'Tổng kết sau ký';
const CHECK = 'Có lỗi sau ký?';
const STOP = 'Dừng vì lỗi sau ký';
const SIGNED_IFS = ['Đã ký lần 1?', 'Đã ký lần 2?'];
// Chống gửi lặp: thư khách và tin nội bộ có khoá riêng, mỗi bên ghi dấu trước khi gửi và ghi kết quả sau khi gửi.
const CUSTOMER = { begin: 'Ghi dấu xác nhận ký L3', guard: 'Chưa gửi xác nhận ký?', done: 'Hoàn tất xác nhận ký L3', fail: 'Ghi lỗi thư xác nhận' };
const STAFF = { begin: 'Ghi dấu báo đã ký', guard: 'Chưa báo đã ký?', draft: 'Soạn báo đã ký', done: 'Hoàn tất báo đã ký', fail: 'Ghi lỗi báo đã ký' };

// Cạnh của đồ thị: tên node -> các node đứng ngay sau (mọi đầu ra)
const next = (name) =>
  Object.values(wf.connections[name] ?? {}).flatMap((outputs) => outputs.flat().map((c) => c.node));
const outputTargets = (name, index) => (wf.connections[name]?.main?.[index] ?? []).map((c) => c.node);

// Các node tới được từ `starts`, không đi qua node `blocked`
const reach = (starts, blocked) => {
  const seen = new Set();
  const stack = [...starts];
  while (stack.length) {
    const n = stack.pop();
    if (n === blocked || seen.has(n)) continue;
    seen.add(n);
    stack.push(...next(n));
  }
  return seen;
};

// 1. Node lưu: POST /archive, thử 3 lần, lỗi thì đi tiếp (để thư vẫn gửi)
const save = get(SAVE);
assert.equal(save.parameters.method, 'POST');
assert(/\/api\/contracts\/\{\{[^}]*contractId[^}]*\}\}\/archive$/.test(save.parameters.url), `URL lưu sai: ${save.parameters.url}`);
assert.equal(save.parameters.genericAuthType, 'httpHeaderAuth', 'Phải gửi X-Webhook-Secret qua credential header');
assert.equal(save.retryOnFail, true);
assert.equal(save.maxTries, 3);
assert.equal(save.onError, 'continueRegularOutput', 'Lưu lỗi thì luồng vẫn đi tiếp để khách và sale nhận thư');

// 2. Cả hai đường "đã ký" đi vào node lưu, không có đường nào vào thư mà không qua nó
for (const ifName of SIGNED_IFS) {
  assert.deepEqual(outputTargets(ifName, 0), [SAVE], `${ifName} (đã ký) phải đi vào "${SAVE}"`);
}
assert.deepEqual(outputTargets(SAVE, 0), [READ]);
assert.deepEqual(outputTargets(READ, 0), [HAS_MAIL]);
assert.deepEqual(outputTargets(HAS_MAIL, 0), [CUSTOMER.begin]);
assert.deepEqual(outputTargets(HAS_MAIL, 1), [STAFF.begin], 'Khách không có email vẫn phải báo sale');
assert.deepEqual(outputTargets(CUSTOMER.begin, 0), [CUSTOMER.guard]);
assert.deepEqual(outputTargets(CUSTOMER.guard, 0), [MAILS[0]], 'Chưa gửi thì mới gửi thư xác nhận');
assert.deepEqual(outputTargets(CUSTOMER.guard, 1), [STAFF.begin], 'Đã gửi khách rồi vẫn xét phần báo sale');
const signedStarts = SIGNED_IFS.flatMap((n) => outputTargets(n, 0));
const withoutSave = reach(signedStarts, SAVE);
for (const mail of MAILS) {
  assert(!withoutSave.has(mail), `Có đường tới "${mail}" mà không qua "${SAVE}"`);
}
// ... và ngược lại: qua node lưu thì tới được cả hai thư
const withSave = reach(signedStarts, null);
for (const mail of MAILS) assert(withSave.has(mail), `"${mail}" không còn được nối vào luồng`);

// 3. Gửi xong ghi /complete, gửi lỗi ghi /fail; lỗi thư khách không chặn việc báo sale
assert.deepEqual(outputTargets(MAILS[0], 0), [CUSTOMER.done]);
assert.deepEqual(outputTargets(MAILS[0], 1), [CUSTOMER.fail]);
for (const n of [CUSTOMER.done, CUSTOMER.fail]) assert.deepEqual(outputTargets(n, 0), [STAFF.begin]);
assert.deepEqual(outputTargets(STAFF.guard, 0), [STAFF.draft]);
assert.deepEqual(outputTargets(STAFF.guard, 1), [SUMMARY]);
assert.deepEqual(outputTargets(STAFF.draft, 0), [MAILS[1]]);
for (const n of [MAILS[1], MAILS[2], 'Sale đã nhận?']) assert.deepEqual(outputTargets(n, 1), [STAFF.fail], `${n} lỗi phải ghi /fail`);
assert.deepEqual(outputTargets(MAILS[2], 0), [STAFF.done]);
for (const n of [STAFF.done, STAFF.fail]) assert.deepEqual(outputTargets(n, 0), [SUMMARY]);
const keys = [CUSTOMER.begin, STAFF.begin].map((n) => /actionKey: '([A-Z0-9_]+):'/.exec(get(n).parameters.jsonBody)?.[1]);
assert.deepEqual(keys, ['L3_SIGNED_CONFIRM', 'L3_SIGNED_STAFF'], 'Hai khoá riêng, trùng với backend (contracts.service.ts finishSigned)');

// 4. Có lỗi thì dừng ở trạng thái lỗi (Stop and Error), không thì kết thúc
assert.deepEqual(outputTargets(SUMMARY, 0), [CHECK]);
assert.deepEqual(outputTargets(CHECK, 0), [STOP], 'Lỗi sau ký phải tới node dừng vì lỗi');
assert.deepEqual(outputTargets(CHECK, 1), [], 'Không lỗi thì kết thúc bình thường');
assert.equal(get(STOP).type, 'n8n-nodes-base.stopAndError');
const summary = get(SUMMARY).parameters.jsCode;
assert(summary.includes('Lưu lại bản đã ký'), 'Thông báo lỗi phải chỉ cách xử lý cho quản lý');
assert(summary.includes(`$('${SAVE}')`) && summary.includes('.ok !== true'), 'Phải coi mọi kết quả khác ok:true là lưu lỗi');

// 5. Nhánh hết hạn không lưu gì
assert(!reach(outputTargets('Việc tiếp theo lần 2', 0), null).has(SAVE), 'Nhánh hết hạn không được gọi lưu trữ');

// 6. Luồng này dùng Error workflow để báo quản lý
assert(wf.settings.errorWorkflow, 'Thiếu errorWorkflow trong settings');

// 7. Mọi tham chiếu trong connections trỏ tới node có thật
const names = new Set(wf.nodes.map((n) => n.name));
for (const [from, outs] of Object.entries(wf.connections)) {
  assert(names.has(from), `connections có node không tồn tại: ${from}`);
  for (const c of Object.values(outs).flat(2)) assert(names.has(c.node), `${from} nối tới node không tồn tại: ${c.node}`);
}

console.log('PASS check-contract-archive-order');
