import { div, View } from "gpui-kit";
import { h_flex, v_flex, TextareaState, Textarea } from "gpui-base";
import { settings, theme } from "herdr";
import { action, icon } from "./ui.js";
import { frameTheme, sidebarColors, sidebarMetrics, sidebarDivider, sidebarGroupRow } from "./frame.js";
import { watchTodoDrag, fillTodo, grabTodo, flipTodo } from "./todo_drop.js";
import { todoBudget, clearTodoPreview, bindTodoHover, todoPreview, triggerToss, deckHeight, todoDeck, listShadowInset, listTop, shadowSpace, bodyMargin, clipLeft, clipRight, todoTossRow, toggleTodoDeck, panelMotion } from "./todo_motion.js";
import { historyTTL, todoWarn, isExpiredHistory, pruneExpired, historySubtitle, readStoredTodos, saveTodos, mergeEditTodo, mergeRemoveTodo, mergeRestoreTodo } from "./todo_store.js";

const editorContext="StudioTodoEditor",saveAction="studio_todo_save";
const summary=card=>card.text.replace(/\s+/g," ");
const cardKey=()=>Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,9);

// The retained panel can stay idle for days without another render.
function scheduleExpiry(view,cx) {
  view.todoExpiry?.cancel?.();
  let deadline=Infinity;
  for(const card of view.todos) if(card.sent) deadline=Math.min(deadline,card.sent+historyTTL);
  if(!Number.isFinite(deadline)) return;
  view.todoExpiry=cx.timer.after(Math.max(1,deadline-Date.now()),cx=>{
    if(view.closed) return;
    const now=Date.now();
    const cleaned=pruneExpired(view.todos,now);
    if(cleaned.length!==view.todos.length) {
      if(!saveTodos(view,base=>pruneExpired(base,now),now)) {
        view.todoExpiry=cx.timer.after(60000,cx=>{if(!view.closed) scheduleExpiry(view,cx);});
        return;
      }
      if(view.todoDelete) view.todoDelete=view.todos.find(c=>c.id===view.todoDelete.id && !!c.sent===!!view.todoDelete.sent)||null;
      clearTodoPreview(view);
      cx.notify(view.todoPanel);
    }
    scheduleExpiry(view,cx);
  });
}

export function initTodos(view,cx) {
  view.todoExpanded=false;
  view.clearTodoPreview=()=>clearTodoPreview(view);
  // GPUI invalidates this small child during a swipe. The workspace tree,
  // inbox, status and sleep controls stay in their retained parent.
  view.todoPanel=cx.new(class TodoPanel extends View {
    render() {
      const pref=settings(),t=frameTheme(theme(),pref);
      return watchTodoDrag(view,todoStack(view,t,sidebarColors(pref.dark,t)).id("todo-panel").text_color(t.foreground));
    }
  });
  const stored=readStoredTodos();
  if(!stored.ok) {view.todoError=true;return;}
  const cleaned=pruneExpired(stored.items);
  view.todos=cleaned;
  view.todoRaw=stored.raw;
  view.todoPruneAt=Date.now();
  if(cleaned.length!==stored.items.length && !saveTodos(view,base=>pruneExpired(base))) {view.todoError=true;return;}
  scheduleExpiry(view,cx);
  // Textarea handles Return before a bubbling key-down can reach the card.
  // Scope the action to this editor, including GPUI's nested Input context.
  view.todoFocus=cx.focus_handle();
  cx.bind_keys([editorContext,editorContext+" > Input"].map(context=>({
    context,keystroke:"cmd-enter",action:saveAction
  })));
  view.todoInput=TextareaState.new({placeholder:"写下要交给 Agent 的任务…",rows:6});
  view.todoFilled=(card,target,cx)=>{
    if(view.closed || !view.todos.includes(card) || card.sent) return;
    const pending=view.todoLists.pending;
    removeTodo(view,card,pending,pending.indexOf(card),cx,target);
  };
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
        if(ok) view.todoFilled(card,target,cx);
      } catch(err) {
        todoWarn(err.message||"请检查对话输入框");
      } finally {
        view.todoBusy=null;
        if(!view.closed) cx.notify();
      }
    });
  };
}

