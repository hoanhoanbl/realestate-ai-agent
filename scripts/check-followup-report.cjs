const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const workflow = JSON.parse(read('n8n-workflows/luong-4-bao-cao.json'));
const node = name => workflow.nodes.find(n => n.name === name);
const contractGrant = read('backend/sql/readonly-role.sql').match(/GRANT SELECT\s*\(([^()]*)\)\s+ON contracts TO n8n_readonly/i);
assert.ok(contractGrant, 'Missing column-level SELECT grant on contracts');
assert.ok(contractGrant[1].split(',').map(column => column.trim()).includes('deposit_received_at'),
  'Weekly reports require SELECT on contracts.deposit_received_at');
if (process.argv.includes('--sql')) {
  const current = node('Số liệu tuần này').parameters.query;
  const previous = node('Số liệu tuần trước').parameters.query;
  process.stdout.write(read('backend/test/followup-report.fixture.sql')
    .replace('-- CURRENT_QUERY', current.trim().replace(/;$/, ''))
    .replace('-- PREVIOUS_QUERY', previous.trim().replace(/;$/, '')));
  return;
}
for (const n of workflow.nodes) if (n.parameters.jsCode) new Function('$', '$input', n.parameters.jsCode);
const period = { label: 'FE30 test' };
const breakdowns = { version: 1, asOf: '2026-11-12T03:00:00Z', sales: [{ userId: 1, name: '<script>sale</script>', assignedLeads: 3, activeLeads: 2, respondedOnTime: 1, overdueUnanswered: 1, viewedLeads: 1, depositLeads: 1, signedLeads: 0 }], properties: [{ propertyId: 1, name: '<img src=x onerror=alert(1)>', scheduledViewings: 2, uniqueVisitors: 1, attendedCustomers: 1, cancelledViewings: 0, noShowViewings: 0, feedbackCount: 1, averageRating: 2, interestedCustomers: 0, depositContracts: 1, signedContracts: 0, reasons: { PRICE: 1 } }], dataQuality: { unmappedFeedbacks: 0, unparsedAssignments: 0 } };
const funnelMetrics = {
  version: 2,
  asOf: '2026-11-12T03:00:00Z',
  periodStart: '2026-11-01T00:00:00Z',
  periodEnd: '2026-11-08T00:00:00Z',
  windowDays: 7,
  activity: {
    newLeads: 3,
    approvedLeads: 4,
    viewedLeads: 2,
    contractsCreated: 1,
    contractsCreatedLeads: 1,
    contractsSigned: 1,
    contractsSignedLeads: 1,
    signedDepositAmount: 100000000,
    signedDepositLabel: 'Số tiền cọc trên hợp đồng đã ký',
    depositsConfirmed: 0,
    depositsConfirmedLeads: 0,
    confirmedDepositAmount: 0,
    confirmedDepositLabel: 'Số tiền cọc đã xác nhận thực thu',
  },
  cohort: {
    status: 'READY',
    cohortSize: 3,
    matureLeads: 3,
    observationEndsAt: '2026-11-15T00:00:00Z',
    statusLabel: 'Tỷ lệ chuyển đổi cùng nhóm khách (cửa sổ 7 ngày)',
    approved: { count: 2, rate: 66.7 },
    viewed: { count: 1, rate: 33.3 },
    contractCreated: { count: 1, rate: 33.3 },
    signed: { count: 1, rate: 33.3 },
    depositConfirmed: { count: 0, rate: 0 },
  },
};
const cur = { new_leads: 3, confirmed: 2, viewed: 1, no_show: 0, deposits: 1, signed: 1, signed_amount: 100000000, deposits_confirmed: 0, confirmed_deposit_amount: 0, lost: 2, expired: 2, feedbacks: 0, avg_rating: null, sources_breakdown: { facebook: 2, direct: 1 } };
const prev = { ...cur, expired: 1, sources_breakdown: { facebook: 1, direct: 2 } };
const calculated = new Function('$', '$input', node('Tính phễu và cảnh báo').parameters.jsCode)(
  name => ({ first: () => ({ json: name === 'Kỳ báo cáo' ? period : name === 'Số liệu tuần trước' ? prev : name === 'Hiệu suất sale và căn nhà' ? breakdowns : name === 'Phễu và hợp đồng chuẩn' ? funnelMetrics : cur }) }),
  { first: () => ({ json: prev }) },
)[0].json;
assert.equal(calculated.report.delta.expired, 1);
assert.equal(calculated.report.sources.facebook.current, 2);
assert.equal(calculated.report.sources.facebook.delta, 1);
assert(!('campaigns' in calculated.report), 'L4 must not expose retired Mautic campaigns');
assert.equal(calculated.report.cohort, funnelMetrics.cohort);
assert.equal(calculated.report.activity, funnelMetrics.activity);
assert.equal(calculated.report.funnel.leadToConfirmed, 66.7);
assert.equal(calculated.report.cur.deposits, 1);
assert.equal(calculated.report.cur.signed, 1);
assert.equal(calculated.report.cur.deposits_confirmed, 0);
assert.equal(calculated.report.breakdowns, breakdowns);
assert(!('assignees' in calculated.report), 'No per-sale comparison with previous period');
const result = { ...calculated, analysis: { headline: 'Test', insights: [], recommendations: [], aiUsed: false } };
const email = new Function('$', '$input', node('Soạn email báo cáo').parameters.jsCode)(
  name => ({ first: () => ({ json: name === 'Kiểm tra AI' ? result : { webUrl: 'http://localhost:3000' } }) }),
  { first: () => ({ json: { id: 1 } }) },
)[0].json;
assert.ok(email.html.includes('Quá hạn không xử lý (EXPIRED)'));
assert.ok(email.html.includes('Nguồn khách:'));
assert(!email.html.includes('Mautic'), 'Email báo cáo không được còn mục Mautic');
assert.ok(email.html.includes('66.7%'));
assert.ok(email.html.includes('Hiệu suất sale'));
assert.ok(email.html.includes('Hiệu quả từng căn nhà'));
assert.ok(email.html.includes('&lt;script&gt;sale&lt;/script&gt;'));
assert(!email.html.includes('<img src=x'));
assert(!email.html.includes('Khách mới theo người phụ trách'));
assert.throws(() => new Function('$', '$input', node('Tính phễu và cảnh báo').parameters.jsCode)(
  name => ({ first: () => ({ json: name === 'Hiệu suất sale và căn nhà' ? {} : name === 'Phễu và hợp đồng chuẩn' ? funnelMetrics : {} }) }), { first: () => ({ json: prev }) },
), /không hợp lệ/);
const names = new Set(workflow.nodes.map(n => n.name));
assert.equal(names.size, workflow.nodes.length);
for (const [name, connections] of Object.entries(workflow.connections)) {
  assert(names.has(name));
  for (const groups of Object.values(connections)) for (const group of groups) for (const edge of group) assert(names.has(edge.node));
}
assert.equal(workflow.connections['Số liệu tuần trước'].main[0][0].node, 'Hiệu suất sale và căn nhà');
assert.equal(workflow.connections['Hiệu suất sale và căn nhà'].main[0][0].node, 'Phễu và hợp đồng chuẩn');
assert.equal(node('Hiệu suất sale và căn nhà').parameters.url.includes('/api/reports/breakdowns'), true);
assert.equal(node('Phễu và hợp đồng chuẩn').parameters.url.includes('/api/reports/funnel-metrics'), true);
console.log('PASS: L4 cohort funnel, contract/deposit milestones, breakdowns, expiry delta and Mautic removal; SQL fixture available with --sql.');
