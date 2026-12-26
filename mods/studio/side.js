import { visibleTitles } from "./titles.js";
import { openWorkspaceMenu } from "./workspace_menu.js";
import { workspaceLabel, workspaceCards } from "./workspace_motion.js";
import { todoTab } from "./todo_drop.js";
import { sleepRows, sleepButton, sleepMenu, autoControl } from "./dormancy.js";
import { frameTheme, sidebarColors, sidebarMetrics, sidebarGroupRow } from "./frame.js";
import { inboxList, inboxSignature, syncInbox } from "./inbox.js";
import { addWorkspace, launchWorkspace, orderedSpaces, pendingSpaces, visibleSpaces } from "./workspaces.js";
import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, theme, spaces, panes, terminals, focused, run, openOverlay, layout, shared, settings, checking, window as host } from "herdr";
import { action, icon, header, stateLabel } from "./ui.js";

function menu(tab,target) {
  openOverlay({mod:"studio-menu",kind:"popup",frame:"none",width:210,props:{tab,target}});
}

export function programIcon(program,size,color) {
  if(!program?.icon || program.shell) return icon("shell",size,color);
  const glyph=program.tint ? svg(program.icon).text_color(color) : image(program.icon);
  return glyph.size(size).flex_none();
}

function titleOf(p,tab,titles) {
  const raw=tab?.named?tab.name:p?.name||titles?.get(p?.terminal)||p?.title||"";
  const clean=raw.replace(/^[⠂⠐⠒⠔⠦⠶⠷⠿✳✻✽●○◐✢\s]+/u,"").trim();
  return !clean || clean===p?.terminal ? "终端 "+(tab?.index||"") : clean;
}

function statusMark(t,status) {
  if(status==="working") return icon("wait",14,t.working);
  if(status==="blocked") return icon("blocked",14,t.blocked);
  return div().size(6).rounded_full().bg(t[status]||t.dim);
}

function inboxStatus(status,terminal) {
  // Herdr can mark AGY as seen before the inbox observes the completion.
  // Only recover a confirmed report, never infer completion from idle.
  const report=terminal.report;
  if(status==="idle" && terminal.status==="done" && terminal.reported &&
    report?.state==="done" && (report.app==="antigravity" || report.app==="agy")) return "done";
  return status;
}

// Resolve by terminal address, including the machine prefix. A background
// helper has no pane. Walk from every pane, including unfocused splits.
function conversationTree(list,all,core,titles) {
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
  const running=[], seen=new Set(), conversations=new Map();
  const live=new Map(core.map(k=>[k.address,k]));
  const busy=status=>status==="working" || status==="blocked";
  for(const [terminal,pane] of attached) {
    const {space,tab,helpers}=tabs.get(pane.tab);
    const title=tab.panes>1 ? titleOf(pane,{index:tab.index},titles) : titleOf(pane,tab,titles);
    const entry={terminal,pane:pane.pane,status:pane.status,title,
      space:space.name,program:pane.program,active:space.active && tab.active && pane.focused};
    if(busy(pane.status)) running.push(entry);
    if(live.get(terminal)?.state==="live") conversations.set(terminal,entry);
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
        conversations.set(k.address,child);
        if(busy(k.status)) running.push(child);
        append(k.address,child.title,depth+1);
      }
    }
    append(terminal,title,1);
  }
  running.sort((a,b)=>Number(b.status==="blocked")-Number(a.status==="blocked"));
  for(const [address,entry] of conversations) {
    const k=live.get(address);
    const status=inboxStatus(entry.status,k);
    conversations.set(address,{...entry,status,created:k.created_ms??null,turn:k.turn??null});
  }
  return {tabs,running,conversations};
}

function liveConversations() {
  const all=panes();
  return conversationTree(visibleSpaces(spaces(),all),all,terminals()).conversations;
}

