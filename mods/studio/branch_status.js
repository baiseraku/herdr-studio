import { branchLabel } from "./branch_visibility.js";
import { div } from "gpui-kit";
import { agents, checking, focused, openOverlay, panes, settings, shared, setShared, spaces, window as host } from "herdr";
import { workspaceFolder } from "./workspaces.js";
import { icon } from "./ui.js";
import { locate } from "./git.js";

export const branchHeight=448;
const savedKey="studio.gitFolders";
const signal="studio.gitRefresh";
export function gitScope() {
  const space=spaces().find(s=>s.active);
  if(!space) return null;
  const f=focused(),all=panes();
  const pane=all.find(p=>p.pane===f?.pane);
  const cwd=pane?.cwd||f?.cwd||workspaceFolder(space,all);
  if(!cwd) return null;
  const on=space.machine||null;
  const location=JSON.stringify([space.id,on,cwd]);
  const legacy=JSON.stringify([location,f?.tab,f?.pane]);
  const terminal=f?.shown||f?.terminal||pane?.terminal;
  const slot=JSON.stringify([space.id,on,cwd,f?.tab,f?.pane,terminal]);
  // Retain only the repository choice. Always read the branch from the checkout.
  const picks=shared(savedKey)||[];
  const saved=picks.find(item=>item.location===slot);
  const choice=(saved || picks.find(item=>item.location===legacy) ||
    picks.find(item=>item.location===location))?.name;
  const job=Object.values(shared("studio.agentBranches")||{}).find(e=>e.on===on &&
    (cwd===e.job.folder || cwd.startsWith(e.job.folder+"/")))?.job;
  const agent=!!(job || f?.agent || pane?.program?.agent || pane?.app || pane?.status ||
    (terminal && !pane?.program?.shell));
  const key=JSON.stringify([slot,choice,agent]);
  return {cwd,on,key,slot,choice,space:space.id,agent,project:job?.root,pane:f?.pane,name:space.name,hint:pane?.branch};
}

export function chooseRepo(scope,name) {
  const others=(shared(savedKey)||[]).filter(item=>item.location!==scope.slot);
  setShared(savedKey,[{location:scope.slot,name},...others.slice(0,127).map(({location,name})=>({location,name}))]);
}

export function refreshGit() {
  setShared(signal,Date.now());
}

const mirrorSignal="studio.mirrorGitChanged";

// Keep names, paths and commit IDs in this view. Other views only need the
// binding and a change token to invalidate their own cached snapshots.
function publishMirror(view,info) {
  if(!info.mirror || !info.repo) return;
  const {binding}=info.mirror;
  const {cwd,head,commit}=info.repo;
  const id=JSON.stringify([binding,cwd]), revision=JSON.stringify([head,commit]);
  if(!view.mirrorHeads) view.mirrorHeads=new Map();
  const previous=view.mirrorHeads.get(id);
  view.mirrorHeads.set(id,revision);
  if(previous && previous!==revision) setShared(mirrorSignal,{binding,at:Date.now()});
}

export function syncMirrorGit(view,cx) {
  const event=shared(mirrorSignal), s=view.s;
  if(!event || !s.remote || event.binding!==s.mirror?.binding || s.gitChange===event.at) return;
  s.gitChange=event.at;
  // list/load supersede older reads by serial. load routes open drafts to
  // checkDisk, which keeps modified text and reports conflicting changes.
  if(s.browse) view.list(cx);
  else if(s.path) view.load(cx,"refresh");
}

export function startGit(view,cx) {
  if(checking()) return;
  view.gitTimer=cx.timer.every(15000,cx=>{
    if(view.closed) return;
    if(host()?.visible===false) view.gitVisible=false;
    else if(!view.loadingGit) watchGit(view,cx,true);
  });
}

export function watchGit(view,cx,force=false) {
  if(checking() || view.closed) return;
  const visible=host()?.visible!==false;
  if(!visible) {
    view.gitVisible=false;
    return;
  }
  const scope=gitScope();
  const key=JSON.stringify([scope?.key,scope?.choice,scope?.hint,shared(signal)]);
  const resumed=view.gitVisible===false;
  view.gitVisible=true;
  const working=!!scope && agents().some(a=>a.pane===scope.pane && a.status==="working");
  const finished=view.gitWorking && !working;
  view.gitWorking=working;
  if(view.gitKey===key && !force && !finished && !resumed) return;
  view.gitKey=key;
  // A slow reply from A must not win after a quick A -> B -> A transition.
  const request=view.gitRequest=(view.gitRequest||0)+1;
  if(view.gitScope?.key!==scope?.key || view.gitScope?.choice!==scope?.choice) view.gitInfo=null;
  view.gitScope=scope;
  view.loadingGit=!!scope;
  if(!scope) return;
  cx.spawn(async cx=>{
    await cx.sleep(80);
    if(view.closed || request!==view.gitRequest) return;
    let info;
    try { info=await locate(scope,scope.choice); }
    catch(e) { info={error:e.message}; }
    if(view.closed || request!==view.gitRequest) return;
    view.gitInfo=info;
    view.loadingGit=false;
    publishMirror(view,info);
    cx.notify();
  });
}

export function branchButton(view,button,t) {
  const scope=view.gitScope,info=view.gitInfo,repo=info?.repo;
  const label=repo?branchLabel(repo):info?.folders?.length?"选择仓库":info?.error?"Git 异常":
    view.loadingGit?"Git…":"无仓库";
  const path=repo?.cwd||info?.mirror?.root||scope?.cwd||"";
  const alias=info?.mirror && info.mirror.root===path?scope?.name:null;
  const name=info?.choice||alias||(scope?.project||path).split(/[\\/]/).filter(Boolean).pop()||"工作区";
  const narrow=(view.barWidth||1320)<920;
  const tip=[info?.mirror?"Ferret 远端":scope?.on||"本机",path,info?.error||label].filter(Boolean).join(" · ");
  return button.max_w(narrow?185:330)
    .px(8).rounded(5).cursor_pointer().hover(x=>x.bg(t.hover))
    .tooltip(tip).accessibility_label("Git 管理 · "+label)
    .on_mouse_down("left",e=>{view.branchAnchor=e.bounds;})
    .on_click(()=>{
      const live=gitScope();
      if(!live || live.key!==scope?.key) return;
      const zoom=settings().zoom||1,width=408,height=branchHeight;
      const anchor=view.branchAnchor;
      const at=anchor?{x:Math.max(4,anchor.x+anchor.width-width*zoom),
        y:Math.max(4,anchor.y-(height+8)*zoom)}:"pointer";
      openOverlay({mod:"studio",kind:"popup",frame:"none",at,width,height,props:{part:"branches",key:live.key,head:repo?.head,commit:repo?.commit}});
    })
    .child(icon(repo && !repo.branch?"commit":"branch",14,repo?t.accent:t.muted))
    .when((view.barWidth||1320)>=700,x=>x
      .child(div().min_w(0).max_w(narrow?55:128).truncate().text_color(t.foreground).child(name))
      .child(div().flex_none().text_color(t.dim).child("｜")))
    .child(div().min_w(0).max_w(narrow?66:136).truncate().font_medium()
      .text_color(repo?t.accent:t.muted).child(label));
}
