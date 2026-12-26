// Node nằm sau nhánh lỗi mà đọc $('X').first()/.all()/.last() không ghi số nhánh thì n8n có thể lấy nhầm
// nhánh lỗi (rỗng) của X ngay cả khi X chạy thành công ("Cannot read properties of undefined"). Ghi rõ first(0).
const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..', 'n8n-workflows');
const bad = [];
for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
  const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  const wf = Array.isArray(raw) ? raw[0] : raw;
  const byName = new Map(wf.nodes.map((n) => [n.name, n]));
  const outputs = (name) => wf.connections[name]?.main ?? [];
  const reach = (starts) => {
    const seen = new Set();
    const stack = [...starts];
    while (stack.length) {
      const x = stack.pop();
      if (seen.has(x)) continue;
      seen.add(x);
      for (const out of outputs(x)) for (const c of out ?? []) stack.push(c.node);
    }
    return seen;
  };
  for (const name of byName.keys()) {
    const outs = outputs(name);
    for (let i = 1; i < outs.length; i++) {
      for (const user of reach((outs[i] ?? []).map((c) => c.node))) {
        const text = JSON.stringify(byName.get(user).parameters);
        const ref = new RegExp(`\\$\\('${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'\\)\\.(first|last|all)\\(\\s*\\)`);
        if (user !== name && ref.test(text)) bad.push(`${file}: "${user}" đọc "${name}" không ghi số nhánh`);
      }
    }
  }
}
if (bad.length) {
  console.error([...new Set(bad)].join('\n'));
  process.exit(1);
}
console.log('OK: không node nào đọc nhầm nhánh lỗi');
