import { chatTarget, chooseChat } from "./chat_mode.js";
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { checking, layout, layoutOptions, nextCommand, run, settings, shared, setShared, theme, window as host } from "herdr";
import { icon } from "./ui.js";
import { selectCard, syncTexture } from "./focus.js";
import { addWorkspace } from "./workspaces.js";

// Measure the space left for the two cards, excluding the workspace sidebar.
// Use different entry/exit widths so small resize events don't flip the layout.
const key="studio.compact", railWidth=44;
const inactive=()=>typeof host==="function" && host()?.active===false;
export let moving=false;
let owner;
export function stopMotion(view) {
  const was=view.move;
  view.move=null;
  if(was && !was.active && view.closed && !inactive() && shared(key)) setShared(key,null);
  if(owner===view) {
    moving=false;
    owner=null;
  }
}
const resize=(id,size)=>run("layout.resize",{id,...size});
const show=(id,visible)=>run(visible?"layout.show":"layout.hide",{id});

export function rail(view,terminal) {
  const t=theme(),title=terminal?"终端":"预览",card=terminal?"terminal":"preview";
  const enabled=!moving && shared(key)?.active!==card;
  const lit=enabled && view.railHover, dark=settings().dark;
  const fade={duration:lit?165:140,easing:"ease-out"};
  const strip=v_flex().relative().w(railWidth).h_full().flex_none().overflow_hidden()
    .items_center().justify_center()
    .child(div().id(card+"-highlight").absolute().inset_0().rounded(16).bg(t.accent)
      .opacity(lit?(dark?0.12:0.09):0).transition("opacity",fade))
    .child(icon(terminal?"showTerminal":"expandPreview",16,t.accent)
      .id(card+"-glyph").opacity(lit?1:0.78).transition("opacity",fade));
  return v_flex().id("open-"+card).size_full().items_center().justify_center().cursor_pointer()
    .tooltip("展开"+title).accessibility_label("展开"+title)
    .on_hover((inside,cx)=>{
      view.railHover=inside && enabled;
      cx.notify();
    })
    .on_click((_,cx)=>{
      cx.stop_propagation();
      view.railHover=false;
      cx.notify();
      run("studio.open-"+card);
    })
    .child(strip);
}

function measure() {
  const area=layout()?.children?.find(n=>n.id==="workspace");
  if(!area) return;
  const [sidebar,panel,main,strip,gutter]=area.children;
  const width=window.viewport_size().width/(settings().zoom||1);
  // The sidebar includes its own left margin so swipes reach the window.
  // The fixed trailing column keeps the terminal off the opposite edge.
  const gap=area.gap+area.divider.width;
  const right=area.padding[1]+(gutter?gap+gutter.size.px:0);
  const free=width-area.padding[1]-right-(sidebar.hidden?0:sidebar.size.px+gap)-gap;
  return {free:Math.round(free),panel,main,strip,area,right};
}

function wideWidth({free,main},saved) {
  if(saved.hidden) return 24;
  const weight=saved.size.weight||10;
  const split=saved.size.px??(main.size.px!=null?free-main.size.px:
    free*weight/(weight+(main.size.weight||10)));
  return Math.max(24,Math.min(Math.round(split),free-main.min));
}

// Swap the native terminal for a separate view below its minimum width.
// Never resize a running terminal to the width of the strip.
function place(frame,px,forceCollapse=false) {
  const {main,strip,free,panel}=frame;
  const collapsed=!!strip && (forceCollapse || (px>railWidth && free-px<main.min));
  if(collapsed && !main.hidden) show("main",false);
  if(strip && !!strip.hidden===collapsed) show(strip.id,collapsed);
  if(!collapsed && main.hidden) show("main",true);
  if(panel.size.px!==px) resize("preview",{px});
  if(panel.hidden) show("preview",true);
}

function target(frame,mode) {
  return mode.active==="terminal"?railWidth:Math.max(railWidth,frame.free-railWidth);
}

function settle(view,frame,mode,cx) {
  if(mode.active) {
    place(frame,target(frame,mode),mode.active==="preview");
    selectCard(view,mode.active,cx);
  } else {
    if(frame.strip && !frame.strip.hidden) show(frame.strip.id,false);
    if(frame.main.hidden) show("main",true);
    if(mode.hidden!==!!frame.panel.hidden) show("preview",!mode.hidden);
    resize("preview",mode.size);
    if(!inactive() && shared(key)) setShared(key,null);
  }
  stopMotion(view);
  cx.notify();
}

