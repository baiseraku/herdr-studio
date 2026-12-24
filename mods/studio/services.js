import { appHome, checking, exec, home, readTextFile, setShared, shared, terminals, writeTextFile, window as host } from "herdr";

const relayKey="aliyun-relay.enabled";
const services={
  remote:{name:"aliyun-relay-service",label:"herdr-relay=aliyun",path:"aliyun-relay/relay_service.py",
    children:["aliyun-relay-tunnel","aliyun-relay-sshd"]},
  task:{name:"herdr-task-awake",label:"herdr-task-awake=1",path:"task-awake/task_awake.py",children:[]}
};

export function localJob(name,records=terminals()) {
  return records.find(job=>job.name===name && job.state==="live" && !job.reason && !job.address.includes("/"));
}

export function serviceState() {
  const relay=localJob(services.remote.name);
  const enabled=shared(relayKey)!==false;
  const state=relay?.labels?.["herdr-relay-state"]||(relay?"connecting":enabled?"missing":"off");
  const task=localJob(services.task.name);
  return {state,enabled,tunnel:relay?.labels?.["herdr-relay-awake"]==="1",
    task:task?.labels?.["herdr-awake"]||(task?"starting":"missing")};
}

async function core(args) {
  const result=await exec(home()+"/.local/bin/herdr-core",args,{timeout:10000});
  if(result.code!==0 && !(args[0]==="kill" && result.code===3)) throw Error("服务操作失败，请重试");
  return result.stdout;
}

const prefs=()=>appHome()+"/task-awake.json";
async function taskPreference(change) {
  const raw=await readTextFile(prefs());
  const config=JSON.parse(raw??"{}");
  if(change!==undefined) {
    await writeTextFile(prefs(),JSON.stringify({...config,enabled:change})+"\n",raw);
    return change;
  }
  return config.enabled!==false;
}

// Only act on explicit clicks. Keep the existing service names, flags and
// preference files so that the legacy palette and the Studio controls agree.
export async function applyService(kind,enabled) {
  const spec=services[kind];
  const file=appHome()+"/mods/"+spec.path;
  if(enabled && await readTextFile(file)==null) throw Error("未安装对应的 Herdr 服务");
  const jobs=JSON.parse(await core(["ls","--json","--label",spec.label])).terminals;
  const running=localJob(spec.name,jobs);
  if(!enabled) {
    for(const name of [spec.name,...spec.children]) {
      const matches=jobs.filter(job=>job.name===name && job.state==="live" && !job.reason && !job.address.includes("/"));
      for(const job of matches) await core(["kill",job.address]);
    }
  } else if(!running) {
    await core(["run","--json","--bg","--no-parent","--no-notify",...(kind==="remote"?["--keep"]:[]),
      "--rm","--name",spec.name,"--label",spec.label,"--","/usr/bin/python3",file]);
  }
  if(kind==="task") await taskPreference(enabled);
  else setShared(relayKey,enabled);
}

async function lid(action) {
  const result=await exec(appHome()+"/mods/studio/lid",[action],{timeout:5000});
  if(result.code!==0) throw Error("无法读取合盖模式");
  return JSON.parse(result.stdout);
}

export function lidActive(data) {
  return !!(data?.running && data.message==="active" && data.machine?.disabled===true);
}

export function checkLid(view,cx) {
  if(view.checkingLid || view.busyControl || view.closed) return;
  view.checkingLid=true;
  cx.spawn(async cx=>{
    try {
      const data=await lid("status");
      if(!view.busyControl) view.lid=data;
    } catch { view.lid=null; }
    finally { view.checkingLid=false;if(!view.closed) cx.notify(); }
  });
}

export function initControls(view,options,cx) {
  view.panel=options.panel;
  view.overlay=options.overlay;
  if(checking()) return;
  if(view.panel==="awake") {
    checkLid(view,cx);
    view.lidControlTimer=cx.timer.every(1500,cx=>checkLid(view,cx));
  }
  cx.spawn(async cx=>{
    try {
      if(view.panel==="awake") view.taskEnabled=await taskPreference();
      else {
        // The endpoint is a display string in the existing local relay panel.
        // Never ship the user's host or account in the Studio module.
        const original=await readTextFile(appHome()+"/mods/aliyun-relay/main.js");
        view.endpoint=original?.match(/["']([\w.-]+@[\w.-]+:\d+)["']/)?.[1];
      }
    } catch { view.warning="无法读取服务配置"; }
    if(!view.closed) cx.notify();
  });
}

export function changeControl(view,kind,enabled,cx) {
  if(view.busyControl || checking()) return;
  view.busyControl=kind;
  view.warning=null;
  cx.notify();
  cx.spawn(async cx=>{
    try {
      if(kind==="lid" || kind==="lid-restore") view.lid=await lid(kind==="lid-restore"?"restore":enabled?"start":"stop");
      else {
        await applyService(kind,enabled);
        if(kind==="task") view.taskEnabled=enabled;
      }
    } catch(e) {
      view.warning=e.message||"操作失败，请重试";
      if(kind==="task") view.taskEnabled=await taskPreference().catch(()=>undefined);
    } finally {
      view.busyControl=null;
      if(!view.closed) cx.notify();
    }
  });
}

// The status bar checks a tiny local marker. Only ask IOKit when the
// monitor changed state, including after waking from a closed-lid session.
export function watchLid(view,cx) {
  const marker=home()+"/Library/Caches/Herdr/StudioLid/state";
  let reading=false;
  const poll=cx=>{
    if(reading || view.closed || (typeof host==="function" && host()?.visible===false)) return;
    reading=true;
    cx.spawn(async cx=>{
      try {
        const value=await readTextFile(marker);
        if(value==="active" && !lidActive(view.lid)) checkLid(view,cx);
        else if(value!=="active" && view.lid) {view.lid=null;cx.notify();}
      } catch { /* No session yet. */ }
      finally { reading=false; }
    });
  };
  poll(cx);
  view.lidWatchTimer=cx.timer.every(3000,poll);
}
