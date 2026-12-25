// Chạy thử đồ thị luồng 3 trong Node: đi theo connections, chạy thật các node Code/IF/Switch và biểu thức,
// thay backend, SMTP và sub-workflow bằng bản giả. Không cần n8n hay mạng.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const HOUR = 3_600_000;
const FILE = process.env.L3_FILE || path.join(__dirname, '../../n8n-workflows/luong-3-hop-dong.json');

// Đủ phần của luxon mà luồng 3 dùng
const dateTime = (now) => {
  const make = (ms) => ({
    setZone: () => make(ms), toUTC: () => make(ms),
    plus: ({ minutes = 0, days = 0 }) => make(ms + minutes * 60_000 + days * 24 * HOUR),
    toISO: () => new Date(ms).toISOString(),
    toFormat: () => new Date(ms).toISOString().slice(0, 10),
  });
  return { now: () => make(now()), fromISO: (s) => { const ms = Date.parse(s); assert(!Number.isNaN(ms), `Mốc giờ không hợp lệ: ${s}`); return make(ms); } };
};

// Backend giả: đúng các quy tắc trạng thái mà luồng 3 dựa vào (contracts.service.ts)
function fakeBackend(clock) {
  const c = { status: 'DRAFTING', assigneeId: 4, email: 'lan@example.test', token: null, approvalDueAt: null, expiresAt: null, archived: false };
  const actions = new Map();
  const calls = [];
  const iso = (ms) => (ms === null ? null : new Date(ms).toISOString());
  const remindAt = () => (c.expiresAt === null ? null : c.expiresAt - 5 * 24 * HOUR);
  const due = () => (c.status === 'SENT' && c.expiresAt <= clock.now) || (c.status === 'PENDING_APPROVAL' && c.approvalDueAt <= clock.now);
  const refuse = (status, message) => { throw Object.assign(new Error(message), { status }); };
  const closeAs = (status, reason) => { c.status = status; return { id: 7, status, rejectReason: reason, signToken: c.token, assigneeId: c.assigneeId }; };
  const state = () => ({
    id: 7, status: c.status, assigneeId: c.assigneeId, isSigned: c.status === 'SIGNED', isClosed: ['REJECTED', 'EXPIRED', 'CANCELLED'].includes(c.status),
    canRemind: c.status === 'SENT' && c.expiresAt > clock.now, remindDue: c.status === 'SENT' && c.expiresAt > clock.now && remindAt() <= clock.now,
    shouldExpire: due(), signUrl: `http://web/ky/${c.token}`, copyUrl: `http://web/hop-dong/${c.token}`,
    lead: { id: 5, name: 'Lan <b>', email: c.email, phone: '0900000001' },
  });
  const failing = new Set(); // đường dẫn đang bị ép lỗi 500
  const request = (method, url, body) => {
    const route = `${method} ${new URL(url).pathname}`;
    calls.push({ route, body });
    for (const f of failing) if (route.includes(f)) refuse(500, `ép lỗi ${f}`);
    switch (route) {
      case 'PUT /api/contracts/7/draft':
        if (c.status !== 'DRAFTING') refuse(400, 'Hợp đồng đã có bản nháp hoặc đã đóng');
        c.status = 'PENDING_APPROVAL'; c.approvalDueAt = clock.now + 48 * HOUR;
        return { id: 7, status: c.status, approvalDueAt: iso(c.approvalDueAt) };
      case 'POST /api/contracts/7/issue-token':
        if (c.status !== 'PENDING_APPROVAL') refuse(400, 'Hợp đồng không ở trạng thái chờ duyệt');
        c.status = 'SENT'; c.token = 'tok'; c.expiresAt = clock.now + 7 * 24 * HOUR;
        return { token: 'tok', signUrl: 'http://web/ky/tok', expiresAt: iso(c.expiresAt), remindAt: iso(remindAt()), customerEmail: c.email, reused: false };
      case 'PUT /api/contracts/7/rejected':
        if (c.status !== 'PENDING_APPROVAL') refuse(400, 'Hợp đồng không ở trạng thái chờ duyệt');
        return closeAs('REJECTED', body.reason);
      case 'PUT /api/contracts/7/expired':
        if (!due()) refuse(409, 'Hợp đồng chưa tới hạn');
        return closeAs('EXPIRED', body.reason);
      case 'GET /api/contracts/7/l3-state': return state();
      case 'POST /api/contracts/7/archive': c.archived = true; return { ok: true };
      case 'POST /api/delivery-actions/begin': {
        const a = actions.get(body.actionKey);
        if (a && a.status !== 'FAILED_BEFORE_SEND') return { proceed: false, state: a.status, actionId: a.id };
        const row = { id: actions.size + 1, status: 'STARTED' };
        actions.set(body.actionKey, row);
        return { proceed: true, state: 'STARTED', actionId: row.id };
      }
      default: {
        const m = /^POST \/api\/delivery-actions\/(\d+)\/(complete|fail)$/.exec(route);
        assert(m, `Luồng gọi API lạ: ${route}`);
        const row = [...actions.values()].find((a) => a.id === Number(m[1]));
        row.status = m[2] === 'complete' ? 'COMPLETED' : body.phase === 'BEFORE_SEND' ? 'FAILED_BEFORE_SEND' : 'REVIEW';
        return { id: row.id, status: row.status };
      }
    }
  };
  return { c, actions, calls, failing, request, count: (part) => calls.filter((x) => x.route.includes(part)).length };
}

