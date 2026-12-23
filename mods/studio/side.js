import { visibleSpaces } from "./workspaces.js";
import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, spaces, panes, terminals, focused, run, openOverlay, pickFolder, layout, shared, settings, window as host } from "herdr";
import { action, icon, header, stateLabel } from "./ui.js";

function menu(tab,target) {
  openOverlay({mod:"studio-menu",kind:"popup",frame:"none",width:210,props:{tab,target}});
}

export function programIcon(program,size,color) {
  if(!program?.icon || program.shell) return icon("terminal",size,color);
  const glyph=program.tint ? svg(program.icon).text_color(color) : image(program.icon);
  return glyph.size(size).flex_none();
}

function titleOf(p,tab) {
  const raw=tab?.named?tab.name:p?.name||p?.title||"";
  const clean=raw.replace(/^[⠂⠐⠒⠔⠦⠶⠷⠿✳✻✽●○◐✢\s]+/u,"").trim();
  return !clean || clean===p?.terminal ? "终端 "+(tab?.index||"") : clean;
}

function statusMark(t,status) {
  if(status==="working") return icon("loader",14,t.working).spin(900);
  if(status==="blocked") return icon("triangle-alert",14,t.blocked);
  return div().size(6).rounded_full().bg(t[status]||t.dim);
}

// Resolve by terminal address, including the machine prefix. A background
// helper has no pane. Walk from every pane, including unfocused splits.
function conversationTree(list,all,core) {
  const tabs=new Map(), attached=new Map(), children=new Map();
  for(const space of list) {
    for(const tab of space.tabs) tabs.set(tab.id,{space,tab,helpers:[]});
  }
  for(const pane of all) {
    if(pane.terminal && tabs.has(pane.tab)) attached.set(pane.terminal,pane);
  }
  for(const k of core) {
    if(k.state!=="live" || !k.parent || !k.address || k.parent===k.address) continue;
    if(!children.has(k.parent)) children.set(k.parent,[]);
    children.get(k.parent).push(k);
  }
  const running=[], seen=new Set();
  const busy=status=>status==="working" || status==="blocked";
  for(const [terminal,pane] of attached) {
    const {space,tab,helpers}=tabs.get(pane.tab);
    const title=tab.panes>1 ? titleOf(pane,{index:tab.index}) : titleOf(pane,tab);
    if(busy(pane.status)) running.push({terminal,pane:pane.pane,status:pane.status,title,
      space:space.name,program:pane.program,active:space.active && tab.active && pane.focused});
    function append(parent,parentTitle,depth) {
      for(const k of children.get(parent)||[]) {
        if(seen.has(k.address) || k.address===terminal) continue;
        seen.add(k.address);
        const ownPane=attached.get(k.address);
        const child={terminal:k.address,pane:ownPane?.pane,status:k.status,parent,created:k.created_ms,
          title:k.name || k.title || k.template || k.address,program:k.program,
          space:space.name,helper:true,parentTitle,depth};
        helpers.push(child);
        // A helper kept as a tab has its own activity and descendants there.
        if(ownPane) continue;
        if(busy(k.status)) running.push(child);
        append(k.address,child.title,depth+1);
      }
    }
    append(terminal,title,1);
  }
  running.sort((a,b)=>Number(b.status==="blocked")-Number(a.status==="blocked"));
  return {tabs,running};
}

function visit(item) {
  if(item.pane) run("pane.focus",{pane:item.pane});
  else run("terminal.peek",{terminal:item.terminal});
}

function closeHelper(view,item) {
  if(view.confirmHelper!==item) return;
  view.confirmHelper=null;
  const current=terminals().find(k=>k.address===item.terminal);
  if(!current || current.state!=="live" || !item.parent || current.parent!==item.parent ||
    current.created_ms!==item.created) return;
  run("terminal.kill",{terminal:item.terminal});
}

