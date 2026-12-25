import { appHome, exec, focused, home, notify, run } from "herdr";
import { live, slot } from "./web.js";
import { nameOf } from "./preview.js";

function target() {
  const f=focused();
  return f?.terminal && JSON.stringify([f.space,f.tab,f.pane,f.terminal,f.shown]);
}

export function annotate(view,cx) {
  if(view.marking) return;
  const s=view.s, path=s.path, to=target();
  const page=s.page;
  if(s.data?.file && s.renderedPage!==page) return;
  const version=()=>[s.data?.file,s.snapshot,s.revision,s.data?.text,s.data?.rows,s.raw,s.diff,s.interactive];
  const before=version();
  if(!to) return notify({title:"请先选择目标终端",level:"warning"});
  const root=appHome(), id=String(Date.now())+String(Math.floor(Math.random()*1e9)).padStart(9,"0");
  const temporary=root+"/data/mark-"+id+".png";
  const title="标注 · "+nameOf(path)+(s.data?.count>1?" · 第 "+s.page+" 页":"")+" → "+focused().terminal;
  const current=()=>!view.closed && !view.recovery?.draft && !s.error && view.s===s && s.path===path && !s.browse && !s.draft && s.page===page &&
    (!s.data?.file || s.renderedPage===page) && version().every((v,i)=>v===before[i]) && target()===to;
  view.marking=true;
  cx.notify();
  cx.spawn(async cx=>{
    const isLive=live(s);
    let file, crop=[];
    try {
      if(isLive) {
        view.capture=id;
        for(let i=0;i<50 && current();i++) {
          await cx.sleep(100);
          if((await exec("/usr/bin/test",["-s",temporary])).code===0) {file=temporary;break;}
        }
        if(view.capture===id) view.capture=null;
      } else if(s.data?.file) {
        file=root+"/"+s.data.file;
      } else if(view.bodySize) {
        const a=slot(view,id,view.bodySize);
        const shot=await exec(home()+"/.local/bin/herdr-app",["shot",temporary]);
        if(shot.code===0) {
          file=temporary;
          crop=[a.x,a.y,a.width,a.height,a.viewportWidth,a.viewportHeight].map(String);
        }
      }
      if(!current()) return;
      if(!file) throw Error("无法截取当前预览");
      const result=await exec(root+"/mods/studio/annotate",[file,title,...crop],{timeout:600000});
      if(result.code!==0) throw Error("标注窗口已超时或图片无法读取");
      if(result.stdout.trim()!=="send") return;
      if(!current()) {
        notify({title:"预览或终端已切换",body:"标注图已复制，可手动粘贴",level:"warning"});
        return;
      }
      run("terminal.paste_image");
    } catch(error) {
      notify({title:"标注未发送",body:String(error).slice(0,150),level:"error"});
    } finally {
      if(view.capture===id) view.capture=null;
      view.marking=false;
      if(!view.closed) cx.notify();
      if(file===temporary || !file) {
        await exec("/bin/rm",["-f",temporary]).catch(()=>{});
        if(isLive && !file) cx.spawn(async cx=>{
          await cx.sleep(1000);
          await exec("/bin/rm",["-f",temporary]).catch(()=>{});
        });
      }
    }
  });
}
