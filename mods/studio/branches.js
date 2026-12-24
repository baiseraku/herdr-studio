import { initLaunch, launchMenu } from "./launch.js";
import { openTrees } from "./tree_menu.js";
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { closeOverlay, notify, theme } from "herdr";
import { action, icon } from "./ui.js";
import { branches, dirty, localName, switchBranch } from "./git.js";
import { locateTree, selectBranchTree } from "./worktrees.js";
import { branchHeight, chooseRepo, gitScope, refreshGit } from "./branch_status.js";

const stale="当前对话或目录已变化，请重新打开分支菜单";
const subtitle=(text,color)=>div().text_size(12).text_color(color||theme().muted).truncate().child(text);
const line=()=>div().h(1).flex_none().mx(6).bg(theme().border);
const matches=(value,query)=>value.toLowerCase().includes(query.toLowerCase());
const here=view=>!view.closed && !!view.scope && gitScope()?.key===view.scope.key;
const independent=view=>view.scope?.independent && !view.mirror;

export function initBranches(view,options,cx) {
  view.overlay=options.overlay;
  view.displayed=options;
  view.scope=gitScope();
  view.handle=cx.focus_handle();
  view.handle.focus();
  view.search=InputState.new({placeholder:"搜索分支，或输入新分支名"});
  view.search.on("change",(_,cx)=>{view.warning=null;cx.notify();});
  view.search.on("submit",(_,cx)=>{
    if(view.busy || !view.info?.repo || view.picker) return;
    const query=view.search.value().trim();
    const row=view.rows.find(item=>item.name===query && !item.remote);
    if(row) change(view,row,cx);
  });
  view.rows=[];
  if(!view.scope || view.scope.key!==options.key) {view.scope=null;view.warning=stale;return;}
  load(view,cx,view.scope.choice);
}

function load(view,cx,choice) {
  if(view.busy || !here(view)) return;
  view.busy="正在读取分支…";
  view.warning=null;
  view.info=null;
  view.rows=[];
  view.dirty=null;
  view.search.set_value("");
  cx.notify();
  cx.spawn(async cx=>{
    try {
      const info=await locateTree(view.scope,choice,true,view.mirror?.binding);
      if(!here(view)) return;
      view.mirror=info.mirror;
      view.info=info;
      view.picker=!info.repo;
      if(!info.repo) return;
      if(info.mirror && info.choice===view.scope.choice &&
          (view.displayed.head!==info.repo.head || view.displayed.commit!==info.repo.commit)) refreshGit();
      view.displayed=info.repo;
      if(info.choice && info.choice!==view.scope.choice) {
        chooseRepo(view.scope,info.choice);
        view.scope=gitScope();
      }
      view.rows=await branches(info.repo);
      view.dirty=await dirty(info.repo).catch(()=>null);
    } catch(e) {view.warning=e.message;}
    finally {
      view.busy=null;
      if(!view.closed) {
        cx.notify();
        if(view.info?.repo) cx.timer.after(50,()=>{if(!view.closed && !view.flow && !view.picker && here(view)) view.search.focus();});
      }
    }
  });
}

function unavailable(view,row) {
  if(row.current) return "当前";
  if(row.occupied && !independent(view)) return "其他工作树";
  if(row.remote && view.rows.some(r=>!r.remote && r.name===localName(row))) return view.mirror?"服务器已有同名分支":"已有本地分支";
  return "";
}

function change(view,row,cx) {
  if(view.busy || !here(view) || unavailable(view,row)) return;
  const repo=view.info.repo;
  const separate=independent(view);
  view.busy=(separate?"正在准备工作树 · ":"正在切换到 ")+localName(row)+"…";
  view.warning=null;
  cx.notify();
  cx.spawn(async cx=>{
    try {
      if(separate) {
        const oid=repo.branch?view.rows.find(r=>r.current)?.oid:repo.head;
        const result=await selectBranchTree(view.scope,repo,row,oid,()=>here(view));
        if(!here(view)) {
          if(result.created) notify({title:"工作树已创建，未绑定对话",body:result.path,level:"warning"});
          return;
        }
        chooseRepo(view.scope,view.scope.choice,result.tree);
        notify({title:"本对话 Git 已选 "+result.branch+"，Agent 目录不变",body:result.path,level:"success"});
        closeOverlay(view.overlay);
        return;
      }
      const name=await switchBranch(repo,row,()=>here(view));
      refreshGit();
      if(view.closed || !here(view)) notify({title:"已切换到 "+name,body:repo.cwd,level:"success"});
      if(!view.closed) closeOverlay(view.overlay);
    } catch(e) {
      view.warning=e.message;
      refreshGit();
      if(view.closed) notify({title:"分支切换失败",body:e.message,level:"warning"});
    } finally {
      view.busy=null;
      if(!view.closed) cx.notify();
    }
  });
}

