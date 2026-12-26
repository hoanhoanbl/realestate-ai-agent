// Executes the actual Code node from the exported workflow. No network or n8n credentials.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const wf=JSON.parse(fs.readFileSync(path.join(__dirname,'../n8n-workflows/luong-9-follow-up-bac.json'),'utf8'));
const get=name=>{const n=wf.nodes.find(x=>x.name===name);assert(n,`Missing ${name}`);return n;};
for(const n of wf.nodes.filter(n=>n.type==='n8n-nodes-base.code'))new Function('$','$json','$env',n.parameters.jsCode);
const run=(output,name='Nguyễn Văn An')=>new Function('$','$json',get('Kiểm tra nháp').parameters.jsCode)(()=>({item:{json:{name,propertyName:'Nhà A'}}}),{output}).json;
const valid={action:'CALL',reason:'Gọi để xác nhận nhu cầu.',emailDraft:'Chào anh/chị. Anh/chị còn nhu cầu tìm nhà không? Vui lòng phản hồi để em hỗ trợ.'};
assert.equal(run(valid).suggestion.emailDraft,valid.emailDraft);
for(const emailDraft of ['', ' '.repeat(5),'x'.repeat(1501),'Chào anh/chị, giảm giá 10%.','Anh có căn hộ gần biển.','Chào anh/chị, hồ bơi và sổ hồng đã sẵn sàng.','Anh đã được duyệt vay.','<script>alert(1)</script>'])
  assert.equal(run({...valid,emailDraft}).suggestion.emailDraft,null,emailDraft);
// Nháp ghép từ câu mẫu, có dấu phẩy và tên khách, phải qua được; mọi câu mẫu trong lời nhắc AI cũng vậy
for(const emailDraft of ['Chào anh An, anh còn nhu cầu tìm nhà không ạ? Em cảm ơn anh.','Xin chào anh/chị Nguyễn Văn An,\nAnh/chị có muốn đặt lịch xem nhà không ạ?\nAnh/chị vui lòng phản hồi để em hỗ trợ ạ.','Chào chị An. Chị tiện trao đổi vào lúc nào ạ?'.normalize('NFD')])
  assert.equal(run({...valid,emailDraft}).suggestion.emailDraft,emailDraft.normalize('NFC'),emailDraft);
const promptForms=get('AI gợi ý').parameters.text.split('\n').filter(line=>line.startsWith('- ')).map(line=>line.slice(2));
assert.equal(promptForms.length,10);
for(const form of promptForms)for(const kh of ['anh/chị','anh An','chị','quý khách']) {
  const draft=form.replace('[KH]',kh);assert.equal(run({...valid,emailDraft:draft}).suggestion.emailDraft,draft,draft);
}
assert(get('AI gợi ý').parameters.text.includes('Ví dụ: "Chào anh/chị An, '));
for(const emailDraft of ['Chào anh Bình.','Chào anh An, căn nhà vẫn còn trống.','Chào anh An, bên em vừa giảm giá.','Anh An còn nhu cầu tìm nhà không, giá 3 tỷ.','Chào anh An. Xem tại www.lua.dao',', , .'])
  assert.equal(run({...valid,emailDraft}).suggestion.emailDraft,null,emailDraft);
