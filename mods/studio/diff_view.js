import { div, list } from "gpui-kit";
import { h_flex, v_flex, Editor, EditorState, Scrollbar } from "gpui-base";
import { settings, theme } from "herdr";
import { action } from "./ui.js";

function diffRow(row,t,gutter) {
  const add=row.kind==="+", del=row.kind==="-";
  const fg=add?t.ansi2:del?t.ansi1:t.foreground;
  const bar=h_flex().w_full().min_h(23).items_start().py(2).pr(8);
  if(row.kind==="hunk" || row.kind==="note") {
    const section=row.kind==="hunk";
    return bar.pl(10).bg(section?t.selected:t.hover).text_color(section?t.accent:t.muted)
      .child(div().flex_1().min_w(0).whitespace_normal().child(row.text));
  }
  const number=value=>div().w(gutter).flex_none().text_right().text_size(11)
    .text_color(add || del?fg:t.muted).child(value==null?"":String(value));
  // Restore visible tab indentation. Keep raw bytes in the selectable patch view.
  const code=row.text.replace(/\r$/,"").split("\t").map((part,i,parts)=>
    i===parts.length-1?part:part+" ".repeat(4-part.length%4)).join("");
  return bar.when(add || del,x=>x.bg(fg+"19"))
    .child(number(row.old)).child(number(row.next))
    .child(div().w(22).flex_none().text_center().font_semibold().text_color(fg).child(row.kind))
    .child(div().flex_1().min_w(0).whitespace_normal().text_color(fg).child(code || " "));
}

export function diffView(d) {
  const t=theme(), {patch,notice,text}=d.data;
  if(notice) return v_flex().flex_1().p(18).items_center().justify_center().text_color(t.muted)
    .child(notice);
  const {rows,added,removed,digits,label}=patch;
  const id="git-diff-"+d.path;
  const font=settings().font_family || "JetBrains Mono";
  const body=v_flex().flex_1().min_h(0)
    .child(h_flex().h(35).flex_none().items_center().px(10).gap(9).text_size(12)
      .border_b(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).tooltip(label).child(label))
      .child(div().flex_none().font_semibold().text_color(t.ansi2).child("+"+added))
      .child(div().flex_none().font_semibold().text_color(t.ansi1).child("−"+removed))
      .child(action("patch-toggle","",d.editor?"着色":"补丁",d.editor?"返回彩色差异":"显示可选择复制的 Git 补丁",()=>{
        if(d.editor) {d.editor.release();d.editor=null;}
        else d.editor=EditorState.new({value:text,readonly:true,line_numbers:false,folding:false,soft_wrap:true});
      })));
  if(d.editor) return body.child(Editor.new(d.editor).font_family(font).text_size(13).flex_1().min_h(0));
  const gutter=digits*7+9;
  return body.child(div().relative().flex_1().min_h(0).font_family(font).text_size(12.5)
    .child(list(id,rows.length,i=>String(i),i=>diffRow(rows[i],t,gutter)).size_full())
    .child(Scrollbar.vertical(id).absolute().inset_0()));
}
