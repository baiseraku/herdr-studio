import { agents, appHome, checking, exec, focused, layout, notify, panes, run, setShared, shared, spaces, terminals } from "herdr";
import { h_flex, v_flex } from "gpui-base";
import { div } from "gpui-kit";
import { action, icon } from "./ui.js";
import { chatTarget } from "./chat_mode.js";
import { states } from "./sessions.js";

const bridge=()=>appHome()+"/mods/studio/runtime/dormancy.py";
const indexKey="studio.agentSleep", versionKey="studio.agentSleepVersion", prefKey="studio.autoSleep", draftKey="studio.protectedEdits";
const delay=15*60*1000, lockTtl=40000;
const keyOf=(address,created)=>address+"@"+created;
const autoEnabled=()=>shared(prefKey)!==false;
const sleepVersion=()=>shared(versionKey)||0;
const bumpVersion=()=>{const next=sleepVersion()+1;setShared(versionKey,next);return next;};

async function call(...args) {
  const r=await exec("/usr/bin/python3",["-I","-B",bridge(),...args],{timeout:16000});
  if(r.code!==0) throw Error("无法调用 Studio 休眠助手，请重新安装 Studio");
  const data=JSON.parse(r.stdout);
  if(!data.ok) {
    const err=Error(data.error);
    err.refused=true;
    throw err;
  }
  return data;
}

// Preview and status are separate views. Publish only terminal IDs, never
// filenames, document bodies or terminal text.
export function protectEdits(view,cx) {
  const ids=[];
  for(const pair of view.sessions.values()) {
    if(pair.terminal && [pair.mine,pair.remote].some(source=>
      states(source).some(s=>s.draft || s.transfer || s.draft?.saving))) ids.push(pair.terminal);
  }
  const token=JSON.stringify(ids.sort());
  if(token===view.editToken) return;
  view.editToken=token;
  cx.spawn(async()=>{
    if(!view.closed && token===view.editToken && JSON.stringify(shared(draftKey)||[])!==token)
      setShared(draftKey,ids);
  });
}

function snapshot() {
  const visible=new Set(spaces().filter(s=>s.active).flatMap(s=>s.tabs.filter(t=>t.active).map(t=>t.id)));
  const live=terminals().filter(t=>t.state==="live");
  const children=new Set(live.map(t=>t.parent));
  const core=new Map(live.map(t=>[t.address,t]));
  const reports=new Map(agents().map(a=>[a.address,a]));
  const protectedIds=shared(draftKey);
  const edits=new Set(Array.isArray(protectedIds)?protectedIds:[]);
  const drafts=shared("studio.chatDrafts")||{};
  const items=shared(indexKey)||{};
  const rows=[];
  for(const pane of panes()) {
    const id=pane.terminal,k=core.get(id),a=reports.get(id);
    if(!k || k.parent || !/^t[a-z0-9]+$/.test(id) || !k.created_ms) continue;
    const item=items[id]?.created===k.created_ms?items[id]:null;
    const supported=["codex","antigravity","agy","mcode"].includes(a?.app);
    if(!item && !supported) continue;
    const pinned=!!a?.pinned;
    const active=visible.has(pane.tab);
    const idle=!!item && !item.sleeping && !active && !pinned && !children.has(id) && !edits.has(id)
      && !Object.values(drafts).some(d=>d.until>Date.now() && d.keys?.includes(keyOf(id,k.created_ms)))
      && supported && ["idle","done"].includes(a.status) && ["idle","done"].includes(pane.status);
    rows.push({id,pane:pane.pane,created:k.created_ms,key:keyOf(id,k.created_ms),active,idle,pinned,
      since:a?.since,turn:k.turn,sleeping:!!item?.sleeping,managed:!!item});
  }
  return rows;
}

export function candidates(view,rows,now,enabled) {
  const next=new Map(),due=[];
  for(const row of rows) {
    if(!enabled || !row.idle) continue;
    const old=view.idleSince?.get(row.key);
    const same=old && old.turn===row.turn && old.since===row.since && old.at<=now;
    const entry=same?old:{at:now,turn:row.turn,since:row.since};
    next.set(row.key,entry);
    if(now-entry.at>=delay && now>=(entry.retry||0)) due.push(row);
  }
  view.idleSince=next;
  return due;
}

