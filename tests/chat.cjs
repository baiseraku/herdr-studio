const fs=require("node:fs"),assert=require("node:assert/strict");
const source=["ui","chat_mode","chat_activity","chat_menu","chat_pending","chat_view","chat"].map(n=>fs.readFileSync("mods/studio/"+n+".js","utf8"))
  .join("\n").replace(/^import .*$/gm,"").replaceAll("export ","");
const stack=JSON.parse(fs.readFileSync("layouts/studio.json")).children[0].children
  .find(n=>n.id==="main").children.find(n=>n.id==="session-body");
assert(stack.children.some(c=>c.id==="chat-page" && c.content.props.part==="chat-page"));
const state=new Map(),jobs=[],events=new Map(),sent=[],warnings=[];
let current="t1",status="idle",created=123,token="first",refuse=false;
const bindings=[],scrolls=[];
let rows=[{key:"one",role:"user",text:"user text"},{key:"two",role:"assistant",text:"answer"}];
const cx={timer:{every:()=>({cancel(){}})},spawn:fn=>jobs.push(fn),notify(){},stop_propagation(){},
  bind_keys:keys=>bindings.push(...keys),focus_handle:()=>({release(){}})};
function element(){
  let id;
  const node=new Proxy({}, {get:(_,name)=>(...args)=>{
    if(name==="id") id=args[0];
    if(name==="when" && args[0])args[1](node);
    if(name.startsWith("on_"))events.set(id+"-"+name,args.at(-1));
    if(name==="on_action")events.set(args[0],args[1]);
    return node;
  }});
  return node;
}
const term=()=>({address:current,reported:true,created_ms:created,state:"live"});
const api={div:element,h_flex:element,v_flex:element,svg:element,theme:()=>({}),checking:()=>false,
  image:element,readStoredTodos:()=>({items:[{id:"todo",text:"task\nline"}]}),
  TextareaState:{new(){let value="",change,submit,paste;
    return {on:(key,fn)=>{if(key==="change")change=fn;if(key==="submit")submit=fn;if(key==="paste_other")paste=fn;},submit:e=>submit(e,cx),paste:()=>paste({},cx),focus(){},release(){},set_auto_grow(){},value:()=>value,
      set_value:x=>{value=x;change({},cx);}};}},
  Textarea:{new:element},TextView:{markdown:element},host:()=>({active:true}),appHome:()=>"/app",
  ScrollHandle:{new:()=>{
    const h={calls:[],y:0,release(){},scroll_to_item(i){this.calls.push(i);},offset:()=>({y:h.y}),
      content_size:()=>({height:800}),viewport_size:()=>({height:200})};scrolls.push(h);return h;
  }},
  shared:key=>state.get(key),setShared:(key,v)=>state.set(key,v),terminals:()=>["t1","t2"].map(address=>({...term(),address})),
  agents:()=>[{address:current,app:"codex",pane:"pane",status}],
  focused:()=>({terminal:current,pane:"pane"}),
  layout:()=>({children:[{id:"workspace",children:[{id:"main",children:[stack]}]}]}),
  notify:n=>warnings.push(n),exec:async(bin,args)=>bin.endsWith("chat-paste")?{code:0,stdout:"/cache/herdr-studio-paste/sample.png"}:({code:0,stdout:JSON.stringify(args[6]?
    {ready:args[6]===token,state:status}:{token,draft:current+"-draft",rows})}),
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
  assert(bindings.some(b=>b.keystroke==="enter" && b.context.endsWith("> Input")));
  assert(!bindings.some(b=>b.keystroke==="shift-enter"));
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
  assert.deepEqual(a.editor.pendingMessages,[]);
  refuse=false;
  mod.sendChat(view,a,cx);mod.sendChat(view,a,cx);await flush();
  assert.equal(sent.length,2);
  assert.deepEqual(sent.at(-1),["send","--json","--if","idle","t1","--","--sample\nmessage"]);
  assert.equal(input.value(),"");
  assert(!JSON.stringify([...state]).includes("sample"));
  assert.equal(a.editor.pendingMessages[0].value,"--sample\nmessage");
  assert(a.editor.pendingMessages[0].delivered);
  rows=[{key:"one",role:"user",text:"--sample\nmessage"},rows[1]];
  a.at=0;render();await flush();render();
  assert.deepEqual(a.editor.pendingMessages,[]);
  assert.deepEqual(state.get("studio.chatDrafts"),{});
  status="working";render();await flush();render();
  a.editor.scroll.calls.length=0;
  a.editor.scroll.y=150;
  input.set_value("please steer");
  render();
  events.get("studio_chat_send")({},cx);
  assert.equal(a.editor.pendingMessages[0].value,"please steer");
  events.get("studio_chat_send")({},cx);
  await flush();
  assert.equal(a.editor.scroll.calls.at(-1),3,"steering jumps to latest immediately");
  assert.equal(sent.length,3);
  assert.deepEqual(sent.at(-1),["send","--json","--if","working","t1","--","please steer"]);
  input.set_value("new\n");input.submit({shift:true});await flush();
  assert.equal(input.value(),"new\n");
  assert.equal(sent.length,3);
  input.set_value("new\nline\n");input.submit({shift:false});await flush();
  assert.equal(sent.at(-1).at(-1),"new\nline");
  status="done";render();await flush();render();
  events.get("studio-chat-on_drop")({paths:["/tmp/a b.md","/tmp/a b.md"]},cx);
  input.set_value("read");
  events.get("studio_chat_send")({},cx);await flush();
  assert.deepEqual(sent.at(-1),["send","--json","t1","--",'read\n"/tmp/a b.md"']);
  status="idle";
  const scroll=a.editor.scroll;
  render();await flush();render();
  events.get("chat-list-t1-draft-on_scroll_wheel")({},cx);scroll.y=310;
  scroll.calls.length=0;
  input.set_value("draft");
  mod.chooseChat(mod.chatTarget(),false);
  mod.chooseChat(mod.chatTarget(),true);
  render();
  assert(!view.chat.active.data,"a rapid TUI/GUI switch must revalidate");
  await flush();
  assert.equal(view.chat.active.editor.input.value(),"draft");
  assert.equal(view.chat.active.editor.scroll,scroll);
  assert.deepEqual(scroll.calls,[],"preserve reading position on return");
  rows=[rows[1],{key:"three",role:"assistant",text:"new reply"}];
  view.chat.active.at=0;render();await flush();render();
  assert.equal(view.chat.active.data.rows[0].key,"one","do not scroll away while reading");
  events.get("chat-latest-on_click")({},cx);
  assert.equal(view.chat.active.data.rows[0].key,"two");
  scroll.calls.length=0;
  current="t2";mod.chooseChat(mod.chatTarget(),true);render();await flush();render();
  assert.notEqual(view.chat.active.editor.scroll,scroll);
  assert.equal(view.chat.active.editor.input.value(),"");
  current="t1";scroll.y=600;render();await flush();render();
  assert.equal(view.chat.active.editor.scroll,scroll);
  assert.equal(scroll.calls.at(-1),3,"follow bottom on return");
  const e=view.chat.active.editor;
  status="working";render();await flush();render();
  const hit=events.get("studio-chat-on_window_mouse_up");
  const drop={bounds:{x:10,y:20,width:320,height:450},position:{x:50,y:410}};
  const gesture={card:"todo",until:Date.now()+60000,gui:{id:"t1",created,pane:"pane",revision:mod.chatTarget().revision}};
  state.set("studio.todoGesture",gesture);
  hit({...drop,position:{x:1,y:2}},cx);
  assert.equal(e.input.value(),"draft");
  hit(drop,cx);hit(drop,cx);
  assert.equal(e.input.value(),"draft\ntask\nline");
  assert(state.get("studio.todoGesture").filled);
  assert(!JSON.stringify([...state]).includes("task"));
  const count=sent.length;
  e.input.paste();mod.sendChat(view,view.chat.active,cx);await flush();render();
  assert.equal(sent.length,count);
  assert.deepEqual(e.files,["/cache/herdr-studio-paste/sample.png"]);
  events.get("remove-0-on_click")({},cx);
  assert.equal(e.files.length,0);
  const work={key:"work",role:"tools",items:[{text:"执行命令",detail:"git status",state:"ok"}],count:1};
  rows=[...rows,work];view.chat.active.at=0;render();await flush();render();
  events.get("group-chat-t1-draft-work-on_click")({},cx);
  assert(e.open.has("chat-t1-draft-work"));
  rows=[...rows.slice(0,-1),{...work,items:[...work.items,{text:"read"}],count:2}];
  view.chat.active.at=0;render();await flush();render();
  assert(e.open.has("chat-t1-draft-work"));
  rows=[{role:"process",key:"folded",count:1,items:[work]},{role:"assistant",key:"final",text:"result"}];
  view.chat.active.at=0;render();await flush();render();
  assert(!e.open.has("chat-t1-draft-folded"));
  events.get("group-chat-t1-draft-folded-on_click")({},cx);render();
  assert(e.open.has("chat-t1-draft-folded"));
  stack.active="terminal";render();assert(!jobs.length);
  mod.closeChat(view);
  console.log("Chat mode, stale focus, blocked, session change, retries and duplicate sends passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
