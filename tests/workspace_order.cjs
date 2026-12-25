const fs=require("node:fs"),assert=require("node:assert/strict");
const code=["frame","workspaces","workspace_menu","workspace_motion"].map(name=>fs.readFileSync("mods/studio/"+name+".js","utf8"))
  .join("\n").replace(/^import .*$/gm,"").replaceAll("export ","");
const records=new Map(),commands=[],clicks=new Map(),text=[];
const space=(id,folder,machine=null)=>({id,folder,machine,name:"repo · branch",named:false,tabs:[]});
const a=space("a","/path/文件夹 A/"),b=space("b","/path/B"),remote=space("lab/a","/path/B","lab");
let list=[a,b,remote],all=[];
const ready=new Set([null,"lab"]);
const nodes=new Map();
let zoom=1;
function element() {
  const handlers={},styles={},children=[];
  let key;
  const node=new Proxy({handlers,styles,kids:children},{get:(o,method)=>o[method]||((...args)=>{
    if(method==="id") {key=args[0];nodes.set(key,node);}
    if(method==="child") children.push(args[0]);
    if(method==="transition") styles[args[0]+"Motion"]=args[1];
    else styles[method]=args[0];
    if(method==="when" && args[0]) args[1](node);
    if(method==="child" && typeof args[0]==="string") text.push(args[0]);
    if(method==="on_click") clicks.set(key,args[0]);
    if(method.startsWith("on_")) handlers[method]=args.at(-1);
    return node;
  })});
  return node;
}
const mock={
  shared:k=>structuredClone(records.get(k)),setShared:(k,v)=>records.set(k,structuredClone(v)),
  spaces:()=>list,panes:()=>all,settings:()=>({zoom}),theme:()=>({}),div:element,icon:element,
  h_flex:element,v_flex:element,run:(cmd,args)=>commands.push([cmd,args]),closeOverlay(){},
  Input:{new:element},InputState:{new:()=>({on(_,fn){this.submit=fn;},focus(){},
    set_value(value){this.text=value;},value(){return this.text;}})}
};
const cx={notify(){},focus_handle:()=>({focus(){}}),timer:{after:(_,fn)=>fn(cx)}};
function load() {
  return new Function(...Object.keys(mock),code+`;return {orderedSpaces,arrangeWorkspace,workspaceTitle,
    startPending,workspaceList,remember,workspaceMenu,initWorkspaceMenu,workspaceLabel,
    workspaceCards,renameWorkspace,removePending}`)(...Object.values(mock));
}
let api=load();
const titles=()=>api.workspaceList().map(s=>api.workspaceTitle(s,all));
const ids=()=>api.workspaceList().map(s=>s.id);
const remember=()=>api.remember(list,all,ready);
function popup(id) {
  const view={};
  clicks.clear();
  text.length=0;
  api.initWorkspaceMenu(view,{id,overlay:"test"},cx);
  api.workspaceMenu(view);
  return view;
}
function click(key) {
  assert(clicks.has(key),key);
  clicks.get(key)({},cx);
}
function rename(id,value) {
  const view=popup(id);
  click("workspace-edit");
  api.workspaceMenu(view);
  view.titleInput.set_value(value);
  view.titleInput.submit();
  click("save-title"); // duplicate submit is a no-op
}

assert.deepEqual(titles(),["文件夹 A","B","B"]);
remember();
rename("a","  课题 A  ");
assert.deepEqual(commands.splice(0),[["space.rename",{id:"a",name:"课题 A"}]]);
a.named=true;
a.name="课题 A";
a.tabs=[{id:"first"}];
all=[{tab:"first",cwd:"/other/repo"}];
remember();
assert.equal(titles()[0],"课题 A");
popup("a");
click("workspace-directory");
assert.deepEqual(commands.splice(0),[["space.rename",{id:"a",name:""}]]);
a.named=false;
a.name="next-repo · work";
remember();
assert.equal(titles()[0],"文件夹 A");
assert.equal(records.get("studio.workspaceRoots").a.folder,"/other/repo");

