import { div } from "gpui-kit";
import { v_flex, Popup } from "gpui-base";
import { settings } from "herdr";
import { sidebarMetrics } from "./frame.js";

const previewDelay=320;

// Keep enough room for the workspace tree when it has many entries while
// letting the todo stack expand freely when the sidebar has spare space.
export function todoBudget(view) {
  const zoom=settings().zoom||1;
  const fallback=typeof window!=="undefined" && typeof window.viewport_size==="function"
    ? Math.max(260,Math.round(window.viewport_size().height/zoom)-120) : 520;
  const total=Math.max(220,view.sidebarMainHeight||fallback);
  const wsNatural=view.workspaceNaturalHeight??total;
  const wsFloor=Math.min(Math.max(72,wsNatural),Math.max(116,Math.round(total*0.26)));
  const maxPanel=Math.max(140,total-wsFloor);
  const maxBody=Math.max(96,maxPanel-44);
  return {total,wsFloor,maxPanel,maxBody};
}

export function clearTodoPreview(view) {
  view.todoHoverTimer?.cancel?.();
  view.todoHoverTimer=null;
  view.todoHoverTarget=null;
  view.todoPreview=null;
}

function closePreviewSoon(view,key,cx) {
  if(view.todoHoverTarget!==key && view.todoPreview!==key) return;
  view.todoHoverTimer?.cancel?.();
  if(!view.todoPreview) return clearTodoPreview(view);
  // Leave enough time to cross onto the scrollable preview.
  view.todoHoverTimer=cx.timer.after(140,cx=>{
    if(!view.closed && view.todoPreview===key) {clearTodoPreview(view);cx.notify();}
  });
}

// Let the native font choose line breaks. Add soft breaks for long tokens
// without altering the saved task or splitting a Unicode code point.
const previewWidth=202, lineHeight=18, visibleLines=7;
export function wrapPreviewText(text) {
  return text.replace(/[^\s\u3000-\u9fff]{15,}/gu,word=>
    word.replace(/(.{14})(?=.)/gu,"$1\u200b"));
}

export function bindTodoHover(view,el,key,enabled) {
  return el.on_hover((inside,cx)=>{
    if(!inside) return closePreviewSoon(view,key,cx);
    if(!enabled || view.todoDrag || view.todoBusy || view.todoEdit || view.todoDelete || view.todoToss) return;
    view.todoHoverTimer?.cancel?.();
    if(view.todoPreview===key) return;
    if(view.todoPreview) {clearTodoPreview(view);cx.notify();}
    view.todoHoverTarget=key;
    view.todoHoverTimer=cx.timer.after(previewDelay,cx=>{
      if(!view.closed && view.todoHoverTarget===key && !view.todoDrag && !view.todoEdit && !view.todoDelete) {
        view.todoPreview=key;
        cx.notify();
      }
    });
  });
}

export function todoPreview(view,card,trigger,t) {
  const popup=Popup.new("todo-preview-"+card.id,trigger).flex_1().min_w(0).h_full().anchor("bottom_left");
  if(view.todoPreview!==card.id || view.todoDrag || view.todoBusy || view.todoEdit ||
     view.todoDelete || view.todoToss) return popup;
  const text=card.sent && card.to?"已填入 "+card.to+"\n"+card.text:card.text;
  const width=Math.min(previewWidth,Math.max(72,Array.from(text).length*13+6));
  const body=v_flex().id("todo-preview-text-"+card.id).w(width+6).max_h(visibleLines*lineHeight).flex_none()
    .overflow_y_scrollbar()
    .child(div().w(width).flex_none().whitespace_normal().text_size(12.5).line_height(lineHeight+"px")
      .text_color(t.foreground).child(wrapPreviewText(text)));
  return popup.content(v_flex().id("todo-preview-card-"+card.id)
    .w(width+26).max_h(visibleLines*lineHeight+18).px(9).py(8).rounded(9).border_1()
    .bg(t.popover||t.surface).border_color(t.border).shadow_md()
    .on_hover((inside,cx)=>{
      if(inside) view.todoHoverTimer?.cancel?.();
      else closePreviewSoon(view,card.id,cx);
    }).child(body));
}

