import { pendingSpaces, removePending, workspaceFolder } from "./workspaces.js";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, panes, knownAgents, run, closeOverlay, theme, notify } from "herdr";
import { programIcon } from "./side.js";
import { icon } from "./ui.js";

// The native new-menu resolves the active space at render time. A sidebar
// popup can belong to a different machine, even while that space is folded.
function target(view) {
  return spaces().find(s=>s.id===view.spaceId && s.machine===view.machine)
    || pendingSpaces().find(s=>s.id===view.spaceId && s.machine===view.machine);
}

export function initLaunch(view,options,cx) {
  view.spaceId=options.space;
  view.machine=options.machine;
  view.overlay=options.overlay;
  view.handle=cx.focus_handle();
  view.handle.focus();
  view.agents=[];
  const space=target(view);
  if(!space) return;
  // Keep the path visible in the menu and the path used by tab.new identical.
  view.folder=workspaceFolder(space,panes());
  cx.spawn(async cx=>{
    try {
      const agents=await knownAgents({on:view.machine});
      view.agents=agents.filter(a=>a.installed && a.run?.length);
    } catch { view.failed=true; }
    view.loaded=true;
    if(!view.closed) cx.notify();
  });
}

function start(view,agent) {
  if(view.started || view.closed) return;
  const space=target(view);
  view.started=true;
  closeOverlay(view.overlay);
  if(!space) return notify({title:"目标工作区已关闭",level:"warning"});
  // The system folder picker is local even if a remote tab has focus.
  const args=space.pending?{machine:"",folder:view.folder}:{space:space.id,folder:view.folder};
  if(agent) args.argv=agent.run;
  if(space.pending) {
    run("space.new",args);
    removePending(space.id);
  } else run("tab.new",args);
}

export function launchMenu(view) {
  const t=theme(), space=target(view), agents=view.agents;
  const message=view.failed?"无法读取可用的 Agent":view.loaded?"未检测到已安装的 Agent":"正在检查可用的 Agent…";
  const row=(id,glyph,name,fn,hint="")=>h_flex().id(id).h(34).flex_none().px(10).gap(10)
    .items_center().rounded(7).cursor_pointer().hover(x=>x.bg(t.selected))
    .on_click(fn).child(glyph)
    .child(div().flex_1().min_w(0).truncate().child(name))
    .child(div().text_size(11).text_color(t.muted).child(hint));
  const menu=v_flex().id("studio-launch").w_full().min_h(0).p(6).bg(t.popover)
    .text_size(13).text_color(t.foreground).track_focus(view.handle);
  if(!space) return menu.h(52).justify_center().px(12).child("目标工作区已关闭");
  return menu.h(109+34*Math.max(1,Math.min(9,agents.length))+(space.pending?34:0))
    .on_key_down((e,cx)=>{
      if(e.modifiers.control || e.modifiers.platform || e.modifiers.alt || !/^[1-9]$/.test(e.key)) return;
      const agent=agents[Number(e.key)-1];
      if(agent) { cx.stop_propagation();start(view,agent); }
    })
    .child(h_flex().h(32).flex_none().px(10).gap(8).items_center().text_size(12).text_color(t.muted)
      .child(icon(space.machine?"globe":"folder",14,t.muted))
      .child(div().flex_1().min_w(0).truncate().tooltip(space.name).child(space.name))
      .child("新对话"))
    .child(div().h(20).flex_none().px(10).text_size(11).text_color(t.muted)
      .truncate().text_ellipsis_start().tooltip(view.folder||"主目录").child(view.folder||"主目录"))
    .child(v_flex().id("studio-agents").flex_1().min_h(0).overflow_y_scrollbar()
      .children(agents.map((a,i)=>row("launch-"+a.key,programIcon(a,16,t.foreground),a.name,
        ()=>start(view,a),i<9?String(i+1):"")))
      .when(!agents.length,x=>x.child(div().px(10).py(7).text_size(12).text_color(t.muted).child(message))))
    .child(div().h(1).flex_none().mx(7).my(5).bg(t.border))
    .child(row("launch-terminal",icon("terminal",16,t.muted),"终端",()=>start(view)))
    .when(space.pending===true,x=>x.child(row("remove-pending",icon("x",16,t.muted),"移除工作区",()=>{
      if(view.started || view.closed) return;
      view.closed=true;
      closeOverlay(view.overlay);
      removePending(space.id);
    })));
}