assert.equal(run({...valid,emailDraft:'Chào anh .*'},'.*').suggestion.emailDraft,null,'Tên khách không được thành biểu thức');
assert.equal(run({...valid,action:'WAIT'}).suggestion.emailDraft,null);
assert.equal(run(undefined).aiFailed,true);assert.equal(run(undefined).suggestion.action,'CALL');
const names=new Set(wf.nodes.map(n=>n.name));
for(const [from,kinds]of Object.entries(wf.connections)){
  assert(names.has(from));for(const outputs of Object.values(kinds))for(const group of outputs)for(const edge of group)assert(names.has(edge.node),edge.node);
}
const edge=(from,index=0)=>wf.connections[from]?.main?.[index]?.map(e=>e.node)??[];
assert(edge('Gửi thư đã duyệt').includes('Thư đã gửi'));
assert(edge('Bắt đầu thư').includes('Được gửi thư?'));
assert(edge('Được gửi thư?').includes('Dựng thư'));
assert(edge('Dựng thư').includes('Gửi thư đã duyệt'));
assert(edge('Ghi thất bại').includes('Gom lỗi việc'));assert.deepEqual(edge('Gom lỗi việc'),['Từng việc']);
assert(edge('Ghi thất bại thư').includes('Gom lỗi thư'));
for(const name of ['Kiểm tra checkpoint','Kiểm tra checkpoint thư']) {
  const check=new Function('$json',get(name).parameters.jsCode);
  assert.throws(()=>check({claimed:false,reason:'REVIEW'}),/REVIEW/);
  assert.equal(check({claimed:false,reason:'COMPLETED'}).json.claimed,false);
  assert(edge(name,1).includes(name.endsWith('thư')?'Thông tin lỗi thư':'Thông tin lỗi'),'REVIEW must reach Error workflow');
}
assert.equal(wf.active,false,'Import inactive before manual acceptance');
assert.equal(wf.settings.timezone,'Asia/Ho_Chi_Minh');
assert.equal(get('08h đến 20h').parameters.rule.interval[0].expression,'0 8-20 * * *');
assert(get('Sale đã duyệt').credentials.httpHeaderAuth);
assert(get('Dựng thư').parameters.jsCode.includes("replace(/</g,'&lt;')"),'Escape the approved plain text');
const renderMail=new Function('$',get('Dựng thư').parameters.jsCode);
const delivery=renderMail(name=>({item:{json:name==='Bắt đầu thư'
  ?{allowed:true,delivery:{email:'current@example.test',text:'Current <b>text</b>'}}
  :{email:'old@example.test',text:'Stale context'}}})).json;
assert.equal(delivery.email,'current@example.test','Use recipient rechecked by start, not stale context');
assert.equal(delivery.html,'Current &lt;b&gt;text&lt;/b&gt;');
// Dữ liệu khách chỉ tới sale phụ trách và kênh quản lý (-1001); gửi rồi mà chưa rõ kết quả thì không tự gửi lại
const { normalize }=require('./check-notification-routing.cjs');
const notice=(name,ctx)=>new Function('$','$json','$env',get(name).parameters.jsCode)(()=>({item:{json:{leadId:1,name:'An',kind:'QUIET',suggestion:{action:'CALL',reason:'Gọi'},...ctx}}}),{approveUrl:'https://x.test/duyet-thu/t'},{MANAGER_EMAIL:'x@example.test'}).json;
for(const [name,ctx,want] of [['Thông báo sale',{assigneeId:5},5],['Thông báo sale',{assigneeId:null},0],['Thông báo quản lý',{assigneeId:5},0]]) {
  const sent=notice(name,ctx);assert.strictEqual(sent.assigneeId,want);assert(!('emailTo'in sent));
  assert.equal(normalize(sent,{id:5,email:'sale@example.test',telegramChatId:'123'}).telegram.chat_id,want?'123':'-1001');
}
for(const name of ['Gửi thư đã duyệt','Báo nhân viên'])assert.equal(get(name).retryOnFail,false,name);

