const assert=require("node:assert/strict"), fs=require("node:fs");
const source=["titles","conversations","side"].map(name=>fs.readFileSync("mods/studio/"+name+".js","utf8"))
  .join("\n").replace(/^import .*$/gm,"").replaceAll("export ","");
let enabled=false, checking=false, refreshes=0;
const store=new Map(), memory=new Map(), tasks=[], requests=[], notices=[];
const tab={id:"tab",named:false,panes:1}, space={tabs:[tab]};
const k={address:"t1",created_ms:11,turn:1,state:"live"};
const p={tab:"tab",terminal:k.address,pane:"p1",status:"idle",title:"原名"};
const a={address:k.address,status:"idle",app:"codex",since:100};
const core=[k], panes=[p], agents=[a], view={};
const cx={
  spawn(fn){
    const task={run:()=>fn(cx),cancel(){this.cancelled=true;}};
    tasks.push(task);
    return task;
  },sleep:async ms=>assert([1000,1500,3000].includes(ms)),notify(){}
};
const api={
  spaces:()=>[space],panes:()=>panes,terminals:()=>core,agents:()=>agents,
  shared:key=>store.get(key),setShared:(key,value)=>store.set(key,value),
  sessionStorage:{
    getItem:key=>memory.get(key),setItem:(key,value)=>memory.set(key,value),removeItem:key=>memory.delete(key)
  },
  layoutOptions:()=>({auto_titles:enabled}),checking:()=>checking,appHome:()=>"/fake",notify:msg=>notices.push(msg),
  action:(id,glyph,label,tip,click,active)=>({id,label,click,active}),
  window:{refresh(){refreshes++;}},
  exec:(bin,args,opts)=>new Promise(resolve=>{
    assert.equal(bin,"/usr/bin/python3");
    assert.equal(opts.timeout,20000);
    requests.push({args,finish:result=>resolve({code:0,stdout:JSON.stringify(result)})});
  })
};
const studio=new Function(...Object.keys(api),source+
  ";return {requestTitle,watchTitles,stopTitles,visibleTitles,conversationTree,titleOf}")(...Object.values(api));
let session="session-A";
const tick=()=>{
  studio.watchTitles(view,cx);
  if(!view.titleScan) return;
  // Simulate the asynchronous managed-session scan, including a refresh
  // with the same terminal address, creation time and turn counter.
  for(const state of view.titleStates.values()) state.observed=session;
  view.titleVerified=view.titleScan;
  studio.watchTitles(view,cx);
};
const titles=()=>studio.visibleTitles(core);
const label=()=>studio.titleOf(p,tab,titles());

