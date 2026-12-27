import { hintKey, hintBox, pickerBox } from "./chat_menu.js";
import { pendingBox } from "./chat_pending.js";
import { toolGroup, processGroup, modelBar, activityText } from "./chat_activity.js";
import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextView } from "gpui-base";
import { focused, theme, settings } from "herdr";
import { chooseChat } from "./chat_mode.js";
import { icon, action } from "./ui.js";
import { handleLink } from "./link.js";

const names={codex:"Codex",agy:"Antigravity",antigravity:"Antigravity",mcode:"MiniMax Code"};

function timeLabel(at) {
  if(!Number.isFinite(at)) return "";
  const date=new Date(at<1e11?at*1000:at);
  if(!Number.isFinite(date.getTime())) return "";
  const time=date.toTimeString().slice(0,5);
  return date.toDateString()===new Date().toDateString()?time:(date.getMonth()+1)+"/"+date.getDate()+" "+time;
}

function avatar(app,t,size=23) {
  const file=app==="agy"?"antigravity":app;
  return h_flex().flex_none().size(size).rounded(size/3).items_center().justify_center().bg(t.chrome)
    .child(svg("mods/studio/harness/"+file+".svg").size(size*.72).text_color(t.accent));
}

function copied(entry,id,text,cx) {
  cx.write_to_clipboard(text);
  entry.copied=id;
  cx.timer.after(1400,cx=>{
    if(entry.copied===id) {entry.copied=null;cx.notify();}
  });
}

function copyButton(entry,id,text,label="") {
  const done=entry.copied===id;
  return action("copy-"+id,done?"clean":"copy",done && label?"已复制":label,
    done?"已复制":label||"复制消息原文",cx=>copied(entry,id,text,cx),done).h(23).px(5);
}

