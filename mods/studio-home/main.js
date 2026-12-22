import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { openOverlay, run, shared, spaces, theme } from "herdr";

// This is an ordinary persistent mod pane. It owns no terminal or task.
export default class WorkspaceHome extends View {
  render() {
    const t=theme(),space=spaces().find(s=>s.active);
    if(!space) return div();
    const saved=shared("studio.workspaceRoots")?.[space.id];
    const title=space.named?space.name:saved?.name||space.name;
    const path=saved?.folder||space.folder||"~";
    const glyph=(name,size)=>svg("mods/cockpit/icons/"+name+".svg").size(size);
    const launch=()=>openOverlay({mod:"studio",kind:"popup",frame:"none",width:254,height:415,
      props:{part:"launch",space:space.id,machine:space.machine}});
    return v_flex().size_full().items_center().justify_center().p(18).gap(10)
      .bg(t.surface).text_color(t.foreground).text_size(13)
      .child(glyph(space.machine?"globe":"folder",30).text_color(t.accent))
      .child(div().max_w_full().truncate().font_semibold().text_size(17).child(title))
      .child(div().max_w_full().truncate().text_ellipsis_start().tooltip(path).text_color(t.muted).child(path))
      .child(h_flex().id("home-launch").mt(10).h(34).px(15).gap(7).rounded(8).items_center()
        .bg(t.selected).text_color(t.accent).font_medium().cursor_pointer().hover(x=>x.bg(t.hover))
        .on_click(launch).child(glyph("plus",15)).child("新建对话或终端"))
      .child(div().id("home-close").px(9).py(6).text_size(12).text_color(t.muted).cursor_pointer()
        .hover(x=>x.text_color(t.foreground)).on_click(()=>run("space.close",{id:space.id})).child("关闭工作区"));
  }
}
