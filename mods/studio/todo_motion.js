import { div } from "gpui-kit";
import { v_flex, Popup } from "gpui-base";
import { settings } from "herdr";

const previewDelay=320;
const deckBaseHeight=49;
const layerOffset=7;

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

// Insert soft break points inside long uninterrupted ASCII runs (URLs, IDs)
// so wrapped hover previews never stretch past their card width.
export function wrapPreviewText(text) {
  return String(text||"").replace(/[^\s\u4e00-\u9fff]{24,}/g,token=>token.replace(/(.{20})/g,"$1\u200b"));
}

export function bindTodoHover(view,el,key,enabled) {
  return el.on_hover((inside,cx)=>{
    if(inside && enabled && !view.todoDrag && !view.todoBusy && !view.todoEdit && !view.todoDelete) {
      view.todoHoverTimer?.cancel?.();
      view.todoHoverTarget=key;
      view.todoHoverTimer=cx.timer.after(previewDelay,cx=>{
        if(!view.closed && view.todoHoverTarget===key && !view.todoDrag && !view.todoEdit && !view.todoDelete) {
          view.todoPreview=key;
          cx.notify();
        }
      });
      return;
    }
    if(!inside && (view.todoHoverTarget===key || view.todoPreview===key)) {
      clearTodoPreview(view);
      cx.notify();
    }
  });
}

export function todoPreview(view,card,trigger,hint,t,enabled) {
  const show=enabled && view.todoPreview===card.id && !view.todoDrag &&
    !view.todoBusy && !view.todoEdit && view.todoDelete!==card;
  return Popup.new("todo-preview-"+card.id,trigger).flex_1().min_w(0).h_full().anchor("bottom_left")
    .when(show,x=>x.content(v_flex().id("todo-preview-card-"+card.id)
      .w(248).max_w(260).max_h(260).overflow_hidden().p(10).gap(6)
      .rounded(10).bg(t.popover||t.surface).border_1().border_color(t.border).shadow_md()
      .child(div().id("todo-preview-text-"+card.id).w_full().min_w(0).max_h(208)
        .overflow_y_scrollbar().whitespace_normal().text_size(12.5).line_height(18)
        .text_color(t.foreground).child(wrapPreviewText(card.text)))
      .child(div().w_full().min_w(0).whitespace_normal().text_size(11).line_height(15)
        .text_color(t.muted).child(hint))));
}

function cancelTimers(timers) {
  if(!Array.isArray(timers)) return;
  for(const timer of timers) timer?.cancel?.();
}

export function triggerFlip(view,leavingCard,dir,fromTop,cx) {
  clearTodoPreview(view);
  cancelTimers(view.todoFlipTimers);
  const seq=(view.todoFlipSeq||0)+1;
  view.todoFlipSeq=seq;
  view.todoFlip={card:leavingCard,id:leavingCard?.id,dir:dir>=0?1:-1,fromTop:fromTop||0,seq,active:false};
  if(!cx?.timer) {view.todoFlipTimers=[];return;}
  view.todoFlipTimers=[
    cx.timer.after(16,cx=>{
      if(!view.closed && view.todoFlip?.seq===seq) {view.todoFlip.active=true;cx.notify();}
    }),
    cx.timer.after(240,cx=>{
      if(!view.closed && view.todoFlip?.seq===seq) {view.todoFlip=null;cx.notify();}
    }),
  ];
}

export function triggerToss(view,card,index,cx) {
  clearTodoPreview(view);
  cancelTimers(view.todoTossTimers);
  const seq=(view.todoTossSeq||0)+1;
  view.todoTossSeq=seq;
  view.todoToss={card,id:card.id,index,seq,thrown:false,collapse:false};
  if(!cx?.timer) {view.todoTossTimers=[];return;}
  view.todoTossTimers=[
    cx.timer.after(16,cx=>{
      if(!view.closed && view.todoToss?.seq===seq) {view.todoToss.thrown=true;cx.notify();}
    }),
    cx.timer.after(150,cx=>{
      if(!view.closed && view.todoToss?.seq===seq) {view.todoToss.collapse=true;cx.notify();}
    }),
    cx.timer.after(340,cx=>{
      if(!view.closed && view.todoToss?.seq===seq) {view.todoToss=null;cx.notify();}
    }),
  ];
}

function deckWidth(view) {
  return view.todoDeckWidth||Math.max(160,(view.sideWidth||218)-14);
}

