const assert=require("node:assert/strict"), fs=require("node:fs");
const src=fs.readFileSync("mods/studio/transfer.js","utf8")
  .replace(/^import .*$/gm,"").replaceAll("export ","");
const actions=new Map(),tasks=[],calls=[],notices=[],opened=[];
let picker="",files=[],conflict=false,refresh=0;
function element(){
  const el=new Proxy({}, {get:(_,k)=>(...args)=>{
    if(k==="when" && args[0]) args[1](el);
    return el;
  }});
  return el;
}
const mock={
  notify:n=>notices.push(n),theme:()=>({}),appHome:()=>"/app",pickFiles:async()=>files,
  localFile:(_,path)=>opened.push(path),div:element,h_flex:element,v_flex:element,
  action:(id,glyph,label,tip,cb)=>actions.set(id,cb),
  exec:async(program,args)=>{
    if(program.endsWith("save-as")) return {code:0,stdout:picker};
    calls.push(args.slice(3));
    return {code:0,stdout:JSON.stringify(conflict?{error:"同名"}:{saved:true})};
  }
};
const {stageDrop,transferBar,saveAs,pickImports}=new Function(...Object.keys(mock),
  src+";return {stageDrop,transferBar,saveAs,pickImports}")(...Object.values(mock));
const cx={notify(){},spawn:fn=>tasks.push(fn(cx))};
const view={s:{dir:"/one",browse:true},pair:{auto:true},list(){refresh++}};
const a="/some/测试 x.pdf",b="/other/b.txt",paths=[a,b];
async function flush(){while(tasks.length) await Promise.all(tasks.splice(0));}
function stage(files=paths){
  actions.clear();
  stageDrop(view,files,cx);
  transferBar(view);
}
(async()=>{
  stage([a]);
  actions.get("open-drop")(cx);
  assert.deepEqual(opened,[a]);
  stage();actions.get("cancel-drop")(cx);
  actions.get("send-drop")(cx);
  assert.equal(calls.length,0);
  stage();view.s.dir="/two";actions.get("send-drop")(cx);
  assert.equal(calls.length,0);
  stage();const send=actions.get("send-drop");
  send(cx);send(cx);await flush();
  assert.deepEqual(calls.splice(0),[
    ["copy",a,"/two/测试 x.pdf","{}"],["copy",b,"/two/b.txt","{}"]]);
  assert.equal(refresh,1);
  const remote=view.s={remote:true,dir:"/r",localRoot:"/mine",browse:true,
    mirror:{writable:false,id:"test",binding:"v"}};
  stage();assert(!actions.has("send-drop"));
  assert.match(notices.at(-1).title,/只读/);
  saveAs(view,"/r/item.dat",cx);await flush();
  assert.equal(calls.length,0);
  picker=JSON.stringify("/downloads/item 1.dat");
  saveAs(view,"/r/item.dat",cx);
  view.s={dir:"/changed"};
  await flush();
  const endpoint=JSON.stringify({id:"test",binding:"v",localRoot:"/mine"});
  assert.deepEqual(calls.pop(),["download","/r/item.dat","/downloads/item 1.dat",endpoint]);
  view.s=remote;remote.mirror.writable=true;
  stage();const stale=actions.get("send-drop");
  view.s={dir:"/changed"};stale(cx);assert.equal(calls.length,0);
  view.s=remote;remote.browse=false;remote.path="/r/sub/file";
  stage([a]);actions.get("send-drop")(cx);await flush();
  assert.deepEqual(calls.pop(),["upload",a,"/r/sub/测试 x.pdf",endpoint]);
  view.s={dir:"/other",browse:true,on:"lab"};files=[b];
  pickImports(view,cx);await flush();
  transferBar(view);conflict=true;
  actions.get("send-drop")(cx);await flush();
  assert.deepEqual(calls.pop(),["upload",b,"/other/b.txt",JSON.stringify({on:"lab"})]);
  assert.match(notices.at(-1).body,/同名/);
  assert.equal(view.s.transfer,null);
  console.log("Transfer UI, multi-file drop, save as, cancellation, stale target and read-only checks passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
