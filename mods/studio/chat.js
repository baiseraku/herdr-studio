import { div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, Textarea, TextareaState, TextView } from "gpui-base";
import { appHome, checking, exec, hc, layout, notify, shared, setShared, terminals, theme, window as host } from "herdr";
import { chatTarget, chooseChat } from "./chat_mode.js";
import { action, icon } from "./ui.js";

const names={codex:"Codex",agy:"Antigravity",antigravity:"Antigravity",mcode:"MiniMax Code"};
const context="StudioConversation",submit="studio_chat_send";
const warn=title=>notify({title,level:"warning"});
const idle=target=>["idle","done"].includes(target?.status);

function visible() {
  const main=layout()?.children?.find(n=>n.id==="workspace")?.children?.find(n=>n.id==="main");
  if(!main || main.hidden || main.children.find(n=>n.id==="session-body")?.active!=="chat-page") return null;
  const target=chatTarget();
  return target?.gui?target:null;
}

async function read(target,token="") {
  const path=appHome()+"/mods/studio/runtime/chat.py";
  const res=await exec("/usr/bin/python3",["-I","-B",path,target.id,String(target.created),target.app,token],{timeout:6500});
  if(res.code!==0) throw Error();
  return JSON.parse(res.stdout);
}

// Share only short-lived terminal identities for dormancy. Each window owns
// its lease so a second window cannot release another window's drafts.
function protectChat(c,closing=false) {
  const now=Date.now(),keys=[];
  if(!closing) for(const entry of c.editors.values()) {
    if(entry.busy || entry.input.value()) keys.push(entry.terminal);
  }
  const stamp=keys.join(",");
  if(stamp===c.protected && (!stamp || now<c.renew)) return;
  c.protected=stamp;
  c.renew=now+30000;
  const leases=shared("studio.chatDrafts")||{};
  const next={};
  for(const [id,d] of Object.entries(leases))
    if(id!==c.owner && d?.until>now) next[id]=d;
  if(keys.length) next[c.owner]={keys,until:now+100000};
  if(keys.length || leases[c.owner]) setShared("studio.chatDrafts",next);
}

export function initChat(view,cx) {
  if(checking()) return;
  const chat=view.chat={editors:new Map(),scroll:ScrollHandle.new(),focus:cx.focus_handle()};
  chat.owner=Date.now()+"-"+Math.random();
  cx.bind_keys([context,context+" > Input"].map(context=>({context,keystroke:"cmd-enter",action:submit})));
  // A stack child lives even while hidden. Only the visible conversation polls.
  chat.timer=cx.timer.every(2000,cx=>{
    if(view.closed) return;
    if(chat.protected) protectChat(chat);
    if(host()?.visible===false) return;
    const target=visible();
    if(!target) {chat.active=null;return;}
    if(!idle(target) || !chat.active || Date.now()-chat.active.at>=12000) cx.notify();
  });
}

export function closeChat(view) {
  const c=view.chat;
  c.timer.cancel();
  protectChat(c,true);
  c.scroll.release();
  c.focus.release();
  for(const entry of c.editors.values()) entry.input.release();
}

function editor(chat,key,draft) {
  // Do not share draft text through Herdr's persisted settings. Bind to the
  // CLI session as well as the terminal so /resume cannot inherit a draft.
  if(!chat.editors.has(draft)) {
    const input=TextareaState.new({placeholder:"输入消息…",rows:2});
    input.set_auto_grow(2,6);
    input.on("change",(_,cx)=>{protectChat(chat);cx.notify();});
    chat.editors.set(draft,{input,terminal:key.split("@").slice(0,2).join("@")});
  }
  const live=new Set(terminals().filter(t=>t.state==="live").map(t=>t.address+"@"+t.created_ms));
  for(const [id,entry] of chat.editors) {
    if(id!==draft && !entry.busy && (!entry.input.value() || !live.has(entry.terminal))) {
      entry.input.release();
      chat.editors.delete(id);
    }
  }
  protectChat(chat);
  return chat.editors.get(draft);
}