export function triggerToss(view,card,index,cx) {
  clearTodoPreview(view);
  const toss={card,id:card.id,index,seq:(view.todoTossSeq||0)+1,thrown:false,collapse:false};
  view.todoTossSeq=toss.seq;
  view.todoToss=toss;
  for(const [ms,key] of [[30,"thrown"],[245,"collapse"],[425,"done"]]) {
    cx.timer.after(ms,cx=>{
      if(view.closed || view.todoToss!==toss) return;
      if(key==="done") view.todoToss=null;
      else toss[key]=true;
      cx.notify();
    });
  }
}

function deckWidth(view) {
  return view.todoDeckWidth||Math.max(160,(view.sideWidth||218)-2*deckInset);
}

function tossOverlay(toss,width,renderCard,travel) {
  return div().id("todo-toss-"+toss.seq).absolute().top(0).left(toss.thrown?travel:0).w(width)
    .transition("left",{duration:210,easing:"ease-in-out"})
    .child(renderCard(toss.card,null));
}

// Native scroll and horizontal clipping also mask shadows below the last
// row. Reserve the entire blur in both layouts, including during the fold.
export const listShadowInset=3;
export const bodyMargin=2;
const deckInset=sidebarMetrics.listInset+bodyMargin;
export const clipLeft=sidebarMetrics.leftInset+deckInset;
export const clipRight=deckInset;
export const shadowSpace=16;
export const listTop=2;
const cardHeight=47,rowStep=52;

export function todoTossRow(view,toss,renderCard) {
  const width=deckWidth(view)-2*listShadowInset;
  return div().id("todo-toss-slot-"+toss.seq).relative().w_full()
    .h(toss.collapse?0:47).flex_none().transition("height",{duration:170,easing:"ease-out"})
    .child(tossOverlay(toss,width,renderCard,width+listShadowInset+clipRight+shadowSpace));
}

export const deckHeight=count=>count>0?cardHeight+shadowSpace:0;

function backCount(count) {
  return Math.min(2,Math.max(0,count-1));
}

const edge=8;

// One extra card waits completely under the stack. Its right edge starts
// inside the front face, so the exposed rims recede before it emerges.
const foldMs=380;
const clamp=value=>Math.max(0,Math.min(1,value));
function deckLayer(card,slot,layout,content) {
  const {phase,shift,width,backs,dragging,fold,open,t,travel}=layout;
  const position=slot+shift;
  const depth=Math.max(0,Math.min(backs,position));
  const hidden=clamp(position-backs);
  const inset=Math.round(2.5*depth);
  const face=width-backs*edge;
  const left=position<0?position*travel:depth*20-hidden*14;
  const span=face-depth*12-hidden*28;
  const id="todo-stack-"+(phase+slot)+"-"+card.id;
  const slide=fold?{duration:foldMs,easing:"ease-in-out"}:
    {duration:dragging?25:position>backs?150:285,easing:dragging?"ease-out":"ease-in-out"};
  let align=slide;
  if(fold && open) align={duration:245,delay:Math.min(5,slot)*26,easing:"ease-in-out"};
  else if(!fold && !dragging && slot===backs && backs) {
    align={duration:250,delay:55,easing:"ease-in-out"};
  }
  const layer=div().id(id).absolute().rounded(9).overflow_hidden()
    .when(open || hidden===0,x=>x.shadow_md()).when(!open && hidden>0,x=>x.shadow_sm())
    .left(open?listShadowInset:Math.round(left)).w(open?width-2*listShadowInset:Math.round(span))
    .top(open?listTop+slot*rowStep:inset).h(open?cardHeight:cardHeight-2*inset)
    .transition("left",align).transition("width",align)
    .transition("top",slide).transition("height",slide);
  // Only the tint changes opacity. The actual title and controls stay
  // painted while the card in front uncovers them.
  return layer.child(content).child(div().id(id+"-shade").absolute().top(0).left(0)
    .size_full().rounded(9).bg(t.accent).opacity(open?0:depth*0.13+0.4*clamp(depth-1))
    .transition("opacity",align));
}

