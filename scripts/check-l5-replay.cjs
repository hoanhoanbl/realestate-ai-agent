const assert = require('node:assert/strict');
const workflow = require('../n8n-workflows/luong-5-cam-nhan.json');
const params = name => workflow.nodes.find(node => node.name === name).parameters;
const input = json => ({ first: () => ({ json }) });
const prepare = new Function('$input', params('Chuẩn bị').jsCode);
const analyze = new Function('$', '$input', params('Kiểm tra AI').jsCode);
const ack = { feedback_id: 2, lead_id: 1, rating: 1, name: '<Lan>', property_name: 'Căn A',
  interest: 'OTHER', email: 'lan@example.test', needsThankYou: true, needsManagerAlert: true,
  summary: '<đã lưu>', nextAction: 'Gọi lại', sentiment: 'NEGATIVE' };
let context = prepare(input(ack))[0].json;
let analysis;
function lookup(name) {
  if (name === 'Chuẩn bị') return input(context);
  if (name === 'Cấu hình') return input({ managerEmail: 'manager@example.test', webUrl: 'https://example.test' });
  assert.equal(name, 'Kiểm tra AI');
  return { isExecuted: !!analysis, first() { assert.ok(analysis, 'AI has not run'); return { json: analysis }; } };
}
function render(value) {
  return value.replace(/\{\{(.*?)\}\}/gs, (_, expression) =>
    new Function('$', 'return (' + expression + ')')(lookup));
}
context = prepare(input({ ...ack, rating: 2, comment: 'Nhà ồn, muốn xem căn khác' }))[0].json;
const prompt = render(params('Basic LLM Chain').text);
for (const line of ['Khách: <Lan>', 'Căn nhà: Căn A', 'Đánh giá: 2/5 sao',
  'Khách chọn: Muốn xem thêm căn khác', 'Góp ý của khách: Nhà ồn, muốn xem căn khác']) assert.ok(prompt.includes(line), line);
context = prepare(input(ack))[0].json;
assert.ok(render(params('Basic LLM Chain').text).includes('Góp ý của khách: (không ghi)'));
const gate = name => render(params(name).conditions.conditions[0].leftValue);
const alert = () => render(params('Email cảnh báo quản lý').html);
assert.equal(gate('Cần báo quản lý?'), '=true');
assert.equal(gate('Có email khách?'), '=true');
assert.match(alert(), /&lt;đã lưu&gt;/);
assert.match(render(params('Email cảnh báo quản lý').subject), /1\/5/);
assert.match(render(params('Email cảm ơn khách').html), /&lt;Lan&gt;/);
assert.equal(render(params('Email cảm ơn khách').toEmail), '=lan@example.test');
analysis = analyze(lookup, input({ error: 'offline' }))[0].json;
assert.ok(analysis.usedFallback && analysis.needManager);
assert.equal(gate('Cần bổ sung cảnh báo?'), '=false');
context = prepare(input({ ...ack, rating: 3, needsManagerAlert: false, needsThankYou: false }))[0].json;
analysis = analyze(lookup, input({ output: { sentiment: 'NEGATIVE', summary: '<mới>', nextAction: 'Gọi' } }))[0].json;
assert.equal(gate('Có email khách?'), '=false');
assert.equal(gate('Cần báo quản lý?'), '=false');
assert.equal(gate('Cần bổ sung cảnh báo?'), '=true');
assert.match(alert(), /&lt;mới&gt;/);
const target = (name, port) => workflow.connections[name].main[port].map(edge => edge.node);
assert.deepEqual(target('Lưu kết quả AI', 0), ['Hoàn tất phân tích L5']);
assert(!workflow.nodes.some(node => node.name === 'Ghi log FEEDBACK_ANALYZED'));
assert.deepEqual(target('Hoàn tất phân tích L5', 0), ['Cần bổ sung cảnh báo?']);
assert.deepEqual(target('Cần bổ sung cảnh báo?', 0), ['Bắt đầu cảnh báo L5']);
for (const name of ['Cần phân tích AI?', 'Được báo quản lý?', 'Được gửi cảm ơn?'])
  assert.deepEqual(target(name, 1), ['Hoàn tất outbox L5']);
console.log('PASS L5 replay, low rating, Gemini fallback and new negative result');
