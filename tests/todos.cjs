const fs=require("node:fs"),assert=require("node:assert/strict");
const source=["frame","todo_drop","todos"].map(file=>fs.readFileSync("mods/studio/"+file+".js","utf8"))
  .join("\n").replace(/^import .*$/gm,"").replaceAll("export ","");
const nodes=new Map(),storage=new Map(),shared=new Map(),calls=[],messages=[],timers=[],jobs=[];
let renders=0,reads=0,tab="a",busy=false,split=false,switchAway=false,created=12;
function el() {
  const props={},w=new Proxy({props},{get:(obj,k)=>k==="props"?props:(...args)=>{
    if(k==="when") return args[0]?args[1](w):w;
    if(k==="id") nodes.set(args[0],w);
    if(k==="on_action") props[args[0]]=args[1];
    if(k==="transition") props[args[0]+"Motion"]=args[1];
    else props[k]=args.at(-1);
    return w;
  }});
  return w;
}
let clip="previous",draft="existing ",focus={pane:"p1",terminal:"t1",tab:"a"},copyDuringPaste=false;
const operations=[],bindings=[];
const cx={
  focus_handle:()=>({}),bind_keys:list=>bindings.push(...list),
  read_from_clipboard:()=>clip,write_to_clipboard:v=>clip=v,
  sleep:async ms=>{if(ms===100 && copyDuringPaste) clip="new copy";},
  new:Panel=>new Panel(),notify:()=>renders++,stop_propagation(){},
  timer:{after:(_,fn)=>timers.push(fn)},spawn:fn=>jobs.push(fn(cx))
};
const pane={terminal:"t1",pane:"p1",tab:"a",name:"demo",status:"idle"};
const env={
  div:el,h_flex:el,v_flex:el,icon:el,View:class{},theme:()=>({}),
  action:(id,g,l,t,fn)=>el().id(id).on_click(()=>fn(cx)),
  settings:()=>({zoom:1}),checking:()=>false,host:()=>({active:true}),focused:()=>focus,
  run:(name,args)=>{
    operations.push([name,args]);
    if(name==="pane.focus") focus={...pane};
    if(name==="terminal.paste") draft+=clip;
  },
  Textarea:{new:el},TextareaState:{new:()=>({set_value(s){this.s=s;},value(){return this.s;},focus(){},blur(){}})},
  localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
  notify:m=>messages.push(m.title),shared:k=>shared.get(k),setShared:(k,v)=>shared.set(k,v),
  spaces:()=>[{active:true,tabs:[{active:true,id:tab}]}],
  panes:()=>{reads++;return [pane,...(split?[{...pane,terminal:"t2",pane:"p2"}]:[]),
    ...Array.from({length:100},(_,i)=>({terminal:"q"+i,tab:"b"+i}))];},
  terminals:()=>[{address:"t1",created_ms:created,state:"live",reported:true,status:busy?"working":"idle"}],
  agents:()=>[{address:"t1",app:"codex",status:"idle"}],
  layout:()=>({children:[{id:"workspace",padding:[8],children:[{id:"main",padding:4}]},{id:"status",size:{px:30}}]}),
  window:{viewport_size:()=>({height:800})},
  hc:async args=>{
    calls.push(args);
    if(switchAway) focus={pane:"p2",terminal:"t2",tab:"a"};
    return {code:0,stdout:JSON.stringify({address:"t1",created_ms:created,reported:true,state:"live",
      foreground:{pid:1,name:"codex"},status:{app:"codex",state:"idle"}})};
  }
};
const api=new Function(...Object.keys(env),source+"\nreturn {initTodos,todoHeader,todoTab};")(...Object.values(env));
let v={};
const render=()=>{nodes.clear();v.todoPanel.render();};
const get=id=>{assert(nodes.has(id),id);return nodes.get(id).props;};
const click=id=>{get(id).on_click({},cx);render();};
const event=(x,y)=>({position:{x,y},pressed_button:"left",bounds:{x:400,y:10,width:300,height:45}});
const down=id=>get(id).on_mouse_down(event(0,0),cx);
const move=(x,y)=>get("todo-panel").on_window_mouse_move(event(x,y),cx);
const flush=async()=>{while(timers.length) timers.shift()(cx);await Promise.all(jobs.splice(0));render();};
async function up(x,y,row=false) {
  const e=event(x,y);
  get("todo-panel").on_window_mouse_up(e,cx);
  if(row) api.todoTab(v,el(),"a",{}).props.on_mouse_up(e,cx);
  api.todoHeader(v,el(),{}).props.on_window_mouse_up(e,cx);
  await flush();
}
async function main() {
  api.initTodos(v,cx);render();
  const title=get("todo-title");
  assert.deepEqual([get("todo-panel").px,title.h,title.px,title.gap,title.rounded],[5,35,6,4,7]);
  assert.equal(title.hover(el()).props.bg,"#dce4ef");
  assert.equal(get("todo-add").size,27);
  click("todo-add");
  const editor=get("todo-editor");
  assert.equal(editor.track_focus,v.todoFocus);
  assert(editor.key_context);
  assert(bindings.every(b=>b.context.startsWith(editor.key_context) && b.keystroke==="cmd-enter"));
  const binding=bindings.find(b=>b.context===editor.key_context+" > Input");
  const save=()=>{get("todo-editor")[binding.action]({},cx);render();};
  v.todoInput.set_value("   ");save();assert(v.todoEdit);
  v.todoInput.set_value("line 1");
  editor.on_key_down({key:"enter",keystroke:"enter"},cx);
  assert(v.todoEdit);assert.equal(v.todos.length,0);
  v.todoInput.set_value("line 1\nline 2");save();
  assert.equal(v.todos[0].text,"line 1\nline 2");assert(!v.todoEdit);
  click("todo-body-"+v.todos[0].id);
  v.todoInput.set_value("one");save();
  assert.equal(v.todos.length,1);assert.equal(v.todos[0].text,"one");
  assert.equal(operations.length,0);
  for(const text of ["two","--test\n$HOME"]) {
    click("todo-add");v.todoInput.set_value(text);click("todo-save");
  }
  v={};api.initTodos(v,cx);render();
  assert.equal(v.todos.length,3);
  const [first,second]=v.todos,body="todo-body-"+first.id;
  assert.equal(get("todo-deck").h,59);
  click("todo-page-1");
  assert.equal(v.todoTop,second.id);
  assert.equal(get("todo-layer-0").top,-48);
  assert.equal(get("todo-layer-1").opacity,1);
  for(const key of ["topMotion","opacityMotion"]) assert(get("todo-layer-1")[key].duration>0);
  click("todo-page--1");
  assert.equal(get("todo-layer-0").top,0);
  get("todo-deck").on_scroll_wheel({delta:{y:-40},touch_phase:"started"},cx);render();
  assert.equal(v.todoTop,second.id);click("todo-page--1");
  const start=renders;
  down(body);
  for(let i=0;i<1000;i++) move(0,-i/10);
  assert(renders-start<=35);
  console.log("1000 moves, "+(renders-start)+" panel invalidations, "+reads+" pane reads");
  assert.equal(reads,0);assert.equal(v.todoTop,v.todos[2].id);
  move(0,-45);render();assert.equal(v.todoTop,second.id);
  move(0,0);render();assert.equal(v.todoTop,first.id);
  await up(480,350,true);
  assert.equal(calls.length,0);
  down(body);for(let i=1;i<=500;i++) move(i,0);
  assert.equal(reads,1);
  await up(450,780);
  assert.equal(calls.length,0);
  down(body);move(50,0);tab="b";await up(480,300);tab="a";
  down(body);move(50,0);created++;await up(480,300);
  down(body);move(50,0);busy=true;await up(480,300);busy=false;
  shared.set("studio.agentSleep",{t1:{sleeping:true,created}});
  down(body);move(50,0);await up(480,300);
  shared.clear();
  assert.equal(calls.length,0);
  split=true;down(body);move(50,0);await up(480,300);
  assert.equal(v.todoChoice.list.length,2);click("todo-dismiss");split=false;
  assert.equal(calls.length,0);
  const snapshot=storage.get("studio.todos.v1");
  switchAway=true;down(body);move(50,0);await up(480,300);
  assert.equal(draft,"existing ");assert.equal(clip,"previous");assert.equal(operations.length,0);
  switchAway=false;down("todo-grip-"+first.id);move(0,-80);await up(90,150,true);
  assert.deepEqual(operations,[["pane.focus",{pane:"p1"}],["terminal.paste",undefined]]);
  assert.equal(draft,"existing --test $HOME");assert.equal(clip,"previous");
  assert.equal(v.todos[0],first);assert.equal(storage.get("studio.todos.v1"),snapshot);
  copyDuringPaste=true;
  down(body);move(60,0);await up(480,300);
  assert.equal(clip,"new copy");assert.equal(operations.length,3);
  assert.equal(draft,"existing --test $HOME--test $HOME");
  assert.equal(storage.get("studio.todos.v1"),snapshot);
  assert.deepEqual(calls,Array(3).fill(["--json","get","t1"]));
  assert(!/["'](?:send|keys|terminal[.]send_key)["']/.test(source.split("function fillTodo")[1].split("function routeTodo")[0]));
  // Historical receipts from the previous version remain recoverable.
  storage.set("studio.todos.v1",JSON.stringify([{...first,sent:1,to:"demo"},...v.todos.slice(1)]));
  v={};api.initTodos(v,cx);render();
  click("todo-history");down(body);move(0,-10);render();
  assert(Number.isFinite(get("todo-layer-0").top));await up(500,300);
  click("todo-back-"+first.id);click("todo-delete-"+first.id);
  assert.equal(get("todo-"+first.id).pl,14);assert.equal(get("todo-"+first.id).pr,9);
  click("todo-keep");
  const card=get("todo-"+first.id);
  assert.deepEqual([card.pl,card.gap,card.pr],[10,8,8]);
  assert.equal(card.pl+get("todo-grip-"+first.id).w/2,card.pr+get("todo-delete-"+first.id).size/2);
  click("todo-delete-"+first.id);click("todo-remove");assert.equal(v.todos.length,2);
  assert.equal(v.todos[0].id,second.id);assert(!v.todos[0].sent);
  console.log("Todo storage, animation, paste without submit, focus guards, history and deletion passed");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
