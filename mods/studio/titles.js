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
const titleHelper=k=>!!k.parent || ["codex","mcode","agy"].includes(k.template);
const titleNotice=title=>notify({title,level:"warning"});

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
  if(checking() || typeof sessionStorage==="undefined") return titles;
  const automatic=titlesEnabled();
  const saved=JSON.parse(sessionStorage.getItem(titleCache)||"{}");
  for(const k of core) {
    const entry=saved[titleKey(k)];
    if(k.state==="live" && entry?.title && (entry.manual || automatic && !titleHelper(k)))
      titles.set(k.address,entry.title);
  }
  return titles;
}

function titleRows(view,requested) {
  const enabled=titlesEnabled();
  const rows=new Map(), tabs=new Map(), reports=new Map(agents().map(a=>[a.address,a]));
  for(const space of spaces()) {
    if(!space.machine) for(const tab of space.tabs) if(!tab.named) tabs.set(tab.id,tab);
  }
  const attached=new Map(panes().filter(p=>p.terminal).map(p=>[p.terminal,p]));
  const sleep=shared("studio.agentSleep")||{};
  for(const k of terminals()) {
    const id=k.address, p=attached.get(id), a=reports.get(id);
    if(k.state!=="live" || !/^t[a-z0-9]+$/.test(id) || !k.created_ms) continue;
    if(p ? p.name || !tabs.has(p.tab) : !k.parent) continue;
    const key=titleKey(k), auto=enabled && !titleHelper(k);
    if(!auto && key!==requested && !view.titleStates?.get(key)?.manual) continue;
    const sleeping=sleep[id]?.created===k.created_ms && sleep[id].sleeping;
    const app=a?.app ?? k.report?.app;
    if(!sleeping && !allowedApp(app)) continue;
    const ready=!sleeping && idleStatus(a?.status??k.status) && (!p || idleStatus(p.status));
    const revision=JSON.stringify([app,k.turn,a?.since,k.foreground?.pid,p?.tab,p?.pane,k.parent,k.template]);
    rows.set(key,{id,created:k.created_ms,turn:k.turn??null,ready,revision,auto});
  }
  return rows;
}

function publish(view) {
  const saved={};
  for(const [key,state] of view.titleStates) {
    if(state.title) saved[key]={title:state.title,manual:state.manual};
  }
  if(Object.keys(saved).length) sessionStorage.setItem(titleCache,JSON.stringify(saved));
  else sessionStorage.removeItem(titleCache);
}

export function stopTitles(view) {
  view.titleRequest=null;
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
  if(view.closed || view.titleJob!==job || view.titleRevision!==shared(titleRevision)) return false;
  const row=titleRows(view,job.key).get(job.key);
  if(!job.manual && (!row?.auto || view.titleStates.get(job.key)?.helper)) return false;
  return row?.ready && row.revision===job.revision &&
    view.titleStates.get(job.key)?.observed===job.session;
}

