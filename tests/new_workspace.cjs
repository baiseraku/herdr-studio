const fs=require("node:fs"),assert=require("node:assert/strict");
const source=["frame","workspaces","inbox","dormancy","todo_drop","workspace_menu","workspace_motion","titles","conversations","side","launch"]
  .map(file=>fs.readFileSync("mods/studio/"+file+".js","utf8")).join("\n")
  .replace(/^import .*$/gm,"").replaceAll("export ","");
const clicks=new Map(),state=new Map(),calls=[],menus=[],warnings=[];
const folder="/tmp/本地 文件夹";
let picked=null,task;
const cx={spawn:f=>task=f(cx),focus_handle:()=>({focus(){}}),notify(){},stop_propagation(){}};
function widget(){
  let id;
  const node=new Proxy({}, {get:(_,method)=>(...args)=>{
    if(method==="id") id=args[0];
    if(method==="on_click") clicks.set(id,args[0]);
    if(method==="when" && args[0]) args[1](node);
    return node;
  }});
  return node;
}
const api={
  layoutOptions:()=>({}),checking:()=>false,
  spaces:()=>[{id:"remote",machine:"lab",active:true,tabs:[],name:"远程"}],
  panes:()=>[],terminals:()=>[],focused:()=>null,agents:()=>[],settings:()=>({}),theme:()=>({}),
  shared:key=>state.get(key),setShared:(key,v)=>state.set(key,structuredClone(v)),
  openOverlay:spec=>menus.push(spec.props),closeOverlay:()=>{},notify:w=>warnings.push(w),
  pickFolder:async()=>picked,run:(cmd,args)=>calls.push([cmd,args]),
  knownAgents:async({on})=>{
    assert.equal(on,null);
    return [{key:"agent",name:"Agent",installed:true,run:["test-agent","--profile","x"]}];
  },
  div:widget,h_flex:widget,v_flex:widget,icon:widget,
  action:(id,icon,name,tip,f)=>{clicks.set(id,()=>f(cx));return widget();}
};
const {sidebar,initLaunch,launchMenu,pendingSpaces,addWorkspace}=new Function(...Object.keys(api),
  source+";return {sidebar,initLaunch,launchMenu,pendingSpaces,addWorkspace}")(...Object.values(api));
async function menu(){
  clicks.clear();
  const view={};
  initLaunch(view,{...menus.at(-1),overlay:"popup"},cx);
  await task;
  launchMenu(view);
  assert.equal(view.folder,folder);
}
async function add(){
  sidebar({});
  clicks.get("folder")();
  await task;
}
(async()=>{
  await add();
  assert.deepEqual(menus,[]);
  picked=folder;
  await add();
  const [empty]=pendingSpaces();
  assert.equal(empty.name,"本地 文件夹");
  assert.deepEqual(empty.tabs,[]);
  await menu(); // Escape, then choose the same folder again
  await add();
  assert.deepEqual(pendingSpaces(),[empty]);
  sidebar({});
  clicks.get(empty.id)({},cx);
  await menu();
  const stale=clicks.get("launch-agent");
  assert.deepEqual(calls,[]);
  clicks.get("launch-agent")();
  clicks.get("launch-agent")();
  assert.deepEqual(calls,[["space.new",{machine:"",folder,argv:["test-agent","--profile","x"]}]]);
  assert.deepEqual(pendingSpaces(),[]);
  await add();
  sidebar({});
  clicks.get("new"+pendingSpaces()[0].id)();
  await menu();
  const oldMenu=clicks.get("launch-terminal");
  await menu();
  clicks.get("remove-pending")();
  assert.deepEqual(pendingSpaces(),[]);
  await add();
  oldMenu();
  stale();
  assert.equal(warnings.length,1);
  assert.equal(calls.length,1);
  await menu();
  clicks.get("launch-terminal")();
  assert.deepEqual(calls.slice(1),[["space.new",{machine:"",folder}]]);
  assert.deepEqual(pendingSpaces(),[]);
  console.log("Empty workspace, dismiss, reopen, first Agent, explicit shell and stale menu passed");
})();