function removeTodo(view,card,rows,index,cx,target=null) {
  if((view.todoBusy && !target) || !view.todos.includes(card)) return;
  // Retain the original storage format for earlier drag-to-chat records.
  let archived=null;
  if(!card.sent) {
    archived={id:card.id,text:card.text,sent:Date.now()};
    if(target) archived.to=target.name||target.id;
    else archived.deleted=true;
  }
  let stale=false;
  const saved=saveTodos(view,base=>{
    const merged=mergeRemoveTodo(base,card,archived);
    stale=merged.stale;
    return merged.cards;
  });
  if(stale) {
    view.todoDelete=null;
    todoWarn("该待办已在其他窗口更新、归档或删除");
    scheduleExpiry(view,cx);
    return;
  }
  if(!saved) return;
  scheduleExpiry(view,cx);
  view.todoDelete=null;
  if(!card.sent && !view.todoExpanded && rows.length>1) {
    // The next card keeps its physical slot while the removed face exits.
    view.todoTop=rows[(index+1)%rows.length].id;
    view.todoPhase=(view.todoPhase||0)+1;
  } else if(!card.sent && (view.todoTop===card.id || !view.todoTop)) {
    view.todoTop=(rows[index+1]||rows[index-1])?.id||null;
  }
  if(view.todoFirst===card.id) view.todoFirst=rows[index+1]?.id;
  triggerToss(view,card,index,cx);
}

function editTodo(view,card,cx) {
  if(view.todoBusy || view.todoDrag || view.todoEdit) return;
  clearTodoPreview(view);
  view.todoHistory=false;
  view.todoFold=null;
  view.todoToss=null;
  view.todoDelete=null;
  view.todoEdit=card||{id:cardKey()};
  view.todoEditBase=card?{id:card.id,text:card.text,sent:!!card.sent}:null;
  view.todoInput.set_value(card?.text||"");
  cx.timer.after(40,()=>{if(view.todoEdit && !view.closed) view.todoInput.focus();});
}

function finishTodo(view,save,cx=null) {
  const card=view.todoEdit;
  if(!card) return;
  if(save) {
    const text=view.todoInput.value().trim();
    if(!text) return todoWarn("请先写下待办内容");
    if(text.length>12000) return todoWarn("待办过长，请拆分成几张卡片");
    if(/[\x00-\x08\x0b-\x0c\x0e-\x1f\x7f]/.test(text)) return todoWarn("请移除不可见的控制字符");
    const baseSnap=view.todoEditBase || (card.text?{id:card.id,text:card.text,sent:!!card.sent}:null);
    let stale=false;
    const saved=saveTodos(view,base=>{
      const merged=mergeEditTodo(base,card,text,baseSnap);
      stale=merged.stale;
      return merged.cards;
    });
    if(stale) {
      todoWarn("该待办已在其他窗口更新、归档或删除");
      if(cx) scheduleExpiry(view,cx);
    } else if(!saved) return;
    else {
      view.todoTop=card.id;
      if(view.todoExpanded && !baseSnap) view.todoFirst=card.id;
    }
  }
  view.todoEdit=null;
  view.todoEditBase=null;
  view.todoInput.blur();
  view.todoInput.set_value("");
}

function todoEditor(view,t,editorH=172) {
  const textH=Math.max(108,editorH-50);
  return v_flex().h(editorH).flex_none().p(8).gap(6).rounded(9).border_1().border_color(t.accent).bg(t.surface)
    .shadow_md().id("todo-editor").track_focus(view.todoFocus).key_context(editorContext)
    .on_action(saveAction,(_,cx)=>{
      cx.stop_propagation();
      finishTodo(view,true,cx);
      cx.notify();
    })
    .on_key_down((e,cx)=>{
      if(e.key!=="escape") return;
      cx.stop_propagation();
      finishTodo(view,false,cx);
      cx.notify();
    })
    .child(Textarea.new(view.todoInput).h(textH).w_full().text_size(13).text_color(t.foreground))
    .child(h_flex().items_center().justify_end().gap(3)
      .child(action("todo-cancel",null,"取消","取消编辑",cx=>finishTodo(view,false,cx),false,t))
      .child(action("todo-save",null,view.todoEdit.text?"保存":"添加","保存待办 · ⌘↵",cx=>finishTodo(view,true,cx),true,t)));
}

