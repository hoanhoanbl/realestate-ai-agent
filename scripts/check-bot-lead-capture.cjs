// FE-36: kiểm tra luồng 6 lưu liên hệ khách và báo sale phụ trách.
// Chạy: node scripts/check-bot-lead-capture.cjs  (không cần n8n, backend hay mạng)
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const workflow = JSON.parse(fs.readFileSync(path.join(__dirname, '../n8n-workflows/luong-6-telegram-agent.json'), 'utf8'));
const node = (name) => {
  const found = workflow.nodes.find((n) => n.name === name);
  assert.ok(found, `thiếu node "${name}"`);
  return found;
};
const text = (name) => JSON.stringify(node(name).parameters);

// Dựng $('Tên node') giống n8n: first() trả json của node
function context(nodes) {
  return (name) => {
    const entry = nodes[name];
    return { isExecuted: entry !== undefined, first: () => { assert.ok(entry !== undefined, `node "${name}" chưa chạy trên nhánh này`); return { json: entry }; } };
  };
}
const run = (name, json, nodes) =>
  new Function('$', '$json', node(name).parameters.jsCode)(context(nodes), json)[0].json;

const msg = { chatId: 555, firstName: 'Bình', username: 'binh_tg', text: 'ok xác nhận' };
const cfg = { publicWebUrl: 'https://web.example.test' };
const reply = { chatId: 555, reply: 'Đã ghi nhận', route: 'AGENT', usedFallback: false, escalate: false, reason: '' };
const extract = (steps) =>
  run('Trích liên hệ đã lưu', reply, {
    'Chuẩn hoá tin nhắn': msg,
    'AI Agent tư vấn': steps === undefined ? { output: 'x' } : { output: 'x', intermediateSteps: steps },
  });
const step = (observation, tool = 'Lưu liên hệ khách') => ({ action: { tool, toolInput: {} }, observation });
const lead = { id: 30, name: 'Bình', phone: '0901234567', assignedUserId: 5 };

