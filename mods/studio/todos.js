import { div, View } from "gpui-kit";
import { h_flex, v_flex, TextareaState, Textarea } from "gpui-base";
import { notify, settings, theme } from "herdr";
import { action, icon } from "./ui.js";
import { frameTheme, sidebarColors, sidebarMetrics, sidebarDivider, sidebarGroupRow } from "./frame.js";
import { watchTodoDrag, fillTodo, grabTodo, flipTodo } from "./todo_drop.js";

const editorContext="StudioTodoEditor",saveAction="studio_todo_save";
const todoStore="studio.todos.v1";
const todoWarn=title=>notify({title,level:"warning"});
const summary=card=>card.text.replace(/\s+/g," ");
const cardKey=()=>Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,9);

function saveTodos(view,next) {
  try {
    localStorage.setItem(todoStore,JSON.stringify(next));
    view.todos=next;
    return true;
  } catch {
    todoWarn("保存失败，请检查本地存储");
    return false;
  }
}

export function initTodos(view,cx) {
  // GPUI invalidates this small child during a swipe. The workspace tree,
  // inbox, status and sleep controls stay in their retained parent.
  view.todoPanel=cx.new(class TodoPanel extends View {
    render() {
      const pref=settings(),t=frameTheme(theme(),pref);
      return watchTodoDrag(view,todoStack(view,t,sidebarColors(pref.dark,t)).id("todo-panel").text_color(t.foreground));
    }
  });
  try {
    const cards=JSON.parse(localStorage.getItem(todoStore)??"[]");
    if(!Array.isArray(cards) || cards.some(c=>!c || typeof c.id!=="string" || typeof c.text!=="string"))
      throw Error();
    view.todos=cards;
  } catch {
    view.todoError=true;
    return;
  }
  // Textarea handles Return before a bubbling key-down can reach the card.
  // Scope the action to this editor, including GPUI's nested Input context.
  view.todoFocus=cx.focus_handle();
  cx.bind_keys([editorContext,editorContext+" > Input"].map(context=>({
    context,keystroke:"cmd-enter",action:saveAction
  })));
  view.todoInput=TextareaState.new({placeholder:"写下要交给 Agent 的任务…",rows:3});
  view.fillCard=(card,target,cx)=>{
    if(view.todoBusy || !view.todos.includes(card) || card.sent || view.todoEdit) return;
    view.todoChoice=null;
    view.todoBusy=card;
    cx.notify();
    cx.spawn(async cx=>{
      try {
        await fillTodo(target,card.text,
          ()=>!view.closed && view.todoBusy===card && view.todos.includes(card),cx);
      } catch(err) {
        todoWarn(err.message||"请检查对话输入框");
      } finally {
        view.todoBusy=null;
        if(!view.closed) cx.notify();
      }
    });
  };
}

function editTodo(view,card,cx) {
  if(view.todoBusy || view.todoDrag || view.todoEdit) return;
  view.todoHistory=false;
  view.todoFolded=false;
  view.todoDelete=null;
  view.todoEdit=card||{id:cardKey()};
  view.todoInput.set_value(card?.text||"");
  cx.timer.after(40,()=>{if(view.todoEdit && !view.closed) view.todoInput.focus();});
}

function finishTodo(view,save) {
  const card=view.todoEdit;
  if(!card) return;
  if(save) {
    const text=view.todoInput.value().trim();
    if(!text) return todoWarn("请先写下待办内容");
    if(text.length>12000) return todoWarn("待办过长，请拆分成几张卡片");
    if(/[\x00-\x08\x0b-\x0c\x0e-\x1f\x7f]/.test(text)) return todoWarn("请移除不可见的控制字符");
    const next={id:card.id,text};
    view.todoTop=next.id;
    if(!saveTodos(view,card.text?view.todos.map(c=>c===card?next:c):[next,...view.todos])) return;
  }
  view.todoEdit=null;
  view.todoInput.blur();
  view.todoInput.set_value("");
}

function todoEditor(view,t) {
  return v_flex().p(7).gap(4).rounded(9).border_1().border_color(t.accent).bg(t.surface)
    .id("todo-editor").track_focus(view.todoFocus).key_context(editorContext)
    .on_action(saveAction,(_,cx)=>{
      cx.stop_propagation();
      finishTodo(view,true);
      cx.notify();
    })
    .on_key_down((e,cx)=>{
      if(e.key!=="escape") return;
      cx.stop_propagation();
      finishTodo(view,false);
      cx.notify();
    })
    .child(Textarea.new(view.todoInput).h(70).w_full().text_size(13).text_color(t.foreground))
    .child(h_flex().items_center().justify_end().gap(3)
      .child(action("todo-cancel",null,"取消","取消编辑",()=>finishTodo(view,false),false,t))
      .child(action("todo-save",null,view.todoEdit.text?"保存":"添加","保存待办 · ⌘↵",()=>finishTodo(view,true),true,t)));
}