function todoCard(view,card,t,deck,layered=false) {
  const key=card.id, dragging=view.todoDrag?.token && view.todoDrag.card===card;
  const busy=view.todoBusy===card,confirming=!!deck && view.todoDelete===card;
  // Centre both icons 20px from the edge. Passive layers use exactly the
  // same slots and text flow as the active card throughout a transition.
  const row=h_flex().when(!!deck,x=>x.id("todo-"+key)).h(47).rounded(9).flex_none().items_center()
    .pl(confirming?14:10).pr(confirming?9:8).gap(confirming?4:card.sent?5:8)
    .border_1().border_color(dragging?t.accent:t.border).bg(dragging?t.selected:t.surface)
    .when(layered,x=>x.h_full()).when(!layered,x=>x.shadow_md());
  if(confirming) return row
    .child(div().flex_1().min_w(0).truncate().text_size(12).child(card.sent?"彻底删除？":"删除卡片？"))
    .child(action("todo-keep",null,"取消","保留卡片",()=>{view.todoDelete=null;},false,t).px(5))
    .child(action("todo-remove",null,"删除","确认删除",cx=>{
      removeTodo(view,card,deck.rows,deck.index,cx);
    },false,t).px(5));
  const grip=h_flex().w(20).flex_none().h_full().items_center().justify_center()
    .child(icon(busy?"wait":card.deleted?"loading":card.sent?"send":"grip",16,dragging?t.accent:t.muted));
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
    body.id("todo-body-"+key).accessibility_label(card.text);
    if(dragging || view.todoDrag?.browse) body.cursor_grabbing();
    else if(!card.sent) body.cursor_grab();
    bindTodoHover(view,body,key,true);
    if(!card.sent) body.on_mouse_down("left",(e,cx)=>grabTodo(view,card,e,cx,deck))
      .on_click((_,cx)=>{
        if(card.sent || view.todoDrag?.token || view.todoDrag?.browse || view.todoSkipClick>Date.now()) return;
        view.todoDrag=null;
        editTodo(view,card,cx);
        cx.notify();
      });
    row.child(todoPreview(view,card,body,t));
  } else {
    row.child(body);
  }
  if(view.todoBusy) return row.child(div().w(24).flex_none());
  if(card.sent) row.child(action("todo-back-"+key,"back","","移回待办",cx=>{
    const now=Date.now();
    if(!view.todos.includes(card) || isExpiredHistory(card,now)) return;
    clearTodoPreview(view);
    let stale=false;
    const saved=saveTodos(view,base=>{
      const merged=mergeRestoreTodo(base,card,now);
      stale=merged.stale;
      return merged.cards;
    },now);
    if(stale) {
      todoWarn("该待办已在其他窗口更新或删除");
      scheduleExpiry(view,cx);
      view.todoDelete=null;
      view.todoToss=null;
    } else if(saved) {
      scheduleExpiry(view,cx);
      view.todoToss=null;
      view.todoTop=key;
      if(view.todoExpanded) view.todoFirst=key;
      view.todoHistory=false;
    }
  },false,t).px(0).size(24));
  return row.child(action("todo-delete-"+key,"close","",card.sent?"彻底删除":"移入历史待办",()=>{
    clearTodoPreview(view);
    view.todoDelete=card;
  },false,t).px(0).size(24));
}

