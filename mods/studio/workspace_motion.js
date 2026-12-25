import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { settings } from "herdr";
import { sidebarMetrics } from "./frame.js";
import { arrangeWorkspace } from "./workspaces.js";

const headerHeight=35, gutter=7;
const slide={duration:180,easing:"ease-out"};
const settle={duration:220,easing:"ease-in-out"};
const follow={duration:22,easing:"ease-out"};

export function workspaceLabel(view,label,s) {
  const moving=view.workspaceDrag && view.workspaceMoved;
  return label.id("title-"+s.id)
    .when(!moving,x=>x.cursor_grab().tooltip(s.name+"\n拖动排序，右键重命名或设置常用"))
    .when(moving,x=>x.cursor_grabbing())
    .on_mouse_down("left",e=>{
      view.workspaceMoved=false;
      view.workspaceMenuSource=null;
      view.workspaceDrag={id:s.id,pinned:s.pinned,start:e.position,
        scroll:view.workspaceScroll.offset().y,zoom:settings().zoom||1};
    });
}

// Keep the moving group above its neighbours until the native slide finishes.
// A new gesture can interrupt this one without an old timer clearing its state.
function land(view,id,cx,menu=false) {
  const landing={id,raised:menu};
  view.workspaceLanding=landing;
  // A menu move starts on the desk. Lift it for the crossing, then let the
  // shadow fade as it seats. A pointer release is already in the air.
  if(menu) cx.timer.after(135,cx=>{
    if(view.closed || view.workspaceLanding!==landing) return;
    landing.raised=false;
    cx.notify();
  });
  cx.timer.after(menu?330:settle.duration+40,cx=>{
    if(view.closed || view.workspaceLanding!==landing) return;
    view.workspaceLanding=null;
    cx.notify();
  });
}

function positionOf(view,rows,e) {
  const drag=view.workspaceDrag;
  const source=rows.find(r=>r.id===drag.id && r.pinned===drag.pinned);
  if(!source || !e.bounds) return null;
  const {position:p,bounds:b}=e,zoom=drag.zoom,scroll=view.workspaceScroll.offset().y;
  const x=(p.x-b.x)/zoom,y=(p.y-b.y)/zoom+scroll;
  const inset=sidebarMetrics.listInset;
  const inside=x>=inset && x<b.width/zoom-inset && p.y>=b.y && p.y<b.y+b.height;
  // Test the original header slots, never a moving card's painted box. Split
  // the divider between adjacent titles so crossing it doesn't close the gap.
  const target=inside && rows.find(r=>r.pinned===drag.pinned &&
    y>=r.top-gutter/2 && y<r.top+headerHeight+gutter/2);
  const offset=(p.y-drag.start.y)/zoom+scroll-drag.scroll;
  return {top:Math.round(source.top+offset),over:target?.id};
}

function dragEvents(view,list,rows) {
  function release(e,cx) {
    const drag=view.workspaceDrag;
    if(!drag) return;
    const over=e && positionOf(view,rows,e)?.over;
    view.workspaceDrag=null;
    if(!view.workspaceMoved) return;
    land(view,drag.id,cx);
    if(over && over!==drag.id) arrangeWorkspace(drag.id,over);
    cx.notify();
  }
  return list.on_window_mouse_move((e,cx)=>{
    const drag=view.workspaceDrag;
    if(!drag) return;
    if(e.pressed_button!=="left") return release(null,cx);
    if(!view.workspaceMoved && Math.hypot(e.position.x-drag.start.x,e.position.y-drag.start.y)<5*drag.zoom) return;
    const next=positionOf(view,rows,e);
    if(!next) return release(null,cx);
    if(drag.top===next.top && drag.over===next.over) return;
    view.workspaceLanding=null;
    view.workspaceMoved=true;
    Object.assign(drag,next);
    cx.notify();
  }).on_window_mouse_up("left",release);
}

