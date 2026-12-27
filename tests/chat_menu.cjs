const fs=require("node:fs"),assert=require("node:assert/strict");
const source=["chat_menu","chat_pending"].map(n=>fs.readFileSync("mods/studio/"+n+".js","utf8"))
  .join("\n").replace(/^import .*$/gm,"").replaceAll("export ","");
const sent=[],jobs=[];
const hc=async args=>{sent.push(args);return {code:0};};
const {menuControls,hintKey,stage,reconcile}=new Function("hc",source+
  ";return {menuControls,hintKey,stage,reconcile}")(hc);
const cx={notify(){},sleep:async()=>{},spawn:job=>jobs.push(job)};
const flush=async()=>{while(jobs.length)await jobs.shift()(cx);};

(async()=>{
  const rows=[{key:"first",role:"user",text:"跟进"}];
  const e={files:[],latest:{rows}};
  stage(e,"跟进");
  stage(e,"跟进");
  reconcile(e,rows);
  assert.equal(e.pendingMessages.length,2);
  rows.push({key:"second",role:"user",text:"跟进"});
  reconcile(e,rows);reconcile(e,rows);
  assert.equal(e.pendingMessages.length,1,"one occurrence cannot clear two identical messages");
  rows.push({key:"last",role:"user",text:"跟进"});
  reconcile(e,rows);
  assert.deepEqual(e.pendingMessages,[]);
  let value="请帮我 $git 后续内容",cursor=value.indexOf(" 后续");
  e.input={value:()=>value,set_value:v=>{value=v;cursor=v.length;e.choice=0;e.dismissed=null;},
    selected_range:()=>({start:cursor,end:cursor}),set_selected_range:r=>{cursor=r.end;},focus(){}};
  const a={app:"codex",id:"t1",data:{meta:{},token:"a"},editor:e};
  let status="idle",picker=null;
  const read=async(a,token,key)=>{
    if(key==="skills")return {skills:["agent-handoff","git-commit","git-review"]};
    return {ready:true,state:status,picker};
  };
  const menu=()=>menuControls(a,cx,read,()=>({status}),()=>{},()=>assert.fail("unexpected send"));
  menu();await flush();
  const q=menu().suggestions;
  assert.deepEqual(q.items,["git-commit","git-review"]);
  hintKey(e,q,"down",cx);
  menu().submit(cx);
  assert.equal(value,"请帮我 $git-review 后续内容");
  assert.equal(cursor,value.indexOf(" 后续"));
  e.input.set_value("/mo");menu().submit(cx);
  assert.equal(value,"/model");
  assert.deepEqual(sent,[]);
  menu().submit(cx);await flush();
  assert.deepEqual(sent[0],["keys","t1","/","m","o","d","e","l","enter"]);
  assert.equal(value,"");
  e.input.set_value("保留的草稿");
  status="working";menu().command("effort",cx);await flush();
  assert.equal(sent.length,1);
  assert.deepEqual(e.pendingSwitch,{kind:"effort",from:"当前值",to:null,queued:true});
  status="idle";
  a.data.meta.picker={kind:"model",labels:["A","B"],selected:1};
  picker={...a.data.meta.picker,selected:0};
  menu().press(["enter"],cx);await flush();
  assert.equal(sent.length,1,"a stale picker cannot accept a choice");
  picker=a.data.meta.picker;
  menu().press(["up","enter"],cx);await flush();
  assert.deepEqual(sent.at(-1),["keys","t1","up","enter"]);
  assert.equal(value,"保留的草稿");
  console.log("Model menu preflight, slash commands, skill selection and queue reconciliation passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
