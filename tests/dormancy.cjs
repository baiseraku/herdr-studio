const fs=require("node:fs"),assert=require("node:assert/strict");
const source=["sessions","ui","chat_mode","dormancy","side","main"].map(n=>fs.readFileSync("mods/studio/"+n+".js","utf8"))
  .join("\n").replace(/^import .*$/gm,"").replace("export default ","").replaceAll("export ","");
const tree=JSON.parse(fs.readFileSync("layouts/studio.json"));
const main=tree.children[0].children.find(n=>n.id==="main");
const stack=main.children.find(n=>n.id==="session-body");
assert.equal(stack.type,"stack");
assert.equal(stack.active,"terminal");
assert.equal(stack.children.find(n=>n.id==="terminal").content.tab,"active");
const sleepPart=stack.children.find(n=>n.id==="sleep-page").content.props;
const titlePart=main.children.find(n=>n.id==="terminal-title").content.props;
const styles=new Map(),labels=[];
let part;
const options=new Map(),queue=[],requests=[],commands=[],buttons=new Map(),toasts=[];
let now=5000000,app="codex",pinned=false,active=false,fail=false;
const fakeDate={now:()=>now};
const core=[{address:"t4",created_ms:100,state:"live",turn:5}];
const panel={tab:"a",pane:"p4",terminal:"t4",status:"idle"};
let focus={tab:"a",pane:"p4",terminal:"t4"};
const cx={timer:{every:(ms,fn)=>({ms,fn})},spawn:fn=>queue.push(fn),notify(){},stop_propagation(){}};
function widget() {
  let id;
  const methods=new Set();
  const node=new Proxy({}, {get:(_,method)=>(...args)=>{
    methods.add(method);
    if(method==="child" && typeof args[0]==="string") labels.push(args[0]);
    if(method==="id") id=args[0];
    if(method==="when" && args[0]) args[1](node);
    if(method==="on_click") buttons.set(id,()=>args[0]({},cx));
    return node;
  }});
  styles.set(node,methods);
  return node;
}
let record={created:100,sleeping:false};
const api={appHome:()=>"/app",checking:()=>false,Date:fakeDate,theme:()=>({}),notify:o=>toasts.push(o.title),
  h_flex:widget,v_flex:widget,div:widget,svg:widget,
  View:class {},layout:()=>tree,props:()=>part,watchCard:(_,bar)=>bar,todoHeader:(_,bar)=>bar,
  focused:()=>focus,visibleSpaces:list=>list,titleOf:()=>"对话",
  shared:k=>structuredClone(options.get(k)),setShared:(k,v)=>options.set(k,structuredClone(v)),
  run:(cmd,args)=>{
    if(cmd!=="layout.select") return commands.push([cmd,args]);
    assert.equal(args.stack,stack.id);
    assert(stack.children.some(n=>n.id===args.child));
    stack.active=args.child;
  },terminals:()=>core,panes:()=>[panel,{tab:"a",pane:"p5",terminal:"t5"}],
  agents:()=>[{address:"t4",pane:"p4",pinned,app,status:panel.status,since:200}],
  spaces:()=>[{active:true,tabs:[{id:"a",active}]}],
  exec:async(bin,args)=>{
    assert.equal(bin,"/usr/bin/python3");
    assert.match(args[2],/mods\/studio\/runtime\/dormancy\.py$/);
    const [mode,id,created]=args.slice(3);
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
  ";return {watchSleep,sleepRows,protectEdits,sleepButton,sleepMenu,autoControl,Studio}")(...Object.values(api));
const flush=async()=>{while(queue.length) await queue.shift()(cx);};
const row=()=>mod.sleepRows().get("t4");
const title=new mod.Studio(),body=new mod.Studio();
const show=async expected=>{
  buttons.clear();
  part=titlePart;
  title.render(cx);
  assert(!buttons.has("wake-t4"),"wake must not appear in the title bar");
  await flush();
  assert.equal(stack.active,expected);
};
const confirmation=()=>{
  buttons.clear();labels.length=0;
  part=sleepPart;
  const page=body.render(cx);
  const wake=buttons.get("wake-t4");
  if(wake) {
    assert.equal(stack.active,"sleep-page");
    for(const method of ["size_full","items_center","justify_center"]) assert(styles.get(page).has(method));
    assert.deepEqual(labels,["唤醒"]);
  }
  return wake;
};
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
    mod.sleepButton(view,row(),{},widget());
    buttons.get("sleep-t4")();
    await flush();
    assert.deepEqual(requests,["auto"],"sidebar moon must only navigate");
    assert.deepEqual(commands.pop(),["pane.focus",{pane:"p4"}]);
    active=true;
    await step({});
    now+=60000;
    await step(view);
    assert.deepEqual(requests,["auto"],"selecting or rescanning must not wake");
    await show("sleep-page");
    const wake=confirmation();
    assert(wake);
    wake();wake();
    assert(!confirmation(),"no second confirmation during wake");
    await flush();
    assert.deepEqual(requests,["auto","wake"]);
    await show("terminal");
    assert(!confirmation());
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
  options.set("studio.chatDrafts",{window:{keys:["t4@100"],until:now+100}});
  assert(!row().idle,"an unsent chat draft protects its terminal");
  now+=101;
  assert(row().idle,"a stale window lease expires");
  options.delete("studio.chatDrafts");
  mod.autoControl({},false);
  buttons.get("auto-sleep")();
  await step(view);
  now+=1800000;
  await step(view);
  assert(!row().sleeping);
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
  assert.deepEqual(requests,[],"opening a manually sleeping conversation must not wake it");
  await show("sleep-page");
  buttons.get("next-pane")();
  assert.deepEqual(commands.pop(),["pane.focus",{pane:"p5"}]);
  const stale=confirmation();
  focus={tab:"a",pane:"p5",terminal:"t5"};
  await show("terminal");
  assert(!confirmation());
  stale();await flush();
  focus={tab:"a",pane:"p4",terminal:"t4"};
  await show("sleep-page");
  confirmation()();active=false;await flush();
  assert.deepEqual(requests,[],"ignore stale confirmation after changing pane or tab");
  active=true;
  confirmation()();await flush();
  await step(view);await step(view);
  assert.deepEqual(requests,["wake"]);
  assert(row().sleeping && toasts.includes("请重试"));
  await show("sleep-page");
  fail=false;
  confirmation()();await flush();
  assert.deepEqual(requests,["wake","wake"]);
  assert(!row().sleeping);
  core[0].created_ms=101;
  assert(!row(),"reused terminal must not inherit sleep controls");
  // Finishing an unrelated operation never counts as confirmation.
  core[0].created_ms=100;
  record={created:100,sleeping:true};
  options.set("studio.agentSleep",{t4:{created:100,sleeping:true}});
  options.set("studio.sleepOperation",{key:"other@1",mode:"sleep",until:now+5000});
  active=true;
  const v2={};
  mod.watchSleep(v2,cx);await flush();
  assert(!confirmation());
  options.set("studio.sleepOperation",null);
  requests.length=0;
  mod.watchSleep(v2,cx);await flush();
  assert.deepEqual(requests,[]);
  const old=confirmation();
  core[0].created_ms=101;
  assert(!confirmation());
  old();await flush();
  assert.deepEqual(requests,[],"ignore old confirmation after terminal ID reuse");
  core[0].created_ms=100;
  confirmation()();await flush();
  assert.deepEqual(requests,["wake"]);
  assert(!row().sleeping);
  await show("terminal");
  core[0].reported=true;
  options.set("studio.chatViews",["t4@"+core[0].created_ms+"@"+app]);
  await show("chat-page");
  options.delete("studio.chatViews");
  await show("terminal");
  stack.active="sleep-page";
  await show("terminal");
  console.log("Three harnesses, centered wake page, splits, timer, drafts, focus, pins, retry and ID reuse passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
