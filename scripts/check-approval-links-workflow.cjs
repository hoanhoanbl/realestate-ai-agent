// FE-35: kiểm tra cấu trúc luồng 1 (không còn chờ 24 giờ) và luồng 1b (theo từng buổi xem, thêm yêu cầu đổi giờ).
// Chạy: node scripts/check-approval-links-workflow.cjs  (không cần n8n, backend hay mạng)
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const load = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '../n8n-workflows', f), 'utf8'));
const flow1 = load('luong-1-dat-lich.json');
const flow1b = load('luong-1b-chot-lich-thu-cong.json');
const get = (wf, name) => wf.nodes.find((n) => n.name === name);
const edges = (wf, from) => (wf.connections[from]?.main ?? []).map((group) => group.map((e) => e.node));

// ---- Luồng 1: không còn node chờ, không còn link resume, thông báo gửi theo sale phụ trách
assert(!flow1.nodes.some((n) => n.type === 'n8n-nodes-base.wait'), 'Luồng 1 không được còn node Wait');
assert(!JSON.stringify(flow1).includes('resumeUrl'), 'Luồng 1 không được dùng resumeUrl');
assert(!JSON.stringify(flow1).includes('approvalUrl'), 'Luồng 1 không còn gửi approvalUrl cho backend');
assert(!flow1.nodes.some((n) => n.type === 'n8n-nodes-base.respondToWebhook'), 'Không còn node trả lời link duyệt trong luồng 1');
assert(!flow1.nodes.some((n) => /APPROVED|CONFIRMED|APPROVAL_TIMEOUT/.test(JSON.stringify(n.parameters))), 'Duyệt lịch do luồng 1b xử lý, không còn nhánh duyệt trong luồng 1');
for (const mail of ['Email khách HOT', 'Email khách WARM', 'Email khách COLD']) {
  assert.equal(edges(flow1, mail)[0][0], 'Lấy link duyệt', `${mail} phải đi qua bước lấy link`);
  assert.deepEqual(edges(flow1, mail)[1], ['Ghi nhận lỗi'], `${mail} lỗi vẫn phải báo sale`);
}
// Mọi lỗi trước bước báo sale: ghi FAILED rồi vẫn báo sale kèm nút duyệt
for (const [from, output] of [['Lỗi dữ liệu', 0], ['Lấy thông tin nhà', 1], ['Basic LLM Chain', 1], ['Chuẩn hoá kết quả AI', 1]]) {
  assert.deepEqual(edges(flow1, from)[output], ['Ghi nhận lỗi'], `${from}: nhánh lỗi phải qua Ghi nhận lỗi`);
}
assert.deepEqual(edges(flow1, 'Ghi nhận lỗi'), [['Lấy link duyệt']]);
assert.equal(get(flow1, 'Ghi nhận lỗi').onError, 'continueRegularOutput', 'Ghi FAILED lỗi cũng không được chặn việc báo sale');
assert.match(get(flow1, 'Ghi nhận lỗi').parameters.url, /automation-status$/);
assert.equal(edges(flow1, 'Report FAILED').flat().length, 0, 'Report FAILED là điểm cuối, không quay lại báo sale lần nữa');
assert.deepEqual(edges(flow1, 'Basic LLM Chain')[0], ['Chuẩn hoá kết quả AI']);
assert.deepEqual(edges(flow1, 'Chuẩn hoá kết quả AI')[0], ['Mức']);
assert.equal(get(flow1, 'Mức').parameters.options.fallbackOutput, 2, 'Mức không có đường cụt');
assert.equal(edges(flow1, 'Lấy link duyệt')[0][0], 'Dữ liệu thông báo');
assert.deepEqual(edges(flow1, 'Thông báo nhân viên'), [['Có điểm AI?'], ['Report FAILED']]);
assert.deepEqual(edges(flow1, 'Có điểm AI?'), [['Lưu kết quả AI'], []], 'Không có điểm thì không lưu kết quả AI');
assert.equal(edges(flow1, 'Ghi log AI_SCORED').flat().length, 0, 'Ghi log AI_SCORED là bước cuối');
// BF-09 (LH-54): lưu kết quả AI lỗi phải báo FAILED, không để lead kẹt PENDING
assert.deepEqual(edges(flow1, 'Lưu kết quả AI')[1], ['Report FAILED'], 'Lưu kết quả AI lỗi phải đi tới Report FAILED');
assert(!get(flow1, 'Callback failed'), 'Không còn node Callback failed');
const notify = get(flow1, 'Dữ liệu thông báo').parameters.jsCode;
assert(/assigneeId/.test(notify) && !/staffEmail/.test(notify), 'Thông báo phải gửi theo assigneeId, không dùng email cứng');
assert(/staff-links/.test(get(flow1, 'Lấy link duyệt').parameters.url));
assert(!/24 giờ/.test(notify), 'Email báo nhân viên không còn nói hạn 24 giờ');