// An existing Studio installation recorded a managed checkout as its label.
records.set("studio.workspaceRoots",{a:{folder:"/project/.temp",name:".temp",machine:null}});
records.set("studio.agentBranches",{job:{on:null,job:{folder:"/project/.temp",root:"/project/实际项目"}}});
assert.equal(titles()[0],"实际项目");
remember();
records.delete("studio.agentBranches");
assert.equal(titles()[0],"实际项目");

function scene(expanded) {
  let scroll=0;
  const view={workspaceScroll:{offset:()=>({y:scroll})}};
  const timers=[];
  const context={notify(){},timer:{after:(ms,fn)=>timers.push(()=>fn(context))}};
  const event=(x,y)=>({position:{x:10+x*zoom,y:50+(y-scroll)*zoom},
    bounds:{x:10,y:50,width:200*zoom,height:135*zoom},pressed_button:"left"});
  let root;
  function draw() {
    const rows=api.workspaceList().map(s=>({...s,group:element(),height:s.id===expanded?70:35}));
    root=api.workspaceCards(view,rows,{surface:"#ffffff"},{marker:"#285caa"},context);
  }
  draw();
  return {view,draw,timers,scroll:y=>{scroll=y;},
    start(id,y) {
      const source=api.workspaceList().find(s=>s.id===id);
      api.workspaceLabel(view,element(),source).handlers.on_mouse_down(event(65,y));
    },
    move(y,button="left") {
      root.handlers.on_window_mouse_move({...event(65,y),pressed_button:button},context);
      draw();
    },
    end(y,x=65) {
      root.handlers.on_window_mouse_up(event(x,y),context);
      draw();
      assert.equal(view.workspaceDrag,null);
    }};
}
const card=id=>nodes.get("workspace-card-"+id).styles;
function drag(from,to,inside=true) {
  const before=ids(),sceneNow=scene();
  const y=id=>before.indexOf(id)*42+15;
  sceneNow.start(from,y(from));
  sceneNow.move(y(to));
  assert(sceneNow.view.workspaceMoved);
  assert.deepEqual(ids(),before);
  sceneNow.end(y(to),inside?65:225);
}
{
  zoom=1.5;
  const test=scene("a");
  const before=ids();
  test.start("a",16);
  test.move(19);
  assert(!test.view.workspaceMoved);
  test.move(88);
  assert.equal(card("a").top,72);
  assert.equal(card("b").top,0);
  assert.equal(card("lab/a").top,119);
  assert.equal(nodes.get("workspace-track").kids.at(-1),nodes.get("workspace-card-a"));
  assert(card("a").topMotion.duration<card("b").topMotion.duration);
  test.move(88); // a second event on the moving card cannot undo the preview
  assert.equal(card("b").top,0);
  test.scroll(40);
  test.move(130);
  assert.equal(card("lab/a").top,42);
  assert.deepEqual(ids(),before);
  test.move(56); // conversation, not a title
  assert.equal(card("b").top,77);
  test.end(56);
  assert.deepEqual(ids(),before);
  assert.equal(card("a").top,0);
  assert(test.view.workspaceLanding);
  test.start("lab/a",130);
  test.move(89);
  test.timers.shift()();
  assert.equal(test.view.workspaceDrag.id,"lab/a");
  assert.equal(card("b").top,119);
  test.move(89,"none");
  assert.equal(test.view.workspaceDrag,null);
  assert.deepEqual(ids(),before);
  test.start("b",89);
  test.move(130);
  test.end(180); // outside the clipped viewport
  assert.deepEqual(ids(),before);
  zoom=1;
}
drag("a","lab/a",false);
assert.deepEqual(ids(),["a","b","lab/a"]);
drag("a","lab/a");
assert.deepEqual(ids(),["b","lab/a","a"]);
const menuScene=scene();
menuScene.view.workspaceMenuSource="a";
popup("a");
click("workspace-showLess");
menuScene.draw();
assert.equal(menuScene.view.workspaceLanding.id,"a");
assert.equal(card("a").top,42);
assert(card("lab/a").topMotion.duration>0);
menuScene.timers.shift()();
menuScene.draw();
assert.equal(card("a").left,0);
assert.equal(nodes.get("workspace-lift-a").styles.opacity,0);
menuScene.timers.shift()();
assert.equal(menuScene.view.workspaceLanding,null);
assert.deepEqual(ids(),["b","a","lab/a"]);
popup("lab/a");
click("workspace-pin");
popup("a");
click("workspace-pin");
assert.deepEqual(ids(),["a","lab/a","b"]);
drag("lab/a","a");
drag("b","lab/a"); // dragging across groups does not change a pin
api=load();
assert.deepEqual(ids(),["lab/a","a","b"]);
assert.deepEqual(api.workspaceList().map(s=>s.pinned),[true,true,false]);
ready.delete("lab");
list=[a,b];
remember();
popup("a");
click("workspace-pin");
drag("b","a");
list=[a,b,remote];
ready.add("lab");
remember();
assert.deepEqual(ids(),["lab/a","b","a"]);
assert.deepEqual(commands,[]);