function busy(row) {
  const op=shared("studio.sleepOperation"), now=Date.now();
  return op && op.until>now && op.until<=now+lockTtl && (!row || op.key===row.key);
}

function update(items,expectedVersion=null) {
  if(expectedVersion!==null && sleepVersion()!==expectedVersion) return;
  if(JSON.stringify(items)!==JSON.stringify(shared(indexKey))) setShared(indexKey,items);
}

function eligible(row,mode) {
  const live=snapshot().find(r=>r.key===row.key && r.pane===row.pane);
  if(mode!=="wake") return live?.idle && (mode!=="auto" || autoEnabled());
  const f=focused();
  return live?.sleeping && live.active && f?.pane===row.pane && f.terminal===row.id && !f.shown;
}

function request(row,mode,cx,onRefused) {
  if(busy()) return false;
  if(!eligible(row,mode)) {
    if(mode==="sleep") notify({title:"请切到其他对话，确认没有草稿、子任务或固定标记",level:"warning"});
    return false;
  }
  const op={key:row.key,mode,until:Date.now()+lockTtl};
  setShared("studio.sleepOperation",op);
  cx.spawn(async cx=>{
    try {
      if(!eligible(row,mode)) return;
      await call(mode,row.id,String(row.created));
      bumpVersion();
      update({...shared(indexKey),[row.id]:{created:row.created,sleeping:mode!=="wake"}});
    } catch(e) {
      if(mode==="auto" && e?.refused) {
        onRefused?.();
      } else {
        if(mode!=="auto") notify({title:e.message||"操作未完成，请重试",level:"warning"});
        const ver=sleepVersion();
        try {
          const data=await call("scan");
          if(shared("studio.sleepOperation")?.until===op.until) update(data.items,ver);
        } catch {}
      }
    } finally {
      if(shared("studio.sleepOperation")?.until===op.until) setShared("studio.sleepOperation",null);
      cx.notify();
    }
  });
  return true;
}

// Run only from the persistent status bar. Timers merely schedule a render;
// no background service, shell or per-conversation polling loop is needed.
export function watchSleep(view,cx) {
  if(checking() || view.closed) return;
  view.sleepTimer??=cx.timer.every(30000,cx=>{if(!view.closed) cx.notify();});
  const now=Date.now(),rows=snapshot();
  const due=candidates(view,rows,now,autoEnabled());
  if(view.sleepChecking || busy()) return;
  const signature=rows.map(r=>r.key).join(",");
  if(view.sleepSignature!==signature || now-view.sleepScan>=60000 || now<view.sleepScan) {
    view.sleepChecking=true;
    view.sleepSignature=signature;
    view.sleepScan=now;
    const ver=sleepVersion();
    cx.spawn(async cx=>{
      try {
        const data=await call("scan");
        if(view.closed || busy() || sleepVersion()!==ver) {
          view.sleepSignature=null;
          return;
        }
        update(data.items,ver);
      } catch { /* Keep wake controls available while runtime reloads. */ }
      finally { view.sleepChecking=false;if(!view.closed) cx.notify(); }
    });
    return;
  }
  if(due.length) {
    const row=due[0], entry=view.idleSince.get(row.key);
    entry.retry=now+60000;
    cx.spawn(async cx=>{
      if(!view.closed && view.idleSince.get(row.key)===entry) {
        request(row,"auto",cx,()=>{
          if(view.idleSince?.get(row.key)!==entry) return;
          entry.fails=(entry.fails||0)+1;
          entry.retry=Date.now()+Math.min(delay,60000*(2**Math.min(entry.fails,4)));
        });
      }
    });
  }
}

export function sleepRows() {
  return new Map(snapshot().filter(r=>r.managed).map(r=>[r.id,r]));
}