function todoCard(view,card,t,deck) {
  const key=card.id, dragging=view.todoDrag?.token && view.todoDrag.card===card;
  const busy=view.todoBusy===card,confirming=!!deck && view.todoDelete===card;
  // Centre both icons 20px from the edge. Passive layers use exactly the
  // same slots and text flow as the active card throughout a transition.
  const row=h_flex().when(!!deck,x=>x.id("todo-"+key)).h(47).rounded(9).flex_none().items_center()
    .pl(confirming?14:10).pr(confirming?9:8).gap(confirming?4:8)
    .border_1().border_color(dragging?t.accent:t.border).bg(dragging?t.selected:t.surface);
  if(confirming) return row
    .child(div().flex_1().min_w(0).truncate().text_size(12).child("删除卡片？"))
    .child(action("todo-keep",null,"取消","保留卡片",()=>{view.todoDelete=null;},false,t).px(5))
    .child(action("todo-remove",null,"删除","确认删除",()=>{
      if(saveTodos(view,view.todos.filter(c=>c!==card))) view.todoDelete=null;
    },false,t).px(5));
  const grip=h_flex().w(20).flex_none().h_full().items_center().justify_center()
    .child(icon(busy?"wait":card.sent?"send":"grip",16,dragging?t.accent:t.muted));
  if(deck && !card.sent && !view.todoBusy) grip.id("todo-grip-"+key).cursor_grab()
    .tooltip("拖到侧栏对话或右侧对话区，仅填入输入框")
    .on_mouse_down("left",(e,cx)=>grabTodo(view,card,e,cx));
  row.child(grip);
  const body=v_flex().flex_1().min_w(0).justify_center().h_full()
    .child(div().truncate().text_size(13).font_medium().child(summary(card)))
    .when(!!card.sent,x=>x.child(div().truncate().text_size(11).text_color(t.muted).child(card.to)));
  if(!deck) {
    row.child(body);
    const previewIcon=name=>h_flex().size(24).flex_none().items_center().justify_center()
      .child(icon(name,15,t.muted));
    if(card.sent) row.child(previewIcon("back"));
    return row.child(previewIcon("close"));
  }
  if(!view.todoBusy) {
    body.id("todo-body-"+key)
      .tooltip(card.text+(card.sent?"\n已发送至 "+card.to:"\n点击编辑 · 上下拖动翻看 · 向右拖入输入框，手动发送"));
    if(dragging || view.todoDrag?.browse) body.cursor_grabbing(); else body.cursor_grab();
    body.on_mouse_down("left",(e,cx)=>grabTodo(view,card,e,cx,deck))
      .on_click((_,cx)=>{
        if(card.sent || view.todoDrag?.token || view.todoDrag?.browse || view.todoSkipClick>Date.now()) return;
        view.todoDrag=null;
        editTodo(view,card,cx);
        cx.notify();
      });
  }
  row.child(body);
  if(view.todoBusy) return row.child(div().w(24).flex_none());
  if(card.sent) row.child(action("todo-back-"+key,"back","","移回待办",()=>{
    if(saveTodos(view,[{id:key,text:card.text},...view.todos.filter(c=>c!==card)])) {
      view.todoTop=key;
      view.todoHistory=false;
    }
  },false,t).px(0).size(24));
  return row.child(action("todo-delete-"+key,"close","","删除待办",()=>{view.todoDelete=card;},false,t).px(0).size(24));
}

