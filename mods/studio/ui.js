import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme } from "herdr";

// Lucide 1.96.0. Each role owns one unique shape across the Studio UI.
export const glyphs={
  todo:"list-todo", plus:"plus", grip:"grip-vertical",
  activity:"activity", inbox:"inbox", workspaces:"layers",
  addWorkspace:"folder-plus", newSession:"message-square-plus", removeWorkspace:"folder-minus",
  accept:"mail-check", stopHelper:"circle-stop", shell:"terminal", wait:"loader-circle",
  blocked:"triangle-alert", settings:"sliders-horizontal", help:"circle-help", split:"columns-2",
  options:"ellipsis", togglePreview:"panel-right", expandPreview:"panel-right-open", showTerminal:"panel-left-open",

  local:"hard-drive", remote:"cloud", changes:"git-compare", browse:"list",
  parent:"arrow-up", root:"house", pickFile:"folder-open", importFile:"file-input",
  upload:"upload", download:"download", search:"search", clear:"delete",
  refresh:"refresh-cw", close:"x", back:"arrow-left", expand:"chevron-right",
  collapse:"chevron-down", showMore:"chevrons-down", showLess:"chevrons-up", prevTab:"chevrons-left",
  nextTab:"chevrons-right", prevPage:"square-chevron-left", nextPage:"square-chevron-right",

  edit:"pencil", save:"save", annotate:"scan", send:"send",
  render:"eye", source:"code", splitMarkdown:"square-split-vertical", runPage:"play",
  staticPage:"circle-pause", browser:"external-link", quickLook:"scan-eye", zoomIn:"zoom-in",
  zoomOut:"zoom-out", fit:"maximize", draft:"notebook-pen", cycleDraft:"repeat",
  diff:"file-diff", error:"circle-x", loading:"clock", tunnel:"globe",
  awake:"moon", pin:"pin", quota:"rotate-cw",

  repo:"folder-git", branch:"git-branch", newBranch:"git-branch-plus", commit:"git-commit-horizontal",
  switchRepo:"chevrons-up-down", worktree:"git-fork", newTree:"folder-tree", clean:"circle-check",
  dirty:"circle-alert",

  directory:"folder",
};

export function icon(name,size=15,color) {
  const el=svg("mods/studio/icons/"+glyphs[name]+".svg").size(size).flex_none();
  // A single arc stays readable even when the native spinner skips a frame.
  if(name==="wait") el.spin(1000);
  return color ? el.text_color(color) : el;
}

export function action(id,glyph,label,tip,fn,active=false,t=theme()) {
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