function refresh(view,target,cx) {
  const c=view.chat;
  if(c.active?.key!==target.key || c.active.pane!==target.pane || c.active.revision!==target.revision) {
    c.active={...target,at:0,open:new Set()};
  }
  const a=c.active;
  const stamp=target.status+"@"+target.turn;
  if(a.pending || (a.stamp===stamp && Date.now()-a.at<(idle(target)?12000:1800))) return a;
  a.stamp=stamp;
  a.pending=true;
  cx.spawn(async cx=>{
    try {
      const data=await read(target);
      if(view.closed || c.active!==a) return;
      const live=visible();
      if(live?.key!==a.key || live.revision!==a.revision || live.pane!==a.pane) {
        c.active=null;
        return;
      }
      if(!data.token || !data.draft || !Array.isArray(data.rows)) throw Error();
      const changed=a.data?.draft!==data.draft;
      if(changed) {
        a.editor=editor(c,a.key,data.draft);
        a.open.clear();
      }
      const signature=JSON.stringify(data.rows);
      if(changed || signature!==a.signature || a.error) {
        const h=c.scroll;
        if(changed || h.offset().y+h.viewport_size().height>=h.content_size().height-12)
          h.scroll_to_item(data.rows.length+1);
        if(!changed) for(const i of a.open)
          if(JSON.stringify(a.data.rows[i])!==JSON.stringify(data.rows[i])) a.open.delete(i);
        a.signature=signature;
      }
      a.data=data;
      a.error=false;
    } catch {
      a.error=true;
    } finally {
      a.pending=false;
      a.at=Date.now();
      if(!view.closed && c.active===a) cx.notify();
    }
  });
  return a;
}

export function sendChat(view,a,cx) {
  const entry=a.editor,token=a.data?.token;
  const ready=()=>{
    if(view.closed || view.chat.active!==a || a.error || !entry || a.editor!==entry || host()?.active===false)
      return false;
    const target=visible();
    return target?.key===a.key && target.pane===a.pane && target.revision===a.revision &&
      a.data?.token===token && target.status==="idle";
  };
  if(!ready() || entry.busy) return;
  const text=entry.input.value();
  if(!text.trim()) return;
  if(text.length>16000 || /[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)) return warn("请缩短消息或移除控制字符");
  entry.busy=true;
  cx.notify();
  cx.spawn(async cx=>{
    let attempted=false;
    try {
      const check=await read(a,token);
      if(!check.ready || !ready() || entry.input.value()!==text) throw Error();
      // Core enforces idle and handles bracketed paste. Never force a dialog,
      // retry an ambiguous delivery, or fall back to typing into a shell.
      attempted=true;
      const result=await hc(["send","--json","--if","idle",a.id,"--",text]);
      if(result.code!==0 || JSON.parse(result.stdout)?.turn==null) throw Error();
      if(!view.closed && entry.input.value()===text) entry.input.set_value("");
    } catch {
      if(!view.closed) warn(attempted?"发送未确认，已保留草稿。请切到 TUI 核对后再试":"未发送，请切到 TUI 核对对话、草稿和终端状态");
    } finally {
      entry.busy=false;
      a.at=0;
      if(!view.closed) {protectChat(view.chat);cx.notify();}
    }
  });
}

function toolGroup(a,row,i,t) {
  const open=a.open.has(i);
  const title=row.count===1?row.items[0].text:row.count+" 项操作";
  return v_flex().flex_none().gap(4)
    .child(h_flex().items_center().child(action("chat-tools-"+i,open?"collapse":"expand",
      title,open?"收起操作":"展开操作",()=>open?a.open.delete(i):a.open.add(i))))
    .when(open,x=>x.child(v_flex().p(10).gap(6).rounded(9).bg(t.chrome).text_size(12)
      .when(row.count>row.items.length,x=>x.child("仅显示最近 "+row.items.length+" 项"))
      .children(row.items.map(item=>div().truncate().tooltip(item.text+" "+item.detail)
        .child(item.text+(item.detail?" · "+item.detail:""))))));
}

