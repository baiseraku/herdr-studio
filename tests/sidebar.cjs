const assert=require("node:assert/strict");
const fs=require("node:fs");
const source=["frame","workspaces","inbox","dormancy","todo_drop","workspace_menu","workspace_motion","conversations","side"].map(name=>fs.readFileSync("mods/studio/"+name+".js","utf8")).join("\n")
  .replace(/^import .*$/gm,"").replaceAll("export ","");

// Exercise the real row callbacks without focusing or typing into a user's terminal.
const clicks=new Map(),commands=[];
function element() {
  let key;
  const node=new Proxy({}, {get:(_,method)=>(...args)=>{
    if(method==="id") key=args[0];
    if(method==="on_click") clicks.set(key,args[0]);
    return node;
  }});
  return node;
}
const bindings={
  div:element,h_flex:element,v_flex:element,icon:element,
  stateLabel:s=>s,run:(command,args)=>commands.push([command,args])
};
const {conversationTree,activityList,sidebarColors,frameTheme}=new Function(...Object.keys(bindings),
  source+";return {conversationTree,activityList,sidebarColors,frameTheme}")(...Object.values(bindings));

const spaces=[
  {id:"local",name:"本机",active:true,tabs:[{id:"a",active:true,named:true,name:"重命名",panes:1}]},
  {id:"lab",name:"远程",active:false,tabs:[{id:"remote/b",panes:2,status:"done"}]}
];
const panes=[
  {tab:"a",terminal:"t1",pane:"p1",focused:true,status:"working"},
  {tab:"remote/b",terminal:"remote/t1",pane:"remote/p1",status:"done"},
  {tab:"remote/b",terminal:"remote/t2",pane:"remote/p2",title:"⠂ 检查",status:"working"},
  {tab:"a",terminal:"shell",status:null}
];
const helper=(address,parent,status,state="live")=>({address,parent,status,state});
const core=[
  helper("remote/t2","remote/t1","working"),
  helper("t2","t1","idle"),helper("t3","t2","blocked"),
  helper("t4","t1","working","finished"),helper("t5","t6","working"),
  helper("t6","t5","working"),helper("orphan","missing","working")
];
const {tabs,running:items}=conversationTree(spaces,panes,core);
assert.deepEqual(items.map(x=>[x.terminal,x.title,x.space]),[
  ["t3","t3","本机"],["t1","重命名","本机"],["remote/t2","检查","远程"]
]);
assert.deepEqual(tabs.get("a").helpers.map(h=>[h.terminal,h.depth,h.status]),[
  ["t2",1,"idle"],["t3",2,"blocked"]
]);
assert.equal(tabs.get("a").helpers[0].parentTitle,"重命名");
assert.equal(tabs.get("remote/b").helpers[0].pane,"remote/p2");
assert(items[1].active);
assert(!items[2].active);
function rgb(hex,base=[0,0,0]) {
  const channels=hex.slice(1).match(/../g).map(s=>parseInt(s,16)/255);
  const alpha=channels[3]??1;
  return base.map((v,i)=>channels[i]*alpha+v*(1-alpha));
}
function luminance(channels) {
  const [r,g,b]=channels.map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
  return r*0.2126+g*0.7152+b*0.0722;
}
for(const dark of [false,true]) {
  const colors=sidebarColors(dark);
  activityList({},items,colors);
  assert.notEqual(colors.selected,colors.hover);
  const {colors:theme}=JSON.parse(fs.readFileSync("themes/studio-"+(dark?"dark":"light")+".json"));
  const {background}=JSON.parse(fs.readFileSync("layouts/studio.json","utf8"));
  const backdrop=theme[background];
  const glass=rgb(backdrop,dark?[1,1,1]:[0,0,0]);
  if(dark) {
    // Keep the desk lighter than the cards so the focused card's black shadow
    // is visible even when the translucent window sits over a black desktop.
    const card=luminance(rgb(theme.surface));
    assert((luminance(rgb(backdrop))+0.05)/(card+0.05)>1.4);
  } else assert.equal(backdrop,theme.chrome);
  for(const [bg,ink] of [[colors.selected,colors.ink],[colors.hover,colors.ink],
    [colors.current,theme.foreground],["#00000000",colors.marker]]) {
    const [low,high]=[rgb(bg,glass),rgb(ink)].map(luminance).sort((a,b)=>a-b);
    assert((high+0.05)/(low+0.05)>4.5);
  }
}
// Check each Nordic canvas against the desktop that gives the least contrast.
for(const dark of [false,true]) {
  const name=dark?"nordic-winter":"nordic-winter-light";
  const pref={dark,theme_light:"studio-light",theme_dark:"studio-dark"};
  pref[dark?"theme_dark":"theme_light"]=name;
  const {colors:t,ansi}=JSON.parse(fs.readFileSync("themes/"+name+".json"));
  t.ansi1=ansi[1];
  const frame=frameTheme(t,pref),side=sidebarColors(dark,frame);
  assert.equal(frameTheme(t,{...pref,dark:!dark}),t);
  assert.equal(frame.foreground,dark?"#eff4f6":"#0d171c");
  assert.equal(side.selected,dark?"#335b5e":"#adcbd5");
  assert.notEqual(side.selected,side.hover);
  const glass=rgb(t.canvas,dark?[1,1,1]:[0,0,0]);
  if(!dark) {
    assert(luminance(glass)>0.70);
    assert(luminance(glass)<luminance(rgb(t.surface)));
  }
  function legible(bg,fg) {
    const [low,high]=[luminance(bg),luminance(rgb(fg))].sort((a,b)=>a-b);
    assert((high+0.05)/(low+0.05)>=4.5,name+" "+fg);
  }
  for(const ink of [frame.foreground,frame.muted,frame.accent,frame.done,frame.blocked,frame.ansi1])
    legible(glass,ink);
  for(const ink of [frame.muted,frame.working,frame.blocked])
    legible(rgb(side.current,glass),ink);
  legible(rgb(side.selected),side.ink);
  legible(rgb(side.hover),side.marker);
  for(const ink of [t.foreground,t.muted,t.accent,t.working,t.blocked,t.done,...ansi.slice(1)])
    legible(rgb(t.surface),ink);
  legible(rgb(t.selected),t.accent);
  legible(rgb(t.solid),t.solid_foreground);
}
clicks.get("running-remote/t2")();
clicks.get("running-t3")();
assert.deepEqual(commands,[
  ["pane.focus",{pane:"remote/p2"}],["terminal.peek",{terminal:"t3"}]
]);
panes[0].status="idle";
panes[2].status="done";
core[2].status="idle";
const quiet=conversationTree(spaces,panes,core);
assert.deepEqual(quiet.running,[]);
assert.equal(quiet.tabs.get("a").helpers.length,2);
const extra=helper("remote/t4","remote/t1","done");
const split=conversationTree(spaces,panes,[...core,extra,extra]);
assert.deepEqual(split.tabs.get("remote/b").helpers.map(h=>h.terminal),["remote/t2","remote/t4"]);
extra.state="finished";
assert.equal(conversationTree(spaces,panes,[extra]).tabs.get("remote/b").helpers.length,0);
console.log("Sidebar working panes, helpers, status changes and navigation passed");

