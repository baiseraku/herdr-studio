const fs=require("node:fs"),assert=require("node:assert/strict");
const source=fs.readFileSync("mods/studio/workspaces.js","utf8")
  .replace(/^import .*$/gm,"").replaceAll("export ","");
const tab={id:"chat",index:1,active:true},home={id:"home",index:2,settled:true};
const space={id:"s",name:"项目",folder:"/init",tabs:[tab],active:true,machine:null};
const real={tab:"chat",terminal:"t",cwd:"/project"};
const mod={tab:"home",terminal:null,mod:"studio-home"};
let checking=true,list=[space],all=[real],layout="ready",roots,task,view={};
const calls=[];
const api={
  machines:()=>[{name:null,layout}],spaces:()=>list,panes:()=>all,
  checking:()=>checking,shared:()=>roots,setShared:(_,items)=>{roots=items},
  run:(cmd,args)=>calls.push([cmd,args])
};
const {visibleSpaces,watchSpaces,workspaceFolder}=new Function(...Object.keys(api),
  source+";return {visibleSpaces,watchSpaces,workspaceFolder}")(...Object.values(api));
const cx={spawn:f=>task=f(cx),async sleep(){},notify(){}};
async function frame(){
  watchSpaces(view,cx);
  await task;
  return calls.splice(0);
}
(async()=>{
  assert.deepEqual(await frame(),[]);
  assert.equal(roots,undefined);
  checking=false;
  assert.deepEqual(await frame(),[["tab.new",{space:"s",mod:"studio-home",name:"工作区首页",focus:false}]]);
  assert.equal(visibleSpaces(list,all)[0].name,"init");
  space.name="repo · feature";
  real.cwd="/second";
  assert.deepEqual(await frame(),[]); // first command is still in flight
  space.tabs=[tab,home];
  all.push(mod);
  assert.deepEqual(await frame(),[]);
  assert.deepEqual(visibleSpaces(list,all)[0].tabs,[tab]);

  space.name="原始文件夹";
  space.tabs=[{...home,active:true,index:1}];
  all=[mod];
  assert.deepEqual(await frame(),[["tab.unsettle",{id:"home"}]]);
  assert.equal(workspaceFolder(space,all),"/second");
  assert.equal(visibleSpaces(list,all)[0].name,"init");
  assert.deepEqual(visibleSpaces(list,all)[0].tabs,[]);
  view={}; // mod reload, existing home
  space.tabs[0].settled=false;
  space.named=true;
  space.name="新名称";
  assert.deepEqual(await frame(),[]);
  assert.equal(roots.s.name,"新名称");

  space.tabs=[{...home,index:1,settled:false},{...tab,index:2}];
  all=[mod,real];
  assert.deepEqual(await frame(),[["tab.move",{id:"home",index:2}],["tab.settle",{id:"home"}]]);
  assert.equal(visibleSpaces(list,all)[0].tabs[0].index,1);
  assert.equal(visibleSpaces(list,all)[0].name,"新名称");
  space.named=false;
  space.name="repo · branch";
  await frame();
  assert.equal(roots.s.name,"init");
  assert.equal(visibleSpaces(list,all)[0].name,"init");
  space.tabs=[home];
  all=[mod,{...real,tab:"home"}];
  assert.deepEqual(await frame(),[]);
  assert.equal(visibleSpaces(list,all)[0].tabs.length,1);

  layout="unavailable";
  list=[];
  all=[];
  assert.deepEqual(await frame(),[]);
  assert.equal(roots.s.folder,"/second");
  layout="ready"; // explicitly closed, never reconstruct it
  assert.deepEqual(await frame(),[]);
  assert.deepEqual(roots,{});
  list=[{...space,tabs:[tab]}];
  watchSpaces(view,cx);
  list=[]; // native Close between render and the deferred callback
  await task;
  assert.deepEqual(calls,[]);
  // Duplicate home tabs are closed rather than ping-pong moved forever.
  const home2={id:"home2",index:1,settled:true};
  list=[{...space,tabs:[home2,tab,{...home,index:3}]}];
  all=[{...mod,tab:"home2"},real,mod];
  assert.deepEqual(await frame(),[["tab.close",{id:"home2"}]]);
  // Stale adding entry expires so a failed tab.new can be retried.
  view.adding.set("s",Date.now()-6000);
  list=[{...space,tabs:[tab]}];
  all=[real];
  assert.deepEqual(await frame(),[["tab.new",{space:"s",mod:"studio-home",name:"工作区首页",focus:false}]]);
  console.log("Workspace retention, split, rename, offline, reload and explicit Close passed");
})();
