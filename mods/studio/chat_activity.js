import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { icon } from "./ui.js";

function status(op) {
  const state={failed:"失败",running:"执行中",pending:"排队中"}[op.state]||"";
  return [state,op.code?"退出码 "+op.code:""].filter(Boolean).join(" · ");
}

function opLabel(op) {
  return op.detail?op.text+"  "+op.detail:op.text;
}

function toggleGroup(e,id,label,t) {
  const open=e.open.has(id);
  return h_flex().id("group-"+id).h(27).items_center().gap(6).cursor_pointer()
    .text_size(12).text_color(t.muted).hover(x=>x.text_color(t.accent))
    .tooltip(label).accessibility_label(label)
    .on_click((_,cx)=>{
      if(open) e.open.delete(id);else e.open.add(id);
      cx.notify();
    })
    .child(icon(open?"collapse":"expand",13))
    .child(div().flex_1().min_w(0).truncate().child(label));
}

export function toolGroup(e,row,id,t,expanded=false) {
  const open=expanded || e.open.has(id);
  const latest=row.items.at(-1);
  const failed=row.items.filter(item=>item.state==="failed").length;
  const title=(row.count>1?row.count+" 次调用  ·  ":"")+opLabel(latest);
  const label=failed && row.count>1?failed+" 次失败":status(latest);
  return v_flex().id(id).flex_none().min_w(0).gap(5).ml(6)
    .when(!expanded,x=>x.child(toggleGroup(e,id,title,t)
      .when(failed>0,y=>y.child(icon("dirty",13,t.blocked)))
      .when(!!label,y=>y.child(div().flex_none().text_color(latest.state==="failed"?t.blocked:t.muted).child(label)))))
    .when(open,x=>x.child(v_flex().p(10).gap(9).rounded(10).bg(t.chrome).text_size(12)
      .when(row.count>row.items.length,y=>y.child("仅列出最近 "+row.items.length+" 次调用"))
      .children(row.items.map(op=>v_flex().gap(3).min_w(0)
        .child(h_flex().items_center().gap(6)
          .child(icon(op.state==="running"?"wait":op.state==="failed"?"error":op.state==="ok"?"clean":"shell",
            13,op.state==="failed"?t.blocked:op.state==="ok"?t.done:t.muted))
          .child(div().min_w(0).flex_1().truncate().font_medium().child(op.text))
          .child(div().text_color(op.state==="failed"?t.blocked:t.muted).child(status(op))))
        .when(!!op.detail,y=>y.child(div().pl(19).text_color(t.foreground).child(op.detail)))))));
}

export function processGroup(e,row,id,t,render) {
  const activity=row.items.filter(r=>r.role==="assistant").length;
  const label=["思考与执行过程",activity?activity+" 条进度":"",row.count?row.count+" 次调用":""]
    .filter(Boolean).join("  ·  ");
  return v_flex().id(id).min_w(0).flex_none().gap(9)
    .child(toggleGroup(e,id,label,t))
    .when(e.open.has(id),x=>x.child(v_flex().gap(10).pl(8)
      .children(row.items.map((r,i)=>r.role==="tools"?toolGroup(e,r,id+"-"+i,t,true):render({...r,key:id+"-"+i})))));
}

function short(n) {
  return n<1000?String(n):(n/1000).toFixed(1)+"k";
}

export function modelBar(meta,t,width,controls) {
  const {model,effort,used,window,pendingSwitch}=meta;
  const ratio=window?Math.round(used/window*100):null;
  const modelText=pendingSwitch?.kind==="model" ? `${pendingSwitch.from} → ${pendingSwitch.to||"待选择"}` : (model||"模型");
  const effortText=pendingSwitch?.kind==="effort" ? `${pendingSwitch.from} → ${pendingSwitch.to||"待选择"}` : (effort||"思考强度");
  const choose=(key,name,tip)=>h_flex().id("chat-"+key).px(6).h(24).gap(4).items_center().rounded(6)
    .tooltip(tip+" · "+name).accessibility_label(tip).cursor_pointer()
    .hover(x=>x.bg(t.hover).text_color(t.accent))
    .on_click((_,cx)=>controls.menu.command(key,cx))
    .child(div().min_w(0).truncate().child(name)).child(icon("collapse",12));
  const compact=meta.compressions?"压缩 "+meta.compressions+" 次":"";
  const context=window?"上下文 "+short(used)+" / "+short(window)+"  ·  "+ratio+"%":"";
  return h_flex().px(18).h(32).flex_none().gap(8).items_center().text_size(12).text_color(t.muted)
    .child(icon("activity",14,t.accent))
    .child(choose("model",modelText,"切换模型").min_w(0))
    .child(choose("effort",effortText,"调整思考强度").flex_none())
    .child(div().flex_1().min_w(0))
    .when(!!compact && width>540,x=>x.child(div().text_color(t.accent).child(compact)))
    .when(!!window,x=>x.child(h_flex().flex_none().gap(7).items_center().tooltip([context,compact].filter(Boolean).join(" · "))
      .when(width>515,y=>y.child(div().w(42).h(4).rounded(2).bg(t.border)
        .child(div().h(4).rounded(2).w(Math.min(42,ratio*.42)).bg(ratio>85?t.blocked:t.accent))))
      .child(width>435?context:"上下文 "+ratio+"%")));
}

export function activityText(meta,e,running) {
  if(e.pasting) return "正在粘贴图片…";
  if(e.busy && !e.pendingMessages?.length) return "正在提交…";
  const queue=meta.queued?meta.queued+" 条消息排队中":"";
  const state=meta.activity || (running?"处理中":"");
  const seconds=Math.floor((Date.now()-meta.since)/1000);
  const time=running && meta.since && seconds>=5?
    (seconds>=60?Math.floor(seconds/60)+" 分 ":"")+(seconds%60)+" 秒":"";
  return [queue,state,time].filter(Boolean).join(" · ");
}
