const assert=require("node:assert/strict"),fs=require("node:fs");
const src=name=>fs.readFileSync("mods/studio/"+name+".js","utf8")
  .replace(/^import .*$/gm,"").replaceAll("export default ","").replaceAll("export ","");
const api=(file,names,bindings={})=>new Function(...Object.keys(bindings),src(file)+";return {"+names+"}")(...Object.values(bindings));
const {live,syncWeb}=api("web","live,syncWeb");
const {editable}=api("edit","editable");
const html={path:"x.html",interactive:true,data:{text:"old"}};
assert(live(html));assert(!editable(html));assert(!live({...html,draft:{}}));
syncWeb({s:html,width:180,webSize:{}},{spawn(){assert.fail("narrow preview spawned WebKit")}});
const {validCards,summary,detail}=api("status","validCards,summary,detail");
const cards=validCards([null,{}, {id:"codex",windows:[null]},{id:"deepseek",balances:"bad"},
  {id:"codex",windows:[{kind:"weekly",remainingPercent:42}]}]);
assert.equal(cards.length,1);assert.match(summary(cards[0]),/42%/);detail(cards[0]);
let released=0;
const {prune}=api("sessions","prune");
const draft={mine:{draft:{}}};
const pending={mine:{serial:5,listId:4,editor:{release(){released++}}}};
const sessions=new Map([[1,draft],[2,pending]]);
for(let n=3;n<=25;n++)sessions.set(n,{mine:{}});
prune({sessions,pair:sessions.get(25)});
assert(sessions.has(1));assert.equal(released,1);assert.equal(pending.mine.serial,6);
assert.equal(pending.mine.listId,5);assert(pending.retired);
let cwd="/a";
const {Studio}=api("main","Studio",{
  View:class {},focused:()=>({terminal:"t1",tab:"tab"}),spaces:()=>[{id:"s",active:true}],
  panes:()=>[{cwd}],createPair:api("follow","createPair").createPair,discover(){},follow(){},
  prune,trackWork(){},shared(){},recenter(){},ScrollHandle:{new(){return {}}}
});
const v=new Studio();
v.filter={value:()=>""};v.watch=v.list=()=>{};
v.select({});const original=v.s;
original.draft={};cwd="/b";v.select({});assert.equal(v.s,original);
original.draft=null;v.select({});assert.equal(v.s.root,"/b");
console.log("HTML, quota isolation, retirement and draft retention passed");
