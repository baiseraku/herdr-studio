const fs=require("node:fs"),assert=require("node:assert/strict");
const source=["sessions","ui","dormancy"].map(n=>fs.readFileSync("mods/studio/"+n+".js","utf8"))
  .join("\n").replace(/^import .*$/gm,"").replaceAll("export ","");
const options=new Map(),queue=[],requests=[],commands=[],buttons=new Map(),toasts=[];
let now=5000000,app="codex",pinned=false,active=false,fail=false;
const fakeDate={now:()=>now};
const core=[{address:"t4",created_ms:100,state:"live",turn:5}];
const panel={tab:"a",terminal:"t4",status:"idle"};
const cx={timer:{every:(ms,fn)=>({ms,fn})},spawn:fn=>queue.push(fn),notify(){},stop_propagation(){}};
function widget() {
  let id;
  const node=new Proxy({}, {get:(_,method)=>(...args)=>{
    if(method==="id") id=args[0];
    if(method==="when" && args[0]) args[1](node);
    if(method==="on_click") buttons.set(id,()=>args[0]({},cx));
    return node;
  }});
  return node;
}
let record={created:100,sleeping:false};
const api={appHome:()=>"/app",checking:()=>false,Date:fakeDate,theme:()=>({}),notify:o=>toasts.push(o.title),
  h_flex:widget,v_flex:widget,div:widget,svg:widget,
  shared:k=>structuredClone(options.get(k)),setShared:(k,v)=>options.set(k,structuredClone(v)),
  run:(cmd,args)=>commands.push([cmd,args]),terminals:()=>core,panes:()=>[panel],
  agents:()=>[{address:"t4",pinned,app,status:panel.status,since:200}],
  spaces:()=>[{active:true,tabs:[{id:"a",active}]}],
  exec:async(bin,args)=>{
    assert.equal(bin,"/usr/bin/python3");
    assert.match(args[2],/mods\/studio\/runtime\/dormancy\.py$/);
    const [mode,id,created]=args.slice(3);
    if(mode==="scan-titles") return {code:0,stdout:JSON.stringify({
      ok:true,items:{t4:record},sessions:{t4:"opaque-session-tag"},
      helpers:{t5:{created:200,session:"helper-tag"}}
    })};
    if(mode!=="scan"){
      requests.push(mode);
      assert.equal(id,"t4");
      assert.equal(created,"100");
      if(fail) return {code:0,stdout:JSON.stringify({ok:false,error:"请重试"})};
      record.sleeping=mode!=="wake";
    }
    return {code:0,stdout:JSON.stringify({ok:true,items:{t4:record}})};
  }};
const mod=new Function(...Object.keys(api),source+
  ";return {watchSleep,sleepRows,protectEdits,sleepButton,sleepMenu,autoControl}")(...Object.values(api));
const flush=async()=>{while(queue.length) await queue.shift()(cx);};
const row=()=>mod.sleepRows().get("t4");
const step=async view=>{
  mod.watchSleep(view,cx);await flush();
  mod.watchSleep(view,cx);await flush();
};
(async()=>{
  for(app of ["codex","antigravity","mcode"]) {
    const view={};
    requests.length=0;
    active=false;
    await step(view);
    assert(row().idle);
    assert.equal(view.sleepTimer.ms,30000);
    now+=899999;
    await step(view);
    assert.deepEqual(requests,[]);
    pinned=true;
    now+=60000;
    await step(view);
    assert(!row().idle);
    pinned=false;
    await step(view);
    now+=900000;
    await step(view);
    assert.deepEqual(requests,["auto"]);
    assert(row().sleeping);
    active=true;
    await step({});
    assert.deepEqual(requests,["auto","wake"]);
    assert(!row().sleeping && !row().idle);
  }
  active=false;
  const view={};
  core.push({address:"t5",parent:"t4",state:"live"});
  assert(!row().idle);
  core.pop();
  for(const status of ["blocked","working",null]){
    panel.status=status;
    assert(!row().idle);
  }
  panel.status="done";
  const draft={draft:true};
  const preview={sessions:new Map([["k",{terminal:"t4",mine:{tabs:[draft]}}]])};
  mod.protectEdits(preview,cx);await flush();
  assert(!row().idle);
  draft.draft=false;
  mod.protectEdits(preview,cx);await flush();
  assert(row().idle);
  mod.autoControl({},false);
  buttons.get("auto-sleep")();
  await step(view);
  now+=1800000;
  await step(view);
  assert(!row().sleeping);
  const titles={titleScan:"turn-5",titleStates:new Map([["t4@100",{}],["t5@200",{}],["t5@201",{}]])};
  await step(titles);
  assert.equal(titles.titleVerified,"turn-5");
  assert.equal(titles.titleStates.get("t4@100").observed,"opaque-session-tag");
  assert.deepEqual(titles.titleStates.get("t5@200"),{helper:true,observed:"helper-tag"});
  assert.equal(titles.titleStates.get("t5@201").observed,null);
  assert(!JSON.stringify([...options]).includes("helper-tag"));
  assert(!JSON.stringify([...options]).includes("opaque-session-tag"));
  titles.titleScan="turn-6";
  mod.watchSleep(titles,cx);
  titles.titleStates.clear();
  titles.titleStates=null;
  titles.titleVerified=titles.titleScan=null;
  await flush();
  assert.equal(titles.titleVerified,null);
  mod.sleepButton(view,row(),{},widget());
  buttons.get("sleep-t4")();
  assert.equal(view.sleepMenu,row().key);
  mod.sleepMenu(view,row(),{});
  buttons.get("pin-t4")();
  assert.deepEqual(commands,[["terminal.pin",{terminal:"t4",pinned:true}]]);
  buttons.get("sleep-now-t4")();
  active=true;
  await flush();
  assert(!row().sleeping,"focus change during dispatch cancels sleep");
  active=false;
  buttons.get("sleep-now-t4")();
  await flush();
  assert(row().sleeping);
  fail=true;active=true;
  requests.length=0;
  await step(view);await step(view);
  assert.deepEqual(requests,["wake"]);
  assert(row().sleeping && toasts.includes("请重试"));
  fail=false;
  mod.sleepButton(view,row(),{},widget());
  buttons.get("sleep-t4")();await flush();
  assert(!row().sleeping);
  core[0].created_ms=101;
  assert(!row(),"reused terminal must not inherit sleep controls");
  // Regression checks: busy wake does not lock wakeAttempts; refused auto skips redundant scan.
  core[0].created_ms=100;
  record={created:100,sleeping:true};
  options.set("studio.agentSleep",{t4:{created:100,sleeping:true}});
  options.set("studio.sleepOperation",{key:"other@1",mode:"sleep",until:now+5000});
  active=true;
  const v2={};
  mod.watchSleep(v2,cx);await flush();
  assert(!v2.wakeAttempts?.has("t4@100"),"skipped wake due to busy must not lock wakeAttempts");
  options.set("studio.sleepOperation",null);
  requests.length=0;
  mod.watchSleep(v2,cx);await flush();
  assert.deepEqual(requests,["wake"]);
  assert(!row().sleeping);
  console.log("Three harnesses, timer, drafts, focus, children, pins, wake/retry and ID reuse passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
