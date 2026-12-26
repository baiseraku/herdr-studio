import NativeMenu from "./native.js";
import { popupFrame } from "./popup.js";
import { closeOverlay, props, run, terminals, theme } from "herdr";
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";

// Keep the terminal identity captured when the menu opened, even if the
// selected tab or focused split changes before the click.
function titleItem(menu,view) {
  const id=menu.target?.terminal;
  const term=terminals().find(k=>k.address===id);
  if(!/^t[a-z0-9]+$/.test(id) || !term?.created_ms || term.state!=="live") return null;
  view.titleCreated??=term.created_ms;
  if(term.created_ms!==view.titleCreated) return null;
  const t=theme(), command="studio.generate-title-"+id+"-"+term.created_ms;
  return h_flex().id("generate-title").h(31).px(8).gap(9).items_center().rounded(7)
    .cursor_pointer().text_color(t.foreground).hover(x=>x.bg(t.hover))
    .tooltip("用独立 API 为此对话生成一次侧栏标题")
    .on_click(()=>{closeOverlay(menu.overlay);run(command);})
    .child(svg("mods/studio/icons/pencil.svg").size(14).flex_none().text_color(t.muted))
    .child(div().flex_1().child("生成标题"));
}

// The installer supplies the matching Herdr menu locally. Preserve the
// installed menu's commands, keyboard navigation and confirmation behavior.
export default class StudioMenu extends NativeMenu {
  render(cx) {
    const root=super.render(cx), menu=props();
    if(menu?.tab==="tab" || menu?.tab==="pane") {
      const item=titleItem(menu,this);
      if(item) root.child(item);
    }
    return popupFrame(root);
  }
}
