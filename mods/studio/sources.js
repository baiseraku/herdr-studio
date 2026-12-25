import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { settings, theme } from "herdr";
import { discover } from "./mirror.js";
import { icon } from "./ui.js";

export const tabHeight=44;

export function createPair(root,on,terminal) {
  const make=()=>({root,localRoot:root,on,dir:root,recent:[],browse:true});
  return {mine:make(),remote:on?make():null,changes:{changes:true,browse:true},
    terminal,root,active:on?"remote":"mine",auto:true};
}

export function sources(view) {
  const pair=view.pair,t=theme();
  const items=[
    ["mine","local","本地",pair.mine.on?"原生远程会话仅提供远程文件":"浏览本机文件和镜像缓存",!pair.mine.on],
    ["remote","remote","远程",pair.remote?"浏览远程目录":pair.mine.discovering?"正在识别镜像":pair.mine.detectError||"未绑定远程目录",!!pair.remote || !!pair.mine.detectError],
    ["changes","changes","变更","工作区变更与版本历史",true]
  ];
  const active=items.findIndex(item=>item[0]===pair.active);
  const selection=pair.slide?.index??active;
  const width=(view.trackWidth||Math.max(140,view.width-20))-6;
  const part=width/3;
  const buttons=items.map(([key,glyph,label,tip,enabled],i)=>
    h_flex().id("source-"+key).flex_1().h_full().items_center().justify_center()
      .gap(5).text_size(13).font_medium().tooltip(tip).accessibility_label(label)
      .when(enabled,x=>x.cursor_pointer().hover(x=>x.text_color(t.accent)))
      .text_color(selection===i?t.foreground:enabled?t.muted:t.dim)
      .child(icon(glyph,15)).when(part>=88,x=>x.child(label)));
  // Capture the pointer on the track; the thumb can slide without loading files mid-drag.
  const index=e=>e.bounds.width>0?Math.max(0,Math.min(2,Math.floor(3*e.local_position.x/e.bounds.width))):active;
  const track=h_flex().id("source-track").relative().h(32).flex_1().p(3).rounded(10).bg(t.chrome)
    .on_size_change((size,cx)=>{view.trackWidth=size.width/settings().zoom;cx.notify();})
    .on_mouse_down("left",(e,cx)=>{
      if(!e.local_position || !e.bounds || !(e.bounds.width>0)) return;
      const i=index(e);
      if(!items[i][4]) return;
      pair.slide={index:i};
      cx.stop_propagation();cx.notify();
    })
    .on_window_mouse_move((e,cx)=>{
      if(!pair.slide) return;
      if(e.pressed_button!=="left") {pair.slide=null;cx.notify();return;}
      if(!e.local_position || !e.bounds || !(e.bounds.width>0)) return;
      const i=index(e);
      if(i!==pair.slide.index && items[i][4]) {pair.slide.index=i;cx.notify();}
    })
    .on_window_mouse_up("left",(e,cx)=>{
      if(!pair.slide) return;
      const i=pair.slide.index;
      pair.slide=null;
      if(view.pair===pair && items[i][4]) {
        pair.auto=false;
        if(i===1 && !pair.remote) discover(view,pair,cx,true);
        else if(i!==active) view.showTab(items[i][0],cx);
      }
      cx.notify();
    })
    .child(div().id("source-thumb").absolute().top(3).left(3+part*selection)
      .h(26).w(part).rounded(7).bg(t.raised)
      .transition("left",{duration:155,easing:"ease-out"}))
    .children(buttons);
  return h_flex().h(tabHeight).flex_none().px(10).items_center().child(track);
}