function helperConfirmation(view,item,t) {
  const pending=view.confirmHelper;
  const cancel=()=>{view.confirmHelper=null;};
  const warning=stateLabel(item.status)||"在线";
  return v_flex().id("confirm-helper-"+item.terminal).flex_none().mx(5).p(8).gap(5)
    .rounded(8).bg(t.surface).shadow_sm().text_size(12)
    .on_mouse_down_out((_,cx)=>{cancel();cx.notify();})
    .child(div().truncate().tooltip(item.title).font_semibold().child("关闭 "+item.title+"？"))
    .child(div().text_color(t.muted).child(warning+" · 将结束该助手及其下属任务"))
    .child(h_flex().justify_end().gap(4)
      .child(action("cancel-helper","","取消","保留子对话",cancel))
      .child(action("end-helper","","关闭","结束子对话 "+item.terminal,()=>closeHelper(view,pending))
        .bg(t.ansi1+"15").text_color(t.ansi1)));
}

function helperRow(view,item,t,colors,indent,buttonInset,actionWidth) {
  const detail=[item.parentTitle+" → "+item.title,item.program?.name,stateLabel(item.status),
    item.terminal].filter(Boolean).join(" · ");
  const ask=()=>{view.confirmHelper=item;};
  const hover=view.overHelper===item.terminal;
  const selected=view.focusedHelper===item.terminal;
  return h_flex().id("helper-"+item.terminal).h(29).flex_none().items_center().gap(5)
    .pl(indent+8+Math.min(3,item.depth-1)*16).pr(buttonInset).rounded(7).cursor_pointer()
    .text_size(12).text_color(t.foreground).tooltip(detail).accessibility_label(detail)
    .when(selected,x=>x.bg(colors.selected))
    .hover(x=>x.bg(selected?colors.selected:colors.hover)).on_click(()=>visit(item))
    .on_hover((inside,cx)=>{
      if(inside) view.overHelper=item.terminal;
      else if(view.overHelper===item.terminal) view.overHelper=null;
      cx.notify();
    })
    .on_mouse_down("right",(_,cx)=>{cx.stop_propagation();ask();cx.notify();})
    .child(div().flex_none().w(10).h(12).mb(11).border_l(1).border_b(1).rounded_bl(4).border_color(t.dim))
    .child(programIcon(item.program,14,t.muted))
    .child(div().flex_1().min_w(0).truncate().child(item.title))
    .child(h_flex().w(actionWidth).flex_none().items_center().justify_center()
      .child(hover?action("close-"+item.terminal,"x","","关闭子对话 "+item.title,ask)
        .size(24).hover(x=>x.bg(t.ansi1+"15").text_color(t.ansi1)):statusMark(t,item.status||"idle")));
}

// Reserve a solid highlight for the selected conversation. Groups share one glass surface.
function sidebarColors(dark) {
  return dark ? {
    line:"#a0b4d332", current:"#ffffff0e", button:"#ffffff13",
    selected:"#2d4870", ink:"#e3efff", hover:"#293448", marker:"#9fc5ff",
  } : {
    line:"#4058822b", current:"#ffffff73", button:"#ffffffc4",
    selected:"#c9defb", ink:"#173f7a", hover:"#dce4ef", marker:"#285caa",
  };
}

