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
  const checkout=row.current?repo.cwd:row.checkout;
  const prior=checkout && Object.values(entries()).find(e=>e.on===repo.on && e.job.folder===checkout);
  const request={op:"prepare",row,commit,head:repo.head,gitDir:repo.gitDir};
  if(prior) request.job=prior.job;
  const {job,folder}=await call(repo.on,repo.cwd,request,()=>valid() && (!prior || current(prior)));
  // A user's existing checkout stays outside Studio's collection registry.
  if(!prior && checkout && folder===checkout) return folder;
  if(!job?.folder || !job.id || !job.lease || (checkout && checkout!==job.folder))
    throw Error("未能确认分支目录");
  const next={...entries()};
  const previous=next[job.id];
  // Preserve terminals that changed cwd while the new conversation was starting.
  next[job.id]={job,on:repo.on,hold:Date.now()+60000,owners:previous?.owners||[]};
  setShared(key,next);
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
      const hold=active.length?e.hold:Math.max(e.hold,Date.now()+30000);
      next[e.job.id]={...e,owners:active,hold};
    }
    setShared(key,next);
  });
}

export async function abandonBranch(folder,on) {
  const entry=Object.values(entries()).find(e=>e.on===on && e.job.folder===folder);
  if(!entry || owners(entry).length) return false;
  const result=await call(entry.on,entry.job.root,{op:"abandon",job:entry.job},
    ()=>current(entry) && ready(entry) && !owners(entry).length);
  if(!result.gone || !current(entry)) return false;
  const next={...entries()};
  delete next[entry.job.id];
  setShared(key,next);
  setShared("studio.gitRefresh",Date.now());
  return true;
}

const backoffDelay=fails=>fails<=1?60000:fails===2?120000:fails===3?300000:600000;

// Only inactive, Studio-created directories are candidates. The host also
// verifies ownership, locks, processes, merge ancestry and all local files.
export function startCollection(view,cx) {
  const backoff=new Map();
  view.branchTimer=cx.timer.every(60000,cx=>{
    if(view.closed || view.collecting) return;
    const now=Date.now(), refresh=shared("studio.gitRefresh")||0;
    const all=entries();
    for(const id of backoff.keys()) if(!all[id]) backoff.delete(id);
    const items=Object.values(all).filter(e=>{
      if(!ready(e) || !free(e)) return false;
      const state=backoff.get(e.job.id);
      if(!state || state.lease!==e.job.lease || state.refresh!==refresh) return true;
      return now>=state.until;
    });
    if(!items.length) return;
    view.collecting=true;
    cx.spawn(async()=>{
      try {
        const groups=new Map();
        for(const e of items) {
          const host=e.on||"";
          if(!groups.has(host)) groups.set(host,[]);
          groups.get(host).push(e);
        }
        const queue=[...groups.values()];
        const worker=async()=>{
          while(queue.length && !view.closed) {
            const list=queue.shift();
            for(const e of list) {
              if(view.closed) break;
              try {
                const result=await call(e.on,e.job.root,{op:"collect",job:e.job},
                  ()=>current(e) && ready(e) && free(e));
                if(result.gone) {
                  backoff.delete(e.job.id);
                  if(!current(e)) continue;
                  const next={...entries()};
                  delete next[e.job.id];
                  setShared(key,next);
                  setShared("studio.gitRefresh",Date.now());
                } else {
                  const prev=backoff.get(e.job.id);
                  const same=prev && prev.lease===e.job.lease && prev.head===result.head && prev.base===result.base;
                  const fails=same?prev.fails+1:1;
                  backoff.set(e.job.id,{lease:e.job.lease,head:result.head,base:result.base,
                    fails,refresh:shared("studio.gitRefresh")||0,until:Date.now()+backoffDelay(fails)});
                }
              } catch {
                /* Offline, busy or uncertain: keep the record and retry later. */
                const prev=backoff.get(e.job.id);
                const fails=prev && prev.lease===e.job.lease?prev.fails+1:1;
                backoff.set(e.job.id,{lease:e.job.lease,head:prev?.head,base:prev?.base,
                  fails,refresh:shared("studio.gitRefresh")||0,until:Date.now()+backoffDelay(fails)});
              }
            }
          }
        };
        await Promise.all(Array.from({length:Math.min(4,queue.length)},worker));
      } finally {view.collecting=false;}
    });
  });
}
