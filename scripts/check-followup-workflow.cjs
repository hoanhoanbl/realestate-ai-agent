const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { normalize } = require('./check-notification-routing.cjs');
const root = path.resolve(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const workflow = JSON.parse(read('n8n-workflows/luong-2-follow-up.json'));
const query = workflow.nodes.find(n => n.name === 'Lấy lead cần follow-up').parameters.query;
if (process.argv.includes('--sql')) {
  const { FOLLOWUP_SNAPSHOT_SQL } = require('../backend/dist/followups/followup-sql.js');
  const fixture = read('backend/test/followup-selection.fixture.sql')
    .replace('-- SELECTOR', query.trim().replace(/;$/, ''))
    .replace('TRUNCATE pg_temp.leads', `PREPARE followup_snapshot(int,text,int) AS ${FOLLOWUP_SNAPSHOT_SQL};\nEXECUTE followup_snapshot(1,'REMINDER:%',1);\nDEALLOCATE followup_snapshot;\nTRUNCATE pg_temp.leads`);
  process.stdout.write(fixture);
  return;
}
assert.equal(query.replace(/\r\n/g, '\n'), read('backend/sql/preview-follow-up.sql').replace(/\r\n/g, '\n'));
const names = new Set(workflow.nodes.map(n => n.name));
assert.equal(names.size, workflow.nodes.length);
for (const node of workflow.nodes) {
  if (node.parameters.jsCode) new Function('$', '$json', '$input', node.parameters.jsCode);
  for (const match of JSON.stringify(node.parameters).matchAll(/\$\('([^']+)'\)/g)) assert(names.has(match[1]), `Missing reference ${match[1]}`);
  for (const groups of Object.values(workflow.connections[node.name] ?? {})) {
    for (const edges of groups) for (const edge of edges) assert(names.has(edge.node), `Missing target ${edge.node}`);
  }
  if (node.onError === 'continueErrorOutput') assert(workflow.connections[node.name]?.main?.[1]?.length, `Missing error route for ${node.name}`);
}

// Xác nhận L2 đã gỡ hoàn toàn Mautic và nhánh nuôi dưỡng cũ, đồng thời giữ nhánh gọi L5b.
const raw = JSON.stringify(workflow);
for (const forbidden of ['mautic', 'WARM_NUDGE', 'HOT_NUDGE', 'COLD_NURTURE', 'Gửi Mautic nuôi dưỡng', 'Chuẩn bị bản tin COLD']) {
  assert(!raw.toLowerCase().includes(forbidden.toLowerCase()), `L2 không được còn tham chiếu ${forbidden}`);
}
assert(workflow.connections['Cấu hình'].main[0].some(e => e.node === 'Nhắc việc sau phản hồi'), 'L2 phải giữ nhánh gọi L5b');
assert(query.includes("COALESCE(s.property_status,'AVAILABLE')<>'SOLD'"), 'L2 selector phải chặn căn SOLD');
assert(query.includes('NOT s.confirmation_covers_reminder'), 'L2 selector phải tích hợp FE-54');
assert(query.includes("latest_v.status='ATTENDED'"), 'L2 hỏi cảm nhận theo buổi đã xem gần nhất, kể cả khi buổi sau bị huỷ');
assert(query.includes("%-> CONFIRMED%"), 'L2 không nhắc khi thư chốt lịch còn đang gửi');
assert(query.includes('NOT s.has_open_reschedule_request'), 'L2 selector phải tạm hoãn nhắc khi đang có yêu cầu đổi giờ mở');

const code = name => workflow.nodes.find(n => n.name === name).parameters.jsCode;
const ctx = { type: 'REMINDER', name: 'Test', email: 'test@example.invalid', propertyName: 'Nhà A', viewingTimeText: '09:00', propertyAddress: 'Đà Nẵng' };
const fallback = new Function('$', '$json', code('Kiểm tra nội dung AI'))(() => ({ item: { json: ctx } }), { error: 'AI unavailable' });
assert.equal(fallback.json.usedFallback, true);
assert(fallback.json.body.includes('Test'));
const merged = new Function('$input', code('Tổng hợp'))({ all: () => [
  { json: { type: 'REMINDER' } }, { json: { type: 'SKIPPED' } }, { json: { type: 'ERROR' } },
] });
assert.equal(merged[0].json.total, 1);
assert.equal(merged[0].json.failed, 1);
assert.equal(merged[0].json.skipped, 1);
assert.equal(workflow.nodes.find(n => n.name === 'Email khách').retryOnFail, false);
assert(workflow.nodes.find(n => n.name === 'Hoàn tất tác vụ'));
assert(!names.has('Chuyển VIEWED'));
for (const type of ['STAFF_NUDGE', 'ATTENDANCE_CHECK', 'ATTENDANCE_ESCALATE', 'EXPIRE_LEAD']) {
  const lead = { type, lead_id: 20, assigned_user_id: 7, name: 'Demo', email: 'demo@example.invalid', level: 'HOT', propertyName: 'Nhà A', viewingTimeText: '09:00' };
  const get = name => ({ item: { json: lead }, first: () => ({ json: { managerEmail: 'manager@example.invalid', publicWebUrl: 'http://localhost:3000' } }) });
  const output = new Function('$', code('Chuẩn bị thông báo NV'))(get);
  assert(output.json.title && output.json.message, `Missing notification for ${type}`);
  // Có dữ liệu khách: luôn có khoá assigneeId (quản lý = 0). Thiếu khoá này thì sale phụ trách không nhận được.
  assert.equal(output.json.assigneeId, type === 'ATTENDANCE_CHECK' ? 7 : 0);
  assert(!('emailTo' in output.json));
  const routed = normalize(output.json, { id: 7, email: 'sale@example.test', telegramChatId: '123' });
  assert.equal(routed.recipient, type === 'ATTENDANCE_CHECK' ? 'assignee' : 'manager');
  assert.equal(routed.telegram.chat_id, type === 'ATTENDANCE_CHECK' ? '123' : '-1001');
  const restore = new Function('$', code('Khôi phục nội dung'))(name => ({ item: { json: name === 'Chuẩn bị ngữ cảnh' ? lead : output.json } }));
  assert.equal(restore.json.title, output.json.title);
  for (const name of ['Có dữ liệu?', 'Là thông báo sale?', 'Cần qua AI?']) {
    const expr = workflow.nodes.find(n => n.name === name).parameters.conditions.conditions[0].leftValue.slice(3, -2);
    assert.equal(new Function('$', '$json', `return (${expr});`)(get, lead), name !== 'Cần qua AI?', `Wrong ${name} route for ${type}`);
  }
}
const saleCheck = code('Kiểm tra gửi sale');
const getExpired = () => ({ item: { json: { type: 'EXPIRE_LEAD' } } });
assert.throws(() => new Function('$', '$json', saleCheck)(getExpired, { telegramSent: true, emailSent: false }), /email quản lý/);
assert.doesNotThrow(() => new Function('$', '$json', saleCheck)(getExpired, { emailSent: true }));
// FE-46: thực thi mã của nhánh thư mẫu mà không kết nối SMTP, Gemini hay Postgres.
function branch(name, item) {
  const expr = workflow.nodes.find(n => n.name === name).parameters.conditions.conditions[0].leftValue.slice(3, -2);
  return new Function('$', '$json', 'return (' + expr + ')')(() => ({ item: { json: item } }), item);
}
const missed = { type: 'REBOOK_INVITE', lead_id: 4, property_id: 8, propertyName: 'Nhà A & B', name: '<Khách>', email: null };
assert(branch('Có dữ liệu?', missed));
assert(branch('Mời hẹn lại?', missed));
assert(!branch('Cần qua AI?', missed));
assert(!branch('Là thông báo sale?', missed));
for (const type of ['REMINDER', 'FEEDBACK']) {
  assert(!branch('Mời hẹn lại?', { type }));
  assert(branch('Cần qua AI?', { type }));
}
const route = (name, index = 0) => workflow.connections[name].main[index].map(edge => edge.node);
assert.deepEqual(route('Chuẩn bị ngữ cảnh'), ['Mời hẹn lại?']);
assert.deepEqual(route('Mời hẹn lại?'), ['Thư mời hẹn lại']);
assert.deepEqual(route('Mời hẹn lại?', 1), ['Cần qua AI?']);
assert.deepEqual(route('Thư mời hẹn lại'), ['Bắt đầu gửi']);
assert.equal(workflow.nodes.find(n => n.name === 'Thư mời hẹn lại').onError, 'continueErrorOutput');
assert.deepEqual(route('Thư mời hẹn lại', 1), ['Có mã tác vụ?']);
assert.deepEqual(route('Được phép gửi?'), ['Khôi phục nội dung']);
assert.deepEqual(route('Là thông báo sale?', 1), ['Email khách']);
assert.deepEqual(route('Không xác nhận bắt đầu'), ['Gom bỏ qua']);
const compose = new Function('$', '$json', code('Thư mời hẹn lại'));
const config = () => ({ first: () => ({ json: { publicWebUrl: 'https://example.invalid/' } }) });
const letter = compose(config, missed).json;
assert(letter.bodyHtml.includes('https://example.invalid/nha/8"'));
assert(letter.bodyHtml.includes('Nhà A &amp; B'));
assert(!letter.bodyHtml.includes('<Khách>'));
assert.throws(() => compose(config, { ...missed, property_id: 0 }));
const getRebook = name => {
  assert(['Chuẩn bị ngữ cảnh', 'Thư mời hẹn lại'].includes(name), name);
  return { item: { json: name === 'Thư mời hẹn lại' ? letter : missed } };
};
const restoreLetter = new Function('$', '$json', code('Khôi phục nội dung'));
assert.throws(() => restoreLetter(getRebook, { allowed: true }));
const delivered = restoreLetter(getRebook, { allowed: true, email: 'current@example.invalid' }).json;
assert.equal(delivered.email, 'current@example.invalid');
assert.equal(delivered.bodyHtml, letter.bodyHtml);
const denied = new Function('$json', code('Không xác nhận bắt đầu'));
assert(denied({ allowed: false, skipped: true }).json.skipped);
assert.throws(() => denied({ allowed: false }));
assert.equal(new Function('$input', code('Tổng hợp'))({ all: () => [{ json: delivered }] })[0].json.rebook, 1);
console.log('PASS: L2 routes, FE-46 template and start, FE-54/SOLD/reschedule, L5b, fallback and summary.');