function activityList(t,items,colors) {
  const rows=items.map(item=>{
    const label=stateLabel(item.status);
    const source=item.space+(item.helper?" · "+item.parentTitle:"");
    const detail=[item.title,source,item.program?.name,label].filter(Boolean).join(" · ");
    return v_flex().id("running-"+item.terminal).h(52).flex_none().px(9).gap(4)
      .justify_center().rounded(8).cursor_pointer().bg(colors.current)
      .hover(x=>x.bg(colors.hover)).tooltip(detail).accessibility_label(detail)
      .on_click(()=>visit(item))
      .child(h_flex().items_center().gap(7)
        .child(programIcon(item.program,16,t.foreground))
        .child(div().flex_1().min_w(0).truncate().font_medium().child(item.title)))
      .child(h_flex().items_center().pl(23).gap(5).text_size(12)
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(source))
        .child(statusMark(t,item.status))
        .child(div().flex_none().font_medium().text_color(t[item.status]).child(label)));
  });
  return v_flex().px(5).min_h(0)
    .child(h_flex().items_center().h(30).flex_none().px(8).gap(6).text_size(12)
      .font_semibold().text_color(t.muted)
      .child("进行中").child(String(items.length)))
    .child(v_flex().id("running-list").min_h(0).h(Math.min(3,rows.length)*56)
      .gap(4).overflow_y_scrollbar().children(rows));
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
  const hidden=area?.children?.find(n=>n.id==="preview")?.hidden || shared("studio.compact")?.active==="terminal";
  return h_flex().relative().size_full().items_center().pl(offset).pr(4).gap(5)
    .when(!!lights,x=>x.child(glass(lights,padding,zoom,win.active,pref.dark)))
    .child(image("mods/studio/herdr.png").w(26).h(26).flex_none())
    .child(div().flex_1().truncate().font_semibold().text_size(15).text_color(t.foreground).child("Herdr"))
    .child(action("toggle","panel-right","",hidden?"显示文件预览":"收起文件预览",
      ()=>run("studio.preview")));
}