function scheduleTitle(view,cx,key,row,state,manual=false) {
  const job={key,revision:row.revision,session:state.session,manual};
  view.titleJob=job;
  job.task=cx.spawn(async cx=>{
    try {
      let stamp=view.titleRevision;
      // The native switch can be used after initial CLI configuration.
      // Pin that version before dispatching any transcript to the API.
      if(typeof stamp!=="string" || !stamp) {
        const config=await titleCall("check");
        if(!currentJob(view,job)) return;
        if(config.state==="ready" && config.version) {
          if(!manual) return setShared(titleRevision,config.version);
          stamp=config.version;
        } else {
          state.done=row.revision;
          notify({title:"请在左下角「设置 → 自动标题」配置独立 API",level:"warning"});
          if(!manual) await saveOption(view,"auto_titles",()=>false).catch(()=>{});
          return;
        }
      }
      // The completion report can reach Herdr before the JSONL writer flushes.
      // A quick follow-up during this interval supersedes the pending request.
      let result;
      for(const delay of [1000,1500,3000]) {
        await cx.sleep(delay);
        if(!currentJob(view,job)) return;
        result=await titleCall(manual?"manual":"generate",row.id,String(row.created),JSON.stringify(row.turn),job.session,stamp);
        if(!currentJob(view,job)) return;
        if(result.state!=="pending" && result.state!=="empty") break;
      }
      state.done=row.revision;
      if(result.state==="skip") {
        if(manual) titleNotice("会话状态已变化，请重试");
        // The registry changed after the scan. Recheck before reusing this slot.
        view.sleepSignature=null;
        if(state.title) {
          delete state.title;
          publish(view);
          window.refresh();
        }
      } else if(result.state==="ok" && result.title) {
        view.titleWarning=false;
        if(manual) notify({title:"已生成侧栏标题"});
        if(state.title!==result.title || state.manual!==manual) {
          state.title=result.title;
          state.manual=manual;
          publish(view);
          window.refresh();
        }
      } else if(manual) {
        if(result.state==="pending" || result.state==="empty") titleNotice("还没有完整对话，请稍后重试");
        else titleNotice("生成标题失败，请在「设置 → 自动标题」检查并保存 API 配置");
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

// One explicit click authorizes one turn only. Force a fresh registry lookup
// before sending, even for a terminal that already has a cached title.
export function requestTitle(view,cx,command) {
  const match=/^generate-title-(t[a-z0-9]+)-(\d+)$/.exec(command);
  if(!match || view.closed || checking()) return;
  const key=match[1]+"@"+match[2];
  if(view.titleRequest || view.titleJob?.manual || view.titleJob?.key===key)
    return titleNotice("标题正在生成，请稍候");
  const row=titleRows(view,key).get(key);
  if(!row) return titleNotice("仅支持未手动命名的本机 Codex 或 MiniMax Code 对话");
  if(!row.ready) return titleNotice("请在对话唤醒且空闲后生成标题");
  view.titleRequest={key,revision:row.revision,stamp:shared(titleRevision),session:view.titleStates?.get(key)?.session};
  view.titleVerified=view.sleepSignature=null;
  cx.notify();
}

// A single status view owns the queue. Reconcile on Herdr state changes,
// without polling conversation files or keeping a worker alive between turns.
export function watchTitles(view,cx) {
  if(checking() || view.closed) return;
  const enabled=titlesEnabled(), revision=shared(titleRevision);
  if(view.titleRevision!==revision || view.titleAuto && !enabled) {
    const request=view.titleRequest;
    stopTitles(view);
    if(request && request.stamp===revision) view.titleRequest=request;
    view.titleRevision=revision;
  }
  view.titleAuto=enabled;
  const request=view.titleRequest;
  if(!enabled && !request && !view.titleStates) return;
  if(!view.titleStates) {
    view.titleStates=new Map();
    sessionStorage.removeItem(titleCache);
  }
  const job=view.titleJob;
  const rows=titleRows(view,request?.key ?? (job?.manual?job.key:null)), live=job && rows.get(job.key);
  // watchSleep reuses its registry scan to verify the actual conversation
  // on status transitions, even when a terminal is reused in place.
  const scan=rows.size?JSON.stringify([...rows].map(([key,r])=>[key,r.revision,r.ready])):null;
  if(view.titleScan!==scan) {
    view.titleScan=scan;
    view.titleVerified=null;
    view.sleepSignature=null;
  }
  if(job && (!live?.ready || live.revision!==job.revision || (!job.manual && view.titleStates.get(job.key)?.helper) ||
      view.titleStates.get(job.key)?.observed!==job.session)) {
    view.titleJob=null;
    job.task?.cancel();
  }
  let dirty=false;
  for(const [key,state] of view.titleStates) {
    if(rows.has(key) && state.session===state.observed && !(state.helper && state.title && !state.manual)) continue;
    if(state.title) dirty=true;
    if(rows.has(key)) view.titleStates.set(key,{session:state.observed,observed:state.observed,helper:state.helper});
    else view.titleStates.delete(key);
  }
  if(dirty) {publish(view);window.refresh();}
  if(request) {
    const row=rows.get(request.key), state=view.titleStates.get(request.key);
    if(!row?.ready || request.revision!==row.revision || request.stamp!==revision) {
      view.titleRequest=null;
      titleNotice("对话或设置已变化，请重新生成标题");
    } else if(view.titleVerified===view.titleScan && !view.titleJob) {
      view.titleRequest=null;
      if(!state?.session || request.session && request.session!==state.session)
        titleNotice("无法核实当前会话，请确认已由 Studio 启动");
      else scheduleTitle(view,cx,request.key,row,state,true);
    }
  }
  for(const [key,row] of rows) {
    if(!view.titleStates.has(key)) view.titleStates.set(key,{});
    const state=view.titleStates.get(key);
    if(!row.ready) state.done=null;
    else if(row.auto && !state.helper && state.session && view.titleVerified===view.titleScan &&
        !view.titleJob && state.done!==row.revision)
      scheduleTitle(view,cx,key,row,state);
  }
  if(!enabled && !rows.size) stopTitles(view);
}
