import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, spaces, panes, focused, run, openOverlay, pickFolder, layout, settings, window as host } from "herdr";
import { action, icon, header, stateLabel } from "./ui.js";

function menu(tab,target) {
  openOverlay({mod:"menu",kind:"popup",width:210,props:{tab,target}});
}

function programIcon(program,size,color) {
  if(!program?.icon || program.shell) return icon("terminal",size,color);
  const glyph=program.tint ? svg(program.icon).text_color(color) : image(program.icon);
  return glyph.size(size).flex_none();
}

function titleOf(p,tab) {
  const raw=tab?.named?tab.name:p?.name||p?.title||"";
  const clean=raw.replace(/^[⠂⠐⠒⠔⠦⠶⠷⠿✳✻✽●○◐✢\s]+/u,"").trim();
  return !clean || clean===p?.terminal ? "终端 "+(tab?.index||"") : clean;
}

// The OS owns all three buttons. Only paint the backing, with no hit targets.
// Native coordinates stay fixed in points while layout padding follows UI zoom.
function glass(lights,padding,zoom,active,dark) {
  const [x,y]=lights;
  const [top,left]=padding;
  const fill=dark?(active?"#ffffff21":"#ffffff12"):(active?"#ffffff82":"#ffffff4d");
  const rim=dark?(active?"#ffffff42":"#ffffff22"):(active?"#ffffffd0":"#ffffff89");
  return div().absolute().left((x-8)/zoom-left).top((y-7)/zoom-top)
    .w(70/zoom).h(30/zoom).rounded_full().bg(fill).border_1().border_color(rim)
    .when(active,el=>el.shadow_sm())
    .child(div().absolute().top(0).left(12/zoom).w(44/zoom).h(1/zoom)
      .rounded_full().bg(dark?"#ffffff25":"#ffffff8c"));
}

export function brand() {
  const t=theme();
  const tree=layout(), win=host(), pref=settings();
  const area=tree?.children?.find(n=>n.id==="workspace");
  const lights=win?.platform==="macos" && !win.fullscreen && win.titlebar==="none" && tree?.traffic_lights;
  const zoom=pref.zoom||1;
  const padding=area?.padding||[0,0];
  const offset=lights?Math.max(6,(lights[0]+73)/zoom-padding[1]):6;
  const hidden=area?.children?.find(n=>n.id==="preview")?.hidden;
  return h_flex().relative().size_full().items_center().pl(offset).pr(4).gap(5)
    .when(!!lights,x=>x.child(glass(lights,padding,zoom,win.active,pref.dark)))
    .child(image("mods/studio/herdr.png").w(26).h(26).flex_none())
    .child(div().flex_1().truncate().font_semibold().text_size(15).text_color(t.foreground).child("Herdr"))
    .child(action("toggle","panel-right","",hidden?"显示文件预览":"收起文件预览",
      ()=>run("studio.preview")));
}

export function terminalHeader() {
  const t=theme(), f=focused(), p=panes().find(x=>x.pane===f?.pane);
  const tab=spaces().find(x=>x.active)?.tabs.find(x=>x.active);
  const name=p?.program?.name||p?.app||"终端";
  const state=stateLabel(p?.status);
  return header().child(programIcon(p?.program,17,t.accent))
    .child(div().flex_none().font_semibold().child(name))
    .child(div().flex_1().truncate().text_color(t.muted).child(titleOf(p,tab)))
    .when(!!state,x=>x.child(h_flex().flex_none().items_center().gap(5).text_size(12).text_color(t.muted)
      .child(div().size(6).rounded_full().bg(t[p.status]||t.dim)).child(state)))
    .when(!!p,x=>x.child(action("split","columns","","向右拆分终端",
      ()=>run("pane.split",{direction:"right",pane:p.pane}))))
    .when(!!tab,x=>x.child(action("options","more","","管理当前对话",()=>menu("tab",{id:tab.id,space:f?.space}))));
}

