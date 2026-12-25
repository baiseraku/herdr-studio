import { gitRow, gitTabs } from "./branch_ui.js";
import { branchLabel, closedNames, setBranchClosed } from "./branch_visibility.js";
import { initLaunch, launchMenu, launchTarget } from "./launch.js";
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { closeOverlay, notify, theme } from "herdr";
import { action, icon } from "./ui.js";
import { branches, dirty, localName, locate, switchBranch } from "./git.js";
import { branchHeight, chooseRepo, gitScope, refreshGit } from "./branch_status.js";

const stale="当前对话或目录已变化，请重新打开分支菜单";
const subtitle=(text,color)=>div().text_size(12).text_color(color||theme().muted).truncate().child(text);
const line=()=>div().h(1).flex_none().mx(6).bg(theme().border);
const matches=(value,query)=>value.toLowerCase().includes(query.toLowerCase());
const here=view=>!view.closed && !!view.scope &&
  (view.workspace?!!launchTarget(view.workspace):gitScope()?.key===view.scope.key);
const isolated=view=>!view.mirror && view.scope?.agent;

export function initBranches(view,options,cx) {
  view.overlay=options.overlay;
  view.displayed=options;
  const w=view.workspace=options.workspace;
  view.scope=w?{cwd:w.folder,on:w.machine||null,space:w.spaceId,agent:true}:gitScope();
  view.handle=cx.focus_handle();
  view.handle.focus();
  view.search=InputState.new({placeholder:"搜索分支"});
  view.search.on("change",(_,cx)=>{view.warning=null;cx.notify();});
  view.search.on("submit",(_,cx)=>{
    if(view.busy || !view.info?.repo || view.picker || view.showClosed) return;
    const query=view.search.value().trim();
    const row=view.rows.find(item=>item.name===query && !item.remote);
    if(row) change(view,row,cx);
  });
  view.rows=[];
  if(!here(view) || (!w && view.scope.key!==options.key)) {view.scope=null;view.warning=stale;return;}
  load(view,cx,view.scope.choice);
}

