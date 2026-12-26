import { states, releaseState } from "./sessions.js";
import { request } from "./transport.js";
import { exec, readTextFile, writeTextFile, layout, window as host } from "herdr";

export function discover(view,pair,cx,activateRemote=false) {
  const s=pair.mine;
  s.localRoot=s.root;
  if(s.on || !s.root || s.discovering || pair.retired) return;
  s.discovering=true;
  cx.spawn(async cx=>{
    try {
      const info=await request("detect",s);
      if(pair.retired || view.closed) return;
      s.detectError=null;
      if(!info.id && !s.mirror) return;
      if(s.mirror?.binding===info.binding || states(pair.remote).some(d=>d.draft || d.transfer)) return;
      if(pair.remote) {
        for(const state of states(pair.remote)) releaseState(state);
        pair.remote=null;
        s.mirror=null;
        if(pair.active==="remote") {
          if(view.pair===pair) view.showTab("mine",cx);
          else pair.active="mine";
        }
        if(!info.id) return;
      }
      s.mirror=info;
      pair.remote={root:info.root,dir:info.dir,localRoot:s.localRoot,on:null,mirror:info,
        remote:true,recent:[],browse:true};
      if(activateRemote || (pair.auto && pair.active==="mine" && !s.tabs?.length && s.dir===s.localRoot)) {
        if(view.pair===pair) view.showTab("remote",cx);
        else pair.active="remote";
      }
    } catch(e) { s.detectError=e.message || "镜像识别失败"; }
    finally {s.discovering=false;cx.notify();}
  });
}

export function localFile(view,path,cx) {
  view.chooseMine(cx);
  view.open(path,cx);
}

function sameList(a,b) {
  return Array.isArray(a) && Array.isArray(b) && a.length===b.length && a.every((v,i)=>v===b[i]);
}

export async function listMirror(s,dir,serial) {
  s.listing=true;
  try {
    const result=await request("list",s,dir);
    if(serial!==s.listId) return;
    const unchanged=sameList(s.entries,result.entries) && s.total===result.total && !s.listError;
    s.pollIdle=unchanged?(s.pollIdle||0)+1:0;
    if(!unchanged) s.entries=result.entries;
    s.total=result.total;
    s.listError=null;
  } catch(e) {
    if(serial===s.listId) s.listError=e.message||"连接失败，点击刷新重试";
  } finally { if(serial===s.listId) s.listing=false; }
}

export async function mirrorFile(s,serial,mode) {
  try {
    if((mode==="render" || mode==="page") && s.snapshot && !s.error) return s.snapshot;
    const data=await request(mode==="refresh"?"refresh":"get",s,s.path);
    if(s.serial!==serial) return null;
    if(mode==="poll" && s.snapshot===data.file && !s.error) {
      s.pollIdle=(s.pollIdle||0)+1;
      return null;
    }
    s.pollIdle=0;
    s.snapshot=data.file;
    return data.file;
  } catch(e) {
    throw Error(e.message||"远程读取失败，点击刷新重试");
  }
}

function pollDelay(s) {
  if(s.error || s.listError) return 20000;
  if(s.draft) return 5000;
  const idle=s.pollIdle||0;
  if(s.browse) return idle>=4?30000:idle>=2?20000:10000;
  return idle>=3?30000:idle>=1?15000:5000;
}

export function checkMirror(view,s,cx) {
  if(view.width<210 && !s.draft) {
    s.pollMissed=true;
    return;
  }
  if(host()?.visible===false ||
     layout()?.children?.find(n=>n.id==="workspace")?.children?.find(n=>n.id==="preview")?.hidden) return;
  s.pollMissed=false;
  if(s.browse) {
    if(!s.listing) view.list(cx);
  } else if(!s.loading) view.load(cx,"poll");
}

export function pollMirror(view,s,id,cx) {
  s.pollIdle=0;
  s.pollMissed=false;
  cx.spawn(async cx=>{
    while(id===view.generation && !view.closed) {
      await cx.sleep(pollDelay(s));
      if(view.closed || id!==view.generation || !s.remote) return;
      checkMirror(view,s,cx);
    }
  });
}

// Never put user text in process arguments. The helper consumes both private files
// before contacting SSH. Also clean up partial staging when a local write fails.
export async function saveRemote(s,text,expected) {
  const {directory}=await request("stage",s,s.path);
  const a=directory+"/original", b=directory+"/modified";
  try {
    await writeTextFile(a,expected,null);
    await writeTextFile(b,text,null);
    const result=await request("save",s,s.path,directory);
    if(!result.saved) throw Error("远端未确认保存");
  } finally {
    await exec("/bin/rm",["-f",a,b]).catch(()=>{});
    await exec("/bin/rmdir",[directory]).catch(()=>{});
  }
}

export async function remoteText(s,force) {
  const data=await request(force?"refresh":"get",s,s.path);
  return readTextFile(data.file);
}
