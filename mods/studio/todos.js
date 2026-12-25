import { div, View } from "gpui-kit";
import { h_flex, v_flex, TextareaState, Textarea } from "gpui-base";
import { notify, settings, theme } from "herdr";
import { action, icon } from "./ui.js";
import { frameTheme, sidebarColors, sidebarMetrics, sidebarDivider, sidebarGroupRow } from "./frame.js";
import { watchTodoDrag, fillTodo, grabTodo, flipTodo } from "./todo_drop.js";
import { todoBudget, clearTodoPreview, bindTodoHover, todoPreview, triggerFlip, triggerToss, todoDeck, todoTossRow } from "./todo_motion.js";

const editorContext="StudioTodoEditor",saveAction="studio_todo_save";
const todoStore="studio.todos.v1";
const dayMs=24*60*60*1000;
const historyTTL=7*dayMs;
const todoWarn=title=>notify({title,level:"warning"});
const summary=card=>card.text.replace(/\s+/g," ");
const cardKey=()=>Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,9);

function pruneExpired(cards,now=Date.now()) {
  return cards.filter(c=>!(c.sent && typeof c.sent==="number" && now-c.sent>=historyTTL));
}

function historySubtitle(card,now=Date.now()) {
  const remain=Math.max(0,historyTTL-(now-card.sent));
  const label=remain<dayMs?"不足1天":Math.ceil(remain/dayMs)+"天";
  return (card.to||"对话")+" · "+label+"后清除";
}

function saveTodos(view,next) {
  const cleaned=pruneExpired(next);
  try {
    localStorage.setItem(todoStore,JSON.stringify(cleaned));
    view.todos=cleaned;
    view.todoPruneAt=Date.now();
    return true;
  } catch {
    todoWarn("保存失败，请检查本地存储");
    return false;
  }
}

export function initTodos(view,cx) {
  view.todoExpanded=false;
  view.todoMotion={
    flip:(card,dir,fromTop,c)=>triggerFlip(view,card,dir,fromTop,c),
    clearPreview:()=>clearTodoPreview(view),
  };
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
    const cleaned=pruneExpired(cards);
    if(cleaned.length!==cards.length) saveTodos(view,cleaned);
    else {view.todos=cleaned;view.todoPruneAt=Date.now();}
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
  view.todoInput=TextareaState.new({placeholder:"写下要交给 Agent 的任务…",rows:6});
  view.fillCard=(card,target,cx)=>{
    if(view.todoBusy || !view.todos.includes(card) || card.sent || view.todoEdit) return;
    clearTodoPreview(view);
    view.todoChoice=null;
    view.todoBusy=card;
    cx.notify();
    cx.spawn(async cx=>{
      try {
        const ok=await fillTodo(target,card.text,
          ()=>!view.closed && view.todoBusy===card && view.todos.includes(card),cx);
        if(ok && !view.closed && view.todos.includes(card)) archiveFilledTodo(view,card,target,cx);
      } catch(err) {
        todoWarn(err.message||"请检查对话输入框");
      } finally {
        view.todoBusy=null;
        if(!view.closed) cx.notify();
      }
    });
  };
}

function archiveFilledTodo(view,card,target,cx) {
  const pending=view.todos.filter(c=>!c.sent);
  const oldIndex=pending.indexOf(card);
  const archived={id:card.id,text:card.text,sent:Date.now(),to:target.name||target.id};
  if(!saveTodos(view,[archived,...view.todos.filter(c=>c!==card)])) return;
  view.todoDelete=null;
  clearTodoPreview(view);
  if(pending.length-1<=0) {view.todoExpanded=false;view.todoTop=null;}
  else if(view.todoTop===card.id) view.todoTop=(pending[oldIndex+1]||pending[oldIndex-1])?.id||null;
  triggerToss(view,card,Math.max(0,oldIndex),cx);
}

function removeTodo(view,card,rows,index,cx) {
  if(!saveTodos(view,view.todos.filter(c=>c!==card))) return;
  view.todoDelete=null;
  clearTodoPreview(view);
  const remain=rows.filter(c=>c!==card);
  if(!remain.length) {
    view.todoExpanded=false;
    view.todoTop=null;
    if(view.todoHistory) view.todoHistory=false;
  } else if(view.todoTop===card.id) {
    view.todoTop=(rows[index+1]||rows[index-1])?.id||null;
  }
  triggerToss(view,card,Math.max(0,index),cx);
}

