const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const vm=require('node:vm');
const script=fs.readFileSync(require('node:path').join(__dirname,'upload.html'),'utf8').match(/<script>\n([\s\S]*)<\/script>/)[1];
const id='12345678-1234-1234-1234-123456789012';
const file=(name,body=JSON.stringify({races:[{name}]}))=>({name:name+'.json',size:body.length,text:async()=>body});
function harness(){
  let resolveInbox, success=true, uploadReply, labelRequest;
  const href='https://club.example/upload.html?ref=app&shared='+id+'#import';
  const nodes={}, sent=[], removed=[];
  const el=id=>nodes[id] ||= {addEventListener(type,cb){this[type]=cb},replaceChildren(){}};
  const ctx=vm.createContext({document:{getElementById:el},location:{search:'?shared='+id,href},URLSearchParams,URL,
    history:{replaceState(_state,_title,url){ctx.location.href=String(url)}},
    raceInbox:{read:()=>new Promise(r=>resolveInbox=r),remove:async id=>removed.push(id)},
    RaceDetails:{available:async()=>[],editor:()=>()=>labelRequest?{track:'East Loop',heats:{}}:null, request:(...args)=>labelRequest(...args)},
    fetch:async (path,{body})=>{sent.push(JSON.parse(body).races[0].name);if(uploadReply)return uploadReply();return {ok:success,json:async()=>success?{file:'saved.json'}:{error:'Try again'}}}});
  vm.runInContext(script,ctx);
  return {el,sent,removed,href:()=>ctx.location.href, setUpload:f=>uploadReply=f,setLabels:f=>labelRequest=f,manual:f=>{el('file').files=[f];return el('file').change()},shared:async f=>{resolveInbox(f);await new Promise(r=>setImmediate(r))},fail:()=>{success=false},succeed:()=>{success=true}};
}
test('a later Android inbox read does not replace the manually chosen export',async()=>{
  const h=harness();
  await h.manual(file('manual'));
  await h.shared(file('shared'));
  assert.match(h.el('filename').textContent,/^manual\.json/);
  await h.el('upload').click();
  assert.deepEqual(h.sent,['manual']);
  assert.deepEqual(h.removed,[]);
});
test('replacing the displayed share preserves that pending export',async()=>{
  const h=harness();
  await h.shared(file('shared'));
  assert.equal(h.el('import-details').open,true);
  await h.manual(file('different'));
  assert.equal(h.el('import-details').open,false);
  await h.el('upload').click();
  assert.deepEqual(h.sent,['different']);
  assert.deepEqual(h.removed,[]);
});
test('a failed import keeps the shared export and retry consumes it only on success',async()=>{
  const h=harness();
  await h.shared(file('shared'));
  h.fail();await h.el('upload').click();
  assert.deepEqual(h.removed,[]);assert.equal(h.el('upload').disabled,false);
  h.succeed();await h.el('upload').click();
  assert.deepEqual(h.sent,['shared','shared']);assert.deepEqual(h.removed,[id]);
  assert.equal(h.href(),'https://club.example/upload.html?ref=app#import');
});
test('a malformed shared export does not show a success-like message or enable import',async()=>{
  const h=harness();
  await h.shared(file('invalid','not JSON'));
  assert.equal(h.el('upload').disabled,true);
  assert.match(h.el('status').textContent,/valid LapMonitor JSON/);
  assert.deepEqual(h.removed,[]);
});

test('the shared export stays available when a saved race still needs its labels retried',async()=>{
  const h=harness();
  const f=file('shared');
  let calls=0,writes=0;
  h.setUpload(async()=>({ok:true,json:async()=>({file:'saved.json',duplicate:++calls>1})}));
  h.setLabels(async(_file,labels)=>{
    if(!labels)return {details:{},revision:'rev1',raceData:JSON.parse(await f.text())};
    if(++writes===1)throw new Error('Connection lost');
    assert.equal(labels.revision,'rev1');
    assert.equal(labels.track,'East Loop');
  });
  await h.shared(f);
  await h.el('upload').click();
  assert.equal(h.el('result').hidden,false);
  assert.match(h.el('status').textContent,/the labels weren’t saved/);
  assert.deepEqual(h.removed,[]);
  assert.ok(h.href().includes('shared='+id));
  await h.el('upload').click();
  assert.equal(h.el('status').textContent,'Already imported. Labels saved.');
  assert.deepEqual(h.sent,['shared','shared']);
  assert.deepEqual(h.removed,[id]);
  assert.equal(h.href(),'https://club.example/upload.html?ref=app#import');
});
