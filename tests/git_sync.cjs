const fs=require("node:fs"),assert=require("node:assert/strict");
const source=fs.readFileSync("mods/studio/branch_status.js","utf8")
  .replace(/^import .*$/gm,"").replaceAll("export ","");
const state=new Map(),pending=[],view={},mirror={binding:"only-this-binding"};
let visible=true,working=true,reads=0,tick,branch="main",commit="1",tab="A",deferred;
const bindings={
  spaces:()=>[{id:"workspace",active:true}],focused:()=>({tab,pane:"p"}),
  panes:()=>[{pane:"p",cwd:"/mirror"}],shared:key=>state.get(key),setShared:(k,v)=>state.set(k,v),
  agents:()=>[{pane:"p",status:working?"working":"idle"}],host:()=>({visible}),
  checking:()=>false,Date:{now:()=>reads},
  locate:async()=>{
    reads++;
    if(deferred) return deferred;
    return {mirror,repo:{cwd:"/work",head:"refs/heads/"+branch,commit}};
  }
};
const api=new Function(...Object.keys(bindings),source+";return {watchGit,startGit,syncMirrorGit,refreshGit}")(
  ...Object.values(bindings));
const cx={spawn:fn=>pending.push(fn(cx)),sleep:async()=>{},notify(){},
  timer:{every(ms,fn){assert.equal(ms,15000);tick=()=>fn(cx);}}};
async function flush(){await Promise.all(pending.splice(0));}
const changes=[];
const preview={s:{remote:true,mirror,path:"/work/report.md"},
  list:()=>changes.push("list"),load:(_,mode)=>changes.push(mode)};
const sync=()=>api.syncMirrorGit(preview,cx);
(async()=>{
  api.startGit(view,cx);
  api.watchGit(view,cx);await flush();
  assert.equal(reads,1);
  branch="topic";working=false;
  api.watchGit(view,cx);await flush();
  assert.equal(view.gitInfo.repo.head,"refs/heads/topic");
  sync();sync();
  assert.deepEqual(changes,["refresh"]);
  api.watchGit(view,cx);await flush();
  assert.equal(reads,2);
  preview.s.browse=true;
  commit="2";tick();await flush();sync();
  assert.deepEqual(changes,["refresh","list"]);
  tick();await flush();sync();
  assert.equal(changes.length,2);
  visible=false;tick();await flush();
  assert.equal(reads,4);
  branch="hidden-change";api.watchGit(view,cx);await flush();
  assert.equal(reads,4,"hidden window must skip locate on watchGit");
  visible=true;branch="next";api.watchGit(view,cx);await flush();
  assert.equal(reads,5);
  preview.s.mirror={binding:"different"};sync();
  assert.equal(changes.length,2);
  let resolve;
  deferred=new Promise(done=>resolve=done);
  tick();await Promise.resolve();tick();
  assert.equal(reads,6);
  deferred=null;
  tab="B";api.watchGit(view,cx);
  tab="A";branch="current";api.watchGit(view,cx);
  resolve({mirror,repo:{cwd:"/work",head:"stale"}});
  await flush();
  assert.equal(view.gitInfo.repo.head,"refs/heads/current");
  api.refreshGit();branch="manual";api.watchGit(view,cx);await flush();
  assert.equal(view.gitInfo.repo.head,"refs/heads/manual");
  view.closed=true;tick();assert.equal(pending.length,0);
  console.log("Same-pane Git refresh, preview invalidation, visibility and stale reply checks passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
