const fs=require('fs'),assert=require('node:assert/strict');
const source=fs.readFileSync("mods/studio/pan.js","utf8").replace(/^import .*$/gm,"").replaceAll("export function","function");
const handlers={};
const el=new Proxy({}, {get:(_,key)=>(...args)=>{
 if(key.startsWith("on_")) handlers[key]=args.at(-1);
 return el;
}});
const {picture,geometry,recenter,zoomTo}=new Function('div','image','settings','theme',source+';return {picture,geometry,recenter,zoomTo}')(()=>el,()=>el,()=>({zoom:1.5}),()=>({}));
const cx={notify(){},stop_propagation(){}};
let n=0;
for(const ratio of [0.05,0.5,1,1.8,20]) for(const [width,height] of [[250,610],[610,250],[530,700]]) {
 const d={path:'image',data:{file:'a',ratio},zoom:1};
 picture(d);
 handlers.on_size_change({width:width*1.5,height:height*1.5},cx);
 picture(d);
 const initial=geometry(d);
 assert(initial.w<=width && initial.h<=height && initial.x===0 && initial.y===0);
 for(const scale of [.25,1,2,4]) for(const x of [-1,1]) for(const y of [-1,1]){
  zoomTo(d,scale);
  handlers.on_mouse_down({position:{x:1,y:1},click_count:1},cx);
  handlers.on_window_mouse_move({position:{x:x*1e5,y:y*1e5},pressed_button:'left'},cx);
  const g=geometry(d);
  assert(g.left+g.w>0 && g.left<width && g.top+g.h>0 && g.top<height);
  assert(Math.abs(Math.abs(g.x)-((width+g.w)/2-Math.min(80,g.w/2,width/3)))<.001);
  handlers.on_window_mouse_move({position:{x:x*99997,y:y*99997},pressed_button:'left'},cx);
  assert(Math.abs(geometry(d).x)<Math.abs(g.x));
  handlers.on_window_mouse_up({},cx);
  assert(!d.drag);
  handlers.on_mouse_down({click_count:2},cx);
  assert.deepEqual(geometry(d),initial);
  n++;
 }
}
// Zero/NaN ratio falls back safely, and unchanged size/edge drag skips redundant notify.
let notifies=0;
const ncx={notify(){notifies++;},stop_propagation(){}};
for(const bad of [0,-2,NaN,Infinity,undefined]) {
  const g=geometry({frame:{width:400,height:300},data:{file:'a',ratio:bad},zoom:1});
  assert(Number.isFinite(g.w) && Number.isFinite(g.h) && Number.isFinite(g.left) && Number.isFinite(g.top));
}
const same={path:'img',data:{file:'a',ratio:1},zoom:1};
picture(same);
handlers.on_size_change({width:300,height:300},ncx);
const afterFirst=notifies;
handlers.on_size_change({width:300,height:300},ncx);
assert.equal(notifies,afterFirst);
picture(same);
handlers.on_mouse_down({position:{x:0,y:0},click_count:1},ncx);
handlers.on_window_mouse_move({position:{x:1e5,y:1e5},pressed_button:'left'},ncx);
const atEdge=notifies;
handlers.on_window_mouse_move({position:{x:2e5,y:2e5},pressed_button:'left'},ncx);
assert.equal(notifies,atEdge);
console.log(n,'drag bounds, reverse movement, release and reset cases passed');