// Render both collapsed and open groups, including each button's pressed style.
const labels=new Map(),elements=new Map(),stylesOf=new WeakMap();
function widget() {
  const styles={};
  const node=new Proxy({}, {get:(_,method)=>(...args)=>{
    if(method==="id") elements.set(args[0],styles);
    if(method==="child" && typeof args[0]==="string") labels.set(args[0],styles);
    if(method==="when" && args[0]) args[1](node);
    if(method==="active") args[0](node);
    if(method==="on_mouse_down" && args[0]==="right") styles.right=args[1];
    styles[method]=method.startsWith("on_")?args.at(-1):args[0];
    return node;
  }});
  stylesOf.set(node,styles);
  return node;
}
const groups=spaces.map((s,i)=>({...s,id:"group"+i,tabs:["idle","done","working","blocked"].map(
  status=>({id:i+"-"+status,status}))}));
const buttons=new Map(),menus=[];
const ui={...bindings,shared:()=>null,focused:()=>null,agents:()=>[],openOverlay:spec=>menus.push(spec),theme:()=>({}),settings:()=>({dark:false}),spaces:()=>groups,
  icon:name=>{assert(!["workspace","remoteWorkspace"].includes(name));return widget();},
  panes:()=>[],terminals:()=>[],div:widget,v_flex:widget,h_flex:widget,
  action:(key,_icon,_name,_tip,fn)=>{buttons.set(key,fn);return widget().id(key)}};
