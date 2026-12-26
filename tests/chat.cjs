const fs=require("node:fs"),assert=require("node:assert/strict");
const source=["ui","chat_mode","chat"].map(n=>fs.readFileSync("mods/studio/"+n+".js","utf8"))
  .join("\n").replace(/^import .*$/gm,"").replaceAll("export ","");
const stack=JSON.parse(fs.readFileSync("layouts/studio.json")).children[0].children
  .find(n=>n.id==="main").children.find(n=>n.id==="session-body");
assert(stack.children.some(c=>c.id==="chat-page" && c.content.props.part==="chat-page"));
const state=new Map(),jobs=[],events=new Map(),sent=[],warnings=[];
let current="t1",status="idle",created=123,token="first",refuse=false;
const cx={timer:{every:()=>({cancel(){}})},spawn:fn=>jobs.push(fn),notify(){},stop_propagation(){},
  bind_keys(){},focus_handle:()=>({release(){}})};
function element(){
  let id;
  const node=new Proxy({}, {get:(_,name)=>(...args)=>{
    if(name==="id") id=args[0];
    if(name==="when" && args[0])args[1](node);
    if(name.startsWith("on_"))events.set(id+"-"+name,args.at(-1));
    return node;
  }});
  return node;
}
const term=()=>({address:current,reported:true,created_ms:created,state:"live"});
const api={div:element,h_flex:element,v_flex:element,svg:element,theme:()=>({}),checking:()=>false,
  TextareaState:{new(){let value="",change;
    return {on:(_,fn)=>change=fn,release(){},set_auto_grow(){},value:()=>value,
      set_value:x=>{value=x;change({},cx);}};}},
  Textarea:{new:element},TextView:{markdown:element},host:()=>({active:true}),appHome:()=>"/app",
  ScrollHandle:{new:()=>({release(){},scroll_to_item(){},offset:()=>({y:0}),content_size:()=>({height:1}),viewport_size:()=>({height:1})})},
  shared:key=>state.get(key),setShared:(key,v)=>state.set(key,v),terminals:()=>[term()],
  agents:()=>[{address:current,app:"codex",pane:"pane",status}],
  focused:()=>({terminal:current,pane:"pane"}),
  layout:()=>({children:[{id:"workspace",children:[{id:"main",children:[stack]}]}]}),
  notify:n=>warnings.push(n),exec:async(bin,args)=>({code:0,stdout:JSON.stringify(args.at(-1)?
    {ready:args.at(-1)===token}:{token,draft:"draft",rows:[{role:"user",text:"user text"},{role:"assistant",text:"answer"}]})}),
  hc:async args=>{sent.push(args);return {code:refuse?1:0,stdout:'{"turn":1}'};}};
const mod=new Function(...Object.keys(api),source+";return {chatSwitch,chatTarget,chooseChat,initChat,chatPage,sendChat,closeChat}")(...Object.values(api));
const flush=async()=>{while(jobs.length)await jobs.shift()(cx);};
(async()=>{
  const view={};
  mod.chatSwitch(view,{});
  const pointer=x=>({local_position:{x},bounds:{width:106},pressed_button:"left"});
  events.get("chat-switch-on_mouse_down")(pointer(85),cx);
  events.get("chat-switch-on_window_mouse_move")(pointer(20),cx);
  events.get("chat-switch-on_window_mouse_up")({},cx);
  assert(mod.chatTarget().gui);
  created++;
  assert(!mod.chatTarget().gui);
  created--;
  stack.active="chat-page";
  mod.initChat(view,cx);
  const render=()=>mod.chatPage(view,cx);
  render();
  current="t2";
  await flush();
  assert(!view.chat.active?.data,"a stale response should never be applied");
  current="t1";
  render();await flush();render();
  const a=view.chat.active,input=a.editor.input;
  input.set_value("--sample\nmessage");
  assert.deepEqual(Object.values(state.get("studio.chatDrafts"))[0].keys,["t1@123"]);
  mod.sendChat(view,a,cx);
  current="t2";
  await flush();
  assert.equal(sent.length,0);
  current="t1";
  status="blocked";render();
  mod.sendChat(view,a,cx);await flush();
  assert.equal(sent.length,0);
  status="idle";render();await flush();
  token="changed";
  mod.sendChat(view,a,cx);await flush();
  assert.equal(sent.length,0);
  token="first";refuse=true;
  mod.sendChat(view,a,cx);await flush();
  assert(input.value());
  refuse=false;
  mod.sendChat(view,a,cx);mod.sendChat(view,a,cx);await flush();
  assert.equal(sent.length,2);
  assert.deepEqual(sent.at(-1),["send","--json","--if","idle","t1","--","--sample\nmessage"]);
  assert.equal(input.value(),"");
  assert(!JSON.stringify([...state]).includes("sample"));
  assert.deepEqual(state.get("studio.chatDrafts"),{});
  input.set_value("draft");
  mod.chooseChat(mod.chatTarget(),false);
  mod.chooseChat(mod.chatTarget(),true);
  render();
  assert(!view.chat.active.data,"a rapid TUI/GUI switch must revalidate");
  await flush();
  assert.equal(view.chat.active.editor.input.value(),"draft");
  stack.active="terminal";render();assert(!jobs.length);
  mod.closeChat(view);
  console.log("Chat mode, stale focus, blocked, session change, retries and duplicate sends passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
