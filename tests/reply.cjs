const assert=require("node:assert/strict");
const fs=require("node:fs");

function load(name,exports,imports={}) {
  const src=fs.readFileSync("mods/studio/"+name+".js","utf8")
    .replace(/^import .*$/gm,"").replaceAll("export ","");
  return new Function(...Object.keys(imports),src+";return {"+exports+"}")(...Object.values(imports));
}

const loads=[],calls=[],tasks=[];
const cx={spawn:fn=>tasks.push(fn(cx)),sleep:async()=>{},notify(){}};
const flush=async()=>{while(tasks.length) await Promise.all(tasks.splice(0));};
const {releaseState}=load("sessions","releaseState");
const {createPair}=load("sources","createPair");
const docs=load("documents","openDocuments,showReplyFiles,closeDocument",{
  ScrollHandle:{new:()=>({release(){this.released=true}})},releaseState,html:p=>p.endsWith(".html")
});

const a={address:"t1",app:"codex",pane:"p1",since:1,status:"working"};
const term={address:"t1",created_ms:5,cwd:"/repo",state:"live",turn:2};
const pane={terminal:"t1",pane:"p1"};
const preview={id:"preview"};
const pair=createPair("/repo",null,"t1");
const view={pair,s:pair.mine,width:430,watch(){},list(){},load(){loads.push(this.s.path)},
  filter:{value:()=>""}};