export function sidebar(view) {
  const t=theme(), all=panes(), list=spaces();
  const rows=[];
  const countWidth=Math.max(2,...list.map(s=>String(s.tabs.length).length))*8;
  view.folded ??= new Map();
  for(const s of list) {
    const folded=view.folded.get(s.id) ?? !s.active;
    rows.push(h_flex().id(s.id).h(38).flex_none().items_center().rounded(8).gap(5)
      .cursor_pointer().hover(x=>x.bg(t.hover))
      .on_click((_,cx)=>{
        view.folded.set(s.id,s.active ? !folded : false);
        if(!s.active) run("space.select",{id:s.id});
        cx.notify();
      })
      .on_mouse_down("right",()=>menu("space",{id:s.id}))
      .child(action("fold"+s.id,folded?"chevron-right":"chevron-down","",folded?"展开对话":"收起对话",
        ()=>view.folded.set(s.id,!folded)))
      .child(icon(s.machine?"globe":"folder",16,s.active?t.foreground:t.muted))
      .child(div().flex_1().min_w(0).truncate().font_semibold().child(s.name))
      .child(div().w(countWidth).flex_none().text_center().text_size(12).text_color(t.foreground)
        .child(folded?String(s.tabs.length):""))
      .child(action("new"+s.id,"plus","","在 "+s.name+" 新建终端",()=>run("tab.new",{space:s.id}))));
    if(folded) continue;
    for(const tab of s.tabs) {
      const p=all.find(x=>x.tab===tab.id && x.focused)
        || all.find(x=>x.tab===tab.id && x.program?.agent) || all.find(x=>x.tab===tab.id);
      const active=s.active && tab.active, title=titleOf(p,tab);
      const detail=[title,p?.program?.name,stateLabel(tab.status)].filter(Boolean).join(" · ");
      rows.push(h_flex().id(tab.id).h(36).flex_none().items_center().gap(8).pl(20).pr(12)
        .rounded(8).cursor_pointer().when(active,x=>x.bg(t.selected))
        .hover(x=>x.bg(active?t.selected:t.hover)).tooltip(detail+"\n双击重命名，右键管理对话")
        .on_mouse_down("right",()=>menu("tab",{id:tab.id,space:s.id}))
        .on_mouse_down("left",e=>{if(e.click_count===2) run("tab.rename",{id:tab.id});})
        .on_click(()=>run("tab.select",{id:tab.id}))
        .child(programIcon(p?.program,15,active?t.accent:t.muted))
        .child(div().flex_1().truncate().text_color(active?t.accent:t.foreground).when(active,x=>x.font_medium()).child(title))
        .when(!!tab.status,x=>x.child(div().size(6).rounded_full().bg(t[tab.status]||t.dim))));
    }
  }
  return v_flex().size_full().text_size(13).text_color(t.foreground)
    .child(div().px(5).py(8).child(h_flex().id("agent").h(36).w_full().gap(7).rounded(9)
      .items_center().justify_center().bg(t.accent).text_color(t.surface).font_semibold()
      .cursor_pointer().hover(x=>x.opacity(.88))
      .on_click(()=>openOverlay({mod:"new-menu",kind:"popup",width:250,height:512}))
      .child("新对话")))
    .child(h_flex().px(8).h(40).items_center()
      .child(div().flex_1().text_size(12).font_medium().text_color(t.foreground).child("工作区"))
      .child(action("folder","plus","添加","选择文件夹作为新工作区",cx=>cx.spawn(async()=>{
        const folder=await pickFolder();
        if(folder) run("space.new",{folder});
      }))))
    .child(v_flex().id("workspace-list").flex_1().min_h(0).overflow_y_scrollbar().px(3).gap(2).children(rows))
    .child(h_flex().h(42).items_center().px(2)
      .child(action("settings","sliders-horizontal","设置","打开 Herdr 设置",()=>run("app.settings")))
      .child(div().flex_1())
      .child(action("help","circle-help","","快捷键与帮助",()=>run("app.help"))));
}
