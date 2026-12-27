import { agents, checking, focused, hc, layout, notify, panes, run, settings, shared, setShared, spaces, terminals, window as host } from "herdr";
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { icon } from "./ui.js";

// The title and sidebar are different mod instances. Only a short-lived
// gesture ID and the release coordinates cross that boundary, never task text.
const gestureKey="studio.todoGesture";
const available=state=>state==="idle" || state==="done";
const warnTodo=title=>notify({title,level:"warning"});
const activeTab=()=>spaces().find(s=>s.active)?.tabs.find(t=>t.active)?.id;

// One snapshot per gesture, even with many workspaces. No host calls on
// subsequent pointer moves. Verify against fresh snapshots before delivery.
function todoTargets() {
  const core=new Map(terminals().map(t=>[t.address,t]));
  const reports=new Map(agents().map(a=>[a.address,a]));
  const tabs=new Map();
  for(const p of panes()) {
    if(!p.terminal) continue;
    const id=p.terminal,k=core.get(id),a=reports.get(id);
    const name=p.name || a?.tab_name || p.title || id;
    if(!tabs.has(p.tab)) tabs.set(p.tab,[]);
    tabs.get(p.tab).push({id,tab:p.tab,pane:p.pane,created:k?.created_ms,app:a?.app,name,
      shell:!!p.program?.shell,live:k?.state==="live" && !!k.reported,
      ready:available(p.status) && available(a?.status) && available(k?.status)});
  }
  return tabs;
}
const targets=tab=>todoTargets().get(tab)||[];

function verifyTodo(target) {
  const {id,created,tab,app,pane}=target;
  const current=targets(tab).find(p=>p.id===id && p.pane===pane);
  const sleep=shared("studio.agentSleep")?.[id];
  const op=shared("studio.sleepOperation");
  if((sleep?.created===created && sleep?.sleeping) ||
    (op?.key===id+"@"+created && op.until>Date.now())) return "请先在会话页点「唤醒」，恢复后再拖入";
  if(!current || !created || current.created!==created || current.app!==app) return "对话已变化，请重新拖入";
  if(current.shell || !app || !current.live || id.startsWith("-")) return "只能填入在线 Agent 对话";
  if(shared("studio.chatViews")?.includes(id+"@"+created+"@"+app)) return "请拖到打开的 GUI 输入框";
  if(!current.ready) return "对话正在工作或等待确认，请稍后再试";
  return null;
}

function onTarget(target) {
  const f=focused();
  return host()?.active!==false && !f?.shown && f?.tab===target.tab &&
    f.pane===target.pane && f.terminal===target.id;
}

// Paste only. A terminal without bracketed paste can interpret a newline as
// Return. Keep the original card intact and use a single line for the draft.
export async function fillTodo(target,text,valid,cx) {
  const value=text.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g," ").trim();
  if(!value) throw Error("待办内容为空");
  const refused=verifyTodo(target);
  if(refused) throw Error(refused);
  if(!valid() || host()?.active===false) return false;
  if(!onTarget(target)) {
    run("pane.focus",{pane:target.pane});
    // Herdr applies focus after the callback returns. Do not paste into the
    // previous pane or reclaim focus if the user switches away meanwhile.
    await cx.sleep(65);
  }
  if(!valid() || !onTarget(target)) throw Error("请先打开目标对话，再拖入待办");
  const res=await hc(["--json","get",target.id]);
  let k=null;
  if(res.code===0) {
    try {k=JSON.parse(res.stdout);} catch {}
  }
  if(!valid() || !onTarget(target) || verifyTodo(target) || !k || k.address!==target.id ||
    k.created_ms!==target.created || !k.reported || k.state!=="live" ||
    k.status?.app!==target.app || !available(k.status.state) ||
    !k.foreground?.pid || /^(?:zsh|sh|bash|fish|login|ssh)$/i.test(k.foreground.name))
    throw Error("对话状态已变化，未填入");
  const previous=cx.read_from_clipboard();
  cx.write_to_clipboard(value);
  try {
    if(cx.read_from_clipboard()!==value || !onTarget(target)) throw Error("未能填入，请检查输入框");
    run("terminal.paste");
  } finally {
    // Never overwrite a newer copy operation while the host handles paste.
    if(typeof previous==="string" && previous!==value) {
      await cx.sleep(100);
      if(cx.read_from_clipboard()===value) cx.write_to_clipboard(previous);
    }
  }
  return true;
}

function routeTodo(view,drag,tab,cx,body=false) {
  const list=drag.tabs.get(tab)||[];
  if(body && (activeTab()!==tab || focused()?.shown)) return warnTodo("对话已切换，请重新拖入");
  if(!list.length) return warnTodo("请拖到 Agent 对话中");
  const current=targets(tab);
  if(list.length!==current.length || list.some(p=>!current.some(q=>q.pane===p.pane && q.id===p.id)))
    return warnTodo("分屏已变化，请重新拖入");
  if(list.length>1) {
    view.todoChoice={list,card:drag.card};
    cx.notify();
  } else view.fillCard(drag.card,list[0],cx);
}

// Commit to browsing or filling once per press. Crossing another row after
// flipping the deck must never fill a draft.
export function flipTodo(view,rows,index,step,cx) {
  if(rows.length<2 || view.todoToss) return;
  const i=((index+step)%rows.length+rows.length)%rows.length;
  view.todoPhase=(view.todoPhase||0)+step;
  view.todoIndex=i;
  view.todoTop=rows[i].id;
  view.todoDelete=null;
  view.clearTodoPreview?.();
}

