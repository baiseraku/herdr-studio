import { follow } from "./follow.js";
import { appHome, exec, readTextFile, writeTextFile, layout, window as host } from "herdr";

async function request(op,s,path="",directory="") {
  const args=["-I","-B",appHome()+"/mods/studio/mirror.py",op,s.localRoot,path,s.mirror?.id||"",s.mirror?.binding||"",directory];
  const result=await exec("/usr/bin/python3",args,{timeout:op==="detect"?3500:op==="save"?280000:45000});
  if(result.code!==0) throw Error("无法调用 Ferret 远程预览");
  const data=JSON.parse(result.stdout);
  if(data.error) throw Error(data.error);
  return data;
}

export function discover(view,pair,cx) {
  const s=pair.mine;
  s.localRoot=s.root;
  if(s.on || !s.root) return;
  s.discovering=true;
  cx.spawn(async cx=>{
    try {
      const info=await request("detect",s);
      if(!info.id) return;
      s.mirror=info;
      pair.remote={root:info.root,dir:info.dir,localRoot:s.localRoot,on:null,mirror:info,
        remote:true,recent:[],browse:true};
      if(view.pair===pair) follow(view,pair,cx);
      if(pair.auto && pair.active==="mine" && !s.path && s.dir===s.localRoot) {
        if(view.pair===pair) view.showTab("remote",cx);
        else pair.active="remote";
      }
    } catch { /* Local workspaces remain usable without Ferret. */ }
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
    if(mode==="render" && s.snapshot) return s.snapshot;
    const data=await request(mode==="refresh"?"refresh":"get",s,s.path);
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
