import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { icon } from "./ui.js";

export function gitRow({id,title,glyph="branch",detail,tip,selected,choose,actions=[]}) {
  const t=theme(),color=selected?t.accent:t.muted;
  // Paint one full row. Only the label area chooses a branch, so clicking
  // around a trailing action cannot switch branches or start a conversation.
  const hoverable=!!choose && !selected;
  const row=h_flex().id("row-"+id).relative().h(46).flex_none().items_center()
    .gap(2).pr(6).rounded(9)
    .when(hoverable,x=>x.hover(y=>y.bg(t.hover)))
    .when(!!selected,x=>x.bg(t.selected)
      .child(div().absolute().left(4).top(14).w(3).h(18).rounded_full().bg(t.accent)));
  const info=h_flex().id(id).h_full().flex_1().min_w(0).pl(13).pr(6).gap(9).items_center()
    .tooltip(tip||title).accessibility_label(tip||title)
    .when(!!choose,x=>x.cursor_pointer().on_click((_,cx)=>choose(cx)))
    .child(icon(glyph,15,color))
    .child(v_flex().flex_1().min_w(0).gap(2)
      .child(div().truncate().text_size(13).line_height("17px").font_medium()
        .when(!!selected,x=>x.font_semibold()).text_color(selected?t.accent:t.foreground).child(title))
      .when(!!detail,x=>x.child(div().truncate().text_size(11).line_height("15px").text_color(t.muted).child(detail))));
  return row.child(info).children(actions.map(button=>button
    .when(hoverable,x=>x.hover(y=>y.bg(t.popover).text_color(t.accent)))));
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
