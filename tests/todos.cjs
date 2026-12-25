const fs=require("node:fs"),assert=require("node:assert/strict");
const source=["frame","todo_motion","todo_drop","todos"].map(file=>fs.readFileSync("mods/studio/"+file+".js","utf8"))
  .join("\n").replace(/^import .*$/gm,"").replaceAll("export ","");
const nodes=new Map(),storage=new Map(),shared=new Map(),calls=[],messages=[],timers=[],jobs=[];
let renders=0,reads=0,tab="a",busy=false,split=false,switchAway=false,created=12;
function el() {
  const props={children:[]},w=new Proxy({props},{get:(obj,k)=>k==="props"?props:(...args)=>{
    if(k==="when") return args[0]?args[1](w):w;
    if(k==="id") nodes.set(args[0],w);
    if(k==="on_action") props[args[0]]=args[1];
    if(k==="child") props.children.push(args[0]);
    if(k==="transition") props[args[0]+"Motion"]=args[1];
    else if(k==="spring") props[args[0]+"Spring"]=args[1];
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
  timer:{after:(ms,fn)=>{
    const item={ms,fn,cancelled:false,cancel(){this.cancelled=true;}};
    timers.push(item);
    return item;
  }},
  spawn:fn=>jobs.push(fn(cx))
};
const pane={terminal:"t1",pane:"p1",tab:"a",name:"demo",status:"idle"};
const env={
  div:el,h_flex:el,v_flex:el,icon:el,View:class{},theme:()=>({}),
  Popup:{new:(id,trigger)=>el().id(id).child(trigger)},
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
const api=new Function(...Object.keys(env),source+"\nreturn {initTodos,todoHeader,todoTab,todoBudget,wrapPreviewText};")(...Object.values(env));
let v={};
const render=()=>{nodes.clear();v.todoPanel.render();};
const get=id=>{assert(nodes.has(id),id);return nodes.get(id).props;};
const click=id=>{get(id).on_click({},cx);render();};
const event=(x,y)=>({position:{x,y},pressed_button:"left",bounds:{x:400,y:10,width:300,height:45}});
const down=id=>get(id).on_mouse_down(event(0,0),cx);
const move=(x,y)=>get("todo-panel").on_window_mouse_move(event(x,y),cx);
const flush=async(maxMs=Infinity)=>{
  const pending=timers.splice(0),keep=[];
  for(const item of pending) {
    if(item.cancelled) continue;
    if(item.ms<=maxMs) item.fn(cx);
    else keep.push(item);
  }
  timers.unshift(...keep);
  await Promise.all(jobs.splice(0));
  render();
};
async function up(x,y,row=false) {
  const e=event(x,y);
  get("todo-panel").on_window_mouse_up(e,cx);
  if(row) api.todoTab(v,el(),"a",{}).props.on_mouse_up(e,cx);
  api.todoHeader(v,el(),{}).props.on_window_mouse_up(e,cx);
  await flush(100);
}
async function main() {
  // Dynamic budget adapts when workspace is short, tall or window is compact.
  const bShort=api.todoBudget({sidebarMainHeight:600,workspaceNaturalHeight:72});
  const bTall=api.todoBudget({sidebarMainHeight:600,workspaceNaturalHeight:500});
  const bSmall=api.todoBudget({sidebarMainHeight:260,workspaceNaturalHeight:400});
  assert.equal(bShort.wsFloor,72);
  assert(bShort.maxBody>bTall.maxBody);
  assert.equal(bTall.wsFloor,Math.round(600*0.26));
  assert(bSmall.wsFloor>=116 && bSmall.maxBody>=96);

  api.initTodos(v,cx);render();
  const title=get("todo-title");
  assert.deepEqual([get("todo-panel").px,title.h,title.px,title.gap,title.rounded],[5,35,6,4,7]);
  assert.equal(title.hover(el()).props.bg,"#dce4ef");
  assert.equal(get("todo-add").size,27);

  // Taller editor, cmd-enter save, Enter newline.
  click("todo-add");
  const editor=get("todo-editor");
  assert.equal(editor.track_focus,v.todoFocus);
  assert(editor.h>=158);
  assert(editor.children[0].props.h>=108);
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

  const longUrl="https://example.com/"+"a".repeat(60);
  for(const text of ["two",longUrl]) {
    click("todo-add");v.todoInput.set_value(text);click("todo-save");
  }
  await flush();

  // Default collapsed stack shows 1 front card + 2 depth layers with spring motion.
  v={};api.initTodos(v,cx);render();
  assert.equal(v.todos.length,3);
  const [first,second,third]=v.todos,body="todo-body-"+first.id;
  assert.equal(get("todo-deck").h,63);
  assert(!nodes.has("todo-list"));
  for(const c of [first,second,third]) {
    const stack=get("todo-stack-"+c.id);
    assert(stack.topSpring && stack.leftSpring && stack.widthSpring && stack.opacityMotion);
  }
  assert.equal(get("todo-stack-"+first.id).top,0);
  assert(get("todo-stack-"+second.id).top>0 && get("todo-stack-"+third.id).top>get("todo-stack-"+second.id).top);

  // Flip spawns a top flying layer, animates it away, then cleans up.
  click("todo-page-1");
  assert.equal(v.todoTop,second.id);
  const flipSeq=v.todoFlip.seq;
  assert.equal(get("todo-flip-"+flipSeq).opacity,1);
  assert.equal(get("todo-flip-"+flipSeq).left,0);
  await flush(20);
  assert.equal(get("todo-flip-"+flipSeq).opacity,0);
  assert(get("todo-flip-"+flipSeq).left>0 && get("todo-flip-"+flipSeq).top<0);
  await flush(300);
  assert(!nodes.has("todo-flip-"+flipSeq));
  click("todo-page--1");
  await flush(300);
  assert.equal(v.todoTop,first.id);

  // Wrapped hover preview popup (no native tooltip, breaks long tokens).
  assert.equal(get(body).tooltip,undefined);
  get(body).on_hover(true,cx);
  await flush(350);
  const previewCard=get("todo-preview-card-"+first.id);
  assert(previewCard.max_w<=260 && previewCard.w<=260);
  assert("whitespace_normal" in get("todo-preview-text-"+first.id));
  assert(api.wrapPreviewText(longUrl).includes("\u200b"));
  get(body).on_hover(false,cx);render();
  assert(!nodes.has("todo-preview-card-"+first.id));
  // Starting a drag clears preview immediately.
  get(body).on_hover(true,cx);
  await flush(350);
  assert(nodes.has("todo-preview-card-"+first.id));
  down(body);render();
  assert(!nodes.has("todo-preview-card-"+first.id));
  await up(0,0);

  // Expand all todos, verify dynamic height & in-place taller editing, then collapse.
  v.sidebarMainHeight=600;v.workspaceNaturalHeight=120;render();
  click("todo-title");
  assert.equal(v.todoExpanded,true);
  assert(nodes.has("todo-list"));
  for(const c of [first,second,third]) assert(nodes.has("todo-"+c.id));
  const expandedH=get("todo-body-wrap").h;
  assert(expandedH>140);
  click("todo-body-"+second.id);
  assert(v.todoExpanded);
  assert(get("todo-body-wrap").h>expandedH);
  assert(get("todo-editor").h>=158);
  click("todo-cancel");
  // Vertical drag on expanded card body does not trigger fill.
  down("todo-body-"+first.id);move(0,-40);
  assert(!v.todoDrag?.token);
  await up(480,300);
  assert.equal(calls.length,0);
  // Expanded toss animates sideways then collapses slot height to 0.
  click("todo-delete-"+second.id);click("todo-remove");
  assert.equal(v.todos.length,2);
  const expToss=v.todoToss.seq;
  assert.equal(get("todo-toss-slot-"+expToss).h,47);
  await flush(20);
  assert(get("todo-toss-"+expToss).left>0 && get("todo-toss-"+expToss).top>0);
  assert.equal(get("todo-toss-"+expToss).opacity,0);
  assert.equal(get("todo-toss-"+expToss).leftMotion.easing,"ease-in");
  await flush(200);
  assert.equal(get("todo-toss-slot-"+expToss).h,0);
  await flush(400);
  assert(!nodes.has("todo-toss-slot-"+expToss));
  // Collapse back to stacked deck.
  click("todo-title");
  assert.equal(v.todoExpanded,false);
  assert(nodes.has("todo-deck"));

  // Wheel flip & 1000-move drag throttling.
  get("todo-deck").on_scroll_wheel({delta:{y:-40},touch_phase:"started"},cx);render();
  assert.equal(v.todoTop,third.id);
  await flush(300);
  click("todo-page--1");
  await flush(300);
  const start=renders;
  down(body);
  for(let i=0;i<1000;i++) move(0,-i/10);
  assert(renders-start<=35);
  console.log("1000 moves, "+(renders-start)+" panel invalidations, "+reads+" pane reads");
  assert.equal(reads,0);assert.equal(v.todoTop,first.id);
  move(0,-45);render();assert.equal(v.todoTop,third.id);
  move(0,0);render();assert.equal(v.todoTop,first.id);
  await up(480,350,true);
  await flush(300);
  assert.equal(calls.length,0);

  // Guarded fill failures keep the original pending card intact.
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
  assert.equal(storage.get("studio.todos.v1"),snapshot);

  // Successful drop pastes without submit, restores clipboard, and archives to history.
  switchAway=false;down("todo-grip-"+first.id);move(0,-80);await up(90,150,true);
  assert.deepEqual(operations,[["pane.focus",{pane:"p1"}],["terminal.paste",undefined]]);
  assert.equal(draft,"existing "+longUrl);assert.equal(clip,"previous");
  assert.equal(v.todos.filter(c=>!c.sent).length,1);
  const archived=v.todos.find(c=>c.id===first.id);
  assert(archived && typeof archived.sent==="number" && archived.to==="demo");
  assert(v.todoToss && v.todoToss.id===first.id);
  await flush(400);

  // Clipboard race preserved while still archiving the filled card.
  copyDuringPaste=true;
  down("todo-body-"+third.id);move(60,0);await up(480,300);
  assert.equal(clip,"new copy");assert.equal(operations.length,3);
  assert.equal(v.todos.filter(c=>!c.sent).length,0);
  assert.equal(v.todos.filter(c=>c.sent).length,2);
  assert.deepEqual(calls,Array(3).fill(["--json","get","t1"]));
  assert(!/["'](?:send|keys|terminal[.]send_key)["']/.test(source.split("function fillTodo")[1].split("function routeTodo")[0]));
  await flush(400);

  // 7-day auto expiry on load and runtime; restore from history.
  const now=Date.now(),day=24*60*60*1000;
  storage.set("studio.todos.v1",JSON.stringify([
    {id:"old",text:"expired",sent:now-8*day,to:"demo"},
    {id:"recent",text:"keep me",sent:now-6*day,to:"demo"},
  ]));
  v={};api.initTodos(v,cx);render();
  assert.deepEqual(v.todos.map(c=>c.id),["recent"]);
  assert.deepEqual(JSON.parse(storage.get("studio.todos.v1")).map(c=>c.id),["recent"]);
  click("todo-history");
  assert(nodes.has("todo-recent"));
  // Runtime expiration prunes without needing restart.
  v.todos=[{id:"recent",text:"keep me",sent:Date.now()-8*day,to:"demo"}];
  v.todoPruneAt=0;
  render();
  assert.equal(v.todos.length,0);
  assert.deepEqual(JSON.parse(storage.get("studio.todos.v1")),[]);

  // Restore + delete confirmation alignment + last-card toss stage.
  storage.set("studio.todos.v1",JSON.stringify([
    {id:"r1",text:"back again",sent:now-day,to:"demo"},
  ]));
  v={};api.initTodos(v,cx);render();
  click("todo-history");
  click("todo-back-r1");
  assert.equal(v.todoHistory,false);
  assert(!v.todos[0].sent && !v.todos[0].to);
  click("todo-delete-r1");
  assert.equal(get("todo-r1").pl,14);assert.equal(get("todo-r1").pr,9);
  click("todo-keep");
  const card=get("todo-r1");
  assert.deepEqual([card.pl,card.gap,card.pr],[10,8,8]);
  assert.equal(card.pl+get("todo-grip-r1").w/2,card.pr+get("todo-delete-r1").size/2);
  click("todo-delete-r1");click("todo-remove");
  assert.equal(v.todos.length,0);
  assert(nodes.has("todo-deck") && v.todoToss);
  await flush(400);
  assert(!nodes.has("todo-deck") && !v.todoToss);
  console.log("Todo stack spring, expand budget, tall editor, wrapped preview, toss delete, auto-archive and 7-day expiry passed");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
