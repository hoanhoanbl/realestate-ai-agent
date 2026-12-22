const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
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
  const lead = { type, lead_id: 20, name: 'Demo', email: 'demo@example.invalid', level: 'HOT', propertyName: 'Nhà A', viewingTimeText: '09:00' };
  const get = name => ({ item: { json: lead }, first: () => ({ json: { managerEmail: 'manager@example.invalid', publicWebUrl: 'http://localhost:3000' } }) });
  const output = new Function('$', code('Chuẩn bị thông báo NV'))(get);
  assert(output.json.title && output.json.message, `Missing notification for ${type}`);
  if (['ATTENDANCE_ESCALATE', 'EXPIRE_LEAD', 'STAFF_NUDGE'].includes(type)) assert.equal(output.json.emailTo, 'manager@example.invalid');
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
console.log('PASS: L2 node references, error branches, selector (FE-54/SOLD/reschedule), Mautic removal, L5b link, fallback and summary.');