// The first launch can use a checkout unrelated to the picked folder name.
// An existing space with that same checkout must not inherit the new pin.
records.set("studio.pendingWorkspaces",[{id:"pending",folder:"/path/选中的目录"}]);
rename("pending","自定义");
popup("pending");
click("workspace-pin");
const pending=api.workspaceList()[0];
assert.equal(pending.name,"自定义");
api.startPending(pending,{machine:"",folder:b.folder});
assert.deepEqual(commands.splice(0),[["space.new",{machine:"",folder:b.folder,name:"自定义"}]]);
remember();
assert.deepEqual(ids(),["lab/a","b","a"]);
list.push({...space("new",b.folder),named:true,name:"自定义"});
remember();
assert.deepEqual(ids(),["new","lab/a","b","a"]);
assert.equal(titles()[0],"自定义");
list.at(-1).named=false;
list.at(-1).name="repo · update";
remember();
assert.equal(titles()[0],"选中的目录");
popup("new");
list.pop();
click("workspace-removeWorkspace");
remember();
assert.deepEqual(commands,[]);
assert(!records.get("studio.workspaceOrder").items.some(item=>item.id==="new"));
assert.deepEqual(records.get("studio.workspaceOrder").starts,[]);

// Unpinned pending workspace stays at top of unpinned section on first launch.
records.set("studio.pendingWorkspaces",[{id:"pending2",folder:"/path/未置顶"}]);
const p2=api.workspaceList().find(s=>s.id==="pending2");
api.startPending(p2,{machine:"",folder:"/path/未置顶"});
list.push(space("new2","/path/未置顶"));
remember();
assert.deepEqual(ids(),["lab/a","new2","b","a"]);

// Fast drag across a slot still commits on release, and stale menu source expires.
const fast=scene();
fast.start("b",42*2+15);
fast.move(42*2+25);
fast.end(42*1+15);
assert.deepEqual(ids(),["lab/a","b","new2","a"]);
const staleMenu=scene();
staleMenu.view.workspaceMenuSource={id:"a",at:Date.now()-6000};
popup("a");click("workspace-showLess");
staleMenu.draw();
assert(!staleMenu.view.workspaceLanding);
assert.equal(staleMenu.view.workspaceMenuSource,null);
const renameView=popup("a");
click("workspace-edit");
api.workspaceMenu(renameView);
assert(clicks.has("cancel-title"));
assert(nodes.get("workspace-rename").handlers.on_key_down);
console.log("Workspace title, rename, pin, drag, menu, reload, offline, first launch and stale actions passed");