function chatLink(url,a,cx) {
  const value=String(url||"");
  let path="";
  try {
    const parsed=new URL(value);
    if(parsed.protocol==="file:") path=decodeURIComponent(parsed.pathname);
    else if(parsed.protocol==="http:" || parsed.protocol==="https:") return cx.open_url(value);
  } catch {
    if(value.startsWith("/")) path=value;
  }
  if(!path) return;
  path=path.replace(/(?::\d+(?::\d+)?(?:-\d+)?|#L\d+(?:-L?\d+)?)$/," ").trim();
  handleLink({link:{kind:"file",path,raw:path},source:{
    terminal:a.id,pane:a.pane,tab:focused()?.tab,machine:null,
  }});
}

function richText(id,text,a) {
  return TextView.markdown(id,text).raw_html(false).selectable(true).text_size(15)
    .on_link_click((url,cx)=>chatLink(url,a,cx));
}

function body(e,id,row,t,a) {
  if(row.role==="user") return div().max_w("92%").px(15).py(11).rounded(16).rounded_tr(5)
    .bg(t.selected).child(richText(id,row.text,a));
  const chunks=[],fences=/^([~]{3,}|\x60{3,})([^\n]*)\n([\s\S]*?)^\1[ \t]*$/gm;
  let offset=0,m;
  while(chunks.length<30 && (m=fences.exec(row.text))) {
    const lead=row.text.slice(offset,m.index).trim(),key=id+"-"+m.index;
    if(lead) chunks.push(richText("before-"+key,lead,a));
    chunks.push(v_flex().flex_none().rounded(10).border_1().border_color(t.border).overflow_hidden()
      .child(h_flex().items_center().px(10).h(30).bg(t.chrome).text_size(12).text_color(t.muted)
        .child(div().flex_1().truncate().child(m[2].trim()||"代码"))
        .child(copyButton(e,key,m[3],"复制代码")))
      .child(div().px(10).py(8).child(richText("code-"+key,m[0]))));
    offset=fences.lastIndex;
  }
  const tail=row.text.slice(offset).trim();
  if(tail) chunks.push(richText("tail-"+id,tail,a));
  return v_flex().w_full().min_w(0).flex_none().gap(10).children(chunks);
}

function bubble(a,row,index,t,controls) {
  const e=a.editor,id="chat-"+a.data.draft+"-"+row.key;
  if(row.role==="process") return processGroup(e,row,id,t,r=>bubble(a,r,0,t,controls));
  if(row.role==="compact") return h_flex().items_center().gap(8).py(6).flex_none().text_size(12).text_color(t.accent)
    .child(div().flex_1().h(1).bg(t.border)).child(icon("workspaces",14))
    .child([row.text,timeLabel(row.at)].filter(Boolean).join(" · ")).child(div().flex_1().h(1).bg(t.border));
  if(row.role==="tools") return toolGroup(e,row,id,t);
  const user=row.role==="user";
  if(row.role==="helper" && !e.open.has(id)) return h_flex().flex_none()
    .child(action("expand-"+id,"expand",row.name,"展开助手消息",()=>e.open.add(id)));
  const time=timeLabel(row.at);
  const tools=h_flex().items_center().gap(2)
    .child(action("quote-"+id,"quote","","引用回复",()=>controls.quote(row.text)).h(23).px(5))
    .child(copyButton(e,id,row.text));
  const meta=h_flex().h(24).flex_none().items_center().gap(7).text_size(12).text_color(t.muted)
    .when(!user,x=>x.child(avatar(a.app,t)).child(div().font_semibold().text_color(t.foreground)
      .child(row.name||names[a.app])))
    .when(user,x=>x.child(tools))
    .when(!!time,x=>x.child(div().text_color(t.dim).child(time)))
    .when(!user,x=>x.child(tools))
    .when(row.role==="helper",x=>x.child(action("collapse-"+id,"collapse","","收起助手消息",()=>e.open.delete(id))));
  return v_flex().id("block-"+id).flex_none().min_w(0).gap(7).py(2)
    .when(user,x=>x.items_end()).child(meta).child(body(e,id,row,t,a));
}

function attachments(e,t,controls) {
  const picture=p=>/\.(png|jpg|jpeg|webp|gif)$/i.test(p);
  return h_flex().id("chat-files").overflow_x_scroll().h(e.files.some(picture)?56:32).items_center().gap(6).flex_none()
    .children(e.files.map((path,i)=>{
      const imageFile=picture(path);
      return h_flex().relative().flex_none().h(imageFile?52:27).min_w(imageFile?52:0)
        .when(!imageFile,x=>x.px(6).gap(4).bg(t.chrome).rounded(7))
        .items_center().tooltip(path).text_size(12)
        .when(imageFile,x=>x.child(image(path).size(52).rounded(7)))
        .when(!imageFile,x=>x.child(icon("attach",13,t.muted))
          .child(div().max_w(138).truncate().child(path.split("/").at(-1))))
        .when(!e.busy,x=>x.child(action("remove-"+i,"close","","移除引用",()=>controls.remove(path))
          .absolute().right(-4).top(-4).size(20).px(0).rounded_full().bg(t.surface)));
    }));
}

function compose(c,a,target,t,controls,readWidth=9999) {
  const e=a.editor,running=target.status==="working",blocked=target.status==="blocked";
  const q=controls.menu.suggestions;
  const ready=!blocked && !e.busy && !e.pasting && (!!e.input.value().trim() || e.files.length>0);
  const label=e.busy?"提交中":running?"插队":"发送";
  const glyph=e.busy?"wait":running?"parent":"send";
  const button=h_flex().id("chat-send").h(31).w(35).flex_none().rounded(16)
    .items_center().justify_center().text_size(13).font_semibold()
    .bg(ready?t.accent:t.chrome).text_color(ready?t.accent_foreground:t.muted)
    .tooltip(running?"直接向正在运行的 CLI 提交追问":"回车发送，Shift + 回车换行")
    .accessibility_label(label).when(ready,x=>x.cursor_pointer().hover(x=>x.opacity(.85))
      .on_click((_,cx)=>{cx.stop_propagation();controls.menu.submit(cx);}))
    .child(icon(glyph,15));
  return v_flex().id("chat-compose").w_full().max_w(readWidth).self_center().flex_none().mx(14).mb(11).p(10).gap(8)
    .bg(t.surface).rounded(16)
    .border_1().border_color(controls.dragging || e.focused?t.accent:t.border).shadow_sm()
    .track_focus(c.focus).key_context(controls.context+(q?" Suggestions":""))
    .on_action("studio_hint_up",(_,cx)=>hintKey(e,q,"up",cx))
    .on_action("studio_hint_down",(_,cx)=>hintKey(e,q,"down",cx))
    .on_action("studio_hint_tab",(_,cx)=>hintKey(e,q,"tab",cx))
    .on_action("studio_hint_escape",(_,cx)=>hintKey(e,q,"escape",cx))
    .on_action(controls.submit,(_,cx)=>{
      cx.stop_propagation();
      if(!blocked) controls.menu.submit(cx);
    })
    .when(!!q,x=>x.child(hintBox(e,q,t)))
    .when(controls.dragging,x=>x.child(div().text_color(t.accent).child("松开追加待办到草稿")))
    .when(e.files.length>0,x=>x.child(attachments(e,t,controls)))
    .child(div().flex_none().px(4).pt(2).child(Textarea.new(e.input).w_full().text_size(15)))
    .child(h_flex().items_center().gap(4).text_size(12).text_color(t.muted)
      .child(action("chat-attach","attach","","引用本机文件路径，也可拖入",controls.pick).rounded_full())
      .child(action("chat-refresh","refresh","","刷新消息",()=>{a.at=0;}).rounded_full())
      .child(div().flex_1().min_w(0))
      .child(button));
}

export function drawChat(c,a,target,controls) {
  const t=theme(),page=v_flex().id("studio-chat").size_full().min_h(0).overflow_hidden()
    .text_color(t.foreground).text_size(13).on_size_change((size,cx)=>{
      const w=size.width/(settings().zoom||1);
      if(w!==c.width) {c.width=w;cx.notify();}
    });
  const back=action("chat-terminal","shell","打开 TUI","切回同一终端",()=>chooseChat(target,false),true);
  if(a.error || !a.data) return page.items_center().justify_center().gap(12).text_color(t.muted)
    .child(icon(a.error?"shell":"wait",22)).child(a.error?"暂时无法读取此对话":"正在读取对话…")
    .when(a.error,x=>x.child(h_flex().gap(6).child(back)
      .child(action("chat-retry","refresh","重试","重新读取",()=>{a.at=0;}))));
  const {rows,older}=a.data,e=a.editor,readWidth=(c.width||450)>1100?960:9999;
  const list=v_flex().id("chat-list-"+a.data.draft).w_full().max_w(readWidth).self_center().flex_1().min_h(0).px(c.width<410?13:22).py(8).gap(13)
    .overflow_y_scrollbar().track_scroll(e.scroll)
    .on_scroll_wheel(()=>{e.pin=e.follow=false;e.jump=(e.jump||0)+1;})
    .on_mouse_down("left",()=>{e.pin=e.follow=false;e.jump=(e.jump||0)+1;})
    .child(h_flex().flex_none().justify_center().text_size(12).text_color(t.muted)
      .when(older && e.limit<192,x=>x.child(action("chat-older","showLess",
        e.loadingOlder?"正在载入…":"更早消息","载入更早的对话",controls.older)))
      .when(older && e.limit>=192,x=>x.child("更早的消息请在 TUI 查看"))
      .when(!rows.length,x=>x.child(v_flex().py(40).gap(12).items_center().child(avatar(a.app,t,42))
        .child(div().text_size(15).font_semibold().text_color(t.foreground).child("与 "+names[a.app]+" 对话")))))
    .children(rows.map((row,i)=>bubble(a,row,i,t,controls)))
    .child(div().h(2).flex_none());
  const meta={...(a.data.meta||{}),pendingSwitch:e.pendingSwitch};
  const activity=e.configuring?"正在读取菜单…":activityText(meta,e,target.status==="working");
  const problem=target.status==="blocked"?"需要你在终端确认":e.notice;
  const bar=h_flex().w_full().max_w(readWidth).self_center().min_h(36).px(16).flex_none().items_center().gap(7).text_size(12).text_color(t.muted)
    .when(!!problem,x=>x.child(icon("blocked",14,t.blocked)).child(div().flex_1().text_color(t.blocked).child(problem)).child(back))
    .when(!problem,x=>x
      .when(!!activity,x=>x.child(icon("wait",13,t.working)))
      .child(div().min_w(0).flex_1().truncate().tooltip(activity).child(activity))
      .when(!e.pin,y=>y.child(action("chat-latest","showMore","最新","滚动到最新消息",controls.latest))));
  const bottom=v_flex().w_full().flex_none()
    .when(!!problem || !!activity || !e.pin,x=>x.child(bar))
    .when(!!e.pendingMessages?.length,x=>x.child(pendingBox(e,t,Math.max(240,Math.min(c.width||450,readWidth)-56))))
    .when(!!meta.picker,x=>x.child(pickerBox(e,meta.picker,t,controls.menu,back)))
    .when(!meta.picker,x=>x.child(compose(c,a,target,t,controls,readWidth)));
  return page.on_window_mouse_up("left",controls.todo)
    .on_drop((event,cx)=>controls.attach(event.paths,cx))
    .child(modelBar(meta,t,c.width||450,controls).w_full().max_w(readWidth).self_center()).child(list)
    .child(bottom);
}
