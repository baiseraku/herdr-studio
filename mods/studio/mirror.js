import { request } from "./transport.js";
import { follow } from "./follow.js";
import { exec, readTextFile, writeTextFile, layout, window as host } from "herdr";

export function discover(view,pair,cx) {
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
      if(pair.remote?.draft || s.mirror?.binding===info.binding) return;
      if(pair.remote) {
        const old=pair.remote;
        old.retired=true;
        old.serial=(old.serial||0)+1;
        old.listId=(old.listId||0)+1;
        old.editor?.release();
        old.scroll?.release();
        pair.remote=null;
        pair.pending=null;
        s.mirror=null;
        if(pair.active==="remote") {
          if(view.pair===pair) view.showTab("mine",cx);
          else pair.active="mine";
        }
        if(!info.id) {
          if(view.pair===pair) follow(view,pair,cx);
          return;
        }
      }
      s.mirror=info;
      pair.remote={root:info.root,dir:info.dir,localRoot:s.localRoot,on:null,mirror:info,
        remote:true,recent:[],browse:true};
      if(view.pair===pair) follow(view,pair,cx);
      if(pair.auto && pair.active==="mine" && !s.path && s.dir===s.localRoot) {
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

export async function listMirror(s,dir,serial) {
  s.listing=true;
  try {
    const result=await request("list",s,dir);
    if(serial!==s.listId) return;
    s.entries=result.entries;
    s.total=result.total;
    s.listError=null;
  } catch(e) {
    if(serial===s.listId) s.listError=e.message||"连接失败，点击刷新重试";
  } finally { if(serial===s.listId) s.listing=false; }
}

export async function mirrorFile(s,serial,mode) {
  s.loading=true;
  try {
    if((mode==="render" || mode==="page") && s.snapshot) return s.snapshot;
    const data=await request(s.agent?"follow":mode==="refresh"?"refresh":"get",s,s.path);
    if(s.serial!==serial) return null;
    if(mode==="poll" && s.snapshot===data.file && !s.error) return null;
    s.snapshot=data.file;
    return data.file;
  } catch(e) {
    throw Error(e.message||"远程读取失败，点击刷新重试");
  }
}

export function pollMirror(view,s,id,cx) {
  cx.spawn(async cx=>{
    while(id===view.generation && !view.closed) {
      await cx.sleep(s.error||s.listError?20000:s.browse?10000:5000);
      if(view.closed || id!==view.generation || !s.remote) return;
      if(host()?.visible===false || layout()?.children?.find(n=>n.id==="workspace")?.children?.find(n=>n.id==="preview")?.hidden) continue;
      if(s.browse) {
        if(!s.listing) view.list(cx);
      } else if(!s.loading) view.load(cx,"poll");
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