// Một lần chạy luồng 3. wake(action): có người gọi resumeUrl; timeout(): tới giờ của node Wait.
function startRun({ existing = true, mailFails = () => false, staffResult = () => ({ emailSent: true }), beforeNode = () => {} } = {}) {
  const wf = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const nodes = new Map(wf.nodes.map((n) => [n.name, n]));
  const clock = { now: Date.parse('2026-12-01T03:00:00Z') };
  const backend = fakeBackend(clock);
  const ran = {}; // tên node -> kết quả lần chạy gần nhất
  const order = [];
  const mails = [];
  const staff = [];
  const responses = [];
  const run = { backend, clock, mails, staff, responses, order, status: 'running', error: null, waiting: null };

  const scope = (input) => {
    const ref = (name) => {
      assert(nodes.has(name), `Biểu thức gọi node không tồn tại: ${name}`);
      return {
        get isExecuted() { return name in ran; },
        first: () => {
          if (!(name in ran)) throw new Error(`Node "${name}" chưa chạy ở nhánh này`);
          return { json: ran[name] };
        },
      };
    };
    return { $: ref, $json: input, $input: { first: () => ({ json: input }) }, $execution: { id: '99', resumeUrl: 'http://n8n/webhook-waiting/99' }, $env: {}, DateTime: dateTime(() => clock.now) };
  };
  const js = (body, input) => {
    const s = scope(input);
    return new Function(...Object.keys(s), body)(...Object.values(s));
  };
  const value = (v, input) => {
    if (typeof v !== 'string' || !v.startsWith('=')) return v;
    const whole = /^=\{\{([\s\S]*)\}\}$/.exec(v);
    if (whole && !whole[1].includes('{{')) return js(`return (${whole[1]}\n)`, input);
    return v.slice(1).replace(/\{\{([\s\S]*?)\}\}/g, (_, e) => String(js(`return (${e}\n)`, input) ?? ''));
  };
  const passes = (conditions, input) => conditions.conditions.every((k) => {
    const left = value(k.leftValue, input);
    const { type, operation } = k.operator;
    if (type === 'boolean') return operation === 'true' ? left === true : left === false;
    assert.equal(`${type}.${operation}`, 'string.equals', `Chưa mô phỏng phép so ${type}.${operation}`);
    return left === value(k.rightValue, input);
  });

  // Trả [số đầu ra, dữ liệu], hoặc null khi node dừng để chờ
  const execute = (node, input) => {
    const p = node.parameters;
    switch (node.type.split('.').pop()) {
      case 'set': return [0, Object.fromEntries(p.assignments.assignments.map((a) => [a.name, value(a.value, input)]))];
      case 'code': return [0, js(p.jsCode, input)[0].json];
      case 'postgres': return [0, existing ? {
        contract_id: 7, status: backend.c.status, deposit_amount: '100000000', property_price: '3000000000', agreed_price: null, created_by: 'Bình',
        created_text: '01/12/2026', hold_until_text: '31/12/2026', lead_id: 5, name: 'Lan <b>', email: 'cu@example.test', phone: '0900000001',
        property_name: 'Nhà A', property_address: '1 Lê Lợi', property_area: '80',
      } : {}];
      case 'chainLlm': return [0, { output: { riskLevel: 'LOW', notes: ['Ổn'] } }];
      case 'if': return [passes(p.conditions, input) ? 0 : 1, input];
      case 'switch': {
        const i = p.rules.values.findIndex((r) => passes(r.conditions, input));
        return [i === -1 ? p.rules.values.length : i, input];
      }
      case 'httpRequest': return [0, backend.request(p.method, value(p.url, input), p.sendBody ? value(p.jsonBody, input) : undefined)];
      case 'emailSend': {
        const mail = { node: node.name, to: value(p.toEmail, input), subject: value(p.subject, input), html: value(p.html, input) };
        assert(mail.to, `${node.name}: thiếu người nhận`);
        if (mailFails(node.name)) throw new Error('SMTP lỗi');
        mails.push(mail);
        return [0, { messageId: 'm' }];
      }
      case 'executeWorkflow':
        assert(Object.hasOwn(input, 'assigneeId'), `${node.name}: phải luôn có khoá assigneeId`);
        staff.push(input);
        return [0, staffResult(input)];
      case 'respondToWebhook': responses.push(node.name); return [0, input];
      case 'noOp': return [0, input];
      case 'stopAndError': throw Object.assign(new Error(value(p.errorMessage, input)), { stop: true });
      case 'wait': {
        assert.equal(p.limitType, 'atSpecifiedTime', `${node.name} phải chờ tới mốc cố định`);
        run.waiting = { name: node.name, until: Date.parse(value(p.maxDateAndTime, input)), input };
        assert(!Number.isNaN(run.waiting.until), `${node.name}: mốc chờ không hợp lệ`);
        return null;
      }
      default: throw new Error(`Chưa mô phỏng node ${node.type}`);
    }
  };
  const go = (name, input) => {
    for (let steps = 0; name; steps++) {
      assert(steps < 200, 'Luồng lặp không dừng');
      const node = nodes.get(name);
      order.push(name);
      beforeNode(name, backend);
      let out;
      try {
        out = execute(node, input);
      } catch (err) {
        if (err.stop || !node.onError) {
          run.status = 'error'; run.error = err;
          return;
        }
        out = [node.onError === 'continueErrorOutput' ? 1 : 0, { error: { message: err.message } }];
      }
      if (out === null) { run.status = 'waiting'; return; }
      ran[name] = out[1];
      input = out[1];
      const targets = (wf.connections[name]?.main?.[out[0]] ?? []).map((t) => t.node);
      assert(targets.length <= 1, `${name}: một đầu ra nối nhiều node, bản mô phỏng chỉ đi một nhánh`);
      name = targets[0];
    }
    run.status = 'success';
  };
  const resume = (output) => {
    assert.equal(run.status, 'waiting', `Lần chạy không còn chờ (${run.status})`);
    const { name } = run.waiting;
    run.waiting = null; run.status = 'running';
    ran[name] = output;
    go(wf.connections[name].main[0][0].node, output);
    return run;
  };
  run.wake = (query = {}) => resume({ headers: {}, query, body: {} });
  run.timeout = () => { clock.now = Math.max(clock.now, run.waiting.until); return resume(run.waiting.input); };
  run.wf = wf;

  ran.Webhook = { body: { contractId: 7 } };
  go('Cấu hình', ran.Webhook);
  return run;
}

module.exports = { startRun, HOUR };
