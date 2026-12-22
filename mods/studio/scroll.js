import { div } from "gpui-kit";
import { TextareaState, Textarea, TextView, v_flex } from "gpui-base";
import { settings, theme } from "herdr";

// EditorState does not expose its scroll offset. In split mode the source grows
// with the document and both clipped panes use the same normalized position.
export function toggleSplit(d,cx) {
  const previous=d.code;
  const selection=previous.selected_range();
  if(!d.split) {
    d.source=previous;
    if(!d.input) {
      d.input=TextareaState.new({value:previous.value()});
      d.input.set_auto_grow(1,400000);
      d.input.on("change",(_,cx)=>{
        if(d.code!==d.input) return;
        d.dirty=d.code.value()!==d.baseline;
        d.confirm=null;
        d.reveal=true;
        cx.notify();
      });
    }
    d.code=d.input;
  } else d.code=d.source;
  if(d.code.value()!==previous.value()) d.code.set_value(previous.value());
  d.code.set_selected_range(selection);
  d.split=!d.split;
  d.compare=false;
  d.reveal=d.split && selection.end>0;
  d.progress??=0;
  d.code.focus();
  cx.notify();
}

function extent(d,key) {
  return Math.max(0,(d[key+"Height"]||0)-(d[key+"View"]||0));
}

export function wheel(d,key,dy) {
  const length=extent(d,key)||extent(d,key==="sourcePane"?"previewPane":"sourcePane");
  if(!length) return;
  d.reveal=false;
  d.progress=Math.max(0,Math.min(1,d.progress-dy/length));
}

function pane(d,key,child) {
  const zoom=settings().zoom||1;
  const measure=prop=>(size,cx)=>{
    const h=size.height/zoom;
    if(h===d[prop]) return;
    d[prop]=h;
    cx.notify();
  };
  const length=extent(d,key);
  const offset=Math.round(length*d.progress);
  return div().id(key).relative().flex_1().min_h(0).overflow_hidden()
    .on_size_change(measure(key+"View"))
    .on_scroll_wheel((e,cx)=>{
      wheel(d,key,e.delta.y/zoom);
      cx.stop_propagation();
      cx.notify();
    })
    .child(v_flex().id(key+"-body").absolute().left(0).right(0).top(-offset)
      .on_size_change(measure(key+"Height")).p(12).child(child));
}

export function splitView(d,path) {
  const text=d.code.value();
  if(d.reveal && d.sourcePaneHeight && d.sourcePaneView) {
    const pos=d.code.selected_range().end;
    const rows=text.split("\n").length;
    const line=text.slice(0,pos).split("\n").length;
    const y=(line-0.5)*d.sourcePaneHeight/rows;
    const length=extent(d,"sourcePane");
    const top=length*d.progress;
    if(length && (y<top+10 || y>top+d.sourcePaneView-10))
      d.progress=Math.max(0,Math.min(1,(y-d.sourcePaneView/2)/length));
    d.reveal=false;
  }
  return v_flex().flex_1().min_h(0)
    .child(pane(d,"sourcePane",Textarea.new(d.code).font_family(settings().font_family).text_size(13).w_full()))
    .child(div().h(2).w_full().flex_none().bg(theme().dim))
    .child(pane(d,"previewPane",TextView.markdown("draft-"+path,text).selectable(true).text_size(15)));
}