function rowButton(id,glyph,title,note,tip,fn,active=false) {
  const t=theme(),color=active?t.accent:fn?t.foreground:t.muted;
  return h_flex().id(id).h(34).flex_none().px(10).gap(9).items_center().rounded(7)
    .when(active,x=>x.bg(t.selected)).tooltip(tip).accessibility_label(tip)
    .when(!!fn,x=>x.cursor_pointer().hover(el=>el.bg(t.hover)).on_click((_,cx)=>fn(cx)))
    .child(icon(glyph,15,active?t.accent:t.muted))
    .child(div().flex_1().min_w(0).truncate().text_color(color).child(title))
    .when(!!note,x=>x.child(subtitle(note,active?t.accent:t.muted)));
}

function chooser(view) {
  const t=theme(),info=view.info,items=info.folders||[];
  const list=v_flex().id("git-folders").flex_1().min_h(0).overflow_y_scrollbar().gap(2);
  if(!items.length) return list.items_center().justify_center().gap(9)
    .child(icon("repo",25,t.muted)).child("当前目录没有 Git 仓库")
    .child(subtitle("请在终端进入项目目录后重试"));
  return list.children(items.map((name,i)=>rowButton("repo-"+i,"repo",name,
    name===info.choice?"已选择":"",name,cx=>load(view,cx,name),name===info.choice)));
}

function branchRows(view) {
  const t=theme(),query=view.search.value().trim();
  const list=v_flex().id("git-rows-"+query).flex_1().min_h(0).overflow_y_scrollbar().gap(2);
  const rows=view.rows.filter(r=>matches(r.name,query));
  if(query && !view.rows.some(r=>!r.remote && r.name===query)) {
    list.child(rowButton("git-create","newBranch",(independent(view)?"新建独立分支 ":"新建并切换到 ")+query,"","从当前 HEAD 创建 "+query,
      cx=>change(view,{name:query,create:true},cx)));
  }
  for(const remote of [false,true]) {
    const group=rows.filter(r=>r.remote===remote);
    if(!group.length) continue;
    list.child(h_flex().h(26).flex_none().px(10).gap(6).items_center()
      .child(subtitle(remote?"远程跟踪分支":view.mirror?"服务器分支":"本地分支")).child(subtitle(String(group.length))));
    for(const row of group) {
      const disabled=unavailable(view,row);
      const note=disabled || (independent(view)?(row.occupied?"使用工作树":remote?"新建并跟踪":"新建工作树"):
        remote?"创建并跟踪":row.oid?.slice(0,7));
      const tip=[row.name,row.upstream,disabled || (independent(view)?note+" · 仅本对话的 Git 视图":
        remote?"创建并切换到 "+localName(row):"切换分支")].filter(Boolean).join(" · ");
      list.child(rowButton("ref-"+row.ref,"branch",row.name,
        note,tip,disabled?null:cx=>change(view,row,cx),row.current));
    }
  }
  return list;
}

// The branch popup owns both steps. The ordinary + menu never creates a tree.
function startTreeFlow(view,cx) {
  if(!here(view) || view.busy || view.flow || view.mirror || !view.info?.repo) return;
  const {scope,overlay}=view;
  const flow=view.flow={
    folder:view.info.repo.cwd,
    valid:()=>here(view) && gitScope().choice===scope.choice,
    back:()=>{
      flow.closed=true;
      flow.search?.release();
      view.flow=null;
      view.handle.focus();
    }
  };
  initLaunch(flow,{space:scope.space,machine:scope.on,overlay},cx);
  openTrees(flow,cx);
}

