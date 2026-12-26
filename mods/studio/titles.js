import { agents, appHome, checking, exec, layoutOptions, notify, panes, setShared, shared, spaces, terminals } from "herdr";
import { saveOption } from "./focus.js";

// Only the approved config file version is shared. sessionStorage is in-memory
// across the status and sidebar views, including while the sidebar is hidden.
export const titleRevision="studio.titleRevision";
export const titlesEnabled=()=>layoutOptions().auto_titles===true;
const titleCache="studio.liveTitles";
const titleKey=k=>k.address+"@"+k.created_ms;
const allowedApp=app=>app==="codex" || app==="mcode";
const idleStatus=status=>status==="done" || status==="idle";

export async function titleCall(...args) {
  const script=appHome()+"/mods/studio/runtime/titles.py";
  try {
    const r=await exec("/usr/bin/python3",["-I","-B",script,...args],{timeout:20000});
    if(r.code===0) return JSON.parse(r.stdout);
  } catch { /* Do not surface subprocess output or request details. */ }
  return {state:"error"};
}

export function visibleTitles(core) {
  const titles=new Map();
  if(checking() || !titlesEnabled()) return titles;
  const saved=JSON.parse(sessionStorage.getItem(titleCache)||"{}");
  for(const k of core) {
    const title=saved[titleKey(k)];
    if(k.state==="live" && !k.parent && typeof title==="string") titles.set(k.address,title);
  }
  return titles;
}

function titleRows() {
  const rows=new Map(), tabs=new Map(), reports=new Map(agents().map(a=>[a.address,a]));
  for(const space of spaces()) {
    if(!space.machine) for(const tab of space.tabs) if(!tab.named) tabs.set(tab.id,tab);
  }
  const attached=new Map(panes().filter(p=>p.terminal && !p.name && tabs.has(p.tab))
    .map(p=>[p.terminal,p]));
  const sleep=shared("studio.agentSleep")||{};
  for(const k of terminals()) {
    const id=k.address, p=attached.get(id), a=reports.get(id);
    if(!p || k.state!=="live" || !/^t[a-z0-9]+$/.test(id) || k.parent || !k.created_ms) continue;
    const sleeping=sleep[id]?.created===k.created_ms && sleep[id].sleeping;
    if(!sleeping && !allowedApp(a?.app)) continue;
    const ready=!sleeping && idleStatus(a.status) && idleStatus(p.status);
    const revision=JSON.stringify([a?.app,k.turn,a?.since,k.foreground?.pid,p.tab,p.pane]);
    rows.set(titleKey(k),{id,created:k.created_ms,turn:k.turn??null,ready,revision});
  }
  return rows;
}

function publish(view) {
  const saved={};
  for(const [key,state] of view.titleStates) if(state.title) saved[key]=state.title;
  if(Object.keys(saved).length) sessionStorage.setItem(titleCache,JSON.stringify(saved));
  else sessionStorage.removeItem(titleCache);
}

export function stopTitles(view) {
  if(!view.titleStates) return;
  view.titleJob?.task?.cancel();
  view.titleJob=null;
  view.titleStates.clear();
  view.titleStates=null;
  view.titleScan=view.titleVerified=null;
  view.sleepSignature=null;
  view.titleWarning=false;
  sessionStorage.removeItem(titleCache);
}

function currentJob(view,job) {
  if(view.closed || view.titleJob!==job || !titlesEnabled() || view.titleRevision!==shared(titleRevision)) return false;
  const row=titleRows().get(job.key);
  return row?.ready && row.revision===job.revision &&
    view.titleStates.get(job.key)?.observed===job.session;
}