function load(view,cx,choice) {
  if(view.busy || !here(view)) return;
  const req=view.loadRequest=(view.loadRequest||0)+1;
  view.busy="正在读取分支…";
  view.warning=null;
  view.info=null;
  view.rows=[];
  view.dirty=null;
  view.search.set_value("");
  cx.notify();
  cx.spawn(async cx=>{
    try {
      const info=await locate(view.scope,choice,true,view.mirror?.binding);
      if(!here(view) || req!==view.loadRequest) return;
      if(view.scope.agent && info.mirror) throw Error("请在仓库所在机器上启动分支对话，或在 Shell 中切换镜像分支");
      view.mirror=info.mirror;
      view.info=info;
      view.picker=!info.repo;
      if(!info.repo) return;
      if(info.mirror && info.choice===view.scope.choice &&
          (view.displayed.head!==info.repo.head || view.displayed.commit!==info.repo.commit)) refreshGit();
      view.displayed=info.repo;
      if(info.choice && info.choice!==view.scope.choice) {
        if(view.workspace) view.scope.choice=info.choice;
        else {
          chooseRepo(view.scope,info.choice);
          view.scope=gitScope();
        }
      }
      const dirtyTask=info.repo.mirror?null:dirty(info.repo).catch(()=>null);
      view.rows=await branches(info.repo);
      if(!here(view) || req!==view.loadRequest) return;
      if(info.repo.mirror) view.dirty=info.repo.dirty;
      else dirtyTask.then(val=>{
        if(!view.closed && here(view) && req===view.loadRequest && view.info?.repo===info.repo) {
          view.dirty=val;
          cx.notify();
        }
      });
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
  if(row.current && (!isolated(view) || row.unborn)) return "当前";
  if(row.occupied && !isolated(view)) return "其他目录已检出";
  if(row.remote && view.rows.some(r=>!r.remote && r.name===localName(row))) return view.mirror?"服务器已有同名分支":"已有本地分支";
  return "";
}

function change(view,row,cx) {
  if(view.busy || !here(view) || unavailable(view,row)) return;
  const repo=view.info.repo;
  if(view.showClosed || closedNames(repo).has(localName(row))) return;
  if(isolated(view)) {
    if(view.flow) return;
    const commit=repo.branch?view.rows.find(r=>r.current)?.oid:repo.head;
    if(!commit) {view.warning="请先完成首次 Git 提交";return;}
    const flow=view.flow={
      selection:{repo,row,commit,name:localName(row)},
      valid:()=>view.flow===flow && here(view) && !closedNames(repo).has(localName(row)),
      back:cx=>{
        flow.closed=true;
        flow.handle?.release?.();
        view.flow=null;
        view.handle.focus();
        cx.notify();
      }
    };
    initLaunch(flow,{space:view.scope.space,machine:view.scope.on,overlay:view.overlay},cx);
    cx.notify();
    return;
  }
  view.busy="正在切换到 "+localName(row)+"…";
  view.warning=null;
  cx.notify();
  cx.spawn(async cx=>{
    try {
      const name=await switchBranch(repo,row,()=>here(view));
      refreshGit();
      if(view.closed || !here(view)) notify({title:"已切换到 "+name,body:repo.cwd,level:"success"});
      if(!view.closed) closeOverlay(view.overlay);
    } catch(e) {
      view.warning=e.message;
      refreshGit();
      if(view.closed) notify({title:"分支切换失败",body:e.message,level:"warning"});
      else if(here(view)) {
        try {
          const latest=await locate(view.scope,view.scope.choice,true,view.mirror?.binding);
          if(here(view) && latest?.repo) {
            view.mirror=latest.mirror;
            view.info=latest;
            view.displayed=latest.repo;
            view.rows=await branches(latest.repo);
            view.dirty=latest.repo.mirror?latest.repo.dirty:await dirty(latest.repo).catch(()=>null);
          }
        } catch {}
      }
    } finally {
      view.busy=null;
      if(!view.closed) cx.notify();
    }
  });
}

function chooser(view) {
  const t=theme(),info=view.info,items=info.folders||[];
  const list=v_flex().id("git-folders").flex_1().min_h(0).overflow_y_scrollbar().gap(4);
  if(!items.length) return list.items_center().justify_center().gap(9)
    .child(icon("repo",25,t.muted)).child("当前目录没有 Git 仓库")
    .child(subtitle("请在终端进入项目目录后重试"));
  return list.children(items.map((name,i)=>gitRow({id:"repo-"+i,glyph:"repo",title:name,
    detail:name===info.choice?"已选择":"",choose:cx=>load(view,cx,name),selected:name===info.choice})));
}

function toggleClosed(view,closed) {
  view.showClosed=closed;
  view.search.set_value("");
  view.warning=null;
}

function closedRows(view,list,hidden,query) {
  const repo=view.info.repo;
  const names=[...hidden].reverse().filter(name=>matches(name,query));
  if(!names.length) return list.items_center().justify_center().gap(8)
    .child(icon("branch",22,theme().muted))
    .child(subtitle(query?"没有匹配的已关闭分支":"还没有关闭的分支"));
  const byName=new Map([...view.rows].reverse().map(r=>[localName(r),r]));
  for(const name of names) {
    const ref=byName.get(name);
    const restore=action("restore-"+name,"",ref?"重新打开":"移除记录",
      ref?"恢复显示，不切换分支":"分支已不存在，仅移除关闭记录",()=>{
        if(here(view) && closedNames(repo).has(name)) setBranchClosed(repo,name,false);
      });
    const state=!ref?"分支已移除":ref.remote?"仅远程跟踪":ref.current?"当前分支":
      ref.occupied?"其他目录已检出":repo.mirror?"服务器分支":"本地分支";
    const detail=[state,ref?.oid?.slice(0,7)].filter(Boolean).join(" · ");
    list.child(gitRow({id:"closed-"+name,title:name,detail,tip:name+" · "+detail,actions:[restore]}));
  }
  return list;
}

function branchRows(view) {
  const query=view.search.value().trim(),agent=isolated(view);
  const list=v_flex().id((view.showClosed?"git-closed-rows-":"git-rows-")+query).flex_1().min_h(0).overflow_y_scrollbar().gap(4);
  const repo=view.info.repo,hidden=closedNames(repo);
  if(view.showClosed) return closedRows(view,list,hidden,query);
  const rows=view.rows.filter(r=>!hidden.has(localName(r)) && matches(r.name,query));
  if(query && !hidden.has(query) && !view.rows.some(r=>r.name===query)) {
    list.child(gitRow({id:"git-create",glyph:"newBranch",title:(agent?"新建分支 ":"新建并切换到 ")+query,
      detail:"从当前 HEAD 创建",choose:cx=>change(view,{name:query,create:true},cx)}));
  }
  for(const remote of [false,true]) {
    const group=rows.filter(r=>r.remote===remote);
    if(!group.length) continue;
    list.child(h_flex().h(28).flex_none().px(13).gap(6).items_center()
      .child(subtitle(remote?"远程跟踪分支":view.mirror?"服务器分支":"本地分支")).child(subtitle(String(group.length))));
    for(const row of group) {
      const disabled=unavailable(view,row);
      const reuse=agent && (row.occupied || row.current);
      const note=disabled || (reuse?(row.current?"当前 · 共享目录":"共享目录"):remote?"创建并跟踪":row.oid?.slice(0,7));
      const tip=[row.name,row.upstream,disabled || (reuse?"新对话将共享文件和未提交的修改":
        agent?"在此分支启动新对话":remote?"创建并切换到 "+localName(row):"切换分支")]
        .filter(Boolean).join(" · ");
      const name=localName(row),actions=[];
      if(!view.workspace && !row.unborn && !["main","master","HEAD"].includes(name)) {
        actions.push(action("close-"+row.ref,"","关闭","关闭分支 "+name+"，保留对话和 Git 数据",()=>{
          if(!here(view)) return;
          setBranchClosed(repo,name,true);
          view.search.set_value("");
        }));
      }
      list.child(gitRow({id:"ref-"+row.ref,title:row.name,detail:note,tip,selected:row.current,
        choose:disabled?null:cx=>change(view,row,cx),actions}));
    }
  }
  return list;
}

export function branchMenu(view) {
  if(view.flow) return launchMenu(view.flow);
  const t=theme(),info=view.info,repo=info?.repo,scope=view.scope;
  const path=repo?.cwd||view.mirror?.root||scope?.cwd||"";
  const place=(view.mirror?"Ferret 远端":scope?.on||"本机")+" · "+(scope?.project||path);
  const warning=(!here(view)?stale:view.warning);
  const hidden=repo?closedNames(repo):new Set();
  const box=v_flex().w_full().h(view.workspace?380:branchHeight).p(12).gap(8).bg(t.popover).text_color(t.foreground).text_size(13)
    .id("branch-menu").track_focus(view.handle);
  box.child(h_flex().items_center().h(30).px(5).gap(8).flex_none()
    .child(icon(view.picker?"repo":"branch",17,t.accent))
    .child(div().flex_1().font_semibold().text_size(15).child(view.picker?"选择仓库":view.workspace?"新对话分支":view.mirror?"远端 Git 分支":"Git 管理"))
    .when(!!repo && !view.picker && !view.workspace,x=>x.child(div().max_w(144).truncate().text_color(t.accent).child(branchLabel(repo))))
    .when(!view.busy && here(view),x=>x.child(action("refresh-git","refresh","","刷新分支列表",cx=>{
      refreshGit();
      load(view,cx,view.picker?null:scope.choice);
    })))
    .child(action("close-git","close","","关闭",()=>closeOverlay(view.overlay))));
  box.child(h_flex().h(22).px(6).flex_none().items_center().gap(6)
    .child(icon(scope?.on || view.mirror?"remote":"repo",14,t.muted))
    .child(div().flex_1().min_w(0).truncate().text_ellipsis_start().tooltip(path).text_size(12).text_color(t.muted).child(place))
    .when(!!info?.folders?.length && !view.picker,x=>x.child(action("git-repos","switchRepo","换仓库","选择其他仓库",
      ()=>{view.picker=true;view.showClosed=false;view.warning=null;}))));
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
  if(!view.workspace) {
    const visible=view.rows.filter(row=>!hidden.has(localName(row))).length;
    box.child(gitTabs(!!view.showClosed,visible,hidden.size,closed=>toggleClosed(view,closed)));
  }
  const hint=view.showClosed?"关闭仅隐藏分支":!repo.branch?"当前 HEAD 已分离":view.dirty===null?"工作区状态未知":
    view.dirty?"有未提交的更改":"工作区干净";
  const help=view.showClosed?"重新打开不会切换分支":view.workspace?"选择分支后启动新对话":
    isolated(view)?"输入新名称可创建分支":"切换会影响同目录的对话";
  const glyph=view.showClosed?"help":view.dirty===false?"clean":"dirty";
  return box.child(h_flex().h(34).flex_none().px(10).gap(8).items_center().rounded(8).border_1().border_color(t.border)
    .bg(t.chrome).child(icon("search",15,t.muted))
    .child(Input.new(view.search).flex_1().min_w(0).h_full().text_size(13).text_color(t.foreground)))
    .child(branchRows(view)).child(line())
    .child(h_flex().h(22).flex_none().px(6).gap(6).items_center()
      .child(icon(glyph,14,view.showClosed?t.muted:view.dirty===false?t.done:t.blocked))
      .child(subtitle(hint)).child(div().flex_1()).child(subtitle(help)));
}
