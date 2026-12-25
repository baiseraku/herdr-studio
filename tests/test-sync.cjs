const assert=require("node:assert/strict"),fs=require("fs");
const source=fs.readFileSync('mods/studio/scroll.js','utf8').replace(/^import .*$/gm,'').replaceAll('export ','');
let sizeHandler,keyHandler,probeId;
const el=new Proxy({},{get:(_,m)=>(...a)=>{
  if(m==='id' && a[0]==='split-prefix') probeId=a[0];
  if(m==='on_size_change' && a[0] && !sizeHandler)sizeHandler=a[0];
  if(m==='on_key_up' && a[0])keyHandler=a[0];
  return el;
}});
const makeArea=(init={})=>({
  v:init.value||"",range:{start:0,end:(init.value||"").length},released:false,
  value(){assert(!this.released,"accessed released value");return this.v;},
  set_value(x){assert(!this.released,"accessed released set_value");this.v=x;this.change?.(null,cxMock);},
  set_auto_grow(){},on(k,f){if(k==='change')this.change=f;},
  selected_range(){assert(!this.released,"accessed released selected_range");return this.range;},
  set_selected_range(r){assert(!this.released,"accessed released set_selected_range");this.range=r;},
  focus(){},release(){this.released=true;}
});
const cxMock={notify(){},spawn(fn){fn({sleep:async()=>{},notify(){}});}};
const {wheel,splitView,toggleSplit,disposeSplit}=new Function('div','v_flex','Textarea','TextareaState','TextView','settings','theme',
  source+';return {wheel,splitView,toggleSplit,disposeSplit}')(()=>el,()=>el,{new:()=>el},{new:makeArea},{markdown:()=>el},()=>({zoom:1}),()=>({}));
for(const [a,b] of [[2000,1000],[0,1000],[1000,0],[0,0]]) {
 const d={sourcePaneHeight:a+300,sourcePaneView:300,previewPaneHeight:b+200,previewPaneView:200,progress:0};
 wheel(d,'sourcePane',-(a||b)/2);
 assert.equal(d.progress,(a||b)?0.5:0);
 wheel(d,'previewPane',-(b||a)/4);
 assert.equal(d.progress,(a||b)?0.75:0);
 wheel(d,'previewPane',-100000);
 assert.equal(d.progress,(a||b)?1:0);
 wheel(d,'sourcePane',100000);
 assert.equal(d.progress,0);
}
const unmeasured={split:true,measure:1,progress:0,sourcePaneHeight:1000,code:{value:()=>'a'},probe:{}};
splitView(unmeasured,'a.md');
assert.equal(probeId,'split-prefix');
sizeHandler({height:10},{notify(){}});
assert.ok(Number.isFinite(unmeasured.progress));
assert.equal(unmeasured.progress,0);
const poisoned={sourcePaneHeight:1000,sourcePaneView:200,progress:NaN};
wheel(poisoned,'sourcePane',-400);
assert.equal(poisoned.progress,0.5);
// toggleSplit preserves d.confirm and clears probe value on exit.
const d={code:makeArea({value:"hello"}),baseline:"hello",split:false,confirm:"discard"};
toggleSplit(d,cxMock);
assert.equal(d.split,true);
assert.equal(d.confirm,"discard");
assert.equal(d.probe.value(),"hello\u200b");
toggleSplit(d,cxMock);
assert.equal(d.split,false);
assert.equal(d.confirm,"discard");
assert.equal(d.probe.value(),"");

// disposeSplit cancels pending timers and prevents debounced callbacks from touching released handles.
(async()=>{
  const deferred=[],timers=[];
  const asyncCx={notify(){},spawn(fn){fn({sleep:()=>new Promise(r=>deferred.push(r)),notify(){}});}};
  const timerCx={notify(){},timer:{after:(ms,fn)=>{
    const item={ms,fn,cancelled:false,cancel(){this.cancelled=true;}};
    timers.push(item);return item;
  }}};
  for(const cx of [asyncCx,timerCx]) {
    const draft={code:makeArea({value:"abc"}),baseline:"abc",split:false};
    toggleSplit(draft,cx);
    splitView(draft,"test.md");
    draft.input.change(null,cx);
    keyHandler({key:"down"},cx);
    disposeSplit(draft);
    draft.source.release();
    draft.input.release();
    draft.probe.release();
    for(const r of deferred.splice(0)) r();
    await Promise.resolve();
    for(const t of timers.splice(0)) {
      assert.equal(t.cancelled,true);
      t.fn(cx);
    }
    draft.input.change(null,cx);
    keyHandler({key:"up"},cx);
  }
  console.log("bidirectional progress, split sync, confirm preservation, dispose guards and clamps passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
