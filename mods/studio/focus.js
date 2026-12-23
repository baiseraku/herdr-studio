import { appHome, checking, focused, layout, layoutOptions, readTextFile, settings, shared, writeTextFile } from "herdr";

// Layout options update native shadows without rebuilding the preview and its editor.
// Herdr exposes options as read-only, so change only Studio's key with an atomic
// compare-and-swap. Never overwrite a newer settings snapshot.
async function saveCard(view) {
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
  if(!record(studio) || (studio.card_shadow??"terminal")===view.card) return;
  studio.card_shadow=view.card;
  await writeTextFile(path,JSON.stringify(config,null,2)+"\n",raw);
}

export function selectCard(view,card,cx) {
  if(!view.savingCard) view.card=layoutOptions().card_shadow;
  if(view.card===card) return;
  view.card=card;
  if(view.savingCard) return;
  view.savingCard=true;
  cx.spawn(async()=>{
    try {
      let requested;
      do {
        requested=view.card;
        await saveCard(view);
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
  if(key!==view.cardContext || preview.hidden) selectCard(view,"terminal",cx);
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
