import { bindMenu, menuControls } from "./chat_menu.js";
import { stage, reconcile } from "./chat_pending.js";
import { readStoredTodos } from "./todo_store.js";
import { drawChat } from "./chat_view.js";
import { div } from "gpui-kit";
import { ScrollHandle, TextareaState } from "gpui-base";
import { appHome, checking, exec, hc, layout, notify, pickFiles, shared, setShared, terminals, window as host } from "herdr";
import { chatTarget } from "./chat_mode.js";

const context="StudioConversation",submit="studio_chat_send";
const warn=title=>notify({title,level:"warning"});
const idle=target=>["idle","done"].includes(target?.status);

function visible() {
  const main=layout()?.children?.find(n=>n.id==="workspace")?.children?.find(n=>n.id==="main");
  if(!main || main.hidden || main.children.find(n=>n.id==="session-body")?.active!=="chat-page") return null;
  const target=chatTarget();
  return target?.gui?target:null;
}

async function read(target,token="",count=48) {
  const path=appHome()+"/mods/studio/runtime/chat.py";
  const res=await exec("/usr/bin/python3",["-I","-B",path,target.id,String(target.created),target.app,token,String(count)],{timeout:6500});
  if(res.code!==0) throw Error();
  return JSON.parse(res.stdout);
}

