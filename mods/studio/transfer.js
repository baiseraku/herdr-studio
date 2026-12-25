import { appHome, exec, notify, pickFiles, theme } from "herdr";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { action } from "./ui.js";
import { localFile } from "./mirror.js";

const base=path=>path.replace(/\/+$/,"").split("/").pop();
const directory=s=>s.browse?s.dir:s.path?.slice(0,s.path.lastIndexOf("/"))||"/";
export const remoteFile=s=>!!(s.on || s.remote);
export const writable=s=>!s.changes && (!s.remote || !!s.mirror?.writable);
const warn=title=>notify({title,level:"warning"});

function channel(s) {
  if(s.on) return {on:s.on};
  if(!s.remote) return {};
  return {id:s.mirror.id,binding:s.mirror.binding,localRoot:s.localRoot};
}

async function transfer(op,source,target,endpoint) {
  const args=["-I","-B",appHome()+"/mods/studio/transfer.py",op,source,target,JSON.stringify(endpoint)];
  const result=await exec("/usr/bin/python3",args,{timeout:360000});
  if(result.code!==0) throw Error("传输助手未完成，请刷新核对");
  const data=JSON.parse(result.stdout);
  if(!data.saved) throw Error(data.error||"传输未确认");
}

export function saveAs(view,path,cx) {
  const s=view.s;
  if(!remoteFile(s) || view.closed || s.transfer) return;
  const endpoint=channel(s);
  view.drop=null;
  s.transfer="选择保存位置…";
  cx.notify();
  cx.spawn(async cx=>{
    try {
      const dest=await exec(appHome()+"/mods/studio/save-as",[base(path)],{timeout:600000});
      if(dest.code!==0) throw Error("保存窗口未正常关闭");
      if(!dest.stdout || view.closed || s.retired) return;
      const target=JSON.parse(dest.stdout);
      s.transfer="下载中 · "+base(path);
      cx.notify();
      await transfer("download",path,target,endpoint);
      notify({title:"已保存到本地",body:target,level:"success"});
    } catch(e) { warn(e.message||"另存失败"); }
    finally {s.transfer=null;if(!view.closed) cx.notify();}
  });
}

export function pickImports(view,cx) {
  const s=view.s,dir=directory(s);
  if(s.transfer) return;
  view.pair.auto=false;
  cx.spawn(async cx=>{
    try {
      const paths=await pickFiles({multiple:true,prompt:remoteFile(s)?"选择上传文件":"选择导入文件"});
      if(paths?.length && view.s===s && dir===directory(s)) stageDrop(view,paths,cx);
    } catch { warn("无法选择文件"); }
  });
}

export function stageDrop(view,paths,cx) {
  const s=view.s;
  if(!paths?.length || s.draft || view.closed) return;
  if(s.transfer) return warn("请等待当前传输完成");
  if(!writable(s)) return warn("远程镜像只读，无法上传");
  const dir=directory(s);
  if(!dir) return warn("请先打开目标目录");
  view.pair.auto=false;
  view.drop={s,dir,paths:[...new Set(paths)],endpoint:channel(s),remote:remoteFile(s)};
  cx.notify();
}

function valid(view,drop) {
  return !view.closed && view.drop===drop && view.s===drop.s && !drop.s.retired &&
    !drop.s.draft && directory(drop.s)===drop.dir && writable(drop.s);
}

function send(view,drop,cx) {
  if(!valid(view,drop) || drop.s.transfer) return;
  view.drop=null;
  const {s,dir,paths,endpoint,remote}=drop;
  const verb=remote?"上传":"复制";
  s.transfer="正在"+verb+"…";
  cx.notify();
  cx.spawn(async cx=>{
    const errors=[];
    let done=0;
    for(const [i,path] of paths.entries()) {
      if(view.closed || s.retired) {
        if(done<paths.length) errors.push("工作区或镜像已变更，剩余文件未传输");
        break;
      }
      s.transfer=verb+" "+(i+1)+"/"+paths.length+" · "+base(path);
      cx.notify();
      try {
        await transfer(remote?"upload":"copy",path,dir.replace(/\/$/,"")+"/"+base(path),endpoint);
        done++;
      } catch(e) { errors.push(base(path)+" · "+(e.message||"传输失败")); }
    }
    s.transfer=null;
    if(view.closed) return;
    if(view.s===s && s.browse && s.dir===dir && !s.retired) view.list(cx);
    notify({title:verb+"完成 "+done+"/"+paths.length,
      body:errors.length?errors.slice(0,3).join("\n"):dir,level:done===paths.length?"success":"warning"});
    cx.notify();
  });
}

// Replace only the footer so the destination and preview remain visible.
export function transferBar(view) {
  const s=view.s,t=theme(),drop=view.drop;
  if(drop && !valid(view,drop)) view.drop=null;
  if(!s.transfer && !view.drop) return null;
  const bar=v_flex().flex_none().border_t(1).border_color(t.border).px(12).text_size(12);
  if(s.transfer) return bar.h(42).justify_center().child(div().truncate().child(s.transfer));
  const {paths,dir,remote}=drop;
  const one=paths.length===1;
  const label=(one?base(paths[0]):paths.length+" 个文件")+" → "+dir;
  const compact=view.width<330;
  const cancel=()=>{if(view.drop===drop) view.drop=null;};
  return bar.py(6).gap(5)
    .child(div().id("transfer-target").text_color(t.muted).truncate().text_ellipsis_middle().child(label)
      .tooltip(paths.join("\n")+"\n目标目录 · "+dir+"\n同名文件不会覆盖"))
    .child(h_flex().items_center().gap(4)
      .child(action("cancel-drop","close",compact?"":"取消","取消传输",cancel))
      .child(div().flex_1())
      .when(one && !s.on && !paths[0].endsWith("/"),x=>x.child(action("open-drop","render",compact?"":"仅打开","只在本地预览",cx=>{
        if(!valid(view,drop)) return;
        cancel();localFile(view,paths[0],cx);
      })))
      .child(action("send-drop",remote?"upload":"importFile",compact?"":remote?"上传":"复制",(remote?"上传":"复制")+" · 同名文件不会覆盖",cx=>send(view,drop,cx),true)));
}