function scheduleTitle(view,cx,key,row,state) {
  const job={key,revision:row.revision,session:state.session};
  view.titleJob=job;
  job.task=cx.spawn(async cx=>{
    try {
      const stamp=view.titleRevision;
      // The native switch can be used after initial CLI configuration.
      // Pin that version before dispatching any transcript to the API.
      if(typeof stamp!=="string" || !stamp) {
        const config=await titleCall("check");
        if(!currentJob(view,job)) return;
        if(config.state==="ready" && config.version) {
          setShared(titleRevision,config.version);
        } else {
          state.done=row.revision;
          notify({title:"请在左下角「设置 → 自动标题」配置独立 API",level:"warning"});
          await saveOption(view,"auto_titles",()=>false).catch(()=>{});
        }
        return;
      }
      // The completion report can reach Herdr before the JSONL writer flushes.
      // A quick follow-up during this interval supersedes the pending request.
      let result;
      for(const delay of [1000,1500,3000]) {
        await cx.sleep(delay);
        if(!currentJob(view,job)) return;
        result=await titleCall("generate",row.id,String(row.created),JSON.stringify(row.turn),job.session,stamp);
        if(!currentJob(view,job)) return;
        if(result.state!=="pending" && result.state!=="empty") break;
      }
      state.done=row.revision;
      if(result.state==="skip") {
        // The registry changed after the scan. Recheck before reusing this slot.
        view.sleepSignature=null;
        if(state.title) {
          delete state.title;
          publish(view);
          window.refresh();
        }
      } else if(result.state==="ok" && result.title) {
        view.titleWarning=false;
        if(state.title!==result.title) {
          state.title=result.title;
          publish(view);
          window.refresh();
        }
      } else if((result.state==="config" || result.state==="conflict") && !view.titleWarning) {
        view.titleWarning=true;
        notify({title:"请在左下角「设置 → 自动标题」重新确认独立 API",level:"warning"});
      } else if(result.state==="error" && !view.titleWarning) {
        view.titleWarning=true;
        notify({title:"标题生成失败，请检查独立 API 配置。下一轮再试。",level:"warning"});
      }
    } finally {
      if(view.titleJob===job) {
        view.titleJob=null;
        if(!view.closed) cx.notify();
      }
    }
  });
}

// A single status view owns the queue. Reconcile on Herdr state changes,
// without polling conversation files or keeping a worker alive between turns.
export function watchTitles(view,cx) {
  if(checking() || view.closed) return;
  if(!titlesEnabled()) return stopTitles(view);
  const revision=shared(titleRevision);
  if(view.titleRevision!==revision) {stopTitles(view);view.titleRevision=revision;}
  if(!view.titleStates) {
    view.titleStates=new Map();
    sessionStorage.removeItem(titleCache);
  }
  const rows=titleRows(), job=view.titleJob, live=job && rows.get(job.key);
  // watchSleep reuses its registry scan to verify the actual conversation
  // on status transitions, even when a terminal is reused in place.
  const scan=rows.size?JSON.stringify([...rows].map(([key,r])=>[key,r.revision,r.ready])):null;
  if(view.titleScan!==scan) {
    view.titleScan=scan;
    view.titleVerified=null;
    view.sleepSignature=null;
  }
  if(job && (!live?.ready || live.revision!==job.revision ||
      view.titleStates.get(job.key)?.observed!==job.session)) {
    view.titleJob=null;
    job.task?.cancel();
  }
  let dirty=false;
  for(const [key,state] of view.titleStates) {
    if(rows.has(key) && state.session===state.observed) continue;
    if(state.title) dirty=true;
    if(rows.has(key)) view.titleStates.set(key,{session:state.observed,observed:state.observed});
    else view.titleStates.delete(key);
  }
  if(dirty) {publish(view);window.refresh();}
  for(const [key,row] of rows) {
    if(!view.titleStates.has(key)) view.titleStates.set(key,{});
    const state=view.titleStates.get(key);
    if(!row.ready) state.done=null;
    else if(state.session && view.titleVerified===view.titleScan && !view.titleJob && state.done!==row.revision)
      scheduleTitle(view,cx,key,row,state);
  }
}