const finish=async result=>{
  const wait=tasks.shift().run();
  await Promise.resolve();
  requests.shift().finish(result);
  await wait;
};
const guard=setTimeout(()=>{throw Error("Unresolved title request");},3000);
(async()=>{
  tick();
  assert.equal(tasks.length,0);
  enabled=true;
  checking=true;tick();checking=false;
  k.parent="t2";tick();delete k.parent;
  space.machine="other";tick();delete space.machine;
  a.app="agy";tick();a.app="codex";
  tab.named=true;tick();tab.named=false;
  p.name="自定义";tick();p.name=null;
  a.status="working";tick();a.status="done";
  assert.equal(tasks.length,0);
  tick();tick();
  assert.equal(tasks.length,1);
  const pin=tasks.shift().run();
  assert.equal(requests[0].args[3],"check");
  requests.shift().finish({state:"ready",version:"10-22"});
  await pin;
  tick();
  const early=tasks.shift().run();
  p.status="working";tick();
  await early;
  assert.equal(requests.length,0);
  p.status="idle";tick();
  const first=tasks.shift().run();
  await Promise.resolve();
  assert.deepEqual(requests[0].args,["-I","-B","/fake/mods/studio/runtime/titles.py","generate","t1","11","1",session,"10-22"]);
  requests.shift().finish({state:"ok",title:"修复侧栏"});
  await first;
  assert.equal(refreshes,1);
  assert.equal(label(),"修复侧栏");
  assert.equal(studio.titleOf(p,tab),"原名"); // inbox persistence & terminal header
  assert.deepEqual([...store],[["studio.titleRevision","10-22"]]);
  a.status="idle";tick(); // viewing a completed result isn't a new turn
  assert.equal(tasks.length,0);
  p.status=a.status="working";tick();
  assert.equal(studio.conversationTree([space],panes,core,titles()).running[0].title,"修复侧栏");
  p.status=a.status="idle";k.turn++;tick();
  await finish({state:"error"});
  assert.equal(label(),"修复侧栏");
  tick();assert.equal(tasks.length,0);
  session="session-B";tick();
  assert.equal(label(),"原名");
  assert.equal(memory.size,0);
  const empty=tasks.shift().run();
  for(let attempt=0;attempt<3;attempt++){
    await new Promise(resolve=>setImmediate(resolve));
    const request=requests.shift();
    assert.equal(request.args.at(-2),session);
    request.finish({state:"empty"});
  }
  await empty;
  tick();assert.equal(tasks.length,0);
  assert.equal(label(),"原名");
  k.turn++;tick();
  const delayed=tasks.shift().run();
  await Promise.resolve();
  requests.shift().finish({state:"pending"});
  await new Promise(resolve=>setImmediate(resolve));
  requests.shift().finish({state:"ok",title:"最新内容"});
  await delayed;
  assert.equal(label(),"最新内容");
  k.turn++;tick();
  await finish({state:"skip"});
  assert.equal(memory.size,0);
  assert.equal(label(),"原名");
  session="session-C";tick();
  await finish({state:"ok",title:"会话 C"});
  assert.equal(label(),"会话 C");
  k.turn++;tick();
  const task=tasks.shift(), pending=task.run();
  await Promise.resolve();
  tab.named=true;tab.name="保留此名称";tick();
  assert(task.cancelled);
  assert.equal(memory.size,0);
  requests.shift().finish({state:"ok",title:"迟到"});
  await pending;
  assert.equal(label(),tab.name);
  tab.named=false;tick();
  await finish({state:"ok",title:"更新标题"});
  k.turn++;tick();
  const old=tasks.shift().run();
  await Promise.resolve();
  k.turn++;tick();
  const latest=tasks.shift().run();
  await Promise.resolve();
  requests.pop().finish({state:"ok",title:"新一轮"});
  await latest;
  requests.shift().finish({state:"ok",title:"旧一轮"});
  await old;
  assert.equal(label(),"新一轮");
  k.turn++;tick();
  const closing=tasks.shift().run();
  await Promise.resolve();
  panes.length=0; tick();
  assert.equal(memory.size,0);
  assert.equal(view.titleStates.size,0);
  requests.shift().finish({state:"ok",title:"已关闭"});
  await closing;
  assert.equal(memory.size,0);
  panes.push(p);
  k.created_ms=12;
  a.app="mcode";tick();
  assert.equal(label(),"原名");
  await finish({state:"ok",title:"MiniMax 对话"});
  k.created_ms=13;
  assert.equal(label(),"原名");
  tick();
  assert.equal(memory.size,0);
  await finish({state:"ok",title:"新会话"});
  store.set("studio.titleRevision","123-456");
  tick();
  assert.equal(label(),"原名");
  await finish({state:"ok",title:"短标题"});
  assert.equal(label(),"短标题");
  k.turn++;tick();
  const shutdown=tasks.shift().run();
  await Promise.resolve();
  assert.equal(requests[0].args.at(-1),"123-456");
  enabled=false;tick();
  requests.shift().finish({state:"ok",title:"关闭后返回"});
  await shutdown;
  assert.equal(label(),"原名");
  assert.equal(memory.size,0);
  assert.equal(view.titleStates,null);
  assert.deepEqual([...store],[["studio.titleRevision","123-456"]]);
  console.log("Automatic titles: opt-in, deduplication, manual names, stale replies, recycling and cleanup passed");

  const manual=term=>studio.requestTitle(view,cx,"generate-title-"+term.address+"-"+term.created_ms);
  manual({...k,created_ms:12});tick();
  p.name="人工命名";manual(k);tick();p.name=null;
  p.status="working";manual(k);tick();p.status="idle";
  assert.equal(tasks.length,0);
  manual(k);tick();manual(k);tick();
  assert.equal(tasks.length,1);
  await finish({state:"ok",title:"手动生成"});
  assert.equal(label(),"手动生成");
  k.turn++;tick();
  assert.equal(tasks.length,0);
  manual(k);tick();
  await finish({state:"ok",title:"手动重试"});
  assert.equal(label(),"手动重试");
  session="session-D";tick();
  assert.equal(label(),"原名");
  assert.equal(memory.size,0);
  const helper={address:"t9",created_ms:99,turn:2,parent:k.address,template:"codex",
    state:"live",report:{app:"codex"},status:"done",name:"审查助手"};
  core.push(helper);
  k.template="mcode"; // kept as a tab, parent already removed
  enabled=true;tick();
  assert.equal(tasks.length,0);
  manual(helper);tick();
  const once=tasks.shift().run();
  await Promise.resolve();
  assert.deepEqual(requests[0].args.slice(3),["manual","t9","99","2",session,"123-456"]);
  requests.shift().finish({state:"ok",title:"检查设置"});
  await once;
  assert.equal(studio.conversationTree([space],panes,core,titles()).tabs.get("tab").helpers[0].title,"检查设置");
  assert.equal(label(),"原名");
  helper.turn++;tick();tick();
  assert.equal(tasks.length,0);
  assert.equal(titles().get("t9"),"检查设置");
  manual(helper);tick();
  const late=tasks.shift().run();
  await Promise.resolve();
  core.pop();tick();
  requests.shift().finish({state:"ok",title:"不应显示"});
  await late;
  assert.equal(memory.size,0);
  delete k.template;
  studio.watchTitles(view,cx);
  view.titleStates.get("t1@13").helper=true; // registry-only helper marker
  tick();k.turn++;tick();
  assert.equal(tasks.length,0);
  enabled=false;tick();
  store.clear();
  manual(k);tick();
  await finish({state:"config"});
  assert.match(notices.at(-1).title,/设置/);
  assert.equal(store.size,0);
  assert(!enabled);
  console.log("Manual titles: targeting, one-shot regeneration, helper exclusion, config and cleanup passed");
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>clearTimeout(guard));
