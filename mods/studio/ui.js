import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme } from "herdr";

export function icon(name,size=15,color) {
  const el=svg("mods/cockpit/icons/"+name+".svg").size(size).flex_none();
  return color ? el.text_color(color) : el;
}

export function action(id,glyph,label,tip,fn,active=false) {
  const t=theme();
  return h_flex().id(id).h(28).flex_none().px(label?9:6).gap(5).rounded(7)
    .items_center().justify_center().text_size(12).font_medium().cursor_pointer()
    .text_color(active?t.accent:t.muted).when(active,x=>x.bg(t.selected))
    .hover(x=>x.bg(t.hover).text_color(t.accent))
    .tooltip(tip).accessibility_label(tip)
    .on_click((_,cx)=>{cx.stop_propagation();fn(cx);cx.notify();})
    .when(!!glyph,x=>x.child(icon(glyph,15)))
    .when(!!label,x=>x.child(label));
}

export function header() {
  const t=theme();
  return h_flex().w_full().h(46).flex_none().items_center().px(12).gap(6)
    .border_b(1).border_color(t.border).text_size(13).text_color(t.foreground);
}

export function stateLabel(state) {
  return {working:"运行中",blocked:"等待确认",done:"已完成",idle:"空闲"}[state]||"";
}

export function fileGlyph(path,dir) {
  if(dir) return "folder";
  const ext=path.split(".").pop().toLowerCase();
  if(/^(png|gif|svg|jpe?g|webp|heic|heif|avif|icns|ico|bmp|tiff?)$/.test(ext)) return "image";
  if(/^(xlsx?|csv|tsv|numbers)$/.test(ext)) return "table";
  if(/^(md|markdown)$/.test(ext)) return "book";
  if(/^(html?|xhtml)$/.test(ext)) return "globe";
  if(/^(js|json|tsx?|jsx|py|swift|sh|r|rs|css|go|java|c|cpp|yaml|toml)$/.test(ext)) return "code";
  return "file-text";
}
