const assert=require("node:assert/strict"),fs=require("node:fs");
const tree=JSON.parse(fs.readFileSync("layouts/studio.json","utf8"));
const [side,preview,terminal,strip]=tree.children[0].children;
const source=fs.readFileSync("mods/studio/motion.js","utf8")
  .replace(/^import .*$/gm,"").replaceAll("export ","");
let saved=null,width=1300,now=0,zoom=1;
const steps=[],pending=[],cards=[];
const elem=new Proxy({},{get(){return ()=>elem;}});
const handlers={
  div:()=>elem,theme:()=>({}),checking:()=>false,layoutOptions:()=>({}),
  window:{viewport_size:()=>({width})},settings:()=>({zoom}),layout:()=>tree,
  Date:{now:()=>now},shared:()=>saved,setShared:(_,v)=>saved=v,
  selectCard:(_,card)=>cards.push(card),syncTexture:()=>{},
  run:(cmd,{id,...params})=>{
    const n=tree.children[0].children.find(c=>c.id===id);
    if(cmd==="layout.resize") {
      n.size=params;
      if(params.px) steps.push(params.px);
    } else n.hidden=cmd==="layout.hide";
  }
};
const {adapt,transition,moving}=new Function(...Object.keys(handlers),source+";return {adapt,transition,moving:()=>moving}")(...Object.values(handlers));
const cx={spawn:fn=>pending.push(fn(cx)),sleep:async ms=>{now+=ms;},notify(){}};
let view={};
const settle=async toggle=>{
  adapt(view,cx,toggle===true?"toggle":toggle);
  await Promise.all(pending.splice(0));
  assert(!view.move);
  assert.notEqual(!!terminal.hidden,!!strip.hidden);
};
(async()=>{
  preview.size={weight:8.7};
  await settle();assert.equal(saved,null);assert(!preview.hidden);
  width=960;await settle();
  assert.equal(preview.size.px,44);assert.equal(cards.at(-1),"terminal");
  assert(steps.length>5 && steps.every((p,i)=>!i||p<=steps[i-1]));
  steps.length=0;
  await settle(true);assert(terminal.hidden);assert(!strip.hidden);
  assert.equal(cards.at(-1),"preview");
  assert(steps.length>5 && steps.every((p,i)=>!i||p>=steps[i-1]));
  await settle("preview");assert(terminal.hidden);assert.equal(saved.active,"preview");
  width=1270;adapt(view,cx);assert(moving());
  width=960;transition(view,cx);
  while(pending.length) await Promise.all(pending.splice(0));
  assert.equal(saved.active,"preview");assert(terminal.hidden);assert(!moving());
  width=1010;await settle();assert.equal(saved.active,"preview");
  // Original sidebar content (218), left inset (10), two dividers with
  // their gaps (22), a fixed right gutter (12) and the narrow rail (44).
  assert.equal(preview.size.px,1010-218-10-22-12-44);
  // Reload in a narrow window, then reverse a transition before it ends.
  view={};await settle();assert(terminal.hidden);
  adapt(view,cx,"toggle");await settle(true);assert(terminal.hidden);
  await settle(true);assert.equal(preview.size.px,44);assert(!terminal.hidden);
  width=584;await settle();assert(!terminal.hidden);assert(strip.hidden);
  await settle(true);assert(terminal.hidden);assert(!strip.hidden);
  width=1270;await settle();assert.deepEqual(preview.size,{weight:8.7});
  assert.equal(saved,null);
  await settle(true);assert(preview.hidden);
  zoom=1.5;await settle();assert(!preview.hidden);assert.equal(preview.size.px,44);
  await settle(true);assert(terminal.hidden);
  side.hidden=true;await settle();assert(preview.hidden);assert(!terminal.hidden);
  assert.equal(saved,null);await settle(true);assert(!preview.hidden);
  assert.deepEqual(preview.size,{weight:8.7});
  width=810;transition(view,cx);
  while(pending.length) await Promise.all(pending.splice(0));
  assert.equal(saved.active,"terminal");
  // Extreme narrow width (free <= 88) keeps preview collapsed when switching to preview.
  width=120;zoom=1;side.hidden=true;
  await settle("preview");
  assert(terminal.hidden);assert(!strip.hidden);
  // Closing mid-exit clears studio.compact so no stale state lingers.
  width=1300;adapt(view,cx);view.closed=true;
  await Promise.all(pending.splice(0));
  assert(!moving());assert(!view.move);assert.equal(saved,null);
  console.log("Narrow cards, animated reversal, zoom, hidden sidebar and wide layout restoration passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