// Use the same insertion semantics as arrangeWorkspace, but leave the saved
// order untouched until release. Expanded conversations travel with the title.
function preview(rows,drag) {
  const from=rows.findIndex(r=>r.id===drag.id && r.pinned===drag.pinned);
  const to=rows.findIndex(r=>r.id===drag.over && r.pinned===drag.pinned);
  if(from<0 || to<0 || from===to) return rows;
  const order=rows.slice();
  order.splice(to,0,...order.splice(from,1));
  return order;
}

function layoutCards(view,rows) {
  // The inline sleep menu and helper confirmation have intrinsic heights.
  // Reuse measured sizes only while the corresponding group is unchanged.
  const sizes=new Map();
  let top=0;
  for(const row of rows) {
    const expected=row.height;
    const last=view.workspaceSizes?.get(row.id);
    const size=last?.expected===expected?last:{expected,height:expected};
    sizes.set(row.id,size);
    row.height=size.height;
    row.top=top;
    top+=row.height+gutter;
    row.group.id("workspace-body-"+row.id).on_size_change((bounds,cx)=>{
      const height=Math.round(bounds.height/(settings().zoom||1));
      if(height>=headerHeight && height!==size.height) {
        size.height=height;
        cx.notify();
      }
    });
  }
  view.workspaceSizes=sizes;
  return Math.max(0,top-gutter);
}

export function workspaceCards(view,rows,t,colors,cx) {
  const height=layoutCards(view,rows);
  const natural=height+12;
  if(view.workspaceNaturalHeight!==natural) {
    view.workspaceNaturalHeight=natural;
    if(view.todoPanel && cx?.spawn) cx.spawn(async cx=>{
      if(!view.closed && view.todoPanel) cx.notify(view.todoPanel);
    });
  }
  const drag=view.workspaceMoved && view.workspaceDrag;
  let menu=view.workspaceMenuSource;
  if(menu && typeof menu==="object") {
    if(Date.now()-menu.at>5000) {view.workspaceMenuSource=null;menu=null;}
    else menu=menu.id;
  }
  const ids=rows.map(r=>r.id);
  if(menu && view.workspaceIds && ids.indexOf(menu)!==view.workspaceIds.indexOf(menu)) {
    view.workspaceMenuSource=null;
    if(ids.includes(menu) && ids.length===view.workspaceIds.length) land(view,menu,cx,true);
  }
  view.workspaceIds=ids;
  const active=drag?.id??view.workspaceLanding?.id;
  const track=div().id("workspace-track").relative().flex_none().w_full().h(height);
  let top=0,front;
  for(const row of drag?preview(rows,drag):rows) {
    const selected=row.id===active,held=selected && !!drag;
    const y=held?Math.max(-4,Math.min(height-headerHeight+4,drag.top)):top;
    if(held) {
      track.child(div().absolute().left(1).right(1).top(top).h(row.height).rounded(9)
        .bg(colors.marker+"10").border_1().border_color(colors.marker+"45"));
    }
    const lift=held || (selected && view.workspaceLanding?.raised);
    const move=held?follow:selected?settle:active?slide:0;
    const card=div().id("workspace-card-"+row.id).absolute().left(lift?3:0).right(0).top(y)
      .transition("top",move).transition("left",slide)
      .when(top>0 && !selected,x=>x.child(div().absolute().top(-4).left(8).right(8).h(1)
        .bg(colors.line)))
      .when(selected,x=>x.child(div().id("workspace-lift-"+row.id).absolute()
        .left(-2).right(-1).top(-2).bottom(-2).rounded(10).bg(t.raised||t.surface)
        .shadow_md().border_1().border_color(colors.line).opacity(lift?1:0)
        .transition("opacity",{duration:120,delay:35,easing:"ease-out"})))
      .child(row.group);
    if(selected) front=card;
    else track.child(card);
    top+=row.height+gutter;
  }
  if(front) track.child(front);
  const list=v_flex().id("workspace-list").flex_1().min_h(0).overflow_y_scrollbar()
    .when(!!view.workspaceScroll,x=>x.track_scroll(view.workspaceScroll))
    .px(sidebarMetrics.listInset).child(track);
  return dragEvents(view,list,rows);
}
