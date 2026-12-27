const assert=require("node:assert/strict"),fs=require("node:fs");
const source=["frame","chat_mode","branch_visibility","branch_status","status"].map(name=>fs.readFileSync("mods/studio/"+name+".js","utf8")
  .replace(/^import .*$/gm,"").replaceAll("export ","")).join("\n");
const items=new Map(),buttons=[],texts=[],popups=[],state=new Map();
function element(){
  const style={};
  const node=new Proxy({}, {get:(_,method)=>(...args)=>{
    if(method==="id")items.set(args[0],style);
    if(method==="when" && args[0])args[1](node);
    if(method==="child" && typeof args[0]==="string")texts.push(args[0]);
    if(method==="on_mouse_down")style.down=args[1];
    style[method]=args[0];
    return node;
  }});
  return node;
}
const active={space:"space",tab:"tab",pane:"p1"};
const space={id:"space",active:true,machine:null};
const pane={pane:"p1",cwd:"/work",branch:null};
const bindings={h_flex:element,div:element,theme:()=>({}),settings:()=>({zoom:1}),
  icon:(name,size)=>{buttons.push([name,size]);return element();},
  lidActive:()=>false,serviceState:()=>({state:"online",task:"waiting"}),
  openOverlay:spec=>popups.push(spec),spaces:()=>[space],panes:()=>[pane],focused:()=>active,
  shared:key=>state.get(key),setShared:(key,value)=>state.set(key,value),
  workspaceFolder:()=>"/empty"};
const api=new Function(...Object.keys(bindings),source+";return {status,gitScope,chooseRepo,setBranchClosed}")(...Object.values(bindings));
state.set("studio.gitFolders",[{location:JSON.stringify(["space",null,"/work"]),name:"previous"}]);
assert.equal(api.gitScope().choice,"previous");
api.chooseRepo(api.gitScope(),"studio");
active.tab="second";
active.pane=pane.pane="p2";
assert.equal(api.gitScope().choice,"previous");
api.chooseRepo(api.gitScope(),"ferret");
active.pane=pane.pane="split";
api.chooseRepo(api.gitScope(),"cockpit");
active.pane=pane.pane="p2";
assert.equal(api.gitScope().choice,"ferret");
active.tab="tab";
active.pane=pane.pane="p1";
assert.equal(api.gitScope().choice,"studio");
space.machine="away";
assert.equal(api.gitScope().choice,undefined);
space.machine=null;
for(const barWidth of [780,1712]){
  texts.length=buttons.length=popups.length=0;
  const sharedView={barWidth,gitScope:api.gitScope(),
    gitInfo:{choice:"studio",repo:{cwd:"/work/studio",branch:"main",label:"main"}}};
  api.status(sharedView);
  assert.deepEqual(texts.slice(-5,-2),["studio","｜","main"]);
  assert.deepEqual(texts.slice(-2),["GUI","TUI"]);
  for(const id of ["aliyun-relay","task-awake","git-branch"]){
    const style=items.get(id);
    assert.equal(style.h,26,id);
    assert.ok("items_center" in style);
  }
  assert.deepEqual(buttons.slice(0,3).map(pair=>pair[1]),[14,14,14]);
  for(const id of ["aliyun-relay","task-awake","git-branch"]){
    const item=items.get(id);
    item.down({bounds:{x:100,y:620,width:90}});
    // Re-render between mouse down and click; anchors stored on view must survive.
    api.status(sharedView);
    items.get(id).on_click();
  }
  assert.deepEqual(popups.map(spec=>spec.height),[170,258,448]);
  assert(popups.every(spec=>spec.frame==="none" && spec.at.y+spec.height===612));
  const repo=sharedView.gitInfo.repo;
  repo.branch=repo.label="fix/hidden";
  api.setBranchClosed(repo,repo.branch,true);
  api.status(sharedView);
  assert.deepEqual(texts.slice(-5,-2),["studio","｜","分支已关闭"]);
  api.setBranchClosed(repo,repo.branch,false);
  api.status(sharedView);
  assert.deepEqual(texts.slice(-5,-2),["studio","｜","fix/hidden"]);
  active.pane="p2";
  assert.equal(api.gitScope().cwd,"/empty");
  items.get("git-branch").on_click();
  assert.equal(popups.length,3);
  active.pane="p1";
}
console.log("Status row alignment, popup anchors, git scope and repository labels passed");
