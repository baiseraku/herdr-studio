import { div } from "gpui-kit";
import { TextareaState, Textarea, TextView, v_flex } from "gpui-base";
import { settings, theme } from "herdr";

export function disposeSplit(d) {
  if(!d) return;
  d.disposed=true;
  d.previewToken=(d.previewToken||0)+1;
  d.probeToken=(d.probeToken||0)+1;
  d.previewTimer?.cancel?.();
  d.previewTimer=null;
  d.probeTimer?.cancel?.();
  d.probeTimer=null;
}

function scheduleSplitSync(d,cx) {
  if(d.disposed) return;
  const token=d.previewToken=(d.previewToken||0)+1;
  d.previewTimer?.cancel?.();
  d.previewTimer=null;
  const run=cx=>{
    d.previewTimer=null;
    if(d.disposed || !d.split || d.previewToken!==token || d.code!==d.input) return;
    d.previewText=d.code.value();
    revealCursor(d);
    cx.notify();
  };
  if(cx.timer?.after) d.previewTimer=cx.timer.after(100,run);
  else cx.spawn(async cx=>{await cx.sleep(100);run(cx);});
}

function scheduleCursor(d,cx) {
  if(d.disposed) return;
  const token=d.probeToken=(d.probeToken||0)+1;
  d.probeTimer?.cancel?.();
  d.probeTimer=null;
  const run=cx=>{
    d.probeTimer=null;
    if(d.disposed || !d.split || d.probeToken!==token) return;
    revealCursor(d);
    cx.notify();
  };
  if(cx.timer?.after) d.probeTimer=cx.timer.after(80,run);
  else cx.spawn(async cx=>{await cx.sleep(80);run(cx);});
}

// EditorState does not expose its scroll offset. In split mode the source grows
// with the document and both clipped panes use the same normalized position.
export function toggleSplit(d,cx) {
  if(d.disposed) return;
  const previous=d.code;
  const selection=previous.selected_range();
  if(!d.split) {
    d.source=previous;
    if(!d.input) {
      d.probe=TextareaState.new({value:""});
      d.probe.set_auto_grow(1,400000);
      d.input=TextareaState.new({value:previous.value()});
      d.input.set_auto_grow(1,400000);
      d.input.on("change",(_,cx)=>{
        if(d.disposed || d.code!==d.input || d.syncing) return;
        d.dirty=d.code.value()!==d.baseline;
        d.confirm=null;
        scheduleSplitSync(d,cx);
        cx.notify();
      });
    }
    d.code=d.input;
  } else d.code=d.source;
  d.syncing=true;
  try {
    if(d.code.value()!==previous.value()) d.code.set_value(previous.value());
  } finally {
    d.syncing=false;
  }
  d.code.set_selected_range(selection);
  d.split=!d.split;
  d.compare=false;
  if(d.split) {
    d.previewText=d.code.value();
    revealCursor(d);
  } else {
    d.previewToken=(d.previewToken||0)+1;
    d.probeToken=(d.probeToken||0)+1;
    d.previewTimer?.cancel?.();
    d.previewTimer=null;
    d.probeTimer?.cancel?.();
    d.probeTimer=null;
    d.probe?.set_value("");
    d.previewText=undefined;
  }
  d.progress??=0;
  d.code.focus();
  cx.notify();
}

// Measure the actual wrapped prefix with the same native control and font.
function revealCursor(d) {
  if(d.disposed || !d.code || !d.probe) return;
  const code=d.code, end=code.selected_range().end;
  d.probe.set_value(code.value().slice(0,end)+"\u200b");
  d.measure=(d.measure||0)+1;
}

function extent(d,key) {
  return Math.max(0,(d[key+"Height"]||0)-(d[key+"View"]||0));
}

export function wheel(d,key,dy) {
  const length=extent(d,key)||extent(d,key==="sourcePane"?"previewPane":"sourcePane");
  if(!length) return;
  const cur=Number.isFinite(d.progress)?d.progress:0;
  d.cancelMeasure=d.measure;
  d.progress=Math.max(0,Math.min(1,cur-dy/length));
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
  const cur=Number.isFinite(d.progress)?d.progress:0;
  const offset=Math.round(length*cur);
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
  const text=d.previewText??d.code.value();
  const generation=d.measure;
  const field=state=>Textarea.new(state).font_family(settings().font_family).text_size(13).w_full();
  return v_flex().id("split-markdown").relative().flex_1().min_h(0).overflow_hidden()
    .on_key_up((e,cx)=>{
      if(!d.disposed && ["up","down","left","right","home","end","pageup","pagedown"].includes(e.key)) {
        scheduleCursor(d,cx);
      }
    })
    .child(div().id("split-prefix").absolute().left(12).right(12).bottom_full().opacity(0)
      .on_size_change((size,cx)=>{
        if(d.disposed || !d.split || d.measure!==generation || d.cancelMeasure===generation) return;
        const length=extent(d,"sourcePane");
        if(!d.sourcePaneView || !length) return;
        const y=size.height/(settings().zoom||1);
        const cur=Number.isFinite(d.progress)?d.progress:0;
        const top=length*cur;
        if(y<top+18 || y>top+d.sourcePaneView-16) {
          d.progress=Math.max(0,Math.min(1,(y-d.sourcePaneView/2)/length));
          cx.notify();
        }
      }).child(field(d.probe)))
    .child(pane(d,"sourcePane",field(d.code)))
    .child(div().h(2).w_full().flex_none().bg(theme().dim))
    .child(pane(d,"previewPane",TextView.markdown("draft-"+path,text).selectable(true).text_size(15)));
}
