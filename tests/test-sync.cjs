const assert=require("node:assert/strict"),fs=require("fs");
const source=fs.readFileSync('mods/studio/scroll.js','utf8').replace(/^import .*$/gm,'').replaceAll('export ','');
let sizeHandler;
const el=new Proxy({},{get:(_,m)=>(...a)=>{if(m==='on_size_change' && a[0] && !sizeHandler)sizeHandler=a[0];return el;}});
const {wheel,splitView}=new Function('div','v_flex','Textarea','TextView','settings','theme',
  source+';return {wheel,splitView}')(()=>el,()=>el,{new:()=>el},{markdown:()=>el},()=>({zoom:1}),()=>({}));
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
sizeHandler({height:10},{notify(){}});
assert.ok(Number.isFinite(unmeasured.progress));
assert.equal(unmeasured.progress,0);
const poisoned={sourcePaneHeight:1000,sourcePaneView:200,progress:NaN};
wheel(poisoned,'sourcePane',-400);
assert.equal(poisoned.progress,0.5);
console.log("bidirectional progress and clamps passed");