export function todoDeck(view,rows,index,t,renderCard,onWheelFlip) {
  const width=deckWidth(view);
  const drag=view.todoDrag,toss=view.todoToss;
  const phase=view.todoPhase||0,fold=view.todoFold;
  const count=rows.length+(toss && !toss.collapse?1:0);
  const backs=backCount(rows.length);
  const faceWidth=width-backs*edge;
  // Park the previous card and its shadow completely outside the window.
  const travel=faceWidth+clipLeft+shadowSpace;
  const shift=drag?.browse?drag.shift/travel:0;
  const open=fold?.open;
  const layout={phase,shift,width,travel,backs,dragging:!!drag?.browse,fold,open,t};
  const deck=div().relative().id("todo-deck").flex_none().w_full()
    .when(!fold,x=>x.h(deckHeight(count)))
    .when(!!fold,x=>x.h_full())
    .on_scroll_wheel((e,cx)=>{
      if(fold || view.todoBusy || view.todoDrag || view.todoToss || rows.length<2) return;
      const {x=0,y=0}=e.delta;
      const delta=Math.abs(x)>Math.abs(y)?x:y;
      if(!delta) return;
      const now=Date.now();
      if(!view.wheelTime || now-view.wheelTime>220 || e.touch_phase==="started" ||
        view.wheelAmount*delta>0) view.wheelAmount=0;
      view.wheelAmount-=delta/(settings().zoom||1);
      view.wheelTime=now;
      if(Math.abs(view.wheelAmount)>=28 && (!(view.nextWheel>now) || e.touch_phase==="started")) {
        onWheelFlip(Math.sign(view.wheelAmount),cx);
        view.nextWheel=now+205;
        view.wheelAmount=0;
        cx.notify();
      }
      cx.stop_propagation();
    });

  // Keep the same keys and back-to-front paint order through the entire
  // transition. Only create extra rows that can fit the expanded viewport.
  const last=fold?Math.min(rows.length-1,Math.ceil(fold.height/rowStep)-1):backs?backs+1:0;
  for(let k=last;rows.length && k>=(!fold && backs?-1:0);k--) {
    const card=rows[(index+k+rows.length)%rows.length];
    const active=!fold && k===0?{rows,index,expanded:false,width:faceWidth,travel}:null;
    deck.child(deckLayer(card,k,layout,renderCard(card,active,true)));
  }
  if(toss && !toss.collapse) {
    deck.child(tossOverlay(toss,width-backCount(count)*edge,renderCard,width+clipRight+shadowSpace));
  }
  return div().absolute().inset_0()
    .pl(clipLeft).pr(clipRight).overflow_hidden().child(deck);
}

// Keep the deck mounted until all its cards reach their list bounds.
// The scrollable list takes over at exactly those positions.
export function toggleTodoDeck(view,first,cx) {
  const opening=!view.todoExpanded;
  view.todoExpanded=opening;
  view.todoFirst=opening?first.id:null;
  view.todoDelete=view.todoToss=null;
  const n=view.todoLists.pending.length;
  const height=Math.min(listTop+cardHeight+(n-1)*rowStep+shadowSpace,todoBudget(view).maxBody);
  const fold={open:view.todoFold?.open??!opening,height};
  view.todoFold=fold;
  cx.timer.after(24,cx=>{
    if(view.closed || view.todoFold!==fold) return;
    fold.open=opening;
    cx.notify();
    cx.timer.after(foldMs+30,cx=>{
      if(view.closed || view.todoFold!==fold) return;
      view.todoFold=null;
      cx.notify();
    });
  });
}

export function panelMotion(view) {
  if(view.todoFold) return {duration:foldMs,easing:"ease-in-out"};
  return {duration:view.todoDrag?.browse?0:view.todoToss?170:220,easing:"ease-out"};
}
