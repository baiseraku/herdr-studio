const assert=require("node:assert/strict");
const fs=require("node:fs");
function load(file,names,imports={}) {
  const source=fs.readFileSync("mods/studio/"+file+".js","utf8")
    .replace(/^import .*$/gm,"").replaceAll("export default ","").replaceAll("export ","");
  return new Function(...Object.keys(imports),source+";return {"+names+"}")(...Object.values(imports));
}

const jobs=[],notices=[],buttons=new Map(),clicks=new Map();
const cx={notify(){},stop_propagation(){},spawn(fn){jobs.push(fn(cx))},async sleep(){}};
async function flush(){while(jobs.length) await Promise.all(jobs.splice(0));}
function element() {
  let id;
  const el=new Proxy({},{get:(_,key)=>(...args)=>{
    if(key==="when" && args[0]) args[1](el);
    if(key==="id") id=args[0];
    if(key==="on_click") clicks.set(id,args[0]);
    return el;
  }});
  return el;
}
function resource() {
  return {release(){assert(!this.released);this.released=true}};
}
const ui={h_flex:element,v_flex:element,div:element,icon:element,theme:()=>({}),fileIcon:element,
  action:(id,g,l,t,fn)=>buttons.set(id,fn),notify:n=>notices.push(n),
  ScrollHandle:{new:resource},html:p=>p.endsWith(".html")};
const sessions=load("sessions","states,retire,releaseState,prune,hasDraft,draftBar",ui);
const docs=load("documents","openDocuments,activate,closeDocument,documentStrip",{...sessions,...ui});
const {createPair}=load("sources","createPair");
const {Studio}=load("main","Studio",{...sessions,...docs,...ui,View:class {}});
const view=new Studio();
const pair=view.pair=createPair("/project",null,"t");
const source=view.s=pair.mine;
view.sessions.set("a",pair);
view.filter={value:()=>"",set_value(){}};
view.watch=()=>view.watched=view.s;
view.list=()=>view.listed=view.s;
const loads=[];
view.load=()=>loads.push(view.s.path);

