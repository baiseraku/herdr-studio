import { moving } from "./motion.js";
import { appHome, exec, layout, settings, shared, readTextFile, writeTextFile, window as host } from "herdr";

export const html=path=>/\.html?$/i.test(path||"");
// The preview content owns its inset so the collapsed rail can fill the card.
export const previewInset=5;
export const live=s=>s && !s.diff && !s.draft && !s.on && (!s.remote || (s.snapshot && !s.error)) && !s.browse && !s.raw && s.interactive && html(s.path);

export function slot(view,id,size=view.webSize) {
  const root=layout()?.children||[];
  const area=root.find(n=>n.id==="workspace");
  const nodes=area?.children||root;
  const sidebar=nodes.find(n=>n.id==="sidebar");
  const preview=nodes.find(n=>n.id==="preview");
  const zoom=settings().zoom||1;
  const [top,left]=area?.padding||[0,0];
  const inset=previewInset;
  // GPUI measurements, window bounds and CGWindow use window points.
  // Scale only the layout constants. The screenshot has its own pixel ratio.
  const side=sidebar?.hidden?0:(shared("studio.sideWidth")??sidebar?.size?.px*zoom)
    +((area?.gap||0)+(area?.divider?.width||0))*zoom;
  const x=side+(left+inset)*zoom;
  const y=(size.top+top+inset+(view.extraTop||0))*zoom;
  const viewport=window.viewport_size(),bounds=window.bounds();
  return {
    id,capture:view.capture||null,path:view.s.remote?view.s.snapshot:view.s.path,revision:view.s.revision||0,
    x,y,width:size.width,height:size.height,
    hostX:bounds.x,hostY:bounds.y,
    viewportWidth:viewport.width,viewportHeight:viewport.height,
    visible:!moving && !!preview && !preview.hidden && host()?.visible!==false && shared("layout")==="studio"
  };
}

// One writer per preview. The expiring lease also closes the panel on host crashes.
export function syncWeb(view,cx) {
  const mounted=()=>!view.closed && view.width>=210 && !view.recovery?.draft && live(view.s) && view.webSize;
  if(view.webLoop || !mounted()) return;
  view.webLoop=true;
  const id=String(Date.now())+"-"+String(Math.random()).slice(2);
  const path=appHome()+"/data/studio-web-"+id+".json";
  cx.spawn(async cx=>{
    let previous, lastWrite=0, started=false;
    try {
      previous=await readTextFile(path);
      while(mounted()) {
        const json=JSON.stringify(slot(view,id));
        if(json!==previous || Date.now()-lastWrite>4000) {
          await writeTextFile(path,json,previous);
          previous=json;
          lastWrite=Date.now();
        }
        if(!started) {
          started=true;
          cx.spawn(async cx=>{
            const result=await exec(appHome()+"/mods/studio/web",[path,id],{timeout:600000}).catch(()=>null);
            if(view.webID!==id || !live(view.s)) return;
            if(result?.code!==0 && Date.now()-Number(id.split("-")[0])<590000) {
              view.s.interactive=false;
              view.s.error="网页引擎未启动，请切回静态预览或重新打开。";
            }
            view.webID=null;
            cx.notify();
          });
          view.webID=id;
        }
        await cx.sleep(100);
        if(view.webID!==id) break;
      }
    } catch(e) {
      if(live(view.s)) {
        view.s.interactive=false;
        view.s.error="网页预览不可用 · "+String(e).slice(0,90);
      }
    } finally {
      view.webID=null;
      view.webLoop=false;
      if(started) await exec("/bin/rm",["-f",path]).catch(()=>{});
      if(!view.closed) cx.notify();
    }
  });
}