function tossOverlay(toss,width,renderCard) {
  const slide={duration:220,easing:"ease-in"};
  const fade={duration:195,easing:"ease-in"};
  return div().id("todo-toss-"+toss.seq).absolute()
    .left(toss.thrown?width+48:0).top(toss.thrown?14:0).w(width)
    .opacity(toss.thrown?0:1)
    .transition("left",slide).transition("top",slide).transition("opacity",fade)
    .child(renderCard(toss.card,null,0));
}

export function todoTossRow(view,toss,t,renderCard) {
  const width=deckWidth(view);
  return div().id("todo-toss-slot-"+toss.seq).relative().w_full()
    .h(toss.collapse?0:47).flex_none()
    .transition("height",{duration:170,easing:"ease-out"})
    .child(tossOverlay(toss,width,renderCard));
}

export function todoDeck(view,rows,index,t,renderCard,onWheelFlip) {
  const width=deckWidth(view);
  const depth=rows.length?Math.min(2,rows.length-1):0;
  const drag=view.todoDrag;
  const flip=view.todoFlip;
  const toss=view.todoToss;
  const shift=drag?.browse && rows.length>1?(drag.shift||0):0;
  const pull=shift<0?Math.min(1,-shift/48):0;
  const push=shift>0?Math.min(12,shift*0.25):0;
  const spring=drag?.browse?{response:90,damping:0.95}:{response:260,damping:0.84};
  const fade={duration:drag?.browse?60:190,easing:"ease-out"};

  const deck=div().relative().id("todo-deck").h(deckBaseHeight+depth*layerOffset).flex_none().w_full()
    .on_size_change((size,cx)=>{
      const w=Math.round(size.width/(settings().zoom||1));
      if(w>0 && w!==view.todoDeckWidth) {view.todoDeckWidth=w;cx.notify();}
    })
    .on_scroll_wheel((e,cx)=>{
      if(view.todoBusy || view.todoDrag || rows.length<2) return;
      const now=Date.now();
      if(!view.wheelTime || now-view.wheelTime>220 || e.touch_phase==="started") view.wheelAmount=0;
      view.wheelAmount-=e.delta.y;
      view.wheelTime=now;
      if(Math.abs(view.wheelAmount)>=28 && !(view.nextWheel>now)) {
        onWheelFlip(Math.sign(view.wheelAmount),cx);
        view.nextWheel=now+105;
        view.wheelAmount=0;
        cx.notify();
      }
      cx.stop_propagation();
    });

  // Paint back cards first so the active card sits on top with real depth.
  if(rows.length) {
    for(let layer=depth;layer>=0;layer--) {
      const card=rows[(index+layer)%rows.length];
      let top,left,w,opacity;
      if(layer===0) {
        if(flip && flip.dir<0 && !flip.active) {
          top=-24;left=-18;w=Math.max(120,width-14);opacity=0;
        } else if(drag?.browse && shift<0) {
          top=Math.round(shift*0.72);left=Math.round(pull*18);
          w=Math.max(120,width-Math.round(pull*12));
          opacity=Math.max(0.28,1-pull*0.62);
        } else {
          top=Math.round(push);left=0;w=width;opacity=1;
        }
      } else {
        const pos=Math.max(0,layer-pull);
        top=Math.round(pos*layerOffset+push*0.6);
        left=Math.round(pos*layerOffset);
        w=Math.max(120,width-Math.round(pos*14));
        opacity=layer===1?0.86+pull*0.14:0.64+pull*0.22;
        if(flip?.dir>0 && flip.id===card.id && !flip.active) opacity=0.35;
      }
      deck.child(div().id("todo-stack-"+card.id).absolute()
        .top(top).left(left).w(w).opacity(opacity)
        .spring("top",spring).spring("left",spring).spring("width",spring)
        .transition("opacity",fade)
        .child(renderCard(card,layer===0?{rows,index,expanded:false}:null,layer)));
    }
  }

  if(flip && flip.dir>0 && flip.card) {
    const fly={duration:205,easing:"ease-out"};
    const flyFade={duration:185,easing:"ease-out"};
    deck.child(div().id("todo-flip-"+flip.seq).absolute()
      .top(flip.active?-28:Math.round(flip.fromTop*0.72))
      .left(flip.active?46:0)
      .w(flip.active?Math.max(120,width-18):width)
      .opacity(flip.active?0:1)
      .transition("top",fly).transition("left",fly).transition("width",fly)
      .transition("opacity",flyFade)
      .child(renderCard(flip.card,null,0)));
  }

  if(toss) deck.child(tossOverlay(toss,width,renderCard));
  return deck;
}
