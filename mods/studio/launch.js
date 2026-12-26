import { childRepos } from "./git.js";
import { pendingSpaces, removePending, startPending, workspaceFolder, workspaceRoot, workspaceTitle } from "./workspaces.js";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { abandonBranch, prepareBranch } from "./agent_branch.js";
import { openOverlay, spaces, panes, knownAgents, run, closeOverlay, theme, notify } from "herdr";
import { programIcon } from "./side.js";
import { icon } from "./ui.js";

const agentCache=new Map(), agentPending=new Map();
const agentCacheTtl=30000;

function fetchAgents(machine) {
  const key=machine||"";
  let task=agentPending.get(key);
  if(!task) {
    task=knownAgents({on:machine}).then(list=>{
      const filtered=list.filter(a=>a.installed && a.run?.length);
      agentCache.set(key,{at:Date.now(),agents:filtered});
      return filtered;
    },err=>{
      agentCache.delete(key);
      throw err;
    }).finally(()=>{
      if(agentPending.get(key)===task) agentPending.delete(key);
    });
    agentPending.set(key,task);
  }
  return task;
}

// The native new-menu resolves the active space at render time. A sidebar
// popup can belong to a different machine, even while that space is folded.
export function launchTarget(view) {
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
  const space=launchTarget(view);
  if(!space) return;
  // Keep the path visible in the menu and the path used by tab.new identical.
  view.folder=workspaceFolder(space,panes());
  view.root=workspaceRoot(space)||view.folder;
  const cached=agentCache.get(view.machine||"");
  if(cached && Date.now()-cached.at<agentCacheTtl) {
    view.agents=cached.agents;
    view.loaded=true;
  }
  cx.spawn(async cx=>{
    try {
      view.agents=await fetchAgents(view.machine);
      view.failed=false;
    } catch {
      view.agents=[];
      view.failed=true;
    }
    view.loaded=true;
    if(!view.closed) cx.notify();
  });
}

function pickRepo(view,cx) {
  if(view.closed || view.started || view.picker || !launchTarget(view)) return;
  const picker=view.picker={names:[],loading:true};
  cx.notify();
  cx.spawn(async cx=>{
    try {
      picker.names=await childRepos({cwd:view.root,on:view.machine||null});
    } catch {
      picker.error="无法读取子仓库，请检查目录或连接";
    } finally {
      picker.loading=false;
      if(!view.closed && view.picker===picker) cx.notify();
    }
  });
}

function repoMenu(menu,view,row,t) {
  const picker=view.picker;
  const back=cx=>{view.picker=null;cx.notify();};
  const list=v_flex().id("launch-folders").flex_1().min_h(0).overflow_y_scrollbar();
  for(const [i,name] of [null,...picker.names].entries()) {
    const path=name?view.root.replace(/\/+$/,"")+"/"+name:view.root;
    const active=view.folder===path;
    list.child(row("launch-folder-"+i,icon(name?"repo":"root",16,active?t.accent:t.muted),
      name||"工作区根目录",(_,cx)=>{
        if(view.closed || view.picker!==picker || !launchTarget(view)) return;
        view.folder=path;
        back(cx);
      },active?"已选择":"").tooltip(path));
  }
  const message=picker.loading?"正在读取子仓库…":picker.error||(!picker.names.length?"没有直接子仓库":"");
  if(message) list.child(div().px(10).py(7).text_size(12).text_color(t.muted).child(message));
  return menu.h(Math.min(380,105+34*Math.max(3,picker.names.length+1)))
    .child(row("launch-back",icon("back",16,t.muted),"返回新对话",(_,cx)=>back(cx)))
    .child(div().h(24).flex_none().px(10).text_size(12).text_color(t.muted)
      .truncate().text_ellipsis_start().tooltip(view.root).child(view.root))
    .child(list);
}

function pickBranch(view) {
  if(view.started || view.closed || !launchTarget(view)) return;
  view.started=true;
  closeOverlay(view.overlay);
  openOverlay({mod:"studio",kind:"popup",frame:"none",width:364,height:380,
    props:{part:"branches",workspace:{spaceId:view.spaceId,machine:view.machine,folder:view.folder}}});
}

function start(view,agent,cx) {
  if(view.started || view.closed || view.preparing) return;
  if(!view.selection) return launch(view,agent,view.folder);
  const valid=()=>!view.closed && view.valid() && !!launchTarget(view);
  if(!agent || !valid()) return;
  view.preparing=true;
  cx.notify();
  cx.spawn(async cx=>{
    try {
      const folder=await prepareBranch(view.selection,valid);
      if(valid()) launch(view,agent,folder);
      else {
        const fresh=!view.selection.row.current && !view.selection.row.occupied;
        const cleaned=fresh && typeof abandonBranch==="function" &&
          await abandonBranch(folder,view.selection.repo.on).catch(()=>false);
        notify({title:cleaned?"原对话已变化，已取消新分支对话":"分支已准备好，原对话已变化，未启动新对话",level:"warning"});
      }
    } catch(e) {
      view.error=e.message||"无法启动分支对话";
      if(view.closed) notify({title:view.error,level:"warning"});
    } finally {
      view.preparing=false;
      if(!view.closed) cx.notify();
    }
  });
}