function todoDeck(view,rows,index,t) {
  const depth=Math.min(2,rows.length-1),drag=view.todoDrag;
  const shift=drag?.browse?drag.shift:0;
  const deck=div().relative().id("todo-deck").h(49+depth*5).flex_none().w_full()
    .on_scroll_wheel((e,cx)=>{
      if(view.todoBusy || view.todoDrag || rows.length<2) return;
      const now=Date.now();
      if(!view.wheelTime || now-view.wheelTime>220 || e.touch_phase==="started") view.wheelAmount=0;
      view.wheelAmount-=e.delta.y;
      view.wheelTime=now;
      if(Math.abs(view.wheelAmount)>=28 && !(view.nextWheel>now)) {
        flipTodo(view,rows,index,Math.sign(view.wheelAmount));
        view.nextWheel=now+105;
        view.wheelAmount=0;
        cx.notify();
      }
      cx.stop_propagation();
    });
  for(let layer=depth;layer>0;layer--) {
    const inset=layer*6;
    deck.child(div().absolute().left(inset).right(inset).top(layer*5).h(47)
      .rounded(9).border_1().border_color(t.border).bg(layer===1?t.selected:t.surface));
  }
  // Keep three stable native layers. The active one owns all hit targets;
  // its neighbours are passive previews, including during rapid reversals.
  const windowBox=div().absolute().left(0).right(0).top(0).h(47).rounded(9).overflow_hidden();
  const phase=view.todoPhase||0;
  const policy={duration:drag?.browse?44:185,easing:"ease-out"};
  for(let slot=0;slot<3;slot++) {
    const delta=((slot-phase+1)%3+3)%3-1;
    const card=rows[(index+delta+rows.length)%rows.length];
    const pos=delta*48+shift;
    const layer=div().id("todo-layer-"+slot).absolute().left(0).right(0)
      .top(pos).opacity(Math.max(0,1-Math.abs(pos)/48))
      .transition("top",policy).transition("opacity",policy);
    windowBox.child(layer.child(todoCard(view,card,t,delta===0?{rows,index}:null)));
  }
  return deck.child(windowBox);
}

export function todoStack(view,t,colors) {
  const {listInset,actionWidth,groupGap}=sidebarMetrics;
  const box=v_flex().px(listInset).min_h(0).child(sidebarDivider(colors));
  const content=child=>box.child(v_flex().mt(groupGap).mx(2).min_h(0).child(child));
  if(view.todoError) return box.child(div().p(8).child("待办记录读取失败"));
  // A pointer move never needs to walk the saved history. All edits replace
  // the array, so both filtered lists stay valid for the entire gesture.
  if(view.todoLists?.source!==view.todos) {
    const source=view.todos||[];
    view.todoLists={source,pending:source.filter(c=>!c.sent),sent:source.filter(c=>c.sent)};
  }
  const {pending,sent}=view.todoLists;
  const history=!!view.todoHistory && !!sent.length;
  const rows=history?sent:pending;
  if(!rows[view.todoIndex] || rows[view.todoIndex].id!==view.todoTop)
    view.todoIndex=Math.max(0,rows.findIndex(c=>c.id===view.todoTop));
  const index=view.todoIndex;
  const choice=view.todoChoice;
  const title=choice?"选择目标分屏":view.todoEdit?(view.todoEdit.text?"编辑待办":"新建待办"):
    history?"已发送":view.todoDrag?.token?"填入输入框":"待办";
  const interactive=!view.todoEdit && !choice;
  const bar=sidebarGroupRow("todo-title",colors,interactive)
    .when(interactive,x=>x.on_click((_,cx)=>{
      if(rows.length) view.todoFolded=!view.todoFolded;
      else editTodo(view,null,cx);
      cx.notify();
    }))
    .child(h_flex().flex_1().min_w(0).items_center().gap(6).pl(2)
      .text_size(12).text_color(t.muted).font_semibold()
      .child(icon("todo",15))
      .child(div().truncate().child(title))
      .when(interactive && rows.length,x=>x.child(div().text_size(11)
        .child(view.todoFolded?String(rows.length):(index+1)+"/"+rows.length))));
  if(choice) {
    bar.child(action("todo-dismiss","close","","取消填入",()=>{view.todoChoice=null;},false,t).size(actionWidth));
    box.child(bar);
    return content(v_flex().id("todo-choices").max_h(120).overflow_y_scrollbar()
      .children(choice.list.map(p=>h_flex().id("todo-pane-"+p.id).h(31).flex_none().px(6)
        .cursor_pointer().rounded(7).items_center().hover(x=>x.bg(t.hover))
        .on_click((_,cx)=>view.fillCard(choice.card,p,cx))
        .child(div().truncate().child(p.id+" · "+p.name)))));
  }
  if(view.todoEdit) {
    box.child(bar);
    return content(todoEditor(view,t));
  }
  if(rows.length>1 && !view.todoFolded && !view.todoDrag?.token) {
    for(const step of [-1,1]) bar.child(action("todo-page-"+step,step<0?"prevPage":"nextPage","",
      step<0?"上一张":"下一张",()=>flipTodo(view,rows,index,step),false,t).size(21));
  }
  if(sent.length) bar.child(action("todo-history","loading","",history?"返回待办":"已发送 · "+sent.length,()=>{
    view.todoHistory=!history;view.todoFolded=false;view.todoDelete=null;
  },history,t).size(22));
  bar.child(action("todo-add","plus","","新建待办",cx=>editTodo(view,null,cx),false,t).size(actionWidth));
  box.child(bar);
  if(!view.todoFolded && rows.length) return content(todoDeck(view,rows,index,t));
  return box;
}