function sleepingPane() {
  const f=focused();
  if(!f?.terminal || f.shown || !shared(indexKey)?.[f.terminal]?.sleeping) return null;
  return snapshot().find(r=>r.sleeping && r.active && r.id===f.terminal && r.pane===f.pane);
}

// The title remains mounted for all stack children. Reconcile saved layout
// clicks too, so a reload on a different tab cannot strand the sleep page.
export function syncSleepPage(view,cx) {
  const area=layout()?.children?.find(n=>n.id==="workspace");
  const main=area?.children.find(n=>n.id==="main");
  const stack=main?.children.find(n=>n.id==="session-body");
  const selected=()=>sleepingPane()?"sleep-page":chatTarget()?.gui?"chat-page":"terminal";
  const child=selected();
  if(stack && stack.active!==child && !view.switchingPage) {
    view.switchingPage=true;
    cx.spawn(async()=>{
      view.switchingPage=false;
      if(!view.closed) run("layout.select",{stack:stack.id,child:selected()});
    });
  }
  return child==="sleep-page";
}

export function sleepPage(t) {
  const page=v_flex().size_full().items_center().justify_center();
  const row=sleepingPane();
  if(!row) return page;
  if(busy()) return page.child(h_flex().items_center().gap(6).text_size(13).text_color(t.muted)
    .child(icon("wait",15)).child(busy(row)?"正在唤醒…":"请稍候…"));
  return page.child(action("wake-"+row.id,"awake","唤醒","唤醒当前对话",
    cx=>request(row,"wake",cx),true,t).h(36).px(18).text_size(13));
}

export function sleepButton(view,row,t,mark) {
  if(busy(row)) return icon("wait",14,t.muted);
  const tip=row.sleeping?"已休眠 · 打开会话后点击「唤醒」":row.pinned?"已固定 · 管理休眠":"管理对话休眠";
  return h_flex().id("sleep-"+row.id).size(25).items_center().justify_center().rounded(6)
    .cursor_pointer().hover(x=>x.bg(t.hover)).tooltip(tip).accessibility_label(tip)
    .on_click((_,cx)=>{
      cx.stop_propagation();
      if(row.sleeping) run("pane.focus",{pane:row.pane});
      else view.sleepMenu=view.sleepMenu===row.key?null:row.key;
      cx.notify();
    })
    .child(row.sleeping?icon("awake",15,t.accent):row.pinned?icon("pin",14,t.accent):
      view.overSleep===row.id?icon("awake",15,t.muted):mark);
}

export function sleepMenu(view,row,t) {
  const dismiss=()=>{view.sleepMenu=null;};
  const tip=row.pinned?"取消固定后允许休眠":row.active?"切到其他对话后可休眠":
    row.idle?"保留历史，确认后唤醒":"任务、审批或编辑中";
  return v_flex().id("sleep-panel-"+row.id).flex_none().mx(5).p(7).gap(4).rounded(8).bg(t.surface)
    .on_mouse_down_out((_,cx)=>{dismiss();cx.notify();})
    .child(div().text_size(12).text_color(t.muted).truncate().tooltip(tip).child(tip))
    .child(h_flex().items_center().justify_end().gap(3)
      .child(action("pin-"+row.id,"pin",row.pinned?"取消固定":"固定","固定的对话不会自动休眠",()=>{
        dismiss();
        if(snapshot().some(r=>r.key===row.key && !r.sleeping))
          run("terminal.pin",{terminal:row.id,pinned:!row.pinned});
      },row.pinned,t))
      .when(row.idle,x=>x.child(action("sleep-now-"+row.id,"awake","休眠","释放助手和工具进程",cx=>{
        dismiss();request(row,"sleep",cx);
      },false,t))));
}

export function autoControl(t,compact) {
  const on=autoEnabled();
  const tip="对话自动休眠"+(on?"已开启，后台空闲 15 分钟后释放进程。点击关闭":"已关闭。点击开启");
  return action("auto-sleep","awake",compact?"":"休眠",tip,()=>{
    setShared(prefKey,!on);
    notify({title:on?"已关闭自动休眠":"已开启后台空闲 15 分钟自动休眠"});
  },on,t);
}
