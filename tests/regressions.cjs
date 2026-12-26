const assert=require("node:assert/strict"),fs=require("node:fs");
const src=name=>fs.readFileSync("mods/studio/"+name+".js","utf8")
  .replace(/^import .*$/gm,"").replaceAll("export default ","").replaceAll("export ","");
const api=(file,names,bindings={})=>new Function(...Object.keys(bindings),src(file)+";return {"+names+"}")(...Object.values(bindings));
const {live,syncWeb}=api("web","live,syncWeb");
const {editable}=api("edit","editable");
const html={path:"x.html",interactive:true,data:{text:"old"}};
assert(live(html));assert(!editable(html));assert(!live({...html,draft:{}}));
syncWeb({s:html,width:180,webSize:{}},{spawn(){assert.fail("narrow preview spawned WebKit")}});
let released=0;
const {prune,hasDraft}=api("sessions","prune,hasDraft");
const draft={mine:{draft:{}}};
const pending={mine:{serial:5,listId:4,editor:{release(){released++}}}};
const sessions=new Map([[1,draft],[2,pending]]);
for(let n=3;n<=25;n++)sessions.set(n,{mine:{}});
prune({sessions,pair:sessions.get(25)});
assert(sessions.has(1));assert.equal(released,1);assert.equal(pending.mine.serial,6);
assert.equal(pending.mine.listId,5);assert(pending.retired);
let cwd="/a";
const {Studio}=api("main","Studio",{
  View:class {},focused:()=>({terminal:"t1",tab:"tab"}),spaces:()=>[{id:"s",active:true}],
  panes:()=>[{cwd}],createPair:api("sources","createPair").createPair,discover(){},
  prune,hasDraft,shared(){},recenter(){},ScrollHandle:{new(){return {}}}
});
const v=new Studio();
v.filter={value:()=>""};v.watch=v.list=()=>{};
v.select({});const original=v.s;
original.draft={};cwd="/b";v.select({});assert.equal(v.s,original);
original.draft=null;v.select({});assert.equal(v.s.root,"/b");
console.log("HTML, retirement and draft retention passed");
for (const zoom of [1,1.5,2]) {
  const {slot}=api('web','slot',{
    moving:false,host:()=>({visible:true}),settings:()=>({zoom}),
    layout:()=>JSON.parse(fs.readFileSync("layouts/studio.json","utf8")),
    // The measured brand width now includes the 10px window inset.
    shared:k=>k==="layout"?"studio":(237+10)*zoom,
    window:{viewport_size:()=>({width:1469,height:827}),bounds:()=>({x:12,y:33})}
  });
  const bounds=slot({s:html,extraTop:32},"fixture",{width:600,height:300,top:90});
  assert.deepEqual([bounds.x,bounds.y,bounds.width,bounds.height],[263*zoom,137*zoom,600,300]);
  assert.deepEqual([bounds.viewportWidth,bounds.viewportHeight,bounds.hostX,bounds.hostY],[1469,827,12,33]);
}
const {previewText}=api("preview","previewText");
const reload=api("main","Studio",{
  View:class {},live:()=>false,previewText,prepareEditor:()=>{},
  read:async()=>({text:"same",cut:clipped})
});
let clipped=true,shown="";
const loading=new reload.Studio();
loading.s={path:"notes.txt",data:{text:"same"},editor:{set_value:v=>shown=v},page:1};
(async()=>{
  let task;
  const cx={spawn:f=>task=f(cx),notify(){}};
  loading.load(cx);await task;
  assert.equal(shown,"same\n… 已截断");
  clipped=false;loading.load(cx);await task;
  assert.equal(shown,"same");
  console.log("Window coordinates at 100–200% zoom and reload truncation passed");
})().catch(e=>{console.error(e);process.exitCode=1});

(async()=>{
  const {spawnSync}=require('node:child_process');
  const {stopTitles}=api('titles','stopTitles');
  const {Studio}=api('main','Studio',{
    stopTitles,View:class {},exec:(cmd,args)=>{const r=spawnSync(cmd,args,{encoding:'utf8'});return {code:r.status,stdout:r.stdout};}
  });
  fs.mkdirSync('.cache',{recursive:true});
  const dir=fs.mkdtempSync('.cache/list-');
  try {
    fs.mkdirSync(dir+'/folder');
    fs.symlinkSync('folder',dir+'/alias','dir');
    fs.writeFileSync(dir+'/readme','test');
    let pending;
    const view=new Studio();
    view.s={dir};
    view.list({spawn:f=>pending=f({notify(){}})});
    await pending;
    assert.deepEqual(view.s.entries,['dfolder','freadme']);
    let cancelled=0,releasedHandles=0,clearedGesture="untouched";
    view.gitTimer={cancel:()=>cancelled++};
    view.close();
    assert.equal(cancelled,1);
    const {Studio:CloseStudio}=api('main','Studio',{
      stopTitles,View:class {},
      shared:k=>k==="studio.todoGesture"?{token:"tok-1"}:null,
      setShared:(k,v)=>{if(k==="studio.todoGesture") clearedGesture=v;},
      live:()=>true
    });
    const cv=new CloseStudio();
    cv.gitTimer={cancel:()=>cancelled++};
    cv.todoHoverTimer={cancel:()=>cancelled++};
    cv.editFocus={release:()=>releasedHandles++};
    cv.handle={release:()=>releasedHandles++};
    cv.flow={handle:{release:()=>releasedHandles++}};
    cv.todoDrag={token:"tok-1"};
    let liveNotifies=0;
    cv.s={path:"index.html",interactive:true};
    cv.load({notify:()=>liveNotifies++},"select");
    assert.equal(liveNotifies,0);
    cv.load({notify:()=>liveNotifies++},"render");
    assert.equal(liveNotifies,1);
    cv.close();
    assert.equal(cancelled,3);
    assert.equal(releasedHandles,3);
    assert.equal(clearedGesture,null);
    assert.equal(cv.todoDrag,null);
    console.log("Symlink directories excluded and status timers cancelled");
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
