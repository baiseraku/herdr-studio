import { appHome, checking, focused, layout, layoutOptions, readTextFile, settings, setShared, shared, writeTextFile } from "herdr";

// Layout options update native shadows and backgrounds without rebuilding the preview and its editor.
// Herdr exposes options as read-only, so change only Studio's key with an atomic
// compare-and-swap. Never overwrite a newer settings snapshot.
async function saveOption(view,key,current) {
  const path=appHome()+"/settings.json";
  const raw=await readTextFile(path);
  if(view.closed || shared("layout")!=="studio") return;
  const config=JSON.parse(raw??"{}");
  const record=x=>x && typeof x==="object" && !Array.isArray(x);
  if(!record(config)) return;
  config.layouts??={};
  if(!record(config.layouts)) return;
  config.layouts.studio??={};
  const studio=config.layouts.studio;
  if(!record(studio)) return;
  const value=current(); // Coalesce focus clicks received during the read.
  const fallback=key==="card_shadow"?"terminal":"plain";
  if((studio[key]??fallback)===value) return true;
  studio[key]=value;
  await writeTextFile(path,JSON.stringify(config,null,2)+"\n",raw);
  return true;
}

// The footer remains mounted even when the sidebar or terminal is hidden.
// Record the last matched theme so manual choices survive redraws and reloads.
export function syncTexture(view,cx) {
  const key="studio.textureTheme";
  if(view.matchingTexture || !layoutOptions().texture || shared("layout")!=="studio") return;
  const pref=settings(),name=pref.dark?pref.theme_dark:pref.theme_light;
  if(!name || name===shared(key) || name===view.textureError) return;
  const kind=name==="nordic-winter-light"?"paper":name==="nordic-winter"?"grain":"plain";
  view.matchingTexture=true;
  cx.spawn(async cx=>{
    try {
      // A simultaneous focus click may have advanced the settings snapshot.
      for(let attempt=0;attempt<3;attempt++) {
        if(view.closed || shared("layout")!=="studio") return;
        try {
          if(await saveOption(view,"texture",()=>kind)) {
            setShared(key,name);
            view.textureError=null;
            return;
          }
        } catch {
          if(attempt<2) await cx.sleep(60);
        }
      }
      view.textureError=name;
    } finally {
      view.matchingTexture=false;
      if(!view.closed) cx.notify();
    }
  });
}

export function selectCard(view,card,cx) {
  if(!view.savingCard) view.card=layoutOptions().card_shadow;
  if(view.card===card) return;
  view.card=card;
  if(view.savingCard) return;
  view.savingCard=true;
  cx.spawn(async cx=>{
    try {
      let requested;
      do {
        requested=view.card;
        for(let attempt=0;attempt<3;attempt++) {
          if(view.closed) return;
          try {
            await saveOption(view,"card_shadow",()=>view.card);
            break;
          } catch(err) {
            if(attempt<2 && cx?.sleep) await cx.sleep(60);
            else throw err;
          }
        }
      } while(!view.closed && requested!==view.card);
    } catch {
      view.card=null; // An external settings edit wins. Retry on the next click.
    } finally {
      view.savingCard=false;
    }
  });
}

// The terminal title stays mounted while the preview is collapsed or resized.
export function watchCard(view,bar,cx) {
  if(checking() || shared("layout")!=="studio" || !layoutOptions().card_shadow) return bar;
  const tree=layout(),area=tree.children.find(n=>n.id==="workspace");
  const sidebar=area?.children.find(n=>n.id==="sidebar");
  const preview=area?.children.find(n=>n.id==="preview");
  const main=area?.children.find(n=>n.id==="main");
  if(!preview || !main || shared("studio.compact")?.active) return bar;
  const f=focused(),key=JSON.stringify([f?.space,f?.tab,f?.pane,f?.terminal]);
  if((view.cardContext!==undefined && key!==view.cardContext) || preview.hidden) selectCard(view,"terminal",cx);
  view.cardContext=key;
  return bar.on_window_mouse_up("left",(e,cx)=>{
    if(!e.local_position || !e.position || preview.hidden) return;
    const zoom=settings().zoom||1;
    const [top,left]=area.padding;
    const gap=area.gap+area.divider.width;
    const offset=sidebar?.hidden?0:(shared("studio.sideWidth")??sidebar.size.px*zoom)+gap*zoom;
    const footer=tree.children.find(n=>n.id==="status");
    const bottom=window.viewport_size().height-(top+footer.size.px)*zoom;
    const {x,y}=e.position;
    if(y<top*zoom || y>=bottom || x<left*zoom+offset) return;
    if(e.local_position.x>=-main.padding*zoom) selectCard(view,"terminal",cx);
    else if(e.local_position.x<-(main.padding+gap)*zoom) selectCard(view,"preview",cx);
  });
}
