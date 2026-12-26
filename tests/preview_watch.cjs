const assert=require("node:assert/strict"),fs=require("node:fs");
function load(file,names,bindings) {
  const source=fs.readFileSync("mods/studio/"+file+".js","utf8")
    .replace(/^import .*$/gm,"").replaceAll("export default ","").replaceAll("export ","");
  return new Function(...Object.keys(bindings),source+";return {"+names+"}")(...Object.values(bindings));
}

const jobs=[],timers=[],reads=[],events=[];
const turn=()=>new Promise(resolve=>setImmediate(resolve));
const cx={
  notify(){},spawn:fn=>jobs.push(fn(cx)),
  sleep:ms=>new Promise(resolve=>timers.push({ms,resolve}))
};
async function advance(ms) {
  const timer=timers.shift();
  assert.equal(timer?.ms,ms);
  timer.resolve();
  await turn();
}
let failWatch=false;
function watchFolder() {
  if(failWatch) {
    failWatch=false;
    return Promise.reject(Error("watch unavailable"));
  }
  let finish;
  const promise=new Promise(resolve=>finish=resolve);
  events.push(finish);
  promise.cancel=()=>finish([]);
  return promise;
}
const bindings={host:()=>({visible:true}),layout:()=>({}),home:()=>"/home",
  live:()=>false,visual:/\.(pptx?|pdf|png)$/i,watchFolder};
let entries=["ffile"];
const mirror=load("mirror","pollMirror,listMirror,checkMirror",{
  ...bindings,request:async()=>({entries:[...entries],total:entries.length})
});
const watch=load("preview_watch","watchPreview",{...bindings,...mirror});
const read=()=>new Promise(resolve=>reads.push(resolve));
const {Studio}=load("main","Studio",{
  ...bindings,...watch,...mirror,View:class {},read,exec:read,prepareEditor(){},
  spaces:()=>[{id:1,active:true}],focused:()=>({tab:1,terminal:"t"}),panes:()=>[{cwd:"/dir"}],
  hasDraft:()=>false,syncMirrorGit(){},shared(){}
});
async function stop(view) {
  view.closed=true;
  view.pending?.cancel();
  for(const t of timers.splice(0)) t.resolve();
  await Promise.all(jobs.splice(0));
  assert.equal(timers.length,0);
  assert.equal(reads.length,0);
}

(async()=>{
  for(const path of ["/dir/slides.pptx","/dir/report.pdf","/dir/plot.png","/dir/book.xlsx"]) {
    const view=new Studio();
    view.s={on:"host",path,page:1};
    view.watch(cx);
    await advance(4000);await advance(180);
    assert.equal(reads.length,0,"binary snapshots must not download every four seconds");
    await stop(view);
  }
  // A slow native request can span several polling intervals.
  for(const browse of [false,true]) {
    const view=new Studio();
    const s=view.s={on:"host",browse,dir:"/dir",path:"/dir/file",page:1};
    view.watch(cx);
    const refresh=()=>browse?view.list(cx):view.load(cx,"refresh");
    refresh();
    for(let n=0;n<3;n++) {await advance(4000);await advance(180);}
    assert.equal(reads.length,1);
    const result=text=>browse?{code:0,stdout:"f"+text+"\0"}:{text};
    reads.shift()(result("first"));
    await turn();
    const current=()=>browse?s.entries[0].slice(1):s.data.text;
    assert.equal(current(),"first");
    await advance(4000);await advance(180);
    assert.equal(reads.length,1);
    refresh();
    assert.equal(reads.length,2,"manual refresh must supersede the poll");
    reads.pop()(result("new"));await turn();
    reads.pop()(result("old"));await turn();
    assert.equal(current(),"new");
    await stop(view);
  }

  // In contrast to timer polls, filesystem events must supersede stale reads.
  const local=new Studio();
  local.s={root:"/dir",path:"/dir/file",page:1};
  local.watch(cx);
  local.load(cx);
  events.shift()(["/dir/.git/index"]);await turn();
  assert.equal(timers.length,0);
  events.shift()(["/dir/file"]);await turn();
  await advance(180);
  assert.equal(reads.length,2);
  reads.pop()({text:"new"});await turn();
  reads.pop()({text:"old"});await turn();
  assert.equal(local.s.data.text,"new");
  await stop(local);

  // Watch setup failed while a read was already under way. There may never
  // be another event to deliver the update missed during that gap.
  for(const browse of [false,true]) {
    const view=new Studio();
    const s=view.s={root:"/dir",browse,dir:"/dir",path:"/dir/file",page:1};
    failWatch=true;
    view.watch(cx);
    if(browse) view.list(cx); else view.load(cx);
    await turn();
    await advance(4000);await advance(180);
    assert.equal(reads.length,1);
    const result=text=>browse?{code:0,stdout:"f"+text+"\0"}:{text};
    reads.shift()(result("stale"));await turn();
    await advance(180);
    assert.equal(reads.length,1);
    reads.shift()(result("fresh"));await turn();
    assert.equal(browse?s.entries[0].slice(1):s.data.text,"fresh");
    assert.equal(timers.length,0);
    await stop(view);
  }

  const remote=new Studio();
  const folder=remote.s={remote:true,browse:true,dir:"/remote"};
  remote.width=160;
  remote.watch(cx);
  await advance(10000);
  assert.equal(folder.listId,undefined);
  remote.width=500;
  remote.key=JSON.stringify([JSON.stringify([1,1,"t",null]),"/dir"]);
  remote.pair={mine:{},remote:folder,active:"remote"};
  remote.sessions.set(remote.key,remote.pair);
  remote.select(cx);await turn();
  remote.select(cx);await turn();
  assert.equal(folder.listId,1,"expand should catch up once before next tick");
  const original=folder.entries;
  assert.deepEqual(original,entries);
  await advance(10000);
  assert.equal(folder.entries,original,"identical reply should retain filter cache");
  entries=["fother"];
  await advance(10000);
  assert.deepEqual(folder.entries,entries);
  assert.equal(folder.pollIdle,0);
  await stop(remote);
  console.log("Slow preview polls, explicit refresh, local changes and mirror listing cache passed");
})().catch(e=>{console.error(e);process.exitCode=1});
