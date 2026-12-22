const fs=require("node:fs"),assert=require("node:assert/strict");
const source=["workspaces","launch"].map(name=>fs.readFileSync("mods/studio/"+name+".js","utf8")).join("\n")
  .replace(/^import .*$/gm,"").replaceAll("export ","");
const clicks=new Map(),calls=[],lookups=[],alerts=[],closed=[];
let keydown,pending;
function element() {
  let id;
  const node=new Proxy({}, {get:(_,method)=>(...args)=>{
    if(method==="id") id=args[0];
    if(method==="on_click") clicks.set(id,args[0]);
    if(method==="on_key_down") keydown=args[0];
    if(method==="when" && args[0]) args[1](node);
    return node;
  }});
  return node;
}
const here={id:"a",name:"本机",active:true,machine:null,folder:"/local",tabs:[{id:"one"}]};
const other={id:"b",name:"远程",active:false,machine:"lab",folder:"/work/有 空格",tabs:[{id:"lab/one"}]};
const agents=[
  {key:"hidden",name:"不可用",installed:false,run:["hidden"]},
  {key:"codex",name:"Codex",installed:true,run:["codex","--profile","dev"]},
  {key:"claude",name:"Claude Code",installed:true,run:["claude"]}
];
let list=[here,other],offline=false,live=[];
const mock={
  panes:()=>live,shared:()=>({b:{folder:"/remote/saved"}}),
  spaces:()=>list,theme:()=>({}),div:element,h_flex:element,v_flex:element,programIcon:element,icon:element,
  knownAgents:async options=>{lookups.push(options);if(offline) throw Error();return agents},
  run:(cmd,args)=>calls.push([cmd,args]),closeOverlay:id=>closed.push(id),notify:x=>alerts.push(x)
};
const {initLaunch,launchMenu}=new Function(...Object.keys(mock),source+";return {initLaunch,launchMenu}")(...Object.values(mock));
const cx={focus_handle:()=>({focus(){}}),spawn:f=>pending=f(cx),notify(){},stop_propagation(){}};
async function open(space){
  const view={};
  clicks.clear();
  initLaunch(view,{space:space.id,machine:space.machine,overlay:"test"},cx);
  await pending;
  launchMenu(view);
  return view;
}
(async()=>{
  live=[{tab:"lab/one",cwd:other.folder}];
  await open(other);
  assert.deepEqual(lookups[0],{on:"lab"});
  assert(!clicks.has("launch-hidden"));
  assert.equal(calls.length,0);
  clicks.get("launch-codex")();
  clicks.get("launch-codex")();
  assert.deepEqual(calls,[["tab.new",{space:"b",folder:other.folder,argv:agents[1].run}]]);
  await open(here);
  assert.deepEqual(lookups[1],{on:null});
  keydown({key:"2",modifiers:{platform:true}},cx);
  assert.equal(calls.length,1);
  keydown({key:"2",modifiers:{}},cx);
  assert.deepEqual(calls[1],["tab.new",{space:"a",folder:here.folder,argv:["claude"]}]);
  offline=true;
  const failed=await open(other);
  assert(failed.failed);
  assert(!clicks.has("launch-codex"));
  clicks.get("launch-terminal")();
  assert.deepEqual(calls[2],["tab.new",{space:"b",folder:other.folder}]);
  offline=false;
  await open(other);
  list=[here];
  clicks.get("launch-codex")();
  assert.equal(calls.length,3);
  assert.equal(alerts.length,1);
  assert.deepEqual(closed,Array(4).fill("test"));
  const project={id:"p",name:"项目",active:false,machine:null,folder:"/local/DSH",
    tabs:[{id:"old"},{id:"new",active:true}]};
  list=[here,project,other];
  live=[{tab:"one",cwd:"/local/DSH",focused:true},{tab:"old",cwd:null},
    {tab:"old",cwd:"/mirrors/项目 A"},{tab:"new",cwd:"/local/DSH"},{tab:"lab/one",cwd:"/remote/A"}];
  const popup=await open(project);
  assert.equal(popup.folder,"/mirrors/项目 A");
  live[2].cwd="/mirrors/other";
  clicks.get("launch-codex")();
  assert.deepEqual(calls[3],["tab.new",{space:"p",folder:"/mirrors/项目 A",argv:agents[1].run}]);
  await open(project);
  clicks.get("launch-terminal")();
  assert.deepEqual(calls[4],["tab.new",{space:"p",folder:"/mirrors/other"}]);
  await open(other);
  keydown({key:"1",modifiers:{}},cx);
  assert.deepEqual(calls[5],["tab.new",{space:"b",folder:"/remote/A",argv:agents[1].run}]);
  live=[{tab:"lab/one",mod:"studio-home",terminal:null}];
  await open(other);
  clicks.get("launch-terminal")();
  assert.deepEqual(calls.at(-1),["tab.new",{space:"b",folder:"/remote/saved"}]);
  console.log("Harness target machine, folder, argv, keys, offline, stale and duplicate selection passed");
})();