// The status block stays mounted even while the sidebar is hidden.
export function watchInbox(view,cx) {
  if(checking() || view.closed) return;
  const all=panes(), core=terminals(), report=agents();
  const sig=inboxSignature(all,core,report);
  if(view.inboxRawSig===sig) return;
  view.inboxRawSig=sig;
  syncInbox(view,cx,conversationTree(visibleSpaces(spaces(),all),all,core).conversations,report);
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
      .child(frameAction(t,"cancel-helper","","取消","保留子对话",cancel))
      .child(frameAction(t,"end-helper","","关闭","结束子对话 "+item.terminal,()=>closeHelper(view,pending))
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
      .child(hover?frameAction(t,"close-"+item.terminal,"stopHelper","","关闭子对话 "+item.title,ask)
        .size(24).hover(x=>x.bg(t.ansi1+"15").text_color(t.ansi1)):statusMark(t,item.status||"idle")));
}

// Reserve a solid highlight for the selected conversation. Groups share one glass surface.
function frameAction(t,id,glyph,label,tip,fn) {
  return action(id,glyph,label,tip,fn,false,t);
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
    .child(h_flex().items_center().h(34).flex_none().px(8).gap(6).text_size(12)
      .font_semibold().text_color(t.muted)
      .child(icon("activity",15)).child("进行中").child(div().flex_1()).child(String(items.length)))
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
  const tree=layout(), win=host(), pref=settings();
  const t=frameTheme(theme(),pref);
  const area=tree?.children?.find(n=>n.id==="workspace");
  const lights=win?.platform==="macos" && !win.fullscreen && win.titlebar==="none" && tree?.traffic_lights;
  const zoom=pref.zoom||1;
  const padding=area?.padding||[0,0];
  const start=sidebarMetrics.leftInset+6;
  const offset=lights?Math.max(start,(lights[0]+73)/zoom-padding[1]):start;
  const hidden=area?.children?.find(n=>n.id==="preview")?.hidden || shared("studio.compact")?.active==="terminal";
  return h_flex().relative().size_full().items_center().pl(offset).pr(4).gap(5)
    .when(!!lights,x=>x.child(glass(lights,padding,zoom,win.active,pref.dark)))
    .child(image("mods/studio/herdr.png").w(26).h(26).flex_none())
    .child(div().flex_1().truncate().font_semibold().text_size(15).text_color(t.foreground).child("Herdr"))
    .child(frameAction(t,"toggle","togglePreview","",hidden?"显示文件预览":"收起文件预览",
      ()=>run("studio.preview")));
}

export function terminalHeader() {
  const t=theme(), f=focused(), all=panes(), p=all.find(x=>x.pane===f?.pane);
  const raw=spaces().find(x=>x.active);
  const space=raw && visibleSpaces([raw],all)[0];
  const tab=space?.tabs.find(x=>x.active);
  if(p?.mod==="studio-home" || space && !space.tabs.length) {
    return header()
      .child(div().flex_1().truncate().font_semibold().child(space?.name||"工作区"));
  }
  const name=p?.program?.name||p?.app||"终端";
  const state=stateLabel(p?.status);
  return header().child(programIcon(p?.program,17,t.accent))
    .child(div().flex_none().font_semibold().child(name))
    .child(div().flex_1().truncate().text_color(t.muted).child(titleOf(p,tab)))
    .when(!!state,x=>x.child(h_flex().flex_none().items_center().gap(5).text_size(12).text_color(t.muted)
      .child(div().size(6).rounded_full().bg(t[p.status]||t.dim)).child(state)))
    .when(!!p,x=>x.child(action("split","split","","向右拆分终端",
      ()=>run("pane.split",{direction:"right",pane:p.pane}))))
    .when(!!tab,x=>x.child(action("options","options","","管理当前对话",()=>menu("tab",{id:tab.id,space:f?.space??space?.id}))));
}

