const assert=require("node:assert/strict");
const fs=require("node:fs");
const source=["frame","workspaces","ui","inbox","dormancy","todo_drop","workspace_menu","workspace_motion","titles","conversations","side"].map(name=>
  fs.readFileSync("mods/studio/"+name+".js","utf8")).join("\n")
  .replace(/^import .*$/gm,"").replaceAll("export ","");

const spaces=[
  {id:"s1",name:"开发",active:true,tabs:[{id:"a",panes:1,active:true,named:true,name:"更新说明"}]},
  {id:"lab/s1",name:"组会",tabs:[{id:"lab/a",panes:2}]}
];
const panes=[
  {tab:"a",pane:"p1",terminal:"t1",status:"working"},
  {tab:"lab/a",pane:"lab/p1",terminal:"lab/t1",status:"idle",title:"远程图表"},
  {tab:"lab/a",pane:"lab/p2",terminal:"lab/t2",status:"blocked",title:"等待授权"}
];
function terminal(address,created_ms,parent) {
  return {address,parent,created_ms,state:"live",status:"idle",argv:["private"]};
}
const core=[terminal("t1",100),terminal("lab/t1",200),terminal("lab/t2",300,"lab/t1"),
  terminal("t2",400,"t1"),terminal("t3",500,"missing")];