const sidebar=new Function(...Object.keys(ui),source+";return sidebar")(...Object.values(ui));
for(const active of [0,1]){
  groups.forEach((s,i)=>s.active=i===active);
  sidebar({});
  assert(!elements.has("agent") && !labels.has("新对话"));
  for(const s of groups){
    assert.equal(labels.get(s.name).font_family,"Helvetica Neue");
    assert.equal(labels.get(s.name).font_weight,s.active?700:400);
    assert.equal(elements.get(s.id).px,6);
    assert.equal(elements.get("fold"+s.id).size,elements.get("new"+s.id).size);
    assert.equal(elements.get("fold"+s.id).bg,sidebarColors(false).selected);
    assert.equal(elements.get("new"+s.id).size,27);
    if(s.active) for(const tab of s.tabs) {
      const row=elements.get(tab.id),slot=stylesOf.get(row.child);
      const header=elements.get(s.id);
      assert.equal(row.pr,header.px);
      assert.equal(row.pl,header.px+elements.get("fold"+s.id).size+header.gap);
      assert.equal(row.gap,header.gap);
      assert.equal(slot.w,elements.get("new"+s.id).size);
      assert.ok("justify_center" in slot && "flex_none" in slot);
    }
    assert.equal(elements.get("new"+s.id).bg,sidebarColors(false).selected);
  }
}
groups[0].machine="lab";
sidebar({});
buttons.get("newgroup0")();
assert.equal(menus[0].mod,"studio");
assert.equal(menus[0].frame,"none");
assert.deepEqual(menus[0].props,{part:"launch",space:"group0",machine:"lab"});
assert.equal(commands.length,2);
console.log("Workspace label weights, button inset and new tab targeting passed");

// Exercise both a background child and a child that has its own pane.
ui.spaces=()=>spaces;
ui.panes=()=>panes;
ui.terminals=()=>core;
const renderTree=new Function(...Object.keys(ui),source+";return sidebar")(...Object.values(ui));
const view={folded:new Map([["lab",false]])};
elements.clear();
renderTree(view);
const order=[...elements.keys()];
const beforeSettings=menus.length;
buttons.get("settings")();
assert.equal(menus.length,beforeSettings,"Settings must open Herdr directly");
assert.equal(commands.at(-1)[0],"app.settings");
elements.get("a").on_mouse_down({click_count:2});
assert.deepEqual(commands.at(-1),["tab.rename",{id:"a"}]);
assert.deepEqual(order.slice(order.indexOf("a"),order.indexOf("a")+3),["a","helper-t2","helper-t3"]);
assert(elements.get("helper-t3").pl>elements.get("helper-t2").pl);
assert(!elements.has("helper-t4") && !elements.has("helper-orphan"));
elements.get("helper-t2").on_click();
elements.get("helper-remote/t2").on_click();
assert.deepEqual(commands.slice(-2),[
  ["terminal.peek",{terminal:"t2"}],["pane.focus",{pane:"remote/p2"}]
]);
elements.clear();
view.folded.set("local",true);
renderTree(view);
assert(!elements.has("helper-t2"));
console.log("Nested helpers, pane ownership, lifecycle, fold and navigation passed");

const cx={notify(){},stop_propagation(){}};
view.folded.set("local",false);
core[1].created_ms=111;
renderTree(view);
elements.get("a").right({},cx);
assert.deepEqual(menus.at(-1).props,{tab:"tab",target:{id:"a",space:"local"}});
const count=commands.length;
renderTree(view);
elements.get("helper-t2").on_hover(true,cx);
renderTree(view);
buttons.get("close-t2")();
renderTree(view);
buttons.get("cancel-helper")();
assert.equal(commands.length,count);
function askClose(){
  elements.get("helper-t2").on_mouse_down({},cx);
  renderTree(view);
  return buttons.get("end-helper");
}
const replaced=askClose();
core[1].created_ms=123;
replaced();
assert.equal(commands.length,count);
renderTree(view);
const end=askClose();
end();
end();
assert.deepEqual(commands.slice(count),[["terminal.kill",{terminal:"t2"}]]);
console.log("Helper close confirmation, cancellation, identity and single dispatch passed");

// Both sidebar launchers target the space that owns the home.
elements.clear();
ui.spaces=()=>[{id:"empty",active:true,machine:"lab",tabs:[{id:"hidden"}]}];
ui.panes=()=>[{tab:"hidden",terminal:null,mod:"studio-home"}];
ui.shared=()=>({empty:{name:"项目"}});
new Function(...Object.keys(ui),source+";sidebar({})")(...Object.values(ui));
assert(!elements.has("hidden"));
assert(labels.has("0") && labels.has("项目"));
elements.get("empty-empty").on_click();
buttons.get("newempty")();
assert(!elements.has("agent"));
for(const menu of menus.slice(-2))
  assert.deepEqual(menu.props,{part:"launch",space:"empty",machine:"lab"});
console.log("Empty workspace count, home filtering and launch targets passed");
