import { agents, focused, run, shared, setShared, terminals } from "herdr";
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";

const modeKey="studio.chatViews";
const modes=()=>Array.isArray(shared(modeKey))?shared(modeKey):[];

export function chatTarget() {
  const f=focused();
  if(!f?.pane || f.shown || !/^t[a-z0-9]+$/.test(f.terminal||"")) return null;
  const agent=agents().find(a=>a.address===f.terminal && a.pane===f.pane);
  if(!["codex","agy","antigravity","mcode"].includes(agent?.app)) return null;
  const k=terminals().find(t=>t.address===f.terminal);
  if(k?.state!=="live" || !k.reported || !k.created_ms) return null;
  const id=k.address,created=k.created_ms,app=agent.app;
  const sleep=shared("studio.agentSleep")?.[id];
  if(sleep?.created===created && sleep.sleeping) return null;
  const key=id+"@"+created+"@"+app;
  return {id,created,app,key,revision:shared("studio.chatRevision"),pane:f.pane,status:agent.status,turn:k.turn,gui:modes().includes(key)};
}

export function chooseChat(target,gui) {
  const current=chatTarget();
  if(!target || target.key!==current?.key || target.pane!==current.pane) return;
  if(current.gui===gui) return;
  const next=modes().filter(k=>k!==current.key);
  if(gui) next.push(current.key);
  setShared("studio.chatRevision",(current.revision||0)+1);
  setShared(modeKey,next.slice(-64));
}

export function chatSwitch(view,t) {
  const target=chatTarget();
  const selected=target?.gui?0:1;
  const index=e=>e.local_position.x<e.bounds.width/2?0:1;
  const active=view.chatSlide?.key===target?.key?(view.chatSlide?.index??selected):selected;
  return h_flex().id("chat-switch").relative().flex_none().w(106).h(26).p(2)
    .items_center().rounded(8).bg(t.chrome).text_size(12).font_semibold()
    .accessibility_label("对话视图 · "+(selected?"TUI":"GUI"))
    .tooltip(target?"GUI 聊天视图 · TUI 原生终端":"请先打开本机 Codex、Antigravity 或 MiniMax Code 对话")
    .when(!!target,x=>x.cursor_pointer()).when(!target,x=>x.opacity(.55))
    .on_mouse_down("left",(e,cx)=>{
      if(!target || !e.local_position || !e.bounds) return;
      view.chatSlide={...target,index:index(e)};
      cx.stop_propagation();cx.notify();
    })
    .on_window_mouse_move((e,cx)=>{
      if(!view.chatSlide) return;
      if(e.pressed_button!=="left" || !e.local_position || !e.bounds) view.chatSlide=null;
      else if(view.chatSlide.index!==index(e)) view.chatSlide.index=index(e);
      else return;
      cx.notify();
    })
    .on_window_mouse_up("left",(_,cx)=>{
      const slide=view.chatSlide;
      if(!slide) return;
      view.chatSlide=null;
      chooseChat(slide,slide.index===0);
      if(shared("studio.compact")?.active==="preview" && chatTarget()?.key===slide.key)
        run("studio.open-terminal");
      cx.notify();
    })
    .child(div().absolute().id("chat-thumb").left(2+51*active).top(2).h(22).w(51)
      .bg(t.raised).rounded(6).shadow_sm().transition("left",{duration:155,easing:"ease-out"}))
    .children(["GUI","TUI"].map((label,i)=>div().w(51).text_center()
      .text_color(active===i?t.accent:t.muted).child(label)));
}