const now=Date.now();
const agents=[{address:"t1",since:now-100},{address:"lab/t1",since:now-200}];
const tasks=[],calls=[],saved=new Map(),clicks=new Map(),text=[];
let writes=0, checking=false, stopped=0;
const cx={spawn:fn=>tasks.push(fn),notify(){},stop_propagation(){stopped++;}};
function node() {
  let key;
  const widget=new Proxy({}, {get:(_,method)=>(...args)=>{
    if(method==="id") key=args[0];
    if(method==="child" && typeof args[0]==="string") text.push(args[0]);
    if(method==="on_click") clicks.set(key,args[0]);
    if(method==="when" && args[0]) args[1](widget);
    return widget;
  }});
  return widget;
}
const api={
  layoutOptions:()=>({}),
  theme:()=>({}),settings:()=>({}),focused:()=>null,
  checking:()=>checking,spaces:()=>spaces,terminals:()=>core,panes:()=>panes,agents:()=>agents,
  div:node,h_flex:node,v_flex:node,svg:node,image:node,
  run:(cmd,args)=>calls.push([cmd,args]),
  shared:key=>structuredClone(saved.get(key)),
  setShared:(key,value)=>{saved.set(key,structuredClone(value));writes++;}
};
function load() {
  return new Function(...Object.keys(api),source+";return {watchInbox,sidebar}")(...Object.values(api));
}
let studio=load(),status={},view={};
const pending=()=>saved.get("studio.inbox")?.filter(r=>!r.acked)??[];
function draw(count) {
  clicks.clear();
  text.length=0;
  studio.sidebar(view);
  assert(text.includes(count+" 待验收"));
}
async function tick() {
  studio.watchInbox(status,cx);
  while(tasks.length) await tasks.shift()(cx);
}
(async()=>{
  core[4].status="done"; // Orphaned helpers and initial idle are not deliveries.
  await tick();
  draw(0);
  assert.equal(writes,0);
  assert(text.includes("进行中"));

  panes[0].status="done";
  checking=true;
  await tick();
  assert.equal(writes,0);
  checking=false;
  studio.watchInbox(status,cx);
  assert.equal(writes,0); // Mutations happen after render.
  panes[0].status="idle"; // User got there before the deferred write.
  await tick();
  draw(1);
  assert.equal(pending()[0].title,"更新说明");
  assert(!JSON.stringify(pending()).includes("private"));
  clicks.get("delivery-t1-100")();
  assert.deepEqual(calls.at(-1),["pane.focus",{pane:"p1"}]);
  assert.equal(pending().length,1);
  clicks.get("inbox-toggle")({},cx);
  draw(1);
  assert(!clicks.has("delivery-t1-100"));
  clicks.get("inbox-toggle")({},cx);
  draw(1);

  panes[1].status="done";
  panes[2].status="done";
  core[2].status="done"; // Owns a pane, remains a single item.
  core[3].status="done";
  await tick();
  draw(4);
  assert.equal(pending().filter(r=>r.terminal==="lab/t2").length,1);
  assert(text.includes("远程图表"));
  assert(text.includes("组会"));
  clicks.get("delivery-t2-400")();
  assert.deepEqual(calls.at(-1),["terminal.peek",{terminal:"t2"}]);
  clicks.get("delivery-lab/t2-300")();
  assert.deepEqual(calls.at(-1),["pane.focus",{pane:"lab/p2"}]);
  clicks.get("accept-lab/t2-300")({},cx);
  assert.equal(stopped,1);
  assert.equal(pending().length,3);
  assert(!JSON.stringify(saved.get("studio.inbox")).includes("等待授权"));
  const before=writes;
  studio=load();status={};view={};
  await tick();
  draw(3);
  assert.equal(writes,before); // Accepted but still done, no repeat on reload.
  assert(!clicks.has("accept-lab/t2-300"));

  const oldAccept=clicks.get("accept-lab/t1-200");
  panes[1].title="远程图表（重做）";
  agents[1].since=now+100;
  await tick();
  oldAccept({},cx); // A stale click cannot dismiss a newer completion.
  draw(3);
  assert.equal(pending()[0].title,"远程图表（重做）");
  panes[2].status="working";
  await tick();
  panes[2].status="done"; // Older core without timestamps or turn.
  await tick();
  draw(4);

  const oldJump=clicks.get("delivery-t2-400"), visits=calls.length;
  core[3].state="finished";
  await tick();
  draw(4);
  assert(text.some(t=>t.includes("离线或已关闭")));
  assert(!clicks.has("delivery-t2-400"));
  core[3]=terminal("t2",700,"t1");
  core[3].status="done";
  core[3].turn=1;
  await tick();
  oldJump();
  assert.equal(calls.length,visits); // Reused addresses must not redirect.
  draw(5);
  clicks.get("accept-t2-400")({},cx);
  clicks.get("accept-t2-700")({},cx);
  draw(3);
  core[3].turn++;
  await tick();
  draw(4);

  const staleAccept=clicks.get("accept-t1-100");
  panes[0].status="working";
  draw(3); // No duplicate while the deferred inbox update is pending.
  assert(clicks.has("running-t1") && !clicks.has("delivery-t1-100"));
  await tick();
  assert(!pending().some(r=>r.terminal==="t1"));
  studio=load();status={};view={};
  await tick();
  panes[0].status="idle"; // Never infer success from idle alone.
  await tick();
  draw(3);
  panes[0].status="done";
  await tick();
  staleAccept({},cx);
  draw(4);
  assert.equal(pending().find(r=>r.terminal==="t1").revision,2);
  core[3].status="blocked"; // A helper can enter approval before the next draw.
  await tick();
  draw(3);
  assert(clicks.has("running-t2") && !clicks.has("delivery-t2-700"));
  core[3].status="done";
  await tick();
  draw(4);
  // AGY reports an explicit completion even when Herdr has already marked
  // the pane and agent as seen. Use the same address, creation and turn.
  const agy=core[1],pane=panes[1];
  const agyPending=()=>pending().filter(r=>r.terminal===agy.address);
  pane.status="working";
  pane.app="antigravity";
  agy.turn=3;
  agy.program={key:"antigravity"};
  agy.reported=true;
  agy.status="working";
  agy.report={app:"antigravity",state:"working"};
  await tick();
  assert.equal(agyPending().length,0);
  pane.status=agents[1].status="idle";
  agy.status=agy.report.state="idle";
  await tick();
  assert.equal(agyPending().length,0);
  agy.report.state="done"; // A stale report alone is insufficient.
  await tick();
  assert.equal(agyPending().length,0);
  agy.status="done";
  agy.reported=false;
  await tick();
  assert.equal(agyPending().length,0);
  agy.reported=true;
  agents[1].since=now+400;
  await tick();
  assert.equal(agyPending().length,1,"AGY done report was lost behind an idle pane");
  assert.equal(agyPending()[0].turn,3);
  assert.equal(agyPending()[0].at,agents[1].since);
  draw(4);
  const acceptAgy=clicks.get("accept-lab/t1-200");
  acceptAgy({},cx);
  studio=load();status={};view={};
  await tick();
  assert.equal(agyPending().length,0);
  agy.turn++;
  await tick();
  acceptAgy({},cx);
  assert.equal(agyPending().length,1);
  assert.equal(agyPending()[0].turn,4);
  pane.status="blocked";
  await tick();
  assert.equal(agyPending().length,0);
  pane.status="idle";
  agy.status=agy.report.state="working";
  await tick();
  assert.equal(agyPending().length,0);
  agy.turn++;
  agy.report.app="agy";
  agy.status=agy.report.state="done";
  await tick();
  assert.equal(agyPending().length,1);
  pane.status="done";
  await tick();
  assert.equal(agyPending().length,1);
  pane.status="idle";
  agy.turn++;
  agy.report.app="codex";
  agy.program={key:"codex"};
  pane.app="codex";
  await tick();
  assert.equal(agyPending()[0].turn,5,"Other clients retain pane-based read semantics");
  status.closed=true;
  panes[0].status="done";
  agents[0].since=now+500;
  await tick();
  assert.equal(pending().find(r=>r.terminal==="t1").revision,2);
  console.log("Inbox: explicit done, AGY idle pane, fast read, split/helper navigation, acceptance, reload, reruns and recycled addresses passed");
})();