function todoExpandedList(view,rows,t,editorH) {
  const toss=view.todoToss;
  const renderCard=(c,d)=>todoCard(view,c,t,d);
  const list=v_flex().id("todo-list").size_full()
    .gap(5).pl(listShadowInset+clipLeft).pr(listShadowInset+clipRight)
    .pt(listTop).pb(shadowSpace).overflow_y_scrollbar();
  if(view.todoEdit && !view.todoEdit.text) list.child(todoEditor(view,t,editorH));
  for(let i=0;i<rows.length;i++) {
    if(toss && toss.index===i) list.child(todoTossRow(view,toss,renderCard));
    const card=rows[i];
    if(view.todoEdit===card) list.child(todoEditor(view,t,editorH));
    else list.child(todoCard(view,card,t,{rows,index:i,expanded:true}));
  }
  if(toss && toss.index>=rows.length) list.child(todoTossRow(view,toss,renderCard));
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
    if(cleaned.length!==view.todos.length && saveTodos(view,base=>pruneExpired(base,now),now)) {
      if(view.todoDelete) view.todoDelete=view.todos.find(c=>c.id===view.todoDelete.id && !!c.sent===!!view.todoDelete.sent)||null;
    }
  }
  // A pointer move never needs to walk the saved history. All edits replace
  // the array, so both filtered lists stay valid for the entire gesture.
  if(view.todoLists?.source!==view.todos || view.todoLists?.first!==view.todoFirst) {
    const source=view.todos||[];
    const first=view.todoFirst;
    const pending=source.filter(c=>!c.sent);
    const start=first?pending.findIndex(c=>c.id===first):0;
    if(start>0) pending.push(...pending.splice(0,start));
    view.todoLists={source,first,pending,sent:source.filter(c=>c.sent)};
  }
  const {pending,sent}=view.todoLists;
  const history=!!view.todoHistory;
  const rows=history?sent:pending;
  if(!history && (!rows[view.todoIndex] || rows[view.todoIndex].id!==view.todoTop))
    view.todoIndex=Math.max(0,rows.findIndex(c=>c.id===view.todoTop));
  const index=history?0:view.todoIndex;
  const choice=view.todoChoice;
  const title=choice?"选择目标分屏":view.todoEdit?(view.todoEdit.text?"编辑待办":"新建待办"):
    history?"历史待办":view.todoDrag?.token?"填入输入框":"待办";
  const interactive=!view.todoEdit && !choice && !view.todoBusy;
  const expanded=(history || !!view.todoExpanded) && (rows.length>0 || !!view.todoEdit || !!view.todoToss);
  const countLabel=!rows.length || view.todoDrag?.token?"":expanded || rows.length===1?String(rows.length):(index+1)+"/"+rows.length;
  const bar=sidebarGroupRow("todo-title",colors,interactive)
    .when(interactive,x=>x
      .tooltip(history?"返回待办":rows.length?(expanded?"收起待办卡堆":"展开全部待办"):"新建待办")
      .on_click((_,cx)=>{
        clearTodoPreview(view);
        if(history) {view.todoHistory=false;view.todoDelete=null;view.todoToss=null;}
        else if(rows.length) toggleTodoDeck(view,rows[index],cx);
        else editTodo(view,null,cx);
        cx.notify();
      }))
    .child(h_flex().flex_1().min_w(0).items_center().gap(6).pl(2)
      .text_size(12).text_color(t.muted).font_semibold()
      .child(icon("todo",15))
      .child(div().flex_none().child(title))
      .when(interactive && !!countLabel,x=>x.child(div().min_w(0).truncate().text_size(11).child(countLabel)))
      .when(interactive && !history && rows.length && (expanded || rows.length===1 || view.sideWidth>244),x=>x.child(icon(expanded?"showMore":"showLess",13,t.muted))));
  const budget=todoBudget(view);
  const wrap=height=>v_flex().relative().id("todo-body-wrap").mt(groupGap).mx(bodyMargin).min_h(0).h(height)
    .transition("height",panelMotion(view));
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
  if(!expanded && !view.todoFold && rows.length>1 && !view.todoDrag?.token && (view.sideWidth||218)>=208) {
    for(const step of [-1,1]) bar.child(action("todo-page-"+step,step<0?"prevPage":"nextPage","",
      step<0?"上一张":"下一张",cx=>flipTodo(view,rows,index,step,cx),false,t).size(21));
  }
  bar.child(action("todo-history","loading","",history?"返回待办":"历史待办 · "+sent.length+"（7天后清除）",()=>{
    if(!interactive || view.todoDrag) return;
    clearTodoPreview(view);
    view.todoFold=null;
    view.todoHistory=!history;
    view.todoDelete=null;
    view.todoToss=null;
  },history,t).size(actionWidth));
  bar.child(action("todo-add","plus","","新建待办",cx=>editTodo(view,null,cx),false,t).size(actionWidth));
  box.child(bar);
  if(history && !rows.length && !view.todoToss) {
    return box.child(div().id("todo-history-empty").h(42).text_size(12).text_color(t.muted)
      .flex().items_center().justify_center().child("近 7 天暂无历史待办"));
  }
  const renderDeck=()=>todoDeck(view,rows,index,t,
    (c,d,layered)=>todoCard(view,c,t,d,layered),(step,cx)=>flipTodo(view,rows,index,step,cx));
  // The scrollbar clips to its parent. Give both modes the entire sidebar
  // and measure that same viewport throughout the fold and the exit.
  const viewport=height=>wrap(height).ml(bodyMargin-clipLeft).mr(bodyMargin-clipRight)
    .on_size_change((size,cx)=>{
      const width=Math.round(size.width/(settings().zoom||1))-clipLeft-clipRight;
      if(width>0 && width!==view.todoDeckWidth) {view.todoDeckWidth=width;cx.notify();}
    });
  if(view.todoFold) return box.child(viewport(view.todoFold.open?view.todoFold.height:deckHeight(1)).child(renderDeck()));
  if(expanded) {
    const editorH=Math.min(184,Math.max(158,budget.maxBody-40));
    const toss=view.todoToss;
    const itemCount=rows.length+(view.todoEdit && !view.todoEdit.text?1:0)+(toss?1:0);
    let naturalH=listTop+shadowSpace+Math.max(0,itemCount-1)*5;
    if(view.todoEdit && !view.todoEdit.text) naturalH+=editorH;
    for(const card of rows) naturalH+=view.todoEdit===card?editorH:47;
    if(toss && !toss.collapse) naturalH+=47;
    const height=!rows.length && toss?.collapse && !view.todoEdit?0:
      Math.min(Math.max(49,naturalH),budget.maxBody);
    return box.child(viewport(height).child(todoExpandedList(view,rows,t,editorH)));
  }
  if(rows.length || view.todoToss) {
    const count=rows.length+(view.todoToss && !view.todoToss.collapse?1:0);
    const height=deckHeight(count);
    return box.child(viewport(height).child(renderDeck()));
  }
  return box;
}
