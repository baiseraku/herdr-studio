import { pendingSpaces, removePending, workspaceFolder } from "./workspaces.js";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, panes, knownAgents, run, closeOverlay, theme, notify } from "herdr";
import { programIcon } from "./side.js";
import { openTrees, treeMenu } from "./tree_menu.js";
import { prepareTree } from "./worktrees.js";
import { icon } from "./ui.js";

// The native new-menu resolves the active space at render time. A sidebar
// popup can belong to a different machine, even while that space is folded.
function target(view) {
  return spaces().find(s=>s.id===view.spaceId && (s.machine||null)===(view.machine||null))
    || pendingSpaces().find(s=>s.id===view.spaceId && (s.machine||null)===(view.machine||null));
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
  view.folder??=workspaceFolder(space,panes());
  cx.spawn(async cx=>{
    try {
      const agents=await knownAgents({on:view.machine});
      view.agents=agents.filter(a=>a.installed && a.run?.length);
    } catch { view.failed=true; }
    view.loaded=true;
    if(!view.closed) cx.notify();
  });
}

function start(view,agent,cx) {
  if(view.started || view.closed || view.preparing || view.treePicker) return;
  if(!view.tree) return launch(view,agent,view.folder);
  const selection=view.tree;
  view.preparing=true;
  cx.notify();
  cx.spawn(async cx=>{
    const valid=()=>!view.closed && view.valid() && !!target(view);
    try {
      const folder=await prepareTree(selection,valid);
      if(valid()) launch(view,agent,folder);
      else if(selection.create) notify({title:"工作树已创建，未启动对话",body:folder,level:"warning"});
    } catch(e) {
      notify({title:"无法从工作树启动",body:e.message,level:"warning"});
    } finally {
      view.preparing=false;
      if(!view.closed && !view.started) cx.notify();
    }
  });
}

function launch(view,agent,folder) {
  if(view.started || view.closed) return;
  const space=target(view);
  view.started=true;
  closeOverlay(view.overlay);
  if(!space) return notify({title:"目标工作区已关闭",level:"warning"});
  // The system folder picker is local even if a remote tab has focus.
  const args=space.pending?{machine:"",folder}:{space:space.id,folder};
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
  if(view.valid && !view.valid()) return menu.h(64).justify_center().px(10).child("目标已变化，请重新打开分支菜单");
  if(view.treePicker) return treeMenu(view,menu);
  if(view.preparing) return menu.h(84).gap(8).items_center().justify_center()
    .child(icon("wait",17,t.accent))
    .child(view.tree.create?"正在创建工作树…":"正在核对工作树…");
  const path=view.tree?.path||view.folder||"主目录";
  const choice=view.tree && (view.tree.create?"新建 · ":"使用 · ")+(view.tree.branch||view.tree.label);
  return menu.h((view.tree?145:109)+34*Math.max(1,Math.min(view.tree?6:9,agents.length))+(space.pending?34:0))
    .on_key_down((e,cx)=>{
      if(e.modifiers.control || e.modifiers.platform || e.modifiers.alt || !/^[1-9]$/.test(e.key)) return;
      const agent=agents[Number(e.key)-1];
      if(agent) { cx.stop_propagation();start(view,agent,cx); }
    })
    .child(h_flex().h(32).flex_none().px(10).gap(8).items_center().text_size(12).text_color(t.muted)
      .child(div().flex_1().min_w(0).truncate().tooltip(space.name).child(space.name))
      .child("新对话"))
    .child(div().h(20).flex_none().px(10).text_size(11).text_color(t.muted)
      .truncate().text_ellipsis_start().tooltip(path).child(path))
    .when(!!view.tree,x=>x.child(row("launch-tree",icon("worktree",16,t.accent),choice,
      (_,cx)=>openTrees(view,cx),"更改")
      .tooltip("新建或使用已有 Git 工作树，选择程序后启动")
      .bg(t.selected).text_color(t.accent)))
    .child(v_flex().id("studio-agents").flex_1().min_h(0).overflow_y_scrollbar()
      .children(agents.map((a,i)=>row("launch-"+a.key,programIcon(a,16,t.foreground),a.name,
        (_,cx)=>start(view,a,cx),i<9?String(i+1):"")))
      .when(!agents.length,x=>x.child(div().px(10).py(7).text_size(12).text_color(t.muted).child(message))))
    .child(div().h(1).flex_none().mx(7).my(5).bg(t.border))
    .child(row("launch-terminal",icon("shell",16,t.muted),"终端",(_,cx)=>start(view,null,cx)))
    .when(space.pending===true,x=>x.child(row("remove-pending",icon("removeWorkspace",16,t.muted),"移除工作区",()=>{
      if(view.started || view.closed) return;
      view.closed=true;
      closeOverlay(view.overlay);
      removePending(space.id);
    })));
}