// Share only short-lived terminal identities for dormancy. Each window owns
// its lease so a second window cannot release another window's drafts.
function protectChat(c,closing=false) {
  const now=Date.now(),keys=[];
  if(!closing) for(const entry of c.editors.values()) {
    if(entry.busy || entry.pasting || entry.pendingMessages?.some(p=>Date.now()-p.at<120000) || entry.files.length || entry.input.value()) keys.push(entry.terminal);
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
  const chat=view.chat={editors:new Map(),focus:cx.focus_handle()};
  chat.paste=(entry,cx)=>{
    const a=chat.active;
    if(a?.editor!==entry || entry.busy || entry.pasting || !current(view,a,entry)) return;
    entry.pasting=true;
    protectChat(chat);
    cx.notify();
    cx.spawn(async cx=>{
      try {
        const r=await exec(appHome()+"/mods/studio/chat-paste",[],{timeout:10000});
        if(!current(view,a,entry)) return;
        if(r.code===0) filesFor(view,a,[r.stdout.trim()],cx);
        else warn(r.code===4?"图片过大，请改用文件路径":r.code===2?"剪贴板没有可用图片":"无法读取剪贴板图片");
      } catch {warn("粘贴图片失败，请拖入图片文件");}
      finally {
        entry.pasting=false;
        if(!view.closed) {protectChat(chat);cx.notify();}
      }
    });
  };
  chat.submit=(entry,cx)=>{
    if(chat.active?.editor===entry) menus(view,chat.active,cx).submit(cx);
  };
  chat.owner=Date.now()+"-"+Math.random();
  // Bind inside the native Input context, before its multiline Enter action.
  // Shift+Enter is deliberately left to the IME/textarea.
  bindMenu(cx,context);
  cx.bind_keys(["enter","cmd-enter"].map(keystroke=>({context:context+" > Input",keystroke,action:submit})));
  // A stack child lives even while hidden. Only the visible conversation polls.
  chat.timer=cx.timer.every(1200,cx=>{
    if(view.closed) return;
    if(chat.protected) protectChat(chat);
    if(host()?.visible===false) return;
    const target=visible();
    if(!target) {chat.active=null;return;}
    if(!idle(target) || !chat.active || polling(chat.active.editor) || Date.now()-chat.active.at>=8000) cx.notify();
  });
}

export function closeChat(view) {
  const c=view.chat;
  c.timer.cancel();
  protectChat(c,true);

  c.focus.release();
  for(const entry of c.editors.values()) {entry.input.release();entry.scroll.release();}
}

function editor(chat,key,draft) {
  // Do not share draft text through Herdr's persisted settings. Bind to the
  // CLI session as well as the terminal so /resume cannot inherit a draft.
  if(!chat.editors.has(draft)) {
    const input=TextareaState.new({placeholder:"输入消息…",rows:2});
    input.set_auto_grow(2,7);
    const entry={input,files:[],scroll:ScrollHandle.new(),open:new Set(),limit:48,
      terminal:key.split("@").slice(0,2).join("@")};
    input.on("change",(_,cx)=>{entry.choice=0;entry.dismissed=null;entry.notice=null;protectChat(chat);cx.notify();});
    // The native multiline action also emits submit after inserting a newline
    // when the host's keymap takes precedence over the view binding.
    input.on("submit",(event,cx)=>{
      if(event?.shift || event?.composing) return;
      const value=input.value();
      if(value.endsWith("\n")) input.set_value(value.slice(0,-1));
      chat.submit(entry,cx);
    });
    input.on("paste_other",(_,cx)=>chat.paste(entry,cx));
    input.on("focus",(_,cx)=>{entry.focused=true;cx.notify();});
    input.on("blur",(_,cx)=>{entry.focused=false;cx.notify();});
    chat.editors.set(draft,entry);
  }
  const live=new Set(terminals().filter(t=>t.state==="live").map(t=>t.address+"@"+t.created_ms));
  const recent=chat.editors.get(draft);
  chat.editors.delete(draft);
  chat.editors.set(draft,recent);
  for(const [id,entry] of chat.editors) {
    if(id===draft || entry.busy || entry.pasting || entry.pendingMessages?.length && live.has(entry.terminal)) continue;
    if(!live.has(entry.terminal) || (chat.editors.size>16 && !entry.input.value() && !entry.files.length)) {
      entry.input.release();
      entry.scroll.release();
      chat.editors.delete(id);
    }
  }
  protectChat(chat);
  return chat.editors.get(draft);
}

function atEnd(h) {
  return h.offset().y+h.viewport_size().height>=h.content_size().height-18;
}

// ScrollHandle retains the pixel offset while this conversation is hidden.
// Reapply a bottom request after Markdown's asynchronous layout settles.
function jump(view,a,index,cx) {
  const entry=a.editor,stamp=entry.jump=(entry.jump||0)+1;
  const move=cx=>{
    if(view.closed || view.chat.active!==a || a.editor!==entry || entry.jump!==stamp) return;
    entry.scroll.scroll_to_item(index);
    cx.notify();
  };
  move(cx);
  cx.timer?.after?.(75,move);
  cx.timer?.after?.(260,move);
}

function latest(view,a,cx,follow=false) {
  const e=a.editor;
  e.loadingOlder=false;
  e.follow=follow;
  a.data=e.shown=e.latest;
  jump(view,a,a.data.rows.length+1,cx);
}

function todoInChat(view,a,event,cx) {
  const gesture=shared("studio.todoGesture"),g=gesture?.gui;
  const b=event.bounds,p=event.position,e=a.editor;
  if(!g || gesture.filled || gesture.until<Date.now() || !b || !p ||
    p.x<b.x || p.y<b.y || p.x>=b.x+b.width || p.y>=b.y+b.height ||
    g.id!==a.id || g.pane!==a.pane || g.created!==a.created || g.revision!==a.revision ||
    !current(view,a,e) || e.busy) return;
  const card=readStoredTodos().items?.find(c=>c.id===gesture.card && !c.sent);
  if(!card?.text.trim()) return;
  const value=[e.input.value(),card.text].filter(Boolean).join("\n");
  if(value.length>16000) return warn("草稿加上待办超过输入上限");
  e.input.set_value(value);
  if(e.input.value()!==value) return;
  setShared("studio.todoGesture",{...gesture,filled:true});
  protectChat(view.chat);
  e.input.focus();
  cx.notify();
}

function polling(e) {
  return e?.pendingMessages?.some(p=>Date.now()-p.at<30000) || e?.configuring || e?.latest?.meta?.picker;
}

function refresh(view,target,cx) {
  const c=view.chat;
  if(c.active?.key!==target.key || c.active.pane!==target.pane || c.active.revision!==target.revision) {
    c.active={...target,at:0};
  }
  const a=c.active;
  const stamp=target.status+"@"+target.turn;
  if(a.pending || (a.stamp===stamp && Date.now()-a.at<(idle(target) && !polling(a.editor)?8000:1100))) return a;
  a.stamp=stamp;
  a.pending=true;
  cx.spawn(async cx=>{
    try {
      const limit=a.editor?.limit||48;
      const data=await read(target,"",limit);
      if(view.closed || c.active!==a) return;
      const live=visible();
      if(live?.key!==a.key || live.revision!==a.revision || live.pane!==a.pane) {
        c.active=null;
        return;
      }
      if(!data.token || !data.draft || !Array.isArray(data.rows)) throw Error();
      const changed=a.data?.draft!==data.draft;
      if(changed) a.editor=editor(c,a.key,data.draft);
      const e=a.editor;
      if(e.limit!==limit) {a.stamp=null;return;}
      const follow=!e.shown || atEnd(e.scroll) || e.follow || e.pin;
      const older=e.loadingOlder;
      e.latest=data;
      reconcile(e,data.rows);
      const pending=e.pendingSwitch;
      const actual=pending?.kind==="model"?data.meta?.model:data.meta?.effort;
      if(pending?.to && actual && (actual===pending.to || actual.toLowerCase().endsWith(String(pending.to).toLowerCase())))
        e.pendingSwitch=null;
      protectChat(c);
      // Do not slide the bounded history window underneath a reader.
      // Reuse only the same session's rows, never its old delivery token.
      if(older && e.shown) {
        const positions=new Map(data.rows.map((row,i)=>[row.key,i]));
        const anchor=e.shown.rows.find(row=>positions.has(row.key));
        if(anchor) jump(view,a,positions.get(anchor.key)+1,cx);
      } else if(follow && (changed || e.follow || JSON.stringify(a.data?.rows)!==JSON.stringify(data.rows))) {
        jump(view,a,data.rows.length+1,cx);
      }
      const shifted=!follow && !older && e.shown.rows[0]?.key!==data.rows[0]?.key;
      e.shown=shifted?{...data,rows:e.shown.rows,older:e.shown.older}:data;
      e.pin=!!follow && !older;
      e.follow=e.loadingOlder=false;
      a.data=e.shown;
      a.error=false;
      if(e.pendingSwitch?.queued && !e.pendingSwitch.applying && idle(target)) {
        e.pendingSwitch.applying=true;
        const kind=e.pendingSwitch.kind;
        cx.timer?.after?.(0,()=>{
          if(!view.closed && c.active===a) menus(view,a,cx).command(kind,cx);
        });
      }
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

function current(view,a,entry) {
  if(view.closed || view.chat.active!==a || a.error || !entry || a.editor!==entry || host()?.active===false)
    return null;
  const target=visible();
  return target?.key===a.key && target.pane===a.pane && target.revision===a.revision?target:null;
}

function filesFor(view,a,paths,cx) {
  const entry=a.editor;
  if(!current(view,a,entry) || !paths?.length || entry.busy) return;
  const files=[...new Set([...entry.files,...paths])];
  if(files.length>8 || files.some(p=>!p.startsWith("/") || /[\x00-\x1f\x7f]/.test(p)))
    return warn("最多引用 8 个本地文件，路径不能包含控制字符");
  entry.files=files;
  entry.notice=null;
  protectChat(view.chat);
  entry.input.focus();
  cx.notify();
}

function payload(entry) {
  const paths=entry.files.map(p=>JSON.stringify(p));
  return [entry.input.value(),...paths].filter(Boolean).join("\n");
}

export function sendChat(view,a,cx) {
  const entry=a.editor,token=a.data?.token;
  const target=current(view,a,entry);
  if(!target || entry.busy || entry.pasting || !["working","idle","done"].includes(target.status)) return;
  const text=payload(entry);
  if(!text.trim()) return;
  if(text.length>16000 || /[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)) return warn("请缩短消息或移除控制字符");
  latest(view,a,cx,true);
  entry.pin=true;
  const receipt=stage(entry,text);
  entry.busy=true;
  entry.notice=null;
  cx.notify();
  cx.spawn(async cx=>{
    let attempted=false;
    try {
      const check=await read(a,token);
      if(!check.ready) {
        entry.notice=check.reason||"无法验证当前对话，请刷新后重试";
        return;
      }
      const live=current(view,a,entry);
      if(!live || a.data?.token!==token || payload(entry)!==text ||
         !["idle","working","done"].includes(check.state) ||
         (idle(live)?check.state==="working":live.status!==check.state)) {
        entry.notice="对话或输入发生变化，请确认后重新发送";
        return;
      }
      // Core 0.1.23 has no --if done. A freshly verified done terminal
      // still gets the default blocked-dialog guard. Never use --force.
      const guard=check.state==="done"?[]:["--if",check.state];
      attempted=true;
      const result=await hc(["send","--json",...guard,a.id,"--",text]);
      if(result.code!==0 || JSON.parse(result.stdout)?.turn==null) throw Error();
      if(!view.closed) {
        receipt.delivered=true;
        if(payload(entry)===text) entry.input.set_value("");
        entry.files=[];
        if(entry.pin && view.chat.active===a) latest(view,a,cx,true);
        entry.notice=null;
        reconcile(entry,entry.latest.rows);
      }
    } catch {
      if(!view.closed) entry.notice=attempted?"投递未确认，请先核对终端，避免重复发送":"暂时无法连接会话，请刷新后重试";
    } finally {
      if(!receipt.delivered) entry.pendingMessages=entry.pendingMessages.filter(p=>p!==receipt);
      entry.busy=false;
      a.at=0;
      if(!view.closed) {protectChat(view.chat);cx.notify();}
    }
  });
}

function menus(view,a,cx) {
  const e=a.editor;
  return menuControls(a,cx,read,()=>current(view,a,e),()=>{
    if(!view.closed) protectChat(view.chat);
  },cx=>sendChat(view,a,cx));
}

export function chatPage(view,cx) {
  const c=view.chat,target=c && visible();
  if(!target) {if(c) c.active=null;return div();}
  const a=refresh(view,target,cx);
  const controls={
    context,submit,
    menu:a.data && !a.error?menus(view,a,cx):null,
    send:cx=>sendChat(view,a,cx),
    quote:text=>{
      const input=a.editor.input;
      input.replace(text.split("\n").map(line=>"> "+line).join("\n")+"\n\n");
      input.focus();
    },
    latest:cx=>{a.editor.pin=true;latest(view,a,cx);},
    todo:(event,cx)=>todoInChat(view,a,event,cx),
    dragging:!!shared("studio.todoGesture")?.gui && shared("studio.todoGesture").until>Date.now(),
    older:()=>{
      if(a.editor.loadingOlder || a.editor.limit>=192) return;
      a.editor.limit+=48;
      a.editor.pin=a.editor.follow=false;
      a.editor.loadingOlder=true;
      a.at=0;
    },
    attach:(paths,cx)=>filesFor(view,a,paths,cx),
    pick:cx=>cx.spawn(async cx=>{
      try {
        const paths=await pickFiles({multiple:true,prompt:"引用文件"});
        filesFor(view,a,paths,cx);
      } catch {warn("无法打开文件选择器");}
    }),
    remove:path=>{
      a.editor.files=a.editor.files.filter(p=>p!==path);
      protectChat(c);
    },
  };
  return drawChat(c,a,target,controls);
}
