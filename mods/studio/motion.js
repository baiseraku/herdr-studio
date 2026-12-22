import { div } from "gpui-kit";
import { layout, nextCommand, run, settings, checking } from "herdr";

// Keep the transition on the always-visible footer, even when the sidebar is closed.
const target={id:"preview"};
const node=()=>layout()?.children?.find(n=>n.id==="workspace")?.children?.find(n=>n.id==="preview");
export let moving=false;

function finish(view) {
  const move=view.move;
  if(!move) return;
  view.move=null;
  moving=false;
  if(!move.open) run("layout.hide",target);
  run("layout.resize",{...target,...move.original});
}

export function startMotion(view,cx) {
  if(checking()) return;
  cx.spawn(async cx=>{
    for(;;) {
      const command=await nextCommand();
      if(command!=="preview") continue;
      const panel=node();
      if(!panel) continue;
      if(view.move) {
        view.move.open=!view.move.open;
      } else {
        const open=!!panel.hidden;
        const area=layout().children.find(n=>n.id==="workspace");
        const [sidebar,,main]=area.children;
        const zoom=settings().zoom||1;
        const free=window.viewport_size().width/zoom-2*area.padding[1]
          -(sidebar.hidden?0:sidebar.size.px)-(sidebar.hidden?1:2)*(area.gap+area.divider.width);
        const weight=panel.size.weight||10;
        const full=panel.size.px??(main.size.px!=null?free-main.size.px:
          free*weight/(weight+(main.size.weight||10)));
        view.move={original:panel.size,open,full:Math.min(full,free-main.min)};
        moving=true;
        if(open) {
          run("layout.resize",{...target,px:24});
          run("layout.show",target);
        }
      }
      cx.notify();
    }
  });
}

export function transition(view) {
  const open=view.move?.open ?? !node()?.hidden;
  return div().id("preview-motion").absolute().left(0).top(0).h(1).w(open?101:1)
    .transition("width",{duration:230,easing:"ease-in-out"})
    .on_size_change((size,cx)=>{
      const move=view.move;
      if(!move) return;
      const fraction=Math.max(0,Math.min(1,(size.width/(settings().zoom||1)-1)/100));
      const px=Math.max(24,Math.round(move.full*fraction));
      if(move.open ? fraction>=0.995 : fraction<=0.005) {
        finish(view);
        cx.notify();
      } else if(px!==move.last) {
        move.last=px;
        run("layout.resize",{...target,px});
      }
    });
}