export function terminalHeader() {
  const t=theme(), f=focused(), p=panes().find(x=>x.pane===f?.pane);
  const space=visibleSpaces(spaces(),panes()).find(x=>x.active);
  const tab=space?.tabs.find(x=>x.active);
  if(p?.mod==="studio-home" || space && !space.tabs.length) {
    return header().child(icon(space?.machine?"globe":"folder",17,t.accent))
      .child(div().flex_1().truncate().font_semibold().child(space?.name||"工作区"));
  }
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
  const t=theme(), all=panes(), list=visibleSpaces(spaces(),all);
  const activeSpace=list.find(s=>s.active);
  const launch=s=>openOverlay({mod:"studio",kind:"popup",frame:"none",width:254,height:415,
    props:{part:"launch",space:s.id,machine:s.machine}});
  const colors=sidebarColors(settings().dark);
  const {tabs,running}=conversationTree(list,all,terminals());
  const current=focused()?.terminal;
  view.focusedHelper=current;
  const rows=[];
  const listInset=5, buttonInset=6, actionWidth=27, rowGap=4;
  const indent=buttonInset+actionWidth+rowGap;
  const countWidth=Math.max(2,...list.map(s=>String(s.tabs.length).length))*8;
  view.folded ??= new Map();
  for(const s of list) {
    const folded=view.folded.get(s.id) ?? !s.active;
    if(rows.length) rows.push(div().h(1).flex_none().mx(8).my(3).bg(colors.line));
    const group=v_flex().flex_none().w_full().gap(2);
    rows.push(group);
    group.child(h_flex().id(s.id).h(35).px(buttonInset).flex_none().items_center().rounded(7).gap(rowGap)
      .cursor_pointer().hover(x=>x.bg(colors.hover))
      .on_click((_,cx)=>{
        view.folded.set(s.id,s.active ? !folded : false);
        if(!s.active) run("space.select",{id:s.id});
        cx.notify();
      })
      .on_mouse_down("right",()=>menu("space",{id:s.id}))
      .child(action("fold"+s.id,folded?"chevron-right":"chevron-down","",folded?"展开对话":"收起对话",
        ()=>view.folded.set(s.id,!folded))
        .size(actionWidth).active(x=>x.bg(colors.selected).text_color(colors.ink)))
      .child(icon(s.machine?"globe":"folder",16,s.active?colors.marker:t.muted))
      // Herdr's default UI face renders both weights alike on macOS.
      .child(div().flex_1().min_w(0).truncate().font_family("Helvetica Neue").font_weight(s.active?700:400)
        .text_color(s.active?colors.marker:t.foreground).child(s.name))
      .child(div().w(countWidth).flex_none().text_center().text_size(12).text_color(t.muted)
        .child(folded || !s.tabs.length?String(s.tabs.length):""))
      .child(action("new"+s.id,"plus","","在 "+s.name+" 新建对话或终端",()=>launch(s))
        .size(actionWidth).active(x=>x.bg(colors.selected).text_color(colors.ink))));
    if(folded) continue;
    if(!s.tabs.length) {
      group.child(h_flex().id("empty-"+s.id).h(31).pl(indent).gap(7).items_center().rounded(7)
        .cursor_pointer().text_size(12).text_color(t.muted).hover(x=>x.bg(colors.hover).text_color(t.accent))
        .on_click(()=>launch(s)).child(icon("message-square-plus",14)).child("新建对话或终端"));
    }
    for(const tab of s.tabs) {
      const p=all.find(x=>x.tab===tab.id && x.focused)
        || all.find(x=>x.tab===tab.id && x.program?.agent) || all.find(x=>x.tab===tab.id);
      const active=s.active && tab.active, title=titleOf(p,tab);
      const detail=[title,p?.program?.name,stateLabel(tab.status)].filter(Boolean).join(" · ");
      group.child(h_flex().id(tab.id).h(33).flex_none().items_center().gap(rowGap)
        .pl(indent).pr(tab.status?buttonInset:9)
        .rounded(7).cursor_pointer().when(active,x=>x.bg(colors.selected))
        .hover(x=>x.bg(active?colors.selected:colors.hover)).tooltip(detail+"\n双击重命名，右键管理对话")
        .on_mouse_down("right",()=>menu("tab",{id:tab.id,space:s.id}))
        .on_mouse_down("left",e=>{if(e.click_count===2) run("tab.rename",{id:tab.id});})
        .on_click(()=>run("tab.select",{id:tab.id}))
        .child(programIcon(p?.program,16,active?colors.ink:t.muted))
        .child(div().flex_1().min_w(0).truncate().text_color(active?colors.ink:t.foreground)
          .when(active,x=>x.font_medium()).child(title))
        .when(!!tab.status,x=>x.child(h_flex().w(actionWidth).flex_none().items_center().justify_center()
          .child(statusMark(t,tab.status)))));
      for(const item of tabs.get(tab.id).helpers) {
        group.child(helperRow(view,item,t,colors,indent,buttonInset,actionWidth));
        const pending=view.confirmHelper;
        if(pending && pending.terminal===item.terminal && pending.parent===item.parent &&
          pending.created===item.created) group.child(helperConfirmation(view,item,t));
      }
    }
  }
  return v_flex().size_full().text_size(13).text_color(t.foreground)
    .child(div().px(5).py(8).child(h_flex().id("agent").h(35).w_full().gap(7).rounded(9)
      .items_center().justify_center().bg(colors.button).text_color(colors.ink).font_semibold()
      .border_1().border_color(colors.line).cursor_pointer().hover(x=>x.bg(colors.hover))
      .on_click(()=>activeSpace && !activeSpace.tabs.length?launch(activeSpace):
        openOverlay({mod:"studio-new-menu",kind:"popup",frame:"none",width:250,height:512}))
      .child(icon("message-square-plus",16,colors.marker))
      .child("新对话")))
    .when(running.length>0,x=>x.child(activityList(t,running,colors)))
    .child(h_flex().pl(13).pr(listInset+buttonInset).h(38).items_center()
      .child(div().flex_1().text_size(12).font_semibold().text_color(t.muted).child("工作区"))
      .child(action("folder","plus","添加","选择文件夹作为新工作区",cx=>cx.spawn(async()=>{
        const folder=await pickFolder();
        if(folder) run("space.new",{folder});
      }))))
    .child(v_flex().id("workspace-list").flex_1().min_h(0).overflow_y_scrollbar().px(listInset).children(rows))
    .child(h_flex().h(42).items_center().px(2)
      .child(action("settings","sliders-horizontal","设置","打开 Herdr 设置",()=>run("app.settings")))
      .child(div().flex_1())
      .child(action("help","circle-help","","快捷键与帮助",()=>run("app.help"))));
}