const result=paths=>({code:0,stdout:JSON.stringify(paths)});
let response=result(["/repo/view.html","/repo/plot.png"]);
const {watchReply}=load("reply","watchReply",{
  ...docs,agents:()=>[a],terminals:()=>[term],focused:()=>pane,host:()=>({visible:true}),
  layout:()=>({children:[{id:"workspace",children:[preview]}]}),appHome:()=>"/app",
  exec:async(bin,args)=>{calls.push([bin,...args]);return typeof response==="function"?response():response}
});
const watch=()=>watchReply(view,cx);
(async()=>{
  watch();
  assert.equal(tasks.length,0);
  a.status="done";
  preview.hidden=true;
  watch();
  preview.hidden=false;
  pane.shown="t9";
  watch();
  assert.equal(tasks.length,0);
  pane.shown=null;
  watch();watch();
  await flush();
  assert.deepEqual(calls,[["/usr/bin/python3","-I","-B","/app/mods/studio/reply_files.py","t1","5","/repo"]]);
  assert.deepEqual(loads,["/repo/view.html"]);
  assert.equal(view.s.interactive,false);
  assert.equal(view.s.replyRoot,"/repo");
  assert.equal(pair.mine.tabs.length,2);
  docs.closeDocument(view,pair.mine,pair.mine.tabs[1],cx);
  a.status="idle";
  watch();
  assert.equal(tasks.length,0);
  assert.equal(pair.mine.tabs.length,1);

  // A late response cannot follow a switch, even A -> B -> A.
  let complete;
  response=new Promise(resolve=>complete=resolve);
  term.turn++;
  watch();
  await Promise.resolve();
  view.pair=createPair("/else",null,"t2");
  watch();
  view.pair=pair;
  complete(result(["/repo/wrong.pdf"]));
  await flush();
  assert.equal(pair.mine.tabs.length,1);
  a.app="mcode";
  response=result(["/repo/next.pdf","/repo/view.html"]);
  watch();
  await flush();
  assert.equal(pair.mine.tabs.length,2);
  assert.equal(view.s.path,"/repo/next.pdf");
  const doc=view.s;
  doc.draft={dirty:true};
  a.app="antigravity";
  term.turn++;
  response=result(["/repo/new.csv"]);
  watch();
  await flush();
  assert.equal(pair.mine.tabs.length,3);
  assert.equal(view.s,doc);
  assert.equal(view.s.draft.dirty,true);

  docs.openDocuments(view,["/repo/kept.txt","/repo/manual.txt"],cx);
  const manual=view.s;
  docs.showReplyFiles(view,["/repo/kept.txt"],cx);
  for(let i=0;i<30;i++) docs.showReplyFiles(view,["/repo/"+i+".md"],cx);
  assert.equal(view.s,manual);
  assert(pair.mine.tabs.includes(doc));
  assert(pair.mine.tabs.some(d=>d.path==="/repo/kept.txt"));
  assert.equal(pair.mine.tabs[pair.mine.tabs.indexOf(manual)+1].path,"/repo/29.md");
  assert.equal(pair.mine.tabs.filter(d=>d.suggested).length,12);
  assert.deepEqual(loads,["/repo/view.html","/repo/next.pdf","/repo/manual.txt"]);
  pair.active="changes";
  view.s=pair.changes;
  docs.showReplyFiles(view,["/repo/readme.md"],cx);
  assert.equal(view.s,pair.changes);
  assert(pair.mine.tabs.some(d=>d.path==="/repo/readme.md"));

  term.turn++;
  watch();
  view.closed=true;
  await flush();
  assert.equal(calls.length,4);
  view.closed=false;
  const mirror=view.pair=createPair("/repo",null,"t1");
  const bind=binding=>{
    mirror.mine.mirror={id:"m1",binding};
    view.s=mirror.remote={root:"/srv",localRoot:"/repo",mirror:mirror.mine.mirror,
      remote:true,browse:true,recent:[]};
    mirror.active="remote";
  };
  bind("old");
  response=new Promise(resolve=>complete=resolve);
  watch();
  await Promise.resolve();
  bind("new");
  complete(result(["/srv/wrong.pdf"]));
  await flush();
  assert(!mirror.remote.tabs);
  response=result(["/srv/new.pdf"]);
  watch();
  await flush();
  assert.deepEqual(JSON.parse(calls.at(-1).at(-1)),{id:"m1",binding:"new"});
  assert.equal(view.s.path,"/srv/new.pdf");
  assert.equal(view.s.mirror.binding,"new");
  assert.equal(view.s.replyRoot,null);
  assert.equal(view.s.localRoot,"/repo");
  assert(!mirror.mine.tabs);
  const lastMirrorLoad=loads.length;
  term.turn++;
  watch();
  await flush();
  assert.equal(loads.length,lastMirrorLoad+1);
  assert.equal(mirror.remote.tabs.length,1);
  pane.terminal=a.address=term.address="host/t1";
  const native=view.pair=createPair("/repo","host","host/t1");
  view.s=native.remote;
  response=result(["/repo/page.html","/repo/data.xlsx"]);
  watch();
  await flush();
  assert.deepEqual(JSON.parse(calls.at(-1).at(-1)),{on:"host"});
  assert.equal(view.s.path,"/repo/page.html");
  assert.equal(view.s.interactive,false);
  assert.equal(view.s.on,"host");
  assert.equal(view.s.replyRoot,"/repo");
  assert.equal(native.remote.tabs.length,2);
  assert(!native.mine.tabs);
  const prior=loads.length;
  term.turn++;
  watch();
  await flush();
  assert.equal(loads.length,prior+1);
  assert.equal(native.remote.tabs.length,2);
  const beforeRetry=calls.length;
  term.turn++;
  response=()=>{
    if(calls.length===beforeRetry+1) throw Error("offline");
    if(calls.length===beforeRetry+2) return {code:1};
    return result(["/repo/back.pdf"]);
  };
  watch();await flush();watch();
  assert.equal(calls.length,beforeRetry+3);
  assert.equal(view.s.path,"/repo/back.pdf");
  term.turn++;
  const completed=native.replyKey;
  response={code:1};
  watch();await flush();watch();await flush();
  assert.equal(calls.length,beforeRetry+6);
  assert.equal(native.replyKey,completed);
  preview.hidden=true;watch();preview.hidden=false;
  response=result([]);
  watch();await flush();watch();await flush();
  assert.equal(calls.length,beforeRetry+7);
  assert.notEqual(native.replyKey,completed);
  term.turn++;
  response=()=>{term.turn++;return {code:1}};
  watch();await flush();
  assert.equal(calls.length,beforeRetry+8);
  a.pane="other";
  term.parent="host/t2";
  term.reported=true;
  term.status="done";
  term.report={app:"codex"};
  response=result(["/repo/child.pdf"]);
  watch();await flush();
  assert.equal(view.s.path,"/repo/child.pdf");
  console.log("Reply files: completion, isolation, static HTML, tab limits and manual selection passed");
})().catch(e=>{console.error(e);process.exitCode=1});