// Chạy thử đồ thị thật với API giả: một khách lỗi thì các khách khác và thư đã duyệt vẫn được xử lý, cuối lượt mới báo lỗi.
function simulate({start,tasks=[],mails=[],fail}) {
  const last={},ran=[],loops={},ctx=id=>({item:last[id],first:()=>last[id],isExecuted:id in last});
  const item=json=>({json});
  const evaluate=(text,json)=>new Function('$','$json','$execution','$env',`return (${text.replace(/^=\{\{/,'').replace(/\}\}$/,'')});`)(ctx,json,{id:1},{});
  const respond=(node,json)=>{
    const lead=last['Từng thư']&&!node.name.includes('việc')&&last['Thư đã duyệt']?last['Thư đã duyệt'].json.leadId:last['Từng việc']?.json.leadId??json.leadId;
    ran.push(`${node.name}:${lead??''}`);
    if(fail(node.name,lead))throw new Error(`${node.name} hỏng cho khach@example.test 0901234567`);
    return {'Việc đến hạn':tasks,'Thư cần khôi phục':mails}[node.name]??[{taskId:100+lead,token:'t',claimed:true,allowed:true,type:'LADDER_QUIET',leadId:lead,name:'An',kind:'QUIET',
      delivery:{email:'a@example.test',text:'Chào anh'},approveUrl:'https://x.test',emailSent:true}];
  };
  const queue=[[start.name,[item(start.json??{})]]];
  for(let steps=0;queue.length;steps++) {
    assert(steps<500,'Vòng lặp không dừng');
    const [name,items]=queue.shift(),node=get(name),type=node.type.split('.').at(-1),p=node.parameters;let out;
    try {
      if(type==='splitInBatches') {
        const state=loops[name]??={left:[...items],done:null};
        if(state.done)state.done.push(...items);else state.done=[];
        const next=state.left.shift();out=next?[[],[next]]:[state.done,[]];
        if(next)last[name]=next;
      } else if(type==='if')out=evaluate(p.conditions.conditions[0].leftValue,items[0].json)?[items,[]]:[[],items];
      else if(type==='code') {
        const result=new Function('$','$json','$input','$execution','$env',p.jsCode)(ctx,items[0].json,{all:()=>items},{id:1},{});
        out=[Array.isArray(result)?result:[result]];
      } else if(type==='stopAndError')return {ran,error:evaluate(p.errorMessage,items[0].json)};
      else if(type==='chainLlm')out=[[item({output:{action:'CALL',reason:'Gọi'}})]];
      else if(['httpRequest','emailSend','executeWorkflow'].includes(type))out=[respond(node,items[0].json).map(item)];
      else out=[items];
    } catch(error) {
      if(node.onError==='continueErrorOutput')out=[[],[item({error:{message:error.message}})]];
      else if(node.onError==='continueRegularOutput')out=[[item({error:{message:error.message}})]];
      else throw error;
    }
    if(node.alwaysOutputData&&!out[0].length)out[0]=[item({})];
    if(type!=='splitInBatches')last[name]=out.find(o=>o?.length)?.[0]??last[name];
    out.forEach((group,i)=>{if(group.length)for(const target of edge(name,i))queue.push([target,group]);});
  }
  return {ran,error:null};
}
const manual={name:'Chạy tay'},tasks=[1,2,3].map(leadId=>({leadId,kind:'QUIET',anchor:'x'})),mails=[7,8].map(leadId=>({leadId,ladderTaskId:leadId}));
const has=(r,...names)=>{for(const n of names)assert(r.ran.includes(n),`${n} phải chạy: ${r.ran}`);};
let r=simulate({start:manual,tasks,mails,fail:(n,l)=>(n==='Báo nhân viên'&&l===1)||(n==='Nhận việc'&&l===2)||(n==='Gửi thư đã duyệt'&&l===7)});
has(r,'Ghi thất bại:1','Hoàn tất việc:3','Ghi thất bại thư:7','Hoàn tất thư:8');
assert(!r.ran.includes('Ghi thất bại:2'),'Chưa nhận được việc thì không có gì để ghi thất bại');
assert(r.error.startsWith('3 việc lỗi')&&['Khách #1','Khách #2','Khách #7'].every(x=>r.error.includes(x)),r.error);
assert(!/example\.test|0901234567/.test(r.error),'Tin lỗi vào nhóm chung không được chứa email hay số điện thoại');
r=simulate({start:manual,tasks,mails,fail:()=>false});assert.equal(r.error,null);has(r,'Hoàn tất việc:1','Hoàn tất việc:3','Hoàn tất thư:7','Hoàn tất thư:8');
r=simulate({start:manual,mails,fail:()=>false});assert.equal(r.error,null);has(r,'Hoàn tất thư:8');
r=simulate({start:manual,mails,fail:n=>n==='Việc đến hạn'});has(r,'Hoàn tất thư:8');assert(r.error.includes('danh sách việc đến hạn'));
r=simulate({start:manual,tasks,fail:n=>n==='Thư cần khôi phục'});has(r,'Hoàn tất việc:3');assert(r.error.includes('danh sách thư đã duyệt'));
const approved={name:'Sale đã duyệt',json:{body:{leadId:9,ladderTaskId:9}}};
assert.equal(simulate({start:approved,fail:()=>false}).error,null);
assert(simulate({start:approved,fail:n=>n==='Gửi thư đã duyệt'}).error.includes('1 việc lỗi'));

const allowed=new Set(['iYLrhsH8b8dDkZ0n','wU5LeG7gXaoUdMXQ','hfJ9bBGUGsjH8qDP']);
for(const n of wf.nodes)for(const c of Object.values(n.credentials??{}))assert(allowed.has(c.id),'Unknown credential '+c.id);
console.log(`PASS: L9 guardrail, fallback, WAIT, graph, consent-fenced email path, schedule, credential IDs (${wf.nodes.length} nodes).`);