function editTodo(view,card,cx) {
  if(view.todoBusy || view.todoDrag || view.todoEdit) return;
  clearTodoPreview(view);
  view.todoHistory=false;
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

function todoEditor(view,t,editorH=172) {
  const textH=Math.max(108,editorH-50);
  return v_flex().h(editorH).flex_none().p(8).gap(6).rounded(9).border_1().border_color(t.accent).bg(t.surface)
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
    .child(Textarea.new(view.todoInput).h(textH).w_full().text_size(13).text_color(t.foreground))
    .child(h_flex().items_center().justify_end().gap(3)
      .child(action("todo-cancel",null,"取消","取消编辑",()=>finishTodo(view,false),false,t))
      .child(action("todo-save",null,view.todoEdit.text?"保存":"添加","保存待办 · ⌘↵",()=>finishTodo(view,true),true,t)));
}

function todoCard(view,card,t,deck,depth=0) {
  const key=card.id, dragging=view.todoDrag?.token && view.todoDrag.card===card;
  const busy=view.todoBusy===card,confirming=!!deck && view.todoDelete===card;
  const backBg=!deck && depth>0?(depth===1?t.selected:t.surface):t.surface;
  // Centre both icons 20px from the edge. Passive layers use exactly the
  // same slots and text flow as the active card throughout a transition.
  const row=h_flex().when(!!deck,x=>x.id("todo-"+key)).h(47).rounded(9).flex_none().items_center()
    .pl(confirming?14:10).pr(confirming?9:8).gap(confirming?4:8)
    .border_1().border_color(dragging?t.accent:t.border).bg(dragging?t.selected:backBg)
    .when(!!deck,x=>x.shadow_xs());
  if(confirming) return row
    .child(div().flex_1().min_w(0).truncate().text_size(12).child("删除卡片？"))
    .child(action("todo-keep",null,"取消","保留卡片",()=>{view.todoDelete=null;},false,t).px(5))
    .child(action("todo-remove",null,"删除","确认删除",cx=>{
      removeTodo(view,card,deck.rows,deck.index,cx);
    },false,t).px(5));
  const grip=h_flex().w(20).flex_none().h_full().items_center().justify_center()
    .child(icon(busy?"wait":card.sent?"send":"grip",16,dragging?t.accent:t.muted));
  if(deck && !card.sent && !view.todoBusy) grip.id("todo-grip-"+key).cursor_grab()
    .tooltip("拖到侧栏对话或右侧对话区，填入输入框并移入历史待办")
    .on_mouse_down("left",(e,cx)=>grabTodo(view,card,e,cx));
  row.child(grip);
  const body=v_flex().flex_1().min_w(0).justify_center().h_full()
    .child(div().truncate().text_size(13).font_medium().child(summary(card)))
    .when(!!card.sent,x=>x.child(div().truncate().text_size(11).text_color(t.muted).child(historySubtitle(card))));
  if(!deck) {
    row.child(body);
    const previewIcon=name=>h_flex().size(24).flex_none().items_center().justify_center()
      .child(icon(name,15,t.muted));
    if(card.sent) row.child(previewIcon("back"));
    return row.child(previewIcon("close"));
  }
  if(!view.todoBusy) {
    const hint=card.sent?"7天后自动清除":
      deck.expanded?"点击编辑 · 向右拖入输入框，移入历史待办":"点击编辑 · 上下拖动翻看 · 向右拖入输入框，移入历史待办";
    body.id("todo-body-"+key).accessibility_label(card.text);
    if(dragging || view.todoDrag?.browse) body.cursor_grabbing();
    else body.cursor_grab();
    bindTodoHover(view,body,key,true);
    body.on_mouse_down("left",(e,cx)=>grabTodo(view,card,e,cx,deck))
      .on_click((_,cx)=>{
        if(card.sent || view.todoDrag?.token || view.todoDrag?.browse || view.todoSkipClick>Date.now()) return;
        view.todoDrag=null;
        editTodo(view,card,cx);
        cx.notify();
      });
    row.child(todoPreview(view,card,body,hint,t,true));
  } else {
    row.child(body);
  }
  if(view.todoBusy) return row.child(div().w(24).flex_none());
  if(card.sent) row.child(action("todo-back-"+key,"back","","移回待办",()=>{
    clearTodoPreview(view);
    if(saveTodos(view,[{id:key,text:card.text},...view.todos.filter(c=>c!==card)])) {
      view.todoTop=key;
      view.todoHistory=false;
    }
  },false,t).px(0).size(24));
  return row.child(action("todo-delete-"+key,"close","","删除待办",()=>{
    clearTodoPreview(view);
    view.todoDelete=card;
  },false,t).px(0).size(24));
}

function todoExpandedList(view,rows,t,editorH) {
  const toss=view.todoToss;
  const renderCard=(c,d,l)=>todoCard(view,c,t,d,l);
  const list=v_flex().id("todo-list").size_full().gap(5).overflow_y_scrollbar()
    .on_size_change((size,cx)=>{
      const w=Math.round(size.width/(settings().zoom||1));
      if(w>0 && w!==view.todoDeckWidth) {view.todoDeckWidth=w;cx.notify();}
    });
  if(view.todoEdit && !view.todoEdit.text) list.child(todoEditor(view,t,editorH));
  for(let i=0;i<rows.length;i++) {
    if(toss && toss.index===i) list.child(todoTossRow(view,toss,t,renderCard));
    const card=rows[i];
    if(view.todoEdit===card) list.child(todoEditor(view,t,editorH));
    else list.child(todoCard(view,card,t,{rows,index:i,expanded:true},0));
  }
  if(toss && toss.index>=rows.length) list.child(todoTossRow(view,toss,t,renderCard));
  return list;
}

export function todoStack(view,t,colors) {
  const {listInset,actionWidth,groupGap}=sidebarMetrics;
  const box=v_flex().px(listInset).min_h(0).child(sidebarDivider(colors));
  if(view.todoError) return box.child(div().p(8).child("待办记录读取失败"));
  const now=Date.now();
  if(view.todos && (!view.todoPruneAt || now-view.todoPruneAt>=60000)) {
    view.todoPruneAt=now;
    const cleaned=pruneExpired(view.todos,now);
    if(cleaned.length!==view.todos.length) saveTodos(view,cleaned);
  }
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
    history?"历史待办":view.todoDrag?.token?"填入输入框":"待办";
  const interactive=!view.todoEdit && !choice;
  const expanded=!!view.todoExpanded && (rows.length>0 || !!view.todoEdit || !!view.todoToss);
  const countLabel=!rows.length?"":expanded || rows.length===1?String(rows.length):(index+1)+"/"+rows.length;
  const bar=sidebarGroupRow("todo-title",colors,interactive)
    .when(interactive,x=>x
      .tooltip(rows.length?(expanded?"收起待办卡堆":"展开全部待办"):"新建待办")
      .on_click((_,cx)=>{
        clearTodoPreview(view);
        if(rows.length) {view.todoExpanded=!view.todoExpanded;view.todoDelete=null;}
        else editTodo(view,null,cx);
        cx.notify();
      }))
    .child(h_flex().flex_1().min_w(0).items_center().gap(6).pl(2)
      .text_size(12).text_color(t.muted).font_semibold()
      .child(icon("todo",15))
      .child(div().truncate().child(title))
      .when(interactive && !!countLabel,x=>x.child(div().text_size(11).child(countLabel)))
      .when(interactive && rows.length,x=>x.child(icon(expanded?"showMore":"showLess",13,t.muted))));
  const budget=todoBudget(view);
  const wrap=height=>v_flex().id("todo-body-wrap").mt(groupGap).mx(2).min_h(0).h(height)
    .transition("height",{duration:view.todoDrag?.browse?0:220,easing:"ease-out"});
  if(choice) {
    bar.child(action("todo-dismiss","close","","取消填入",()=>{view.todoChoice=null;},false,t).size(actionWidth));
    box.child(bar);
    const height=Math.min(120,Math.max(36,choice.list.length*31+4));
    return box.child(wrap(height).child(v_flex().id("todo-choices").size_full().overflow_y_scrollbar()
      .children(choice.list.map(p=>h_flex().id("todo-pane-"+p.id).h(31).flex_none().px(6)
        .cursor_pointer().rounded(7).items_center().hover(x=>x.bg(t.hover))
        .on_click((_,cx)=>view.fillCard(choice.card,p,cx))
        .child(div().truncate().child(p.id+" · "+p.name))))));
  }
  if(view.todoEdit && !view.todoExpanded) {
    box.child(bar);
    const editorH=Math.min(196,Math.max(158,budget.maxBody));
    return box.child(wrap(editorH).child(todoEditor(view,t,editorH)));
  }
  if(!expanded && rows.length>1 && !view.todoDrag?.token) {
    for(const step of [-1,1]) bar.child(action("todo-page-"+step,step<0?"prevPage":"nextPage","",
      step<0?"上一张":"下一张",cx=>flipTodo(view,rows,index,step,cx),false,t).size(21));
  }
  if(sent.length) bar.child(action("todo-history","loading","",history?"返回待办":"历史待办 · "+sent.length+"（7天后清除）",()=>{
    clearTodoPreview(view);view.todoHistory=!history;view.todoDelete=null;
  },history,t).size(22));
  bar.child(action("todo-add","plus","","新建待办",cx=>editTodo(view,null,cx),false,t).size(actionWidth));
  box.child(bar);
  if(expanded) {
    const editorH=Math.min(184,Math.max(158,budget.maxBody-40));
    const toss=view.todoToss;
    const itemCount=rows.length+(view.todoEdit && !view.todoEdit.text?1:0)+(toss?1:0);
    let naturalH=4+Math.max(0,itemCount-1)*5;
    if(view.todoEdit && !view.todoEdit.text) naturalH+=editorH;
    for(const card of rows) naturalH+=view.todoEdit===card?editorH:47;
    if(toss && !toss.collapse) naturalH+=47;
    const height=Math.min(Math.max(49,naturalH),budget.maxBody);
    return box.child(wrap(height).child(todoExpandedList(view,rows,t,editorH)));
  }
  if(rows.length || view.todoToss) {
    const depth=rows.length?Math.min(2,rows.length-1):0;
    const height=49+depth*7;
    return box.child(wrap(height).child(todoDeck(view,rows,index,t,
      (c,d,l)=>todoCard(view,c,t,d,l),(step,cx)=>flipTodo(view,rows,index,step,cx))));
  }
  return box;
}
