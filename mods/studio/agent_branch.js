import { appHome, exec, machines, panes, readTextFile, setShared, shared, terminals } from "herdr";

const key="studio.agentBranches";
const entries=()=>shared(key)||{};
const inside=(path,folder)=>path===folder || path?.startsWith(folder+"/");
let script;

async function call(on,cwd,request,valid) {
  script??=await readTextFile(appHome()+"/mods/studio/agent_branch.py");
  if(!script) throw Error("缺少分支启动脚本，请重新安装 Studio");
  if(!valid()) throw Error("目标对话或目录已变化，请重新选择");
  const result=await exec(on?"python3":"/usr/bin/python3",["-I","-B","-c",script,JSON.stringify(request)],
    {on,cwd,timeout:120000});
  if(result.code!==0) throw Error("请检查仓库所在机器上的 Git 和 Python 3");
  const data=JSON.parse(result.stdout);
  if(data.error) throw Error(data.error);
  return data;
}

export function branchJob(on,row) {
  return Object.values(entries()).find(e=>e.on===on && e.job.folder===row.checkout && e.job.branch===row.name);
}

// A terminal can change cwd, sleep or move to another pane. Keep its address
// until the terminal closes, including background terminals without a pane.
function owners(entry,all=panes(),core=terminals()) {
  const ids=new Set(entry.owners), path=entry.job.folder;
  const live=new Set();
  for(const p of all) {
    if(p.terminal && (ids.has(p.terminal) || inside(p.cwd,path))) live.add(p.terminal);
  }
  for(const t of core) {
    if(t.state!=="live") continue;
    if(ids.has(t.address) || inside(t.cwd,path) || inside(t.folder,path)) live.add(t.address);
  }
  // A background helper may have no pane and no cwd in its first report.
  let count;
  do {
    count=live.size;
    for(const t of core) {
      if(t.state==="live" && t.parent && (live.has(t.parent) || ids.has(t.parent))) live.add(t.address);
    }
  } while(count!==live.size);
  for(const id of shared("studio.protectedEdits")||[]) if(ids.has(id)) live.add(id);
  return [...live].sort();
}

const ready=entry=>machines().some(m=>m.name===entry.on && m.layout==="ready");
const free=entry=>!entry.owners.length && Date.now()>=entry.hold && !owners(entry).length;
const current=entry=>entries()[entry.job.id]?.job.lease===entry.job.lease;

export async function prepareBranch(selection,valid) {
  const {repo,row,commit}=selection;
  const prior=row.occupied?branchJob(repo.on,row):null;
  if(row.occupied && (!prior || !free(prior))) throw Error("该分支正在使用，请先关闭对应对话");
  const request=prior?{op:"resume",job:prior.job,oid:row.oid}:
    {op:"prepare",row,commit,head:repo.head,gitDir:repo.gitDir};
  const {job}=await call(repo.on,prior?.job.root||repo.cwd,request,
    ()=>valid() && (!prior || (current(prior) && free(prior))));
  if(!job?.folder || !job.id || !job.lease) throw Error("未能确认分支目录");
  const entry={job,on:repo.on,hold:Date.now()+60000,owners:[]};
  setShared(key,{...entries(),[job.id]:entry});
  return job.folder;
}

export function observeBranches(view,cx) {
  const items=Object.values(entries());
  if(!items.length || view.branchPending) return;
  const all=panes(),core=terminals();
  const online=new Set(machines().filter(m=>m.layout==="ready").map(m=>m.name));
  const update=items.filter(e=>online.has(e.on) && JSON.stringify(owners(e,all,core))!==JSON.stringify(e.owners));
  if(!update.length) return;
  view.branchPending=true;
  cx.spawn(async()=>{
    view.branchPending=false;
    if(view.closed) return;
    const next={...entries()};
    for(const e of update) {
      if(!current(e) || !ready(e)) continue;
      const active=owners(e);
      next[e.job.id]={...e,owners:active,hold:active.length?0:Date.now()+30000};
    }
    setShared(key,next);
  });
}

// Only inactive, Studio-created directories are candidates. The host also
// verifies ownership, locks, processes, merge ancestry and all local files.
export function startCollection(view,cx) {
  view.branchTimer=cx.timer.every(60000,cx=>{
    if(view.closed || view.collecting) return;
    const items=Object.values(entries()).filter(e=>ready(e) && free(e));
    if(!items.length) return;
    view.collecting=true;
    cx.spawn(async()=>{
      try {
        for(const e of items) {
          if(view.closed) break;
          try {
            const result=await call(e.on,e.job.root,{op:"collect",job:e.job},
              ()=>current(e) && ready(e) && free(e));
            if(!result.gone || !current(e)) continue;
            const next={...entries()};
            delete next[e.job.id];
            setShared(key,next);
            setShared("studio.gitRefresh",Date.now());
          } catch { /* Offline, busy or uncertain: keep the record and retry later. */ }
        }
      } finally {view.collecting=false;}
    });
  });
}