function bubble(a,row,i,t) {
  if(row.role==="tools") return toolGroup(a,row,i,t);
  const user=row.role==="user";
  const id="msg-"+a.data.draft+"-"+i;
  if(row.role==="helper" && !a.open.has(i)) return h_flex().flex_none()
    .child(action("expand-"+id,"expand",row.name,"展开助手消息",()=>a.open.add(i)));

  const text=TextView.markdown(id,row.text).raw_html(false).selectable(true).text_size(15);
  return v_flex().flex_none().min_w(0).gap(6)
    .when(user,x=>x.pl(28).items_end())
    .child(h_flex().items_center().gap(6).text_size(12).font_semibold().text_color(user?t.muted:t.accent)
      .child(user?"你":row.name||names[a.app])
      .when(row.role==="helper",x=>x.child(action("collapse-"+id,"collapse","","收起助手消息",()=>a.open.delete(i))))
      .child(action("copy-"+id,null,"复制","复制消息原文",cx=>cx.write_to_clipboard(row.text)).h(20)))
    .child(div().min_w(0).max_w("100%").when(user,x=>x.rounded(13).rounded_tr(4).bg(t.selected).px(13).py(10))
      .when(!user,x=>x.w_full()).child(text));
}

function composer(view,a,target,t) {
  const entry=a.editor,busy=entry.busy,ready=target.status==="idle" && !busy && !!entry.input.value().trim();
  const hint=busy?"发送中…":target.status==="working"?"正在工作 · 可先写草稿":
    target.status==="idle"?"⌘ ↵ 发送":"请切回 TUI 查看已完成的对话";
  return v_flex().id("chat-compose").flex_none().mx(12).mb(10).px(11).py(9).gap(4)
    .bg(t.raised).rounded(14).border_1().border_color(t.border)
    .track_focus(view.chat.focus).key_context(context).on_action(submit,(_,cx)=>{
      cx.stop_propagation();sendChat(view,a,cx);
    })
    .child(Textarea.new(entry.input).w_full().text_size(14))
    .child(h_flex().items_center().gap(6).text_size(12).text_color(t.muted)
      .when(target.status==="working",x=>x.child(icon("wait",13,t.working)))
      .child(div().flex_1().truncate().child(hint))
      .child(action("chat-send","send","发送","发送到当前对话 · ⌘↵",cx=>sendChat(view,a,cx))
        .bg(ready?t.accent:t.chrome).text_color(ready?t.accent_foreground:t.dim)
        .when(!ready,x=>x.opacity(.68))));
}

export function chatPage(view,cx) {
  const c=view.chat,t=theme();
  const page=v_flex().size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13);
  const target=c && visible();
  if(!target) {if(c) c.active=null;return page;}
  const a=refresh(view,target,cx);
  const back=action("chat-terminal","shell","打开 TUI","切回同一终端",()=>chooseChat(target,false),true);
  if(a.error || !a.data) return page.items_center().justify_center().gap(12).text_color(t.muted)
    .child(icon(a.error?"shell":"wait",22))
    .child(a.error?"暂时无法读取此对话":"正在读取对话…")
    .when(a.error,x=>x.child(h_flex().gap(6).child(back)
      .child(action("chat-retry","refresh","重试","重新读取",()=>{a.at=0;}))));
  const {rows,older}=a.data;
  const list=v_flex().id("chat-list").flex_1().min_h(0).px(20).py(12).gap(14)
    .overflow_y_scrollbar().track_scroll(c.scroll)
    .child(div().flex_none().text_center().text_size(12).text_color(t.muted)
      .child(older?"最近消息 · 更早记录请查看 TUI":rows.length?"":"在下方输入消息，开始对话"))
    .children(rows.map((row,i)=>bubble(a,row,i,t)))
    .child(div().h(1).flex_none());
  const controls=h_flex().h(34).flex_none().px(10).items_center().gap(4)
    .child(action("chat-refresh","refresh","","刷新消息",()=>{a.at=0;}))
    .child(div().flex_1())
    .child(action("chat-latest","showMore","最新","滚动到最新消息",()=>c.scroll.scroll_to_item(rows.length+1)));
  return page.child(list).child(controls)
    .child(target.status==="blocked"?h_flex().flex_none().mx(14).mb(12).items_center()
      .child(div().flex_1().text_color(t.blocked).child("请在终端中确认")).child(back):composer(view,a,target,t));
}