export function branchMenu(view) {
  if(view.flow) return launchMenu(view.flow);
  const t=theme(),info=view.info,repo=info?.repo,scope=view.scope;
  const path=repo?.cwd||scope?.tree?.path||view.mirror?.root||scope?.cwd||"";
  const place=(view.mirror?"Ferret 远端":scope?.on||"本机")+" · "+path;
  const warning=(!here(view)?stale:view.warning);
  const box=v_flex().w_full().h(branchHeight).p(10).gap(7).bg(t.popover).text_color(t.foreground).text_size(13)
    .id("branch-menu").track_focus(view.handle);
  box.child(h_flex().items_center().h(30).px(5).gap(8).flex_none()
    .child(icon(view.picker?"repo":"branch",17,t.accent))
    .child(div().flex_1().font_semibold().text_size(15).child(view.picker?"选择仓库":view.mirror?"远端 Git 分支":
      independent(view)?"本对话分支":"Git 分支"))
    .when(!!repo && !view.picker,x=>x.child(div().max_w(144).truncate().text_color(t.accent).child(repo.label)))
    .when(!view.busy && here(view),x=>x.child(action("refresh-git","refresh","","刷新分支列表",cx=>{
      refreshGit();
      load(view,cx,view.picker?null:scope.choice);
    })))
    .child(action("close-git","close","","关闭",()=>closeOverlay(view.overlay))));
  box.child(h_flex().h(28).px(6).flex_none().items_center().gap(6)
    .child(div().flex_1().min_w(0).truncate().text_ellipsis_start().tooltip(place).text_size(12).text_color(t.muted).child(place))
    .when(!!info?.folders?.length && !view.picker,x=>x.child(action("git-repos","switchRepo","换仓库","选择其他仓库",
      ()=>{view.picker=true;view.warning=null;}))));
  if(independent(view) && !view.busy && !view.picker && here(view)) {
    box.child(h_flex().h(28).px(6).flex_none().items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child("仅 Git 视图，Agent 目录不变"))
      .when(!!repo,x=>x.child(action("git-copy-path","","复制路径",path,cx=>{
        cx.write_to_clipboard(path);
        notify({title:"已复制工作树路径",body:path});
      })))
      .when(!!scope.tree,x=>x.child(action("git-follow","","跟随终端","恢复原仓库，不删除工作树",()=>{
        if(!here(view)) return;
        chooseRepo(scope,scope.choice);
        closeOverlay(view.overlay);
      }))));
  }
  if(view.busy) return box.child(line()).child(h_flex().flex_1().items_center().justify_center().gap(8)
    .child(icon("wait",16,t.accent)).child(subtitle(view.busy)));
  if(warning) {
    const [title,...paths]=warning.split("\n");
    box.child(v_flex().id("git-warning").max_h(104).flex_none().overflow_y_scrollbar()
      .p(8).gap(3).rounded(7).bg(t.chrome).text_size(12)
      .child(div().flex_none().text_color(t.blocked).child(title))
      .children(paths.map(path=>div().flex_none().truncate().text_ellipsis_start()
        .text_color(t.foreground).tooltip(path).child(path))));
  }
  if(!info || !here(view)) return box;
  if(view.picker) return box.child(line()).child(chooser(view));
  const hint=!repo.branch?"当前 HEAD 已分离，可新建分支保留提交":view.dirty===null?"无法确认工作区状态":
    view.dirty?"有未提交的更改":"工作区干净";
  return box.child(h_flex().h(33).flex_none().px(10).gap(8).items_center().rounded(7).border_1().border_color(t.border)
    .bg(t.chrome).child(icon("search",15,t.muted))
    .child(Input.new(view.search).flex_1().min_w(0).h_full().text_size(13).text_color(t.foreground)))
    .child(branchRows(view)).child(line())
    .when(!warning,x=>x.child(h_flex().h(28).flex_none().px(8).gap(8).items_center()
      .child(icon(view.dirty===false?"clean":"dirty",14,view.dirty===false?t.done:t.blocked))
      .child(subtitle(hint))
      .child(div().flex_1())
      .when(!view.mirror,x=>x.child(action("git-worktrees","worktree","工作树",
        "在独立工作树中启动对话或终端",cx=>startTreeFlow(view,cx))))));
}