function launch(view,agent,folder) {
  if(view.started || view.closed) return;
  const space=launchTarget(view);
  view.started=true;
  closeOverlay(view.overlay);
  if(!space) return notify({title:"目标工作区已关闭",level:"warning"});
  // The system folder picker is local even if a remote tab has focus.
  const args=space.pending?{machine:"",folder}:{space:space.id,folder};
  if(agent) args.argv=agent.run;
  if(space.pending) startPending(space,args);
  else run("tab.new",args);
}

export function launchMenu(view) {
  const t=theme(), space=launchTarget(view), agents=view.agents;
  const message=view.failed?"无法读取可用的 Agent":view.loaded?"未检测到已安装的 Agent":"正在检查可用的 Agent…";
  const row=(id,glyph,name,fn,hint="")=>h_flex().id(id).h(34).flex_none().px(10).gap(10)
    .items_center().rounded(7).cursor_pointer().hover(x=>x.bg(t.selected))
    .on_click(fn).child(glyph)
    .child(div().flex_1().min_w(0).truncate().child(name))
    .child(div().text_size(11).text_color(t.muted).child(hint));
  const menu=v_flex().id("studio-launch").w_full().min_h(0).p(6).bg(t.popover)
    .text_size(13).text_color(t.foreground).track_focus(view.handle);
  if(!space) return menu.h(52).justify_center().px(12).child("目标工作区已关闭");
  if(view.picker) return repoMenu(menu,view,row,t);
  const title=workspaceTitle(space,panes());
  const selection=view.selection;
  if(view.preparing) return menu.h(80).justify_center().px(12).child("正在准备分支…");
  if(selection && !view.valid()) return menu.h(60).px(10).child("对话已变化，请重新选择分支");
  const path=selection?"分支 · "+selection.name:view.folder||"主目录";
  const limit=selection?6:view.folder?7:9;
  return menu.h(selection?380:109+34*Math.max(1,Math.min(limit,agents.length))+
      (view.folder?68:0)+(space.pending?34:0))
    .on_key_down((e,cx)=>{
      if(e.modifiers.control || e.modifiers.platform || e.modifiers.alt || !/^[1-9]$/.test(e.key)) return;
      const agent=agents[Number(e.key)-1];
      if(agent) { cx.stop_propagation();start(view,agent,cx); }
    })
    .child(h_flex().h(32).flex_none().px(10).gap(8).items_center().text_size(12).text_color(t.muted)
      .child(div().flex_1().min_w(0).truncate().tooltip(title).child(title))
      .child("新对话"))
    .child(div().h(20).flex_none().px(10).text_size(11).text_color(t.muted)
      .truncate().text_ellipsis_start().tooltip(path).child(path))
    .when(!!(selection?.row.current || selection?.row.occupied),x=>x.child(
      div().px(10).py(5).text_size(12).text_color(t.muted).child("同一分支的对话共享文件和未提交的修改")))
    .when(!!view.error,x=>x.child(div().px(10).py(5).text_size(12).text_color(t.blocked).child(view.error)))
    .when(!selection && !!view.folder,x=>x
      .child(row("launch-repo",icon("repo",16,t.accent),"选择仓库",(_,cx)=>pickRepo(view,cx)))
      .child(row("launch-branch",icon("branch",16,t.accent),"选择分支",()=>pickBranch(view))))
    .child(v_flex().id("studio-agents").flex_1().min_h(0).overflow_y_scrollbar()
      .children(agents.map((a,i)=>row("launch-"+a.key,programIcon(a,16,t.foreground),a.name,
        (_,cx)=>start(view,a,cx),i<9?String(i+1):"")))
      .when(!agents.length,x=>x.child(div().px(10).py(7).text_size(12).text_color(t.muted).child(message))))
    .child(div().h(1).flex_none().mx(7).my(5).bg(t.border))
    .child(selection?row("branch-back",icon("back",16,t.muted),"返回分支列表",(_,cx)=>view.back(cx)):
      row("launch-terminal",icon("shell",16,t.muted),"终端",()=>start(view)))
    .when(!selection && space.pending===true,x=>x.child(row("remove-pending",icon("removeWorkspace",16,t.muted),"移除工作区",()=>{
      if(view.started || view.closed) return;
      view.closed=true;
      closeOverlay(view.overlay);
      removePending(space.id);
    })));
}