function animate(view,frame,mode,cx) {
  const {panel}=frame;
  const start=panel.hidden?24:panel.size.px??wideWidth(frame,panel);
  const move=view.move={...mode};
  owner=view;
  moving=true;
  if(mode.active && !inactive()) setShared(key,mode);
  const began=Date.now();
  cx.spawn(async cx=>{
    try {
      while(!view.closed && move===view.move) {
        const current=measure();
        if(!current) break;
        const end=mode.active?target(current,mode):wideWidth(current,mode);
        const progress=Math.min(1,(Date.now()-began)/240);
        if(progress>=1 || start===end) {
          settle(view,current,mode,cx);
          return;
        }
        const fraction=(1-Math.cos(progress*Math.PI))/2;
        const px=Math.round(start+(end-start)*fraction);
        place(current,Math.max(24,Math.min(current.free-railWidth,px)),mode.active==="preview");
        await cx.sleep(16);
      }
    } finally {
      if(view.move===move) stopMotion(view);
    }
  });
}

function adapt(view,cx,action) {
  const frame=measure();
  if(!frame || view.closed || inactive()) return;
  const {panel,free,strip}=frame;
  const saved=shared(key);
  const original=saved||view.move||{size:panel.size,hidden:!!panel.hidden};
  const narrow=strip && free<(saved?790:740);
  if(narrow) {
    const active=action==="toggle"?(saved?.active==="preview"?"terminal":"preview"):
      action||saved?.active||"terminal";
    if(!saved || saved.active!==active || (view.move && !view.move.active)) {
      animate(view,frame,{size:original.size,hidden:original.hidden,active},cx);
    } else if(!view.move) settle(view,frame,saved,cx);
  } else if(saved) {
    if(!view.move || view.move.active) animate(view,frame,{size:saved.size,hidden:saved.hidden},cx);
  } else if(action==="toggle" || (action==="preview" && original.hidden)) {
    animate(view,frame,{size:original.size,hidden:!original.hidden},cx);
  }
}

export function startMotion(view,cx) {
  if(checking()) return;
  cx.spawn(async cx=>{
    while(!view.closed) {
      const command=await nextCommand();
      if(view.closed) break;
      if(command==="toggle-chat") {
        const target=chatTarget();
        if(target) {chooseChat(target,!target.gui);adapt(view,cx,"terminal");}
      }
      if(command==="add-workspace") cx.spawn(()=>addWorkspace(view));
      if(command==="preview") adapt(view,cx,"toggle");
      if(command==="open-preview") adapt(view,cx,"preview");
      if(command==="open-terminal") adapt(view,cx,"terminal");
    }
  });
}

// The workspace clips the bottom of its native shadow. Paint only the
// missing part in the footer, behind its controls, using the same geometry.
function shadowTail(frame) {
  const clip=div().absolute().inset_0().overflow_hidden();
  if(!frame) return clip;
  const {area,free,panel,main,right}=frame;
  const preview=layoutOptions().card_shadow==="preview";
  if(preview?panel.hidden:main.hidden) return clip;
  const [gap]=area.padding;
  const split=panel.hidden?0:panel.size.px??wideWidth(frame,panel);
  const width=preview?split:free-split+(panel.hidden?area.gap+area.divider.width:0);
  const offset=preview?right+free-split+area.gap+area.divider.width:right;
  const radius=preview?panel.radius:main.radius;
  return clip.child(div().absolute().right(offset).top(-48-gap).w(Math.max(0,width)).h(48)
    .rounded(radius).bg(theme().surface).shadow_lg());
}

// The footer stays mounted while the terminal and preview exchange places.
export function transition(view,cx) {
  if(checking()) return div();
  syncTexture(view,cx);
  const frame=measure();
  if(!frame) return div();
  if(typeof host==="function" && (host()?.visible===false || host()?.active===false)) return shadowTail(frame);
  // Ignore our own intermediate widths. A change of available space must
  // still be handled even if the next animation frame is already queued.
  const {free,panel,main,strip}=frame;
  const stamp=view.move?String(free):[free,panel.size.px,panel.hidden,main.hidden,strip?.hidden].join("/");
  if(view.measurement!==stamp) {
    view.measurement=stamp;
    if(!view.move || view.free!==free) {
      view.free=free;
      cx.spawn(async cx=>{
        await cx.sleep(1);
        if(!view.closed && view.measurement===stamp) adapt(view,cx);
      });
    }
  }
  return shadowTail(frame);
}
