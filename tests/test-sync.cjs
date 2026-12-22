const assert=require("node:assert/strict"),fs=require("fs");
const source=fs.readFileSync('mods/studio/scroll.js','utf8').replace(/^import .*$/gm,'').replaceAll('export ','');
const wheel=new Function(source+';return wheel')();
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
console.log("bidirectional progress and clamps passed");