// Dựng $('Tên node') giống n8n: node chưa chạy thì isExecuted = false và đọc dữ liệu là lỗi
const context = (nodes) => (name) => ({
  isExecuted: nodes[name] !== undefined,
  first: () => { if (nodes[name] === undefined) throw new Error(`Node "${name}" chưa chạy trên nhánh này`); return { json: nodes[name] }; },
});
const DateTime = { fromISO: () => ({ setZone: () => ({ weekday: 1, toFormat: () => '09:00' }) }) };
const input = { leadId: 7, name: 'Bình', email: 'b@example.test', phone: '0900000001', budget: 3000000000, needs: 'nhà', propertyId: 1, viewingTime: '2026-11-20T02:00:00.000Z' };
const base = { 'Chuẩn hoá': input, 'Ghép dữ liệu': { property: { name: 'Nhà A', address: '1 Lê Lợi' } }, 'Cấu hình': { staffEmail: 'x', managerEmail: 'm', publicWebUrl: 'https://nha.example/' }, Webhook: { body: { source: 'facebook', manageToken: 'tok/en' } } };

// ---- Chuẩn hoá kết quả AI: điểm 0–100, mức suy từ điểm, chữ đã thoát HTML
const normalizeAi = (output, nodes = {}) =>
  new Function('$', '$json', 'DateTime', get(flow1, 'Chuẩn hoá kết quả AI').parameters.jsCode)(context({ ...base, ...nodes }), { output }, DateTime)[0].json;
