import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { action, icon } from "./ui.js";

// One receipt per submission. Match only new user occurrences, including
// identical follow-ups, even if history won the race with the delivery ack.
function occurrences(rows,text) {
  const matches=rows.filter(r=>(r.role==="user" || r.role==="helper") && r.text===text);
  return new Set(matches.map(r=>r.key));
}

export function stage(e,text) {
  const body=text.trim().replace(/\r\n/g,"\n");
  const value=body.length>12000?body.slice(0,12000)+"\n…（已截断）":body;
  const item={value,seen:occurrences(e.latest.rows,value),at:Date.now()};
  (e.pendingMessages??=[]).push(item);
  return item;
}

export function reconcile(e,rows) {
  const used=new Set();
  e.pendingMessages=(e.pendingMessages||[]).filter(item=>{
    const keys=occurrences(rows,item.value);
    const match=[...keys].find(key=>!item.seen.has(key) && !used.has(key));
    if(match) {
      used.add(match);
      return false;
    }
    for(const key of keys) item.seen.add(key);
    return true;
  });
}

export function pendingBox(e,t,readWidth=9999) {
  const height=Math.min(132,Math.max(38,e.pendingMessages.length*38));
  return v_flex().id("chat-outbox").w_full().max_w(readWidth).self_center().h(height).flex_none()
    .gap(0).overflow_y_scrollbar().rounded_t(12).rounded_b(0).border_1().border_color(t.border)
    .children(e.pendingMessages.map((item,i)=>{
      const late=item.delivered && Date.now()-item.at>30000;
      const label=!item.delivered?"提交中":late?"待核对":"排队中";
      return h_flex().h(37).px(10).flex_none().items_center().gap(7).bg(t.chrome).text_size(12)
        .when(i<e.pendingMessages.length-1,x=>x.border_b(1).border_color(t.border))
        .child(icon(late?"blocked":"loading",14,late?t.blocked:t.accent))
        .child(div().w(42).flex_none().text_color(late?t.blocked:t.muted).child(label))
        .child(div().flex_1().min_w(0).truncate().tooltip(item.value.slice(0,500)).child(item.value.replace(/\s+/g," ")))
        .when(late,x=>x.child(action("pending-copy-"+i,"copy","","复制消息",cx=>cx.write_to_clipboard(item.value)))
          .child(action("pending-hide-"+i,"close","","隐藏记录，不会撤销投递",()=>{
            e.pendingMessages=e.pendingMessages.filter(p=>p!==item);
          })));
    }));
}