function clearGesture(view,cx) {
  const drag=view.todoDrag;
  if(!drag) return;
  view.todoDrag=null;
  if(drag.token && shared(gestureKey)?.token===drag.token) setShared(gestureKey,null);
  cx.notify();
}

export function grabTodo(view,card,e,cx,deck) {
  if(view.todoBusy || view.todoEdit || view.todoChoice || view.todoToss || checking()) return;
  view.clearTodoPreview?.();
  clearGesture(view,cx);
  view.todoDrag={card,start:e.position,deck,shift:0,zoom:settings().zoom||1};
  cx.stop_propagation();
}

export function watchTodoDrag(view,root) {
  return root.on_window_mouse_move((e,cx)=>{
    const drag=view.todoDrag;
    if(!drag || drag.released) return;
    if(e.pressed_button!=="left") return clearGesture(view,cx);
    if(drag.token) return;
    const dx=e.position.x-drag.start.x,dy=e.position.y-drag.start.y;
    const zoom=drag.zoom;
    if(!drag.browse && Math.hypot(dx,dy)<6*zoom) return;
    const deck=drag.deck;
    // When multiple cards are stacked only the grip starts a drop. A swipe
    // released over a terminal must never paste the task.
    if(deck && !deck.expanded && deck.rows.length>1) {
      if(!drag.browse && Math.abs(dy)>Math.abs(dx)) return;
      drag.browse=true;
      const travel=deck.travel;
      const shift=Math.max(-travel,Math.min(travel,Math.round(dx/zoom/3)*3));
      if(shift===drag.shift) return;
      drag.shift=shift;
      cx.notify();
      return;
    }
    if(deck?.expanded && (drag.card.sent || Math.abs(dx)<=Math.abs(dy))) return;
    drag.tab=activeTab();
    drag.tabs=todoTargets();
    const f=focused();
    const target=drag.tabs.get(drag.tab)?.find(p=>p.pane===f?.pane && p.id===f?.terminal);
    const gui=target && shared("studio.chatViews")?.includes(target.id+"@"+target.created+"@"+target.app);
    if(gui) drag.gui=target;
    drag.token=Date.now()+"-"+drag.card.id;
    setShared(gestureKey,{token:drag.token,card:drag.card.id,
      gui:gui?{id:target.id,pane:target.pane,created:target.created,revision:shared("studio.chatRevision")}:null,
      until:Date.now()+60000,split:drag.tabs.get(drag.tab)?.length>1});
    cx.notify();
  }).on_window_mouse_up("left",(e,cx)=>{
    const drag=view.todoDrag;
    if(!drag || drag.released) return;
    if(!drag.token) {
      if(drag.browse) {
        view.todoSkipClick=Date.now()+100;
        const {rows,index,width}=drag.deck;
        if(Math.abs(drag.shift)>=Math.min(55,width*0.22)) {
          flipTodo(view,rows,index,-Math.sign(drag.shift),cx);
        }
      }
      return clearGesture(view,cx);
    }
    // Both observers see this release. Resolve only after the title has
    // reported a hit, regardless of the order the host visits the blocks.
    drag.released=true;
    cx.timer.after(35,cx=>{
      if(view.closed || view.todoDrag!==drag) return;
      const hit=shared(gestureKey);
      clearGesture(view,cx);
      if(hit?.token!==drag.token || hit.until<Date.now() || host()?.active===false) return;
      if(hit.gui && hit.filled && drag.gui) {
        view.todoFilled(drag.card,drag.gui,cx);
        return;
      }
      if(hit.gui && !drag.row) {
        if(hit.x===e.position.x && hit.y===e.position.y) warnTodo("未填入，请在对话就绪后重新拖入");
        return;
      }
      if(drag.row) routeTodo(view,drag,drag.row,cx);
      else if(hit.x===e.position.x && hit.y===e.position.y) routeTodo(view,drag,drag.tab,cx,true);
    });
  });
}

export function todoTab(view,row,tab,t) {
  return row.when(!!view.todoDrag?.token,x=>x.cursor_grabbing().hover(y=>y.bg(t.selected)))
    .on_mouse_up("left",()=>{if(view.todoDrag?.token) view.todoDrag.row=tab;});
}

export function todoHit(e,tree,viewport,zoom) {
  const box=e.bounds,area=tree?.children?.find(n=>n.id==="workspace");
  const main=area?.children.find(n=>n.id==="main");
  const footer=tree?.children.find(n=>n.id==="status");
  if(!box || !main || main.hidden || !footer) return false;
  const bottom=viewport.height-(area.padding[0]+main.padding+footer.size.px)*zoom;
  const {x,y}=e.position;
  return x>=box.x && x<box.x+box.width && y>=box.y && y<bottom;
}

export function todoHeader(view,normal,t) {
  const active=typeof host!=="function" || host()?.active!==false;
  const g=active?shared(gestureKey):null;
  const dragging=g?.token && g.until>Date.now();
  const content=dragging?h_flex().size_full().px(12).items_center().gap(8).rounded(9)
    .bg(t.selected).text_color(t.accent).text_size(13).font_semibold()
    .child(icon("todo",16)).child(div().truncate().child(
      g.gui?"松开追加到当前 GUI 草稿，不会自动发送":g.split?"松开后选择要填入的分屏":"松开填入对话输入框，卡片移入历史待办")):normal;
  return div().id("todo-terminal-drop").size_full().child(content)
    .on_window_mouse_up("left",e=>{
      if(typeof host==="function" && host()?.active===false) return;
      const current=shared(gestureKey);
      if(current?.token && current.until>Date.now() &&
        todoHit(e,layout(),window.viewport_size(),settings().zoom||1))
        setShared(gestureKey,{...current,x:e.position.x,y:e.position.y});
    });
}