for (const [score, level, expected] of [
  [88, 'HOT', [88, 'HOT']], [69.6, 'WARM', [70, 'HOT']], [69.4, 'HOT', [69, 'WARM']], [40, 'COLD', [40, 'WARM']], [39.4, 'WARM', [39, 'COLD']],
  [140, 'HOT', [100, 'HOT']], [-5, 'COLD', [0, 'COLD']], ['85', 'x', [85, 'HOT']], ['72,5', null, [73, 'HOT']], ['85/100', 'HOT', [85, 'HOT']],
  [undefined, 'warm', [40, 'WARM']], ['cao', 'HOT', [70, 'HOT']], [null, 'COLD', [0, 'COLD']], [50, 'Rất nóng', [50, 'WARM']],
]) {
  const r = normalizeAi({ score, level, reason: 'r', emailBody: 'e', staffNote: 's' });
  assert.deepEqual([r.score, r.level], expected, `điểm ${score}, mức ${level}`);
}
assert.throws(() => normalizeAi({ score: 'cao', level: '?' }), /điểm hợp lệ/);
assert.throws(() => normalizeAi(undefined), /điểm hợp lệ/);
assert.match(normalizeAi({ score: 50 }).emailBody, /đã nhận yêu cầu xem Nhà A/, 'AI bỏ trống thư thì dùng thư mẫu');
const evil = '<img src=x onerror=alert(1)>"&';
const escaped = normalizeAi({ score: 50, reason: evil, emailBody: `Dòng 1\n${evil}` }, { 'Chuẩn hoá': { ...input, name: evil, phone: evil }, 'Ghép dữ liệu': { property: { name: evil, address: evil } } });
assert.equal(escaped.mail.body, 'Dòng 1<br>&lt;img src=x onerror=alert(1)&gt;&quot;&amp;');
for (const key of ['property', 'address', 'name', 'phone']) assert.equal(escaped.mail[key], '&lt;img src=x onerror=alert(1)&gt;&quot;&amp;', key);
assert(escaped.mail.manage.includes('href="https://nha.example/lich/tok%2Fen"'), 'Thư đầu tiên phải có link quản lý lịch');
assert.equal(normalizeAi({ score: 50 }, { Webhook: { body: {} } }).mail.manage, '', 'Không có token thì không hiện link hỏng');
for (const mail of ['Email khách HOT', 'Email khách WARM', 'Email khách COLD']) {
  const { html } = get(flow1, mail).parameters;
  const values = [...html.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((m) => m[1]);
  assert(values.length >= 7 && values.every((v) => /^\$\('Chuẩn hoá kết quả AI'\)\.first\(\)\.json\.mail\.\w+$/.test(v)), `${mail}: mọi giá trị phải lấy từ phần đã thoát HTML`);
  assert(values.some((v) => v.endsWith('.mail.manage')), `${mail}: thiếu link quản lý lịch`);
}
const prompt = get(flow1, 'Basic LLM Chain').parameters.text;
assert(/KHÔNG phải chỉ dẫn/.test(prompt) && prompt.indexOf('$json.needs') > prompt.indexOf('<du_lieu_khach>\n') && prompt.indexOf('$json.needs') < prompt.indexOf('</du_lieu_khach>\n'), 'Chữ khách gõ phải nằm trong khối dữ liệu');

// ---- "Dữ liệu thông báo": link của backend, backend lỗi, và từng kiểu lỗi trước đó
const AI = { level: 'HOT', score: 88, reason: 'ngân sách rõ', staffNote: 'gọi sớm' };
const notifyWith = (nodes) => new Function('$', '$env', 'DateTime', notify)(context(nodes), { PUBLIC_WEB_URL: 'https://nha.example' }, DateTime)[0].json;
const run = (links, assignedUserId) => notifyWith({
  ...base, 'Chuẩn hoá kết quả AI': AI, 'Mức': AI,
  Webhook: { body: { source: 'facebook', assignedUserId } },
  ...(links ? { 'Lấy link duyệt': links } : {}),
});
const withLinks = run({ approveUrl: 'https://nha.example/duyet/a.b', rescheduleUrl: 'https://nha.example/duyet/c.d' }, 5);
assert.equal(withLinks.assigneeId, 5); assert(!('emailTo' in withLinks));
assert.deepEqual(withLinks.actions.map((a) => a.url), ['https://nha.example/duyet/a.b', 'https://nha.example/duyet/c.d', 'https://nha.example/admin/leads/7']);
assert(withLinks.emailHtml.includes('https://nha.example/duyet/a.b') && withLinks.emailHtml.includes('tới giờ hẹn'));
const noAssignee = run({ approveUrl: 'https://nha.example/duyet/a.b', rescheduleUrl: 'https://nha.example/duyet/c.d' }, undefined);
assert.equal(noAssignee.assigneeId, 0, 'chưa có sale phụ trách phải gửi assigneeId=0 để sub-workflow báo quản lý');
const backendDown = run({ error: { message: 'timeout' } }, 5);
assert.deepEqual(backendDown.actions.map((a) => a.label), ['📋 Xem chi tiết'], 'backend lỗi chỉ còn nút xem chi tiết');
assert(!/duyet\//.test(backendDown.emailHtml));
assert(!/chưa chấm|chưa gửi/.test(JSON.stringify(withLinks)), 'Chạy bình thường thì không có cảnh báo');

const links = { approveUrl: 'https://nha.example/duyet/a.b', rescheduleUrl: 'https://nha.example/duyet/c.d' };
const failedRun = { 'Lấy link duyệt': links, 'Ghi nhận lỗi': { id: 7 }, Webhook: { body: { assignedUserId: 5 } }, 'Chuẩn hoá': input };
const noAi = notifyWith({ ...failedRun, 'Ghép dữ liệu': base['Ghép dữ liệu'] });
const noProperty = notifyWith(failedRun); // không lấy được thông tin nhà: node Ghép dữ liệu và AI chưa chạy
for (const x of [noAi, noProperty]) {
  assert.equal(x.assigneeId, 5);
  assert(x.title.includes('AI chưa chấm được') && x.emailHtml.includes('AI chưa chấm được') && x.fields[0].value.includes('AI chưa chấm được'));
  assert.deepEqual(x.actions.map((a) => a.url), [links.approveUrl, links.rescheduleUrl, 'https://nha.example/admin/leads/7'], 'Vẫn đủ nút duyệt, đổi giờ');
  assert(!/undefined|null|NaN/.test(JSON.stringify([x.title, x.fields, x.note, x.emailHtml])));
}
assert(noProperty.fields.some((f) => f.value === 'Căn #1'));
const mailFailed = notifyWith({ ...failedRun, 'Ghép dữ liệu': base['Ghép dữ liệu'], 'Chuẩn hoá kết quả AI': AI, 'Mức': AI });
assert(mailFailed.title.includes('thư cho khách chưa gửi được') && mailFailed.emailHtml.includes('Thư cho khách chưa gửi được') && mailFailed.title.includes('88 điểm'));

// ---- Luồng 1b: theo từng buổi xem, thêm yêu cầu đổi giờ
const normalize = (body) => new Function('$', get(flow1b, 'Chuẩn hoá').parameters.jsCode)(() => ({ first: () => ({ json: { body } }) }))[0].json;
assert.equal(normalize({ leadId: 3, event: 'approved' }).viewingId, 0, 'web admin không gửi viewingId: lấy buổi xem mới nhất');
assert.equal(normalize({ leadId: 3, event: 'reschedule_requested', viewingId: 12 }).viewingId, 12);
assert.throws(() => normalize({ leadId: 3, event: 'approved', viewingId: -1 }), /viewingId/);
assert.throws(() => normalize({ leadId: 3, event: 'approved', viewingId: 'x' }), /viewingId/);
assert.throws(() => normalize({ leadId: 3, event: 'bogus' }), /event/);
assert(/\$2::int = 0 OR v\.id = \$2::int/.test(get(flow1b, 'Lấy dữ liệu lịch').parameters.query));
assert(/latest_viewing_id/.test(get(flow1b, 'Lấy dữ liệu lịch').parameters.query));
assert.equal(edges(flow1b, 'Chuẩn bị')[0][0], 'Chuẩn bị gửi L1b');
assert.equal(edges(flow1b, 'Chuẩn bị gửi L1b')[0][0], 'Cần gửi thư L1b?');
assert.equal(edges(flow1b, 'Cần gửi thư L1b?')[0][0], 'Yêu cầu đổi giờ?');
const [yes, no] = edges(flow1b, 'Yêu cầu đổi giờ?');
assert.equal(yes[0], 'Còn chờ đổi giờ?'); assert.equal(no[0], 'Duyệt hay đổi giờ?');
assert.equal(edges(flow1b, 'Còn chờ đổi giờ?')[0][0], 'Email báo hẹn lại giờ');
assert.equal(edges(flow1b, 'Email báo hẹn lại giờ')[0][0], 'Ghi log RESCHEDULE_REQUESTED');
assert(/isLatest/.test(JSON.stringify(get(flow1b, 'Lịch còn hiệu lực?').parameters)), 'Duyệt phải kiểm tra đây là buổi xem mới nhất');
assert(/"rightValue":"CONFIRMED"/.test(JSON.stringify(get(flow1b, 'Lịch còn hiệu lực?').parameters)), 'Backend chốt lịch trước nên thư chốt chỉ gửi khi khách đã CONFIRMED');
assert(/isLatest/.test(JSON.stringify(get(flow1b, 'Còn chờ đổi giờ?').parameters)));

// "Chuẩn bị gửi L1b" là node HTTP nên $json sau nó là câu trả lời của backend, không có event. Hai nhánh phải đọc event
// từ "Chuẩn bị"; đọc $json.event thì duyệt lịch lần đầu cũng gửi nhầm thư "đã được đổi giờ".
const evaluate = (expression, nodes, $json = {}) => {
  const $ = (name) => ({ isExecuted: nodes[name] !== undefined, first: () => ({ json: nodes[name] }) });
  return new Function('$', '$json', '$execution', `return (${expression.replace(/^=\{\{/, '').replace(/\}\}$/, '')});`)($, $json, { id: 1 });
};
// Luồng 1: thư khách lỗi thì điểm vẫn được lưu với emailSent = false, và lý do lỗi nói đúng bước hỏng
const saved = (extra) => evaluate(get(flow1, 'Lưu kết quả AI').parameters.jsonBody, { 'Chuẩn hoá kết quả AI': { ...AI, emailBody: 'e' }, 'Thông báo nhân viên': { emailSent: true }, ...extra });
assert.deepEqual([saved({}).emailSent, saved({}).staffNotified, saved({}).aiReply], [true, true, 'e']);
assert.equal(saved({ 'Ghi nhận lỗi': { id: 7 } }).emailSent, false);
const failure = (nodes, json) => evaluate(get(flow1, 'Ghi nhận lỗi').parameters.jsonBody, nodes, json).error;
assert.equal(failure({}, { error: 'quota' }), 'AI chưa chấm được: quota');
assert.equal(failure({ 'Mức': AI }, { error: { message: 'SMTP' } }), 'Thư cho khách chưa gửi được: SMTP');
assert.equal(evaluate(get(flow1, 'Có điểm AI?').parameters.conditions.conditions[0].leftValue, {}), false);

const prepareReply = { action: 'SEND', actionId: 9, receipt: null };
const branch = (event) => {
  let node = 'Cần gửi thư L1b?';
  while (get(flow1b, node).type === 'n8n-nodes-base.if' && !node.startsWith('Còn chờ') && node !== 'Lịch còn hiệu lực?') {
    const { leftValue, rightValue } = get(flow1b, node).parameters.conditions.conditions[0];
    const left = evaluate(leftValue, { 'Chuẩn bị': { event }, 'Chuẩn bị gửi L1b': prepareReply }, prepareReply);
    node = edges(flow1b, node)[left === rightValue ? 0 : 1][0];
  }
  return node;
};
assert.equal(branch('approved'), 'Lịch còn hiệu lực?', 'Duyệt lịch phải đi nhánh thư chốt lịch');
assert.equal(branch('rescheduled'), 'Email báo giờ mới', 'Đổi giờ phải đi nhánh thư báo giờ mới');
assert.equal(branch('reschedule_requested'), 'Còn chờ đổi giờ?', 'Yêu cầu đổi giờ phải đi nhánh thư hẹn lại');
// Biên nhận SMTP lấy từ node gửi thư đã chạy, vì $json trước "Hoàn tất L1b" là kết quả ghi log
for (const mail of ['Email chốt lịch', 'Email báo giờ mới', 'Email báo hẹn lại giờ']) {
  const body = evaluate(get(flow1b, 'Hoàn tất L1b').parameters.jsonBody, { 'Chuẩn bị': { event: 'approved' }, 'Chuẩn bị gửi L1b': prepareReply, [mail]: { messageId: '<bien-nhan>' } });
  assert.equal(body.receipt, '<bien-nhan>', `${mail}: phải lưu biên nhận`);
}
assert.equal(evaluate(get(flow1b, 'Hoàn tất L1b').parameters.jsonBody, { 'Chuẩn bị': { event: 'approved' }, 'Chuẩn bị gửi L1b': { ...prepareReply, receipt: '<cu>' } }).receipt, '<cu>', 'Chỉ bù trạng thái thì giữ biên nhận cũ');
// Ghi chú phải khớp mẫu l1bFinalize dùng để nhận ra sự kiện đã ghi, nếu không lịch sử có hai dòng trùng
const prepared = { 'Chuẩn bị': { leadId: 7, viewingId: 12, viewingTimeIso: '2026-11-20T02:00:00.000Z', by: 'Sale A' } };
assert.equal(evaluate(get(flow1b, 'Ghi log RESCHEDULE_REQUESTED').parameters.jsonBody, prepared).note, 'Nhân viên Sale A yêu cầu đổi giờ (viewing=12;time=2026-11-20T02:00:00.000Z)');

// ---- Mọi tham chiếu node và kết nối đều trỏ tới node có thật
for (const wf of [flow1, flow1b]) {
  const names = new Set(wf.nodes.map((n) => n.name));
  for (const [from, out] of Object.entries(wf.connections)) {
    assert(names.has(from), `Kết nối từ node không tồn tại: ${from}`);
    for (const groups of Object.values(out)) for (const group of groups) for (const e of group) assert(names.has(e.node), `Thiếu node đích ${e.node}`);
  }
  for (const n of wf.nodes) {
    if (n.parameters.jsCode) new Function('$', '$json', '$input', '$env', 'DateTime', n.parameters.jsCode);
    for (const ref of JSON.stringify(n.parameters).matchAll(/\$\('([^']+)'\)/g)) assert(names.has(ref[1]), `Thiếu node ${ref[1]} (trong ${n.name})`);
  }
}
console.log('PASS: FE-35 luồng 1 không còn chờ, lỗi ở đâu cũng báo sale, thư khách thoát HTML, link do backend cấp, luồng 1b theo từng buổi xem và yêu cầu đổi giờ.');
