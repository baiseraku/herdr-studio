import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, shared, setShared } from "herdr";
import { action, icon } from "./ui.js";

const inboxKey="studio.inbox";
const deliveryId=item=>JSON.stringify([item.terminal,item.created]);
const day=86400000;
const clip=(text,max)=>text.length<=max?text:Array.from(text).slice(0,max).join("");

function records() {
  const saved=shared(inboxKey);
  if(!Array.isArray(saved)) return [];
  return saved.filter(r=>r && typeof r.terminal==="string" && Number.isFinite(r.at) &&
    (r.acked || (typeof r.title==="string" && typeof r.space==="string")));
}

function resumed(item) {
  return item?.status==="working" || item?.status==="blocked";
}

function retireDelivery(record,at) {
  record.acked=at;
  delete record.title;
  delete record.space;
}

// Looking at a done agent turns it idle, also on other clients. Only an
// explicit done is a delivery. Keep a receipt after acceptance so an unread
// 'done' in the core cannot reappear on every frame or plugin reload.
function reconcile(items) {
  const now=Date.now(), saved=records(), byId=new Map(saved.map(r=>[deliveryId(r),r]));
  let dirty=false;
  for(const item of items) {
    const key=deliveryId(item), previous=byId.get(key);
    if(item.status!=="done") {
      // A follow-up supersedes the old result. Keep the revision and arm
      // the next completion even on cores without turn or since.
      if(previous && resumed(item) && (!previous.armed || !previous.acked)) {
        if(!previous.acked) retireDelivery(previous,now);
        previous.armed=true;
        dirty=true;
      }
      continue;
    }
    if(previous && !previous.armed) {
      if(previous.turn!=null && item.turn!=null) {
        if(item.turn<=previous.turn) continue;
      } else if(!item.since || !previous.since || item.since<=previous.since) continue;
    }
    const {terminal,created,turn,since}=item;
    const at=since || now;
    const revision=(previous?.revision||0)+1;
    byId.set(key,{terminal,created,turn,since,at,revision,
      title:clip(item.title,180),space:clip(item.space,100)});
    dirty=true;
  }
  // Never expire outstanding tasks. Drop old receipts only for absent agents.
  const live=new Set(items.map(deliveryId));
  for(const [key,r] of byId) {
    if(r.acked && now-r.acked>30*day && !live.has(key)) {
      byId.delete(key);
      dirty=true;
    }
  }
  if(dirty) setShared(inboxKey,[...byId.values()].sort((a,b)=>b.at-a.at));
}

export function inboxSignature(all,core,report) {
  let sig="";
  for(const p of all) {
    if(p.terminal) sig+=p.tab+"\0"+p.terminal+"\0"+p.pane+"\0"+(p.status||"")+"\0"+(p.title||"")+"\0"+(p.name||"")+"\n";
  }
  sig+="\x1f";
  for(const k of core) {
    if(k.state==="live") sig+=k.address+"\0"+(k.parent||"")+"\0"+(k.created_ms??"")+"\0"+(k.status||"")+"\0"+(k.turn??"")+"\0"+(k.reported?1:0)+"\0"+(k.report?.state||"")+"\0"+(k.report?.app||"")+"\0"+(k.name||"")+"\0"+(k.title||"")+"\n";
  }
  sig+="\x1f";
  for(const a of report) sig+=a.address+"\0"+(a.since??"")+"\n";
  return sig;
}

export function syncInbox(view,cx,conversations,report=agents()) {
  const times=new Map(report.map(a=>[a.address,a.since]));
  const items=[...conversations.values()].map(item=>({...item,since:times.get(item.terminal)??null}));
  const key=JSON.stringify(items.map(i=>[i.terminal,i.created,i.status,i.turn,i.since]));
  if(view.inboxState===key) return;
  view.inboxState=key;
  // Keep the observed status even if the user opens a result before the
  // deferred write. Persist outside render; setShared invalidates all views.
  cx.spawn(async()=>{
    if(!view.closed) reconcile(items);
  });
}

function accept(item) {
  const saved=records();
  const r=saved.find(x=>deliveryId(x)===deliveryId(item));
  if(!r || r.acked || r.revision!==item.revision || r.at!==item.at) return;
  retireDelivery(r,Date.now());
  setShared(inboxKey,saved);
}

function timeLabel(at) {
  const date=new Date(at);
  const time=date.toTimeString().slice(0,5);
  return date.toDateString()===new Date().toDateString()?time:
    (date.getMonth()+1)+"/"+date.getDate()+" "+time;
}

function deliveryTarget(item,conversations) {
  const current=conversations.get(item.terminal);
  return current && current.created===item.created ? current : null;
}

function inboxRow(t,colors,item,conversations,latest,visit) {
  const current=deliveryTarget(item,conversations);
  const id=item.terminal+"-"+item.created;
  const when=timeLabel(item.at);
  const source=current?item.space:item.space+" · 离线或已关闭";
  const detail=[item.title,source,when,item.terminal].join(" · ");
  return h_flex().id("delivery-"+id).h(46).flex_none().px(8).gap(6).rounded(8).items_center()
    .bg(colors.current).tooltip(detail).accessibility_label(detail)
    .when(!!current,x=>x.cursor_pointer().hover(y=>y.bg(colors.hover)).on_click(()=>{
      // It may have moved to another split or been replaced since paint.
      const live=deliveryTarget(item,latest());
      if(live) visit(live);
    }))
    .child(v_flex().flex_1().min_w(0).gap(3)
      .child(div().truncate().font_medium().child(item.title))
      .child(h_flex().items_center().gap(5).text_size(12).text_color(t.muted)
        .child(div().flex_1().min_w(0).truncate().child(source))
        .child(div().flex_none().child(when))))
    .child(action("accept-"+id,"accept","","标记已验收 · "+item.title,()=>accept(item),false,t)
      .size(26).text_color(t.done));
}

export function inboxList(view,t,colors,conversations,latest,visit) {
  // Hide the old row in the same frame as the activity list, before syncInbox writes.
  const pending=records().filter(r=>!r.acked && !resumed(deliveryTarget(r,conversations)));
  const label=pending.length+" 待验收";
  const open=pending.length>0 && !view.inboxFolded;
  const tip=pending.length?"点击查看，继续对话后自动移出，点右侧勾号标记已验收":"后台完成的对话会显示在这里";
  const group=v_flex().px(5).min_h(0);
  group.child(h_flex().id("inbox-toggle").items_center().h(34).flex_none().px(8).gap(6)
    .rounded(7).text_size(12).text_color(t.muted).tooltip(tip).accessibility_label("收件箱 · "+label)
    .when(pending.length>0,x=>x.cursor_pointer().hover(y=>y.bg(colors.hover))
      .on_click((_,cx)=>{view.inboxFolded=open;cx.notify();}))
    .child(icon("inbox",15)).child(div().font_semibold().child("收件箱"))
    .child(div().flex_1())
    .child(div().text_color(pending.length?colors.marker:t.muted).child(label))
    .when(pending.length>0,x=>x.child(icon(open?"collapse":"expand",14))));
  if(open) group.child(v_flex().id("inbox-items").min_h(0).h(Math.min(3,pending.length)*50)
    .gap(4).overflow_y_scrollbar()
    .children(pending.map(item=>inboxRow(t,colors,item,conversations,latest,visit))));
  return group;
}