export function sidebar(view,cx) {
  const pref=settings(),t=frameTheme(theme(),pref);
  const compact=(view.sideWidth||218)<210 || (typeof window!=="undefined" && window.viewport_size().width/(pref.zoom||1)<1020);
  const all=panes(), list=orderedSpaces([...pendingSpaces(),...visibleSpaces(spaces(),all)]);
  const paneByTab=new Map(), paneRank=p=>p.focused?3:p.program?.agent?2:1;
  for(const x of all) {
    const prev=paneByTab.get(x.tab);
    if(!prev || paneRank(x)>paneRank(prev)) paneByTab.set(x.tab,x);
  }
  const colors=sidebarColors(pref.dark,t);
  const core=terminals(), titles=visibleTitles(core);
  const {tabs,running,conversations}=conversationTree(list,all,core,titles);
  const sleep=sleepRows();
  const current=focused()?.terminal;
  view.focusedHelper=current;
  const rows=[];
  const {listInset,buttonInset,actionWidth,rowGap,groupGap}=sidebarMetrics;
  const indent=buttonInset+actionWidth+rowGap;
  const countWidth=Math.max(2,...list.map(s=>String(s.tabs.length).length))*8;
  view.folded ??= new Map();
  for(const s of list) {
    const folded=view.folded.get(s.id) ?? !s.active;
    const group=v_flex().flex_none().w_full().gap(groupGap);
    const card={id:s.id,pinned:s.pinned,group,height:35};
    rows.push(card);
    group.child(sidebarGroupRow(s.id,colors,!view.workspaceDrag || !view.workspaceMoved)
      .on_mouse_down("left",()=>{if(!view.workspaceDrag) view.workspaceMoved=false;})
      .on_click((_,cx)=>{
        if(view.workspaceMoved) return;
        if(s.pending) return launchWorkspace(s);
        view.folded.set(s.id,s.active ? !folded : false);
        if(view.todoPanel) cx?.notify(view.todoPanel);
        if(!s.active) run("space.select",{id:s.id});
        cx.notify();
      })
      .on_mouse_down("right",()=>{view.workspaceMenuSource={id:s.id,at:Date.now()};openWorkspaceMenu(s.id);})
      .child(frameAction(t,"fold"+s.id,folded?"expand":"collapse","",folded?"展开对话":"收起对话",
        cx=>{view.folded.set(s.id,!folded);if(view.todoPanel) cx?.notify(view.todoPanel);})
        .size(actionWidth).active(x=>x.bg(colors.selected).text_color(colors.ink)))
      // Herdr's default UI face renders both weights alike on macOS.
      .when(s.pinned,x=>x.child(icon("pin",13,colors.marker)))
      .child(workspaceLabel(view,div().flex_1().min_w(0).truncate().font_family("Helvetica Neue")
        .font_weight(s.active?700:400).text_color(s.active?colors.marker:t.foreground).child(s.name),s))
      .child(div().w(countWidth).flex_none().text_center().text_size(12).text_color(t.muted)
        .child(folded || !s.tabs.length?String(s.tabs.length):""))
      .child(frameAction(t,"new"+s.id,"newSession","","在 "+s.name+" 新建对话或终端",()=>launchWorkspace(s))
        .size(actionWidth).active(x=>x.bg(colors.selected).text_color(colors.ink))));
    if(folded) continue;
    if(!s.tabs.length) {
      card.height+=33;
      group.child(h_flex().id("empty-"+s.id).h(31).pl(indent).gap(7).items_center().rounded(7)
        .cursor_pointer().text_size(12).text_color(t.muted).hover(x=>x.bg(colors.hover).text_color(t.accent))
        .on_click(()=>launchWorkspace(s)).child(icon("newSession",14)).child("新建对话或终端"));
    }
    for(const tab of s.tabs) {
      card.height+=35;
      const p=paneByTab.get(tab.id);
      const active=s.active && tab.active, title=titleOf(p,tab,titles);
      const row=sleep.get(p?.terminal);
      const detail=[title,p?.program?.name,row?.sleeping?"已休眠":stateLabel(tab.status)].filter(Boolean).join(" · ");
      group.child(todoTab(view,h_flex().id(tab.id).h(33).flex_none().items_center().gap(rowGap)
        .pl(indent).pr(tab.status?buttonInset:9)
        .rounded(7).cursor_pointer().when(active,x=>x.bg(colors.selected))
        .hover(x=>x.bg(active?colors.selected:colors.hover)).tooltip(detail+"\n双击重命名，右键管理对话")
        .on_mouse_down("right",()=>menu("tab",{id:tab.id,space:s.id}))
        .on_mouse_down("left",e=>{if(e.click_count===2) run("tab.rename",{id:tab.id});})
        .on_hover((inside,cx)=>{
          if(!row || view.todoDrag) return;
          if(inside) view.overSleep=row.id;
          else if(view.overSleep===row.id) view.overSleep=null;
          cx.notify();
        })
        .on_click(()=>run("tab.select",{id:tab.id}))
        .child(programIcon(p?.program,16,active?colors.ink:t.muted))
        .child(div().flex_1().min_w(0).truncate().text_color(active?colors.ink:t.foreground)
          .when(active,x=>x.font_medium()).child(title))
        .when(!!row || !!tab.status,x=>x.child(h_flex().w(actionWidth).flex_none().items_center().justify_center()
          .child(row?sleepButton(view,row,t,statusMark(t,tab.status)):statusMark(t,tab.status)))),tab.id,t));
      if(row && view.sleepMenu===row.key && !row.sleeping) {card.height+=56;group.child(sleepMenu(view,row,t));}
      for(const item of tabs.get(tab.id).helpers) {
        card.height+=31;
        group.child(helperRow(view,item,t,colors,indent,buttonInset,actionWidth));
        const pending=view.confirmHelper;
        if(pending && pending.terminal===item.terminal && pending.parent===item.parent &&
          pending.created===item.created) {card.height+=86;group.child(helperConfirmation(view,item,t));}
      }
    }
  }
  const cards=workspaceCards(view,rows,t,colors,cx);
  return v_flex().size_full().text_size(13).text_color(t.foreground)
    .pl(sidebarMetrics.leftInset).id("studio-sidebar").on_size_change((size,cx)=>{
      const width=size.width/(pref.zoom||1)-sidebarMetrics.leftInset;
      if(width!==view.sideWidth) {
        view.sideWidth=width;
        if(view.todoPanel) cx.notify(view.todoPanel);
        cx.notify();
      }
    })
    .when(running.length>0,x=>x.child(activityList(t,running,colors)))
    .child(inboxList(view,t,colors,conversations,liveConversations,visit))
    .child(h_flex().pl(13).pr(listInset+buttonInset).h(34).items_center().gap(6)
      .child(icon("workspaces",15,t.muted))
      .child(div().flex_1().text_size(12).font_semibold().text_color(t.muted).child("工作区"))
      .child(frameAction(t,"folder","addWorkspace",compact?"":"添加","选择文件夹作为新工作区",cx=>cx.spawn(()=>addWorkspace(view)))))
    .child(v_flex().id("sidebar-main").flex_1().min_h(0)
      .on_size_change((size,cx)=>{
        const h=Math.round(size.height/(pref.zoom||1));
        if(h>0 && h!==view.sidebarMainHeight) {
          view.sidebarMainHeight=h;
          if(view.todoPanel) cx.notify(view.todoPanel);
        }
      })
      .child(cards)
      .when(!!view.todoPanel,x=>x.child(view.todoPanel)))
    .child(h_flex().h(42).items_center().px(2)
      .child(frameAction(t,"settings","settings",compact?"":"设置","设置",()=>openOverlay({mod:"studio",kind:"popup",frame:"none",width:210,props:{part:"settings-menu"}})))
      .child(div().flex_1())
      .when(sleep.size>0,x=>x.child(autoControl(t,compact)))
      .child(frameAction(t,"help","help",compact?"":"帮助","快捷键与帮助",()=>run("app.help"))));
}
