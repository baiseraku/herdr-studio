const assert=require("node:assert/strict"),fs=require("node:fs");
const source=["services","controls"].map(name=>fs.readFileSync("mods/studio/"+name+".js","utf8")
  .replace(/^import .*$/gm,"").replaceAll("export ","")).join("\n");
let state={running:false,message:"",machine:{ac:false,closed:false,percent:75,external:false,disabled:false}};
const jobs=[{name:"herdr-task-awake",address:"t3",state:"live",labels:{"herdr-awake":"holding"}},
  {name:"aliyun-relay-service",address:"t2",state:"live",labels:{"herdr-relay-state":"online","herdr-relay-awake":"1"}},
  {name:"aliyun-relay-service",address:"away/t1",state:"live"}];
const calls=[],writes=[],handlers=new Map(),texts=[],pending=[];
function element() {
  let id;
  const el=new Proxy({},{get:(_,method)=>(...args)=>{
    if(method==="id")id=args[0];
    if(method==="on_click")handlers.set(id,args[0]);
    if(method==="child" && typeof args[0]==="string")texts.push(args[0]);
    if(method==="when" && args[0])args[1](el);
    return el;
  }});
  return el;
}
const cx={spawn:fn=>pending.push(fn(cx)),notify(){},timer:{every(){}}};
const bindings={appHome:()=>"/studio",home:()=>"/home",terminals:()=>jobs,checking:()=>false,
  h_flex:element,v_flex:element,div:element,icon:element,action:element,theme:()=>({}),
  readTextFile:async path=>path.endsWith(".json")?'{"enabled":true,"other":42}':"local",
  shared:()=>true,setShared:(...args)=>writes.push(args),writeTextFile:async(...args)=>writes.push(args),
  exec:async (file,args,opts)=>{
    calls.push(args);
    if(file.endsWith("lid")) assert.equal(opts.timeout,args[0]==="restore"?120000:5000);
    return {code:0,stdout:JSON.stringify(file.endsWith("lid")?state:{terminals:jobs})};
  }};
const api=new Function(...Object.keys(bindings),source+";return {controls,initControls,changeControl,lidActive,applyService}")(...Object.values(bindings));
async function open(panel){
  const view={};
  handlers.clear();texts.length=0;
  api.initControls(view,{panel},cx);
  await Promise.all(pending);
  api.controls(view);
  return view;
}
(async()=>{
  await open("remote");assert(handlers.has("toggle-remote"));assert(texts.includes("在线"));
  const view=await open("awake");
  assert.deepEqual(calls,[["status"]]);assert.equal(writes.length,0);
  assert(handlers.has("toggle-lid"));assert(handlers.has("toggle-task"));
  handlers.get("toggle-lid")({},cx);handlers.get("toggle-lid")({},cx);
  await Promise.all(pending);assert.deepEqual(calls,[["status"],["start"]]);
  assert(!api.lidActive(view.lid));
  state.running=true;state.message="pending";await open("awake");assert(!handlers.has("toggle-lid"));
  state.machine.disabled=true;state.message="active";await open("awake");
  assert(api.lidActive(state));handlers.get("toggle-lid")({},cx);
  await Promise.all(pending);assert.deepEqual(calls.at(-1),["stop"]);
  state.running=false;await open("awake");assert(!handlers.has("toggle-lid"));
  state.owned=true;await open("awake");assert(handlers.has("toggle-lid-restore"));
  handlers.get("toggle-lid-restore")({},cx);await Promise.all(pending);
  assert.deepEqual(calls.at(-1),["restore"]);
  delete state.owned;
  state.machine.disabled=false;state.machine.percent=20;await open("awake");assert(!handlers.has("toggle-lid"));
  state.machine.ac=true;state.message="未获得授权，合盖模式未开启";await open("awake");
  assert(handlers.has("toggle-lid"));assert(texts.includes(state.message));
  assert.equal(calls.filter(args=>args[0]==="start").length,1);
  assert.equal(api.lidActive({running:true,message:"active"}),false);
  await api.applyService("remote",false);
  assert.deepEqual(calls.at(-1),["kill","t2"]);assert.deepEqual(writes.at(-1),["aliyun-relay.enabled",false]);
  await api.applyService("task",false);
  assert.deepEqual(calls.at(-1),["kill","t3"]);assert.deepEqual(JSON.parse(writes.at(-1)[1]),{enabled:false,other:42});
  jobs.length=0;
  await api.applyService("task",true);assert(calls.at(-1).includes("herdr-task-awake"));
  await api.applyService("remote",true);assert(calls.at(-1).includes("aliyun-relay-service"));
  // Failing core run must not persist preference or shared state.
  const writesBefore=writes.length;
  const failExec=async()=>({code:1,stdout:"",stderr:"boom"});
  const failApi=new Function(...Object.keys(bindings),source+";return {applyService}")(...Object.values({...bindings,exec:failExec}));
  await assert.rejects(failApi.applyService("task",true));
  assert.equal(writes.length,writesBefore);
  // Empty or corrupted task-awake.json must not break awake controls.
  const corruptApi=new Function(...Object.keys(bindings),source+";return {initControls}")(
    ...Object.values({...bindings,readTextFile:async()=>"{broken"}));
  const cv={};
  corruptApi.initControls(cv,{panel:"awake"},cx);
  await Promise.all(pending);
  assert.equal(cv.taskEnabled,true);
  assert.equal(cv.warning,undefined);
  console.log("Studio control panels, explicit lid consent and service scoping passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