module.exports = { workflow, extract };
if (require.main === module) {
  // ---- 3.1 công cụ lưu liên hệ
  const tool = node('Lưu liên hệ khách');
  assert.equal(tool.type, 'n8n-nodes-base.httpRequestTool');
  assert.equal(tool.parameters.method, 'POST');
  assert.match(tool.parameters.url, /\/api\/leads\/intake$/);
  assert.ok(workflow.connections['Lưu liên hệ khách'].ai_tool[0].some((c) => c.node === 'AI Agent tư vấn'), 'công cụ chưa nối vào Agent');
  assert.ok(tool.parameters.headerParameters.parameters.some((h) => h.name === 'X-Webhook-Secret'));
  for (const name of ['Lưu liên hệ khách', 'Đặt lịch xem nhà']) {
    const body = node(name).parameters.jsonBody;
    assert.match(body, /chatId: String\(\$\('Chuẩn hoá tin nhắn'\)\.first\(\)\.json\.chatId\)/, `${name}: chatId phải lấy từ n8n`);
    assert.doesNotMatch(body, /\$fromAI\('chatId'/, `${name}: model không được quyết định chatId`);
  }
  const body = tool.parameters.jsonBody;
  assert.doesNotMatch(body, /consentMarketing|email|budget/, 'bot không thu đồng ý marketing, email, ngân sách');
  assert.match(body, /source: 'telegram'/);
  for (const field of ['name', 'phone', 'needs']) assert.match(body, new RegExp(`\\$fromAI\\('${field}'`));
  const agent = node('AI Agent tư vấn').parameters.options;
  assert.equal(agent.returnIntermediateSteps, true);
  for (const phrase of ['Lưu liên hệ khách', 'xác nhận để nhân viên gọi lại', 'KHÔNG hỏi email, ngân sách', 'không bao giờ gọi lại với cùng số', 'KHÔNG nói khách đã có hồ sơ']) {
    assert.ok(agent.systemMessage.includes(phrase), `prompt thiếu: ${phrase}`);
  }

  // ---- 3.2 trích kết quả công cụ
  const created = extract([step(JSON.stringify({ lead, created: true, reopened: false }))]);
  assert.equal(created.captured, true); assert.equal(created.returning, false);
  assert.equal(created.assigneeId, 5); assert.equal(created.leadId, 30);
  assert.equal(created.reply, 'Đã ghi nhận', 'giữ nguyên dữ liệu câu trả lời');
  // Dạng thật n8n ghi: tên công cụ bị đổi thành chữ không dấu, kết quả là mảng một phần tử
  assert.equal(extract([step(JSON.stringify([{ lead, created: true, reopened: false }]), 'L_u_li_n_h_kh_ch')]).captured, true, 'tên công cụ n8n đã đổi');
  const reopened = extract([step({ lead, created: false, reopened: true })]);
  assert.equal(reopened.captured, true); assert.equal(reopened.returning, false);
  const existing = extract([step(JSON.stringify({ lead, created: false, reopened: false }))]);
  assert.equal(existing.captured, true); assert.equal(existing.returning, true);
  const unassigned = extract([step(JSON.stringify({ lead: { ...lead, assignedUserId: null }, created: true, reopened: false }))]);
  assert.equal(unassigned.captured, true); assert.equal(unassigned.assigneeId, 0, 'chưa có người phụ trách: quản lý nhận');
  for (const [label, steps] of [
    ['lỗi 400', [step(JSON.stringify({ statusCode: 400, message: 'phone không hợp lệ' }))]],
    ['văn bản thường', [step('Không lưu được')]],
    ['rỗng', [step('')]],
    ['công cụ khác', [step(JSON.stringify({ lead, created: true }), 'Đặt lịch xem nhà')]],
    ['không có bước', []],
    ['thiếu intermediateSteps', undefined],
  ]) {
    const r = extract(steps);
    assert.equal(r.captured, false, `${label}: không được báo sale`);
    assert.equal(r.reply, 'Đã ghi nhận');
  }

  // ---- nội dung báo sale
  const compose = (x) => run('Soạn báo sale khách mới', x, { 'Chuẩn hoá tin nhắn': msg, 'Cấu hình': cfg });
  const n = compose(created);
  assert.equal(n.title, 'Khách Telegram để lại số'); assert.equal(n.assigneeId, 5);
  assert.ok(Object.prototype.hasOwnProperty.call(n, 'assigneeId'), 'phải có khoá assigneeId để sub-workflow gửi đúng người');
  assert.equal(n.actions[0].url, 'https://web.example.test/admin/leads/30');
  assert.ok(n.actions.some((a) => a.url === 'https://t.me/binh_tg'));
  assert.ok(n.fields.some((f) => f.value === '@binh_tg'));
  assert.equal(compose(existing).title, 'Khách cũ nhắn lại');
  assert.equal(compose({ ...created, username: '' }).actions.length, 1);
  assert.equal(compose({ ...unassigned, username: '' }).assigneeId, 0);

  assert.ok(compose(extract([step({ lead: { ...lead, needs: 'căn 3PN' }, created: false, reopened: false })])).fields.some((f) => f.value === 'căn 3PN'), 'báo sale kèm điều khách cần');
  assert.ok(!compose(created).fields.some((f) => f.label === 'Khách cần'), 'không có nhu cầu thì bỏ dòng');

  // ---- khôi phục dữ liệu sau khi báo sale
  assert.deepEqual(run('Khôi phục câu trả lời', { telegramSent: true }, { 'Trích liên hệ đã lưu': created }), created);
  assert.equal(node('Báo sale khách mới').onError, 'continueRegularOutput', 'báo sale lỗi không được chặn trả lời khách');
  assert.equal(node('Báo sale khách mới').parameters.options.waitForSubWorkflow, true);
  assert.equal(node('Báo sale khách mới').parameters.workflowId.value, node('Báo nhân viên').parameters.workflowId.value);

  // ---- khách viết số và muốn được gọi lại: lưu khách ngay, không chỉ báo miệng
  const find = (t) => run('Tìm số gọi lại', {}, { 'Chuẩn hoá tin nhắn': { ...msg, text: t } });
  for (const [t, phone] of [
    ['Gọi lại cho tôi số 0905123456 nhé', '0905123456'], ['gọi tôi +84 905 123 456', '+84 905 123 456'],
    ['Cho gặp nhân viên, sđt 0905.123.456 3 tỷ', '0905.123.456'], ['goi lai 84905123456', '84905123456'],
    ['liên hệ 0084 0905123456', '0084 0905123456'], ['gọi (028) 3822 1234', '028) 3822 1234'],
  ]) assert.deepEqual(find(t), { phone, saveContact: true }, t);
  for (const t of ['Cho tôi gặp nhân viên', 'Gọi cho tôi về căn 3000000000 đồng', 'Mã đơn 0905123456789 gọi lại', '0905123456']) {
    assert.equal(find(t).saveContact, false, t);
  }
  const save = node('Lưu khách muốn gọi lại');
  assert.match(save.parameters.url, /\/api\/leads\/intake$/);
  assert.equal(save.onError, 'continueRegularOutput');
  const body2 = new Function('$', '$json', `return (${save.parameters.jsonBody.replace(/^=\{\{/, '').replace(/\}\}$/, '')});`)(
    context({ 'Chuẩn hoá tin nhắn': { ...msg, firstName: '', text: 'gọi 0905123456' } }), { phone: '0905123456' });
  assert.deepEqual(JSON.parse(body2), { name: 'Khách Telegram', phone: '0905123456', needs: 'gọi 0905123456', source: 'telegram', chatId: '555' });
  const toStaff = (saved) => run('Soạn tin chuyển nhân viên', {}, saved === undefined ? {} : { 'Lưu khách muốn gọi lại': saved });
  assert.equal(toStaff({ lead: { ...lead } }).captured, true);
  assert.match(toStaff({ lead: { ...lead } }).reply, /đã ghi nhận số điện thoại/);
  for (const saved of [undefined, { error: { message: '400' } }, {}]) {
    assert.equal(toStaff(saved).captured, false);
    assert.match(toStaff(saved).reply, /để lại số điện thoại/);
  }

  // ---- báo nhân viên: luôn theo người phụ trách, không bao giờ rơi về nhóm Telegram chung
  const staff = (base, owner) => run('Soạn báo nhân viên', owner, { 'Chuẩn hoá tin nhắn': msg, 'Cấu hình': cfg, 'Cần báo nhân viên?': base });
  const linked = staff(toStaff({ lead }), { leadId: 30, assignedUserId: 5 });
  assert.equal(linked.assigneeId, 5);
  assert.equal(linked.actions[0].url, 'https://web.example.test/admin/leads/30');
  assert.ok(linked.fields.some((f) => f.value === '0901234567') && linked.title.includes('cần gọi lại'));
  for (const owner of [{ leadId: null, assignedUserId: null }, { error: { message: 'timeout' } }, {}]) {
    const x = staff(toStaff(undefined), owner);
    assert.ok(Object.prototype.hasOwnProperty.call(x, 'assigneeId'), 'thiếu khoá assigneeId là gửi vào nhóm chung');
    assert.equal(x.assigneeId, 0);
    assert.ok(!x.actions.some((a) => a.url.includes('/admin/leads/')));
  }
  assert.match(node('Tra người phụ trách').parameters.url, /\/api\/chat-logs\/owner$/);
  assert.equal(node('Tra người phụ trách').onError, 'continueRegularOutput');
  // Báo nhân viên hỏng: đã lưu số thì giữ câu trả lời, chưa lưu thì không hứa suông
  const answer = (base) => run('Chuẩn bị trả lời', {}, { 'Chuẩn hoá tin nhắn': msg, 'Cấu hình': cfg, 'Cần báo nhân viên?': base, 'Báo nhân viên': { error: 'x' } }).reply;
  assert.match(answer(toStaff({ lead })), /đã ghi nhận số điện thoại/);
  assert.match(answer(toStaff(undefined)), /chưa kết nối được nhân viên/);

  // ---- tra lịch: chatId do n8n đưa vào vị trí đầu, câu SQL chỉ trả khách đã gắn với chat (chạy thật ở bộ test backend)
  const lookup = node('Tra cứu lịch đã đặt').parameters;
  assert.match(lookup.options.queryReplacement, /^=\{\{ \$\('Chuẩn hoá tin nhắn'\)\.first\(\)\.json\.chatId \}\},/);
  assert.match(lookup.query, /c\.chat_id = \$1::text AND c\.lead_id = l\.id/);
  assert.match(lookup.query, /CASE v\.status/);

  // ---- 6b nạp và luồng 6 tra phải dùng cùng một mô hình embedding
  const flow6b = JSON.parse(fs.readFileSync(path.join(__dirname, '../n8n-workflows/luong-6b-nap-tri-thuc.json'), 'utf8'));
  const model = node('Gemini Embedding').parameters.modelName;
  assert.ok(model);
  assert.equal(flow6b.nodes.find((x) => x.name === 'Gemini Embedding').parameters.modelName, model);

  // ---- đường nối và tham chiếu
  const names = new Set(workflow.nodes.map((x) => x.name));
  for (const [from, outputs] of Object.entries(workflow.connections)) {
    assert.ok(names.has(from), `connections: node nguồn không có: ${from}`);
    for (const branches of Object.values(outputs)) for (const branch of branches) for (const c of branch) assert.ok(names.has(c.node), `connections: ${from} nối tới node không có: ${c.node}`);
  }
  for (const x of workflow.nodes) {
    for (const m of JSON.stringify(x.parameters).matchAll(/\$\('((?:[^'\\]|\\.)+)'\)/g)) assert.ok(names.has(m[1]), `${x.name} tham chiếu node không có: ${m[1]}`);
  }
  const to = (from, branch = 0) => workflow.connections[from].main[branch].map((c) => c.node);
  assert.deepEqual(to('Kiểm tra câu trả lời'), ['Trích liên hệ đã lưu']);
  assert.deepEqual(to('Có liên hệ mới?', 0), ['Soạn báo sale khách mới']);
  assert.deepEqual(to('Có liên hệ mới?', 1), ['Cần báo nhân viên?']);
  assert.deepEqual(to('Khôi phục câu trả lời'), ['Cần báo nhân viên?']);
  assert.equal(node('Phân loại ý định').onError, 'continueErrorOutput');
  assert.deepEqual(to('Phân loại ý định', 4), ['Tin xin lỗi'], 'phân loại lỗi phải xin lỗi khách, không im lặng');
  assert.deepEqual(to('Phân loại ý định', 1), ['Tìm số gọi lại']);
  assert.deepEqual(to('Có số gọi lại?', 0), ['Lưu khách muốn gọi lại']);
  assert.deepEqual(to('Có số gọi lại?', 1), ['Soạn tin chuyển nhân viên']);
  assert.deepEqual(to('Lưu khách muốn gọi lại'), ['Soạn tin chuyển nhân viên']);
  assert.deepEqual(to('Cần báo nhân viên?', 0), ['Tra người phụ trách']);
  assert.deepEqual(to('Tra người phụ trách'), ['Soạn báo nhân viên']);
  assert.ok(text('Có liên hệ mới?').includes('$json.captured === true'));
  console.log('FE-36 luồng 6: đạt (lưu liên hệ, gọi lại, báo đúng người phụ trách, tra lịch theo chat, phân loại lỗi)');
}
