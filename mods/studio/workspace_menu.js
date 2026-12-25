import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { closeOverlay, openOverlay, panes, run, theme } from "herdr";
import { icon } from "./ui.js";
import { arrangeWorkspace, removePending, renameWorkspace, workspaceList, workspaceTitle } from "./workspaces.js";

export function openWorkspaceMenu(id) {
  openOverlay({mod:"studio",kind:"popup",frame:"none",width:226,height:256,
    props:{part:"workspace-menu",id}});
}

export function initWorkspaceMenu(view,options,cx) {
  view.overlay=options.overlay;
  view.workspaceId=options.id;
  view.handle=cx.focus_handle();
  view.handle.focus();
  view.at=0;
  view.titleInput=InputState.new({placeholder:"留空恢复文件夹名"});
  view.titleInput.on("submit",()=>saveTitle(view));
}

function finishWorkspaceMenu(view,fn) {
  if(view.closed || view.finished) return;
  view.finished=true;
  closeOverlay(view.overlay);
  if(workspaceList().some(s=>s.id===view.workspaceId)) fn();
}

function saveTitle(view) {
  const value=view.titleInput.value();
  finishWorkspaceMenu(view,()=>renameWorkspace(view.workspaceId,value));
}

function titleEditor(view,t) {
  return v_flex().id("workspace-rename").w_full().p(10).gap(8).text_size(13).text_color(t.foreground)
    .track_focus(view.handle)
    .on_key_down((e,cx)=>{
      if(e.key==="escape") {cx?.stop_propagation?.();closeOverlay(view.overlay);}
    })
    .child(div().font_medium().child("重命名工作区"))
    .child(h_flex().h(34).px(8).items_center().rounded(7).bg(t.surface)
      .child(Input.new(view.titleInput).flex_1().min_w(0).h_full()))
    .child(div().text_size(12).text_color(t.muted).child("清空可恢复文件夹名"))
    .child(h_flex().items_center().justify_end().gap(6)
      .child(div().id("cancel-title").rounded(7).px(10).py(6).text_color(t.muted).hover(x=>x.bg(t.hover))
        .cursor_pointer().on_click(()=>closeOverlay(view.overlay)).child("取消"))
      .child(div().id("save-title").rounded(7).px(10).py(6).bg(t.selected).text_color(t.accent)
        .cursor_pointer().on_click(()=>saveTitle(view)).child("保存")));
}

export function workspaceMenu(view) {
  const t=theme(),id=view.workspaceId,list=workspaceList();
  const s=list.find(item=>item.id===id);
  if(!s) return div().p(12).text_color(t.muted).child("工作区已关闭");
  if(view.editTitle) return titleEditor(view,t);
  const group=list.filter(item=>item.pinned===s.pinned);
  const index=group.findIndex(item=>item.id===id);
  const rows=[
    ["edit","重命名",(_,cx)=>{
      view.editTitle=true;
      view.titleInput.set_value(workspaceTitle(s,panes()));
      cx.timer.after(40,()=>{if(!view.closed) view.titleInput.focus();});
      cx.notify();
    }],
    ["pin",s.pinned?"取消常用":"设为常用",()=>arrangeWorkspace(id,!s.pinned)],
  ];
  if(index>0) rows.push(["showLess","上移",()=>arrangeWorkspace(id,group[index-1].id)]);
  if(index+1<group.length) rows.push(["showMore","下移",()=>arrangeWorkspace(id,group[index+1].id)]);
  if(s.named) rows.push(["directory","恢复文件夹名",()=>renameWorkspace(id,"")]);
  if(!s.pending) rows.push(["options","更多操作…",()=>openOverlay({mod:"studio-menu",kind:"popup",
    frame:"none",width:210,props:{tab:"space",target:{id}}})]);
  rows.push(["removeWorkspace",s.pending?"移除工作区":"关闭工作区",
    ()=>s.pending?removePending(id):run("space.close",{id})]);

  const choose=(i,cx)=>i===0?rows[i][2](null,cx):finishWorkspaceMenu(view,rows[i][2]);
  view.at=Math.min(view.at,rows.length-1);
  return v_flex().id("workspace-menu").w_full().p(6).text_size(13).text_color(t.foreground)
    .track_focus(view.handle)
    .on_key_down((e,cx)=>{
      if(e.key==="enter") return choose(view.at,cx);
      if(e.key==="escape") return closeOverlay(view.overlay);
      if(e.key!=="up" && e.key!=="down") return;
      view.at=(view.at+(e.key==="up"?-1:1)+rows.length)%rows.length;
      cx.notify();
    })
    .children(rows.map(([glyph,label],i)=>h_flex().id("workspace-"+glyph)
      .h(34).flex_none().px(9).gap(9).rounded(7).items_center().cursor_pointer()
      .when(i===view.at,x=>x.bg(t.selected)).hover(x=>x.bg(t.hover))
      .on_click((_,cx)=>choose(i,cx)).child(icon(glyph,15,t.muted)).child(label)));
}
