const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {spawnSync}=require("node:child_process");
const src=file=>fs.readFileSync("mods/studio/"+file+".js","utf8")
  .replace(/^import .*$/gm,"").replaceAll("export ","");
const {parsePatch}=new Function(src("diff")+";return {parsePatch}")();
fs.mkdirSync(".cache",{recursive:true});
const root=fs.mkdtempSync(path.resolve(".cache/review-"));
const calls=[],tasks=[],view={s:{changes:true}},s=view.s;
const scope={key:"tab",pane:"one",cwd:root};
let tick,working=false,locates=0,previewIsHidden=false;
const cx={spawn:fn=>tasks.push(fn(cx)),notify(){},sleep:async()=>{},timer:{every(ms,fn){tick=()=>fn(cx);return {};}}};
async function flush(){while(tasks.length)await Promise.all(tasks.splice(0));}
const run=(cmd,args)=>{
  const r=spawnSync(cmd,args,{cwd:root,encoding:"utf8",env:{...process.env,GIT_CONFIG_GLOBAL:"/dev/null"}});
  assert.equal(r.status,0,r.stderr);
  return {code:0,stdout:r.stdout};
};
const git=(...args)=>run("git",["-c","user.name=Studio","-c","user.email=studio@example.org",...args]);
const bindings={
  parsePatch,gitScope:()=>scope,shared:()=>null,appHome:()=>process.cwd(),
  readTextFile:f=>fs.readFileSync(f,"utf8"),agents:()=>working?[{pane:"one",status:"working"}]:[],
  host:()=>({visible:true}),layout:()=>({children:[{id:"workspace",children:[{id:"preview",hidden:previewIsHidden}]}]}),
  exec:async(cmd,args,opts)=>{
    assert(opts.timeout>36000);
    assert.equal(opts.cwd,root);calls.push(JSON.parse(args.at(-1)));
    return run(cmd==="/usr/bin/python3"?"python3":cmd,args);
  },
  locate:async()=>{locates++;return {repo:{cwd:root,on:null,gitDir:root+"/.git",head:"refs/heads/main"}};}
};
const api=new Function(...Object.keys(bindings),src("review")+
  ";return {watchReview,expandCommit,moreHistory,openDiff,back}")(...Object.values(bindings));
(async()=>{
  git("init","-b","main");
  const write=t=>fs.writeFileSync(path.join(root,"文档.md"),t);
  write("base\n");
  api.watchReview(view,cx);await flush();
  assert.equal(s.info.review.new.length,1);
  assert.equal(s.info.review.commits.length,0);
  git("add",".");git("commit","-m","初始提交");
  for(let i=0;i<30;i++)git("commit","--allow-empty","-m","change "+i);
  write("index\n");git("add",".");write("work\n");
  tick();await flush();
  const data=s.info.review;
  assert.equal(data.work.length,1);assert.equal(data.index.length,1);
  assert.equal(data.commits.length,30);assert(data.more);
  api.moreHistory(view,cx);await flush();
  assert.equal(data.commits.length,31);assert(!data.more);
  const sha=data.commits[30].sha;
  const locatesBefore=locates;
  api.expandCommit(view,cx,sha);await flush();assert.equal(s.files[0].kind,"A");
  api.openDiff(view,cx,s.files[0],sha);await flush();
  assert.equal(s.data.patch.rows.at(-1).text,"base");
  assert.equal(locates,locatesBefore,"commit and patch queries should reuse active repo without extra locate()");
  const n=calls.length;tick();await flush();assert.equal(calls.length,n);
  api.back(s);assert.equal(s.expanded,sha);
  previewIsHidden=true;const callsBeforeHidden=calls.length;tick();await flush();
  assert.equal(calls.length,callsBeforeHidden,"hidden preview panel must skip reviewTimer refresh");
  previewIsHidden=false;
  for(const key of ["work","index"]) {
    api.openDiff(view,cx,data[key][0]);await flush();
    assert.equal(s.data.patch.rows.at(-1).text,key);
    api.back(s);
  }
  api.openDiff(view,cx,data.work[0]);api.back(s);await flush();
  assert(!s.detail && !s.data);
  working=true;api.watchReview(view,cx);working=false;api.watchReview(view,cx);await flush();
  assert.equal(s.info.review.commits.length,31);
  const jumps=[];
  s.scroll={scroll_to_item:i=>jumps.push(i)};
  s.limits={work:104,index:67,new:104,commit:160};
  api.watchReview(view,cx);await flush();
  assert.equal(s.limits.new,104);
  s.resume=true;
  api.watchReview(view,cx);await flush();
  assert.deepEqual(s.limits,{});
  assert.deepEqual(jumps,[0]);
  // Leave before the delayed commit read starts, then return to the same repository.
  const latest=s.info.review.commits[0].sha;
  api.expandCommit(view,cx,latest);
  view.s={browse:true};
  await flush();
  view.s=s;
  s.resume=true;
  api.watchReview(view,cx);await flush();
  api.watchReview(view,cx);await flush();
  assert.equal(s.busy,null,"leaving during commit lookup must not wedge the review panel");
  assert.equal(s.expanded,latest);
  assert.deepEqual(s.files,[]);
  const beforeResumeTick=calls.length;
  tick();await flush();
  assert.equal(calls.length,beforeResumeTick+1);
  // A branch signal must not wait for a slow page from the previous branch.
  const old=s.info.review;
  const beforeSwitch=locates;
  const sleepers=[];
  const slow={...cx,spawn:fn=>tasks.push(fn(slow)),sleep:()=>new Promise(resolve=>sleepers.push(resolve))};
  api.moreHistory(view,slow);
  assert.equal(s.busy,"more");
  assert.equal(sleepers.length,1);
  scope.hint="new-branch";
  api.watchReview(view,cx);
  assert.equal(s.busy,"overview");
  await tasks.at(-1);
  assert.equal(locates,beforeSwitch+1);
  assert.notEqual(s.info.review,old);
  assert.equal(s.busy,null);
  for(const finish of sleepers) finish();
  await flush();
  assert.equal(s.busy,null);
  scope.key="other";api.watchReview(view,cx);assert.equal(s.expanded,null);await flush();
  assert.equal(s.error,null);
  console.log("Combined review, partial staging, history pagination, root commit and stale detail passed");
})().finally(()=>fs.rmSync(root,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1;});

// Duplicate rows must not change the server offset.
{
  const load=new Function(src("review")+";return mock=>{fetchReview=mock;return moreHistory}")();
  const rows=[{sha:"a"}],data={commits:rows};
  const offsets=[];
  const next=load((_,cx,kind,q,done)=>{
    offsets.push(q.offset);
    done({review:{commits:[{sha:"a"},{sha:"b"}],more:true}});
  });
  next({s:{info:{review:data}}});next({s:{info:{review:data}}});
  assert.deepEqual(offsets,[1,3]);assert.deepEqual(rows.map(r=>r.sha),["a","b"]);
}

// Repaints share one file count, including partially staged files, until refresh.
{
  const count=new Function(src("changes")+";return changeCount")();
  let reads=0;
  const item={get path(){reads++;return "both";}};
  const snapshot={index:[item],work:[item],new:[{path:"new"}]};
  for(let i=0;i<100;i++) assert.equal(count(snapshot),2);
  assert.equal(reads,2);
  assert.equal(count({...snapshot,new:[]}),1);
  assert.equal(reads,4);
}
