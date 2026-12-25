import { div, image } from "gpui-kit";
import { settings, theme } from "herdr";

// Keep a grabbable strip on both axes, even at the corners. Small images
// retain at least half of each dimension; large ones keep 80 points in view.
function bounded(offset,viewport,length) {
  const visible=Math.min(80,length/2,viewport/3);
  const limit=(viewport+length)/2-visible;
  return Math.min(limit,Math.max(-limit,offset));
}

function geometry(d) {
  const {width,height}=d.frame;
  const ratio=d.data.ratio>0 && Number.isFinite(d.data.ratio)?d.data.ratio:1;
  const w=Math.min(Math.max(1,width-32),Math.max(1,height-32)/ratio)*d.zoom;
  const h=w*ratio;
  const x=bounded(d.panX||0,width,w);
  const y=bounded(d.panY||0,height,h);
  return {w,h,x,y,left:(width-w)/2+x,top:(height-h)/2+y};
}

function shift(d,dx,dy) {
  const {w,h,x,y}=geometry(d);
  const prevX=d.panX||0, prevY=d.panY||0;
  d.panX=bounded(x+dx,d.frame.width,w);
  d.panY=bounded(y+dy,d.frame.height,h);
  return d.panX!==prevX || d.panY!==prevY;
}

export function recenter(d) {
  Object.assign(d,{zoom:1,panX:0,panY:0,drag:null});
}

export function zoomTo(d,value,point) {
  const next=Math.max(.25,Math.min(4,value));
  if(!d.frame || !d.data?.file) return false;
  const prevZoom=d.zoom, prevX=d.panX||0, prevY=d.panY||0;
  const {x,y}=geometry(d);
  const scale=next/d.zoom;
  const ax=point?point.x-d.frame.width/2:0;
  const ay=point?point.y-d.frame.height/2:0;
  d.zoom=next;
  d.panX=ax+(x-ax)*scale;
  d.panY=ay+(y-ay)*scale;
  shift(d,0,0);
  return d.zoom!==prevZoom || d.panX!==prevX || d.panY!==prevY;
}

function release(d,cx) {
  if(!d.drag) return;
  d.drag=null;
  cx.notify();
}

export function picture(d) {
  const zoom=settings().zoom||1;
  const area=div().id("picture-"+d.path).relative().flex_1().w_full().min_h(0)
    .overflow_hidden().bg(theme().chrome)
    .on_size_change((size,cx)=>{
      const width=size.width/zoom, height=size.height/zoom;
      if(d.frame?.width===width && d.frame?.height===height) return;
      d.frame={width,height};
      if(d.data?.file) shift(d,0,0);
      cx.notify();
    });
  if(!d.frame) return area;
  const {w,h,left,top}=geometry(d);
  return area.when(!d.drag,x=>x.cursor_grab()).when(!!d.drag,x=>x.cursor_grabbing())
    .on_mouse_down("left",(e,cx)=>{
      cx.stop_propagation();
      if(e.click_count===2) recenter(d);
      else d.drag={x:e.position.x,y:e.position.y};
      cx.notify();
    })
    .on_window_mouse_move((e,cx)=>{
      if(!d.drag) return;
      if(e.pressed_button!=="left" || !d.data?.file) return release(d,cx);
      const moved=shift(d,(e.position.x-d.drag.x)/zoom,(e.position.y-d.drag.y)/zoom);
      // Anchor on each move so reversing at the limit responds immediately.
      d.drag={x:e.position.x,y:e.position.y};
      if(moved) cx.notify();
    })
    .on_window_mouse_up("left",(_,cx)=>release(d,cx))
    .on_scroll_wheel((e,cx)=>{
      if(d.drag || !d.data?.file) return;
      const moved=shift(d,e.delta.x/zoom,e.delta.y/zoom);
      cx.stop_propagation();
      if(moved) cx.notify();
    })
    .on_pinch((e,cx)=>{
      const p=e.local_position;
      if(zoomTo(d,d.zoom*(1+e.delta),p?{x:p.x/zoom,y:p.y/zoom}:null)) cx.notify();
    })
    .child(image(d.data.file).absolute().left(left).top(top).w(w).h(h));
}