(async()=>{
  view.open(["/a/x.pdf","/b/x.pdf","/b//x.pdf/"],cx);
  const [a,b]=source.tabs;
  assert.equal(source.tabs.length,2);
  assert.equal(view.s,b);
  assert.deepEqual(loads,["/b/x.pdf"]);
  Object.assign(b,{zoom:2.5,panX:83,page:4});
  view.open("/a/x.pdf",cx);
  assert.equal(view.s,a);
  assert.equal(a.page,1);
  assert.equal(a.zoom,1);
  docs.activate(view,source,null,cx);
  assert.equal(view.listed,source);
  assert.equal(view.watched,source);
  view.open("/b/x.pdf",cx);
  assert.equal(view.s,b);
  assert.equal(view.s.zoom,2.5);
  assert.equal(view.s.page,4);
  assert.equal(view.s.panX,83);
  assert.equal(source.tabs.length,2);

  view.open("/notes.md",cx);
  const d=view.s;
  d.draft={code:{...resource(),value:()=>"draft"},baseline:"original",dirty:true};
  view.open("/next.txt",cx);
  const next=view.s;
  assert(sessions.hasDraft(pair));
  assert.equal(sessions.draftBar(view),null);
  d.draft.saving=true;
  docs.closeDocument(view,source,d,cx);
  assert.match(notices.pop().title,/保存/);
  assert.equal(view.s,next);
  d.draft.saving=false;
  docs.closeDocument(view,source,d,cx);
  assert.equal(view.s,d);
  assert.equal(d.draft.confirm,"close");
  docs.activate(view,source,next,cx);
  assert.equal(d.draft.confirm,null);
  assert(!d.retired);

  const remote=pair.remote={root:"/r",localRoot:"/project",remote:true,recent:[],browse:true,
    mirror:{binding:"initial"}};
  view.showTab("remote",cx);
  view.open("/notes.md",cx);
  assert.notEqual(view.s,d);
  assert.equal(view.s.mirror.binding,"initial");
  assert(sessions.draftBar(view,()=>{}));
  buttons.get("recover-draft")(cx);
  assert.equal(view.recovery,d);
  view.recovery=null;
  const remoteDoc=view.s;
  remoteDoc.draft={code:resource()};
  const {discover}=load("mirror","discover",{...sessions,request:async()=>({id:"new",binding:"new"})});
  discover(view,pair,cx);await flush();
  assert.equal(pair.remote,remote);
  remoteDoc.draft=null;
  discover(view,pair,cx);await flush();
  assert(remoteDoc.retired && remoteDoc.scroll.released);
  assert.equal(view.s,next);
  assert.equal(pair.remote.mirror.binding,"new");

  view.open("/notes.md",cx);
  const code=d.draft.code;
  docs.closeDocument(view,source,d,cx);
  view.discardTab(cx);
  assert(code.released && d.retired && d.scroll.released);
  assert.equal(view.s,next);
  assert(!sessions.hasDraft(pair));
  assert.equal(source.tabs.length,3);

  view.width=215;
  docs.documentStrip(view);
  assert.equal(source.tabStart,2);
  buttons.get("tabs--1")(cx);
  docs.documentStrip(view);
  assert.equal(source.tabStart,1);
  clicks.get("document-/b/x.pdf")({},cx);
  assert.equal(view.s,b);
  docs.documentStrip(view);
  clicks.get("close-document-/b/x.pdf")({},cx);
  assert.equal(view.s,next);
  assert.equal(source.tabs.length,2);
  docs.closeDocument(view,source,a,cx);
  assert.equal(view.s,next);
  docs.closeDocument(view,source,next,cx);
  assert.equal(view.s,source);
  assert.equal(source.current,null);
  assert.equal(docs.documentStrip(view),null);
  docs.activate(view,source,b,cx);
  assert.equal(view.s,source);

  // An outstanding read cannot populate a closed tab or its replacement.
  let resolveRead;
  const {Studio:Loading}=load("main","Studio",{...sessions,...docs,...ui,View:class {},
    live:()=>false,prepareEditor(){},read:()=>new Promise(resolve=>resolveRead=resolve)});
  view.load=Loading.prototype.load;
  view.open("/late.txt",cx);
  const old=view.s,finish=resolveRead;
  docs.closeDocument(view,source,old,cx);
  view.open("/late.txt",cx);
  finish({text:"old"});
  resolveRead({text:"new"});
  await flush();
  assert.equal(view.s.data.text,"new");
  assert.equal(old.data,undefined);
  assert(old.scroll.released);

  const pinned=view.s;
  pinned.draft={code:resource()};
  const other=createPair("/other",null,"t2");
  for(let i=0;i<25;i++) view.sessions.set("b"+i,createPair("/other",null,i));
  view.pair=other;
  sessions.prune(view);
  assert.equal(view.sessions.size,24);
  assert(!pinned.retired);
  sessions.retire(pair);
  assert(pinned.retired && pinned.scroll.released);

  // LRU eviction releases editor and data for >8 inactive non-draft tabs.
  const lruPair=createPair("/lru",null,"t3");
  view.pair=lruPair;view.s=lruPair.mine;
  view.load=()=>{view.s.data={text:view.s.path};view.s.editor=resource();};
  for(let i=0;i<11;i++) view.open("/lru/f"+i+".txt",cx);
  assert.equal(lruPair.mine.tabs.length,11);
  assert.equal(lruPair.mine.tabs[0].data,null);
  assert.equal(lruPair.mine.tabs[0].editor,null);
  assert.equal(lruPair.mine.tabs[1].data,null);
  assert(lruPair.mine.tabs[10].data && lruPair.mine.tabs[10].editor);
  sessions.retire(lruPair);
  // Delayed completions used to bypass eviction until the next tab switch.
  const slow=view.pair=createPair("/slow",null,"t4");
  view.s=slow.mine;
  const replies=[];
  const reader=load("main","Studio",{...sessions,...docs,...ui,View:class {},
    live:()=>false,prepareEditor(s){s.editor=resource();},
    read:path=>new Promise(resolve=>replies.push(()=>resolve({text:path})))});
  view.load=reader.Studio.prototype.load;
  for(let i=0;i<30;i++) view.open("/slow/"+i+".txt",cx);
  for(const reply of replies.reverse()) reply();
  await flush();
  assert.equal(slow.mine.tabs.filter(d=>d.data).length,9);
  assert.equal(slow.mine.tabs.filter(d=>d.editor).length,9);
  assert.equal(view.s.data.text,"/slow/29.txt");
  assert(slow.mine.tabs.slice(-9).every(d=>d.data?.text===d.path));
  sessions.retire(slow);
  console.log("Document tabs, multi-open, paging, drafts, mirror rebind, delayed reads and cleanup passed");
})().catch(error=>{console.error(error);process.exitCode=1});
