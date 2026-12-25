import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { icon } from "./ui.js";

export function gitRow({id,title,glyph="branch",detail,tip,selected,choose,actions=[]}) {
  const t=theme(),color=selected?t.accent:t.muted;
  const row=h_flex().h(44).flex_none().items_center().gap(2).px(4).rounded(8)
    .when(!!selected,x=>x.bg(t.selected));
  const info=h_flex().id(id).h_full().flex_1().min_w(0).px(6).gap(9).items_center()
    .tooltip(tip||title).accessibility_label(tip||title)
    .when(!!choose,x=>x.rounded(7).cursor_pointer().hover(y=>y.bg(t.hover))
      .on_click((_,cx)=>choose(cx)))
    .child(icon(glyph,15,color))
    .child(v_flex().flex_1().min_w(0).gap(1)
      .child(div().truncate().text_size(13).font_medium().text_color(selected?t.accent:t.foreground).child(title))
      .when(!!detail,x=>x.child(div().truncate().text_size(11).text_color(t.muted).child(detail))));
  return row.child(info).children(actions);
}

export function gitTabs(closed,total,count,select) {
  const t=theme();
  const tab=(key,label,n)=>{
    const active=key===closed;
    return h_flex().id(active?"git-selected":"git-closed").flex_1().h(28).gap(6)
      .items_center().justify_center().rounded(6).text_size(12).font_medium()
      .text_color(active?t.accent:t.muted).accessibility_label(label+" "+n)
      .when(active,x=>x.bg(t.selected))
      .when(!active,x=>x.cursor_pointer().hover(y=>y.bg(t.hover)).on_click((_,cx)=>{
        select(key);
        cx.notify();
      }))
      .child(label).child(div().text_size(11).child(String(n)));
  };
  return h_flex().h(34).flex_none().items_center().p(3).gap(3).rounded(8).bg(t.chrome)
    .child(tab(false,"分支列表",total)).child(tab(true,"已关闭分支",count));
}
