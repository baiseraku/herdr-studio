import { fileIcon } from "./formats.js";
import { div } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { notify, theme } from "herdr";
import { releaseState } from "./sessions.js";
import { action, icon } from "./ui.js";
import { html } from "./web.js";

export const stripHeight=36;
const MAX_CACHED_TABS=8;
let useClock=0;

function normalizePath(p) {
  if(!p) return "";
  const collapsed=p.replace(/\/+/g,"/");
  return collapsed.length>1?collapsed.replace(/\/+$/,""):collapsed;
}

function evictInactive(source,activeDoc) {
  const tabs=source.tabs;
  if(!tabs || tabs.length<=MAX_CACHED_TABS) return;
  // Reserve a cache slot for in-flight reads before they allocate an editor.
  const loaded=tabs.filter(d=>d!==activeDoc && !d.retired && !d.draft && !d.transfer &&
    (d.loading || d.editor || d.data));
  if(loaded.length<=MAX_CACHED_TABS) return;
  loaded.sort((a,b)=>(a.lastUsed||0)-(b.lastUsed||0));
  for(const doc of loaded.slice(0,loaded.length-MAX_CACHED_TABS)) {
    doc.serial=(doc.serial||0)+1;
    doc.loading=false;
    doc.editor?.release();
    doc.editor=null;
    doc.data=null;
  }
}

export function activate(view,source,doc,cx) {
  if(view.closed || source!==view.pair[view.pair.active] || source.retired ||
     (doc && (!source.tabs?.includes(doc) || doc.retired))) return;
  if(view.s===doc || (!doc && view.s===source)) return;
  view.drop=null;
  view.s.drag=null;
  if(view.s.draft) view.s.draft.confirm=null;
  source.current=doc;
  source.tabStart=null;
  if(doc) doc.lastUsed=++useClock;
  evictInactive(source,doc);
  view.s=doc||source;
  view.watch(cx);
  if(doc) view.load(cx,"select");
  else view.list(cx);
  cx.notify();
}

export function openDocuments(view,paths,cx,manual=true) {
  const source=view.pair[view.pair.active];
  if(source.changes || source.retired || view.closed || !paths.length) return;
  if(manual) view.pair.auto=false;
  const tabs=source.tabs??=[];
  let doc;
  for(const rawPath of paths) {
    const path=normalizePath(rawPath);
    if(!path) continue;
    doc=tabs.find(d=>d.path===path);
    if(!doc) {
      const {root,localRoot,on,remote,mirror}=source;
      doc={path,root,localRoot,on,remote,mirror,browse:false,scroll:ScrollHandle.new(),
        page:1,zoom:1,raw:false,diff:false,interactive:manual && !remote && !on && html(path)};
      tabs.push(doc);
    }
    source.recent=[path,...source.recent.filter(x=>x!==path)].slice(0,8);
  }
  // Selecting many files should not launch a converter for each background tab.
  if(doc) activate(view,source,doc,cx);
}

export function closeDocument(view,source,doc,cx,discard=false) {
  if(view.closed || source!==view.pair[view.pair.active] || source.retired) return;
  const tabs=source.tabs, index=tabs.indexOf(doc);
  if(index<0 || doc.retired) return;
  if(doc.transfer || doc.draft?.saving) {
    notify({title:"文件正在保存或传输，请稍后关闭",level:"warning"});
    return;
  }
  const draft=doc.draft;
  if(draft && draft.code.value()!==draft.baseline &&
      !(discard && view.s===doc && draft.confirm==="close")) {
    activate(view,source,doc,cx);
    draft.confirm="close";
    cx.notify();
    return;
  }
  tabs.splice(index,1);
  source.tabStart=null;
  if(view.s===doc) activate(view,source,tabs[index]||tabs[index-1]||null,cx);
  releaseState(doc);
  cx.notify();
}

function documentButton(view,source,doc) {
  const t=theme(), selected=view.s===doc;
  const dirty=doc.draft?.dirty, name=doc.path.split("/").pop();
  const id="document-"+doc.path;
  const dot=doc.draft?.conflict?t.ansi1:dirty?t.blocked:null;
  return h_flex().id(id).flex_1().min_w(0).max_w(196).h(28).pl(8).pr(3).gap(5)
    .items_center().rounded(7).cursor_pointer().text_size(12)
    .text_color(selected?t.accent:t.muted).tooltip(doc.path).accessibility_label(name)
    .when(selected,x=>x.bg(t.selected).font_medium())
    .when(!selected,x=>x.hover(y=>y.bg(t.hover).text_color(t.foreground)))
    .on_click((_,cx)=>activate(view,source,doc,cx))
    .when(!!dot,x=>x.child(div().size(6).flex_none().rounded_full().bg(dot)))
    .child(fileIcon(doc.path,16))
    .child(div().flex_1().min_w(0).truncate().text_ellipsis_middle().child(name))
    .child(h_flex().id("close-"+id).size(21).flex_none().rounded(5).items_center().justify_center()
      .hover(x=>x.bg(t.hover).text_color(t.foreground))
      .tooltip("关闭 · "+doc.path).accessibility_label("关闭 "+name)
      .on_click((_,cx)=>{cx.stop_propagation();closeDocument(view,source,doc,cx);})
      .child(icon("close",13)));
}

// Page the strip on narrow screens. New selections and resizes reveal the active tab.
export function documentStrip(view) {
  const source=view.pair[view.pair.active], tabs=source.tabs;
  if(!tabs?.length) return null;
  const available=view.width-56;
  const overflow=tabs.length*110>available;
  const count=overflow?Math.max(1,Math.floor((available-58)/110)):tabs.length;
  const active=tabs.indexOf(source.current);
  if(source.tabCount!==count || source.tabStart==null) {
    source.tabCount=count;
    source.tabStart=Math.max(0,Math.min(tabs.length-count,active-Math.floor(count/2)));
  }
  const start=source.tabStart;
  const page=(direction)=>source.tabStart=Math.min(tabs.length-count,Math.max(0,start+count*direction));
  const arrow=(direction,enabled)=>enabled
    ?action("tabs-"+direction,direction<0?"prevTab":"nextTab","",
      (direction<0?"前一组":"后一组")+" · 共 "+tabs.length+" 个文件",()=>page(direction))
    :div().w(27).flex_none();
  return h_flex().h(stripHeight).flex_none().px(10).gap(3).items_center()
    .child(action("browse-tabs","browse","","返回文件列表",cx=>activate(view,source,null,cx),view.s===source))
    .when(overflow,x=>x.child(arrow(-1,start>0)))
    .child(h_flex().flex_1().min_w(0).gap(3).children(tabs.slice(start,start+count)
      .map(doc=>documentButton(view,source,doc))))
    .when(overflow,x=>x.child(arrow(1,start+count<tabs.length)));
}
