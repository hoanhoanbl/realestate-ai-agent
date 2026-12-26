// Luồng 6: cửa sổ nhớ của Agent phải mở đầu bằng tin của khách, và bước kiểm tra an toàn bị hỏng không được chặn khách.
// Chạy: node scripts/check-bot-memory-window.cjs  (không cần n8n, database hay mạng)
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const workflow = JSON.parse(fs.readFileSync(path.join(__dirname, '../n8n-workflows/luong-6-telegram-agent.json'), 'utf8'));
const node = (name) => workflow.nodes.find((n) => n.name === name) ?? assert.fail(`thiếu node "${name}"`);
const next = (name) => workflow.connections[name].main[0].map((c) => c.node);
const evaluate = (expr, $, $json) => new Function('$', '$json', `return (${expr.replace(/^=\{\{|\}\}$/g, '')});`)($, $json);

// ---- cửa sổ nhớ
assert.deepEqual(next('Đang soạn tin'), ['Tính cửa sổ nhớ']);
assert.deepEqual(next('Tính cửa sổ nhớ'), ['AI Agent tư vấn']);
const count = node('Tính cửa sổ nhớ');
assert.equal(count.onError, 'continueRegularOutput', 'đếm lỗi không được làm bot im lặng');
assert.match(count.parameters.query, /message->>'type' = 'human'/);

const windowOf = (history, json) => {
  const k = evaluate(node('Nhớ hội thoại').parameters.contextWindowLength, () => ({ first: () => ({ json }) }));
  return history.slice(-k * 2); // đúng cách BufferWindowMemory của n8n cắt
};
// Lượt thật ở execution 5808: dòng thứ 20 từ cuối là lượt gọi công cụ
const turn = (...rest) => ['human', ...rest, 'ai'];
const old = turn('ai-tool', 'tool', 'tool');
const last = [turn('ai-tool', 'tool'), turn('ai-tool', 'tool', 'tool'), turn('ai-tool', 'tool'), turn('ai-tool', 'tool'), turn('ai-tool', 'tool')].flat();
assert.equal([...old, ...last].slice(-20)[0], 'ai-tool', 'dữ liệu mẫu phải tái hiện được lỗi cũ');
assert.equal(last.length % 2, 1, 'mẫu phải có số dòng lẻ');
assert.deepEqual(windowOf([...old, ...last], { rows: last.length }), last);
for (const json of [{ rows: 0 }, { error: 'mất kết nối' }]) assert.equal(windowOf(Array(50).fill('x'), json).length, 20);

// ---- kiểm tra an toàn: hỏng thì cho đi tiếp, chặn thật thì vẫn chặn
const failed = (json) => evaluate(node('Lỗi kiểm tra?').parameters.conditions.conditions[0].leftValue, null, json);
assert.equal(failed({ checks: [{ name: 'jailbreak', triggered: true, executionFailed: true }] }), true, 'execution 5725: Gemini trả JSON cụt');
assert.equal(failed({ error: 'quá tải' }), true);
assert.equal(failed({ checks: [{ name: 'jailbreak', triggered: true, executionFailed: false, confidenceScore: 0.95 }] }), false);
assert.deepEqual(next('Lỗi kiểm tra?'), ['Phân loại ý định']);

console.log('Cửa sổ nhớ và kiểm tra an toàn của luồng 6: đạt');
