const fs=require("node:fs"),assert=require("node:assert/strict");
const source=["frame","todo_store","todo_motion","todo_drop","todos"].map(f=>fs.readFileSync(`mods/studio/${f}.js`,"utf8"))
  .join("\n").replace(/^import .*$/gm,"").replaceAll("export ","");
const nodes=new Map(),storage=new Map(),shared=new Map(),calls=[],messages=[],timers=[],jobs=[];
let renders=0,reads=0,tab="a",busy=false,split=false,switchAway=false,created=12,failRead=false;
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
  localStorage:{getItem:k=>{if(failRead) throw Error("io");return storage.get(k);},setItem:(k,v)=>storage.set(k,v)},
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
const KEY="studio.todos.v1";
let v={};
const render=()=>{nodes.clear();v.todoPanel.render();};
const reload=()=>{v={};api.initTodos(v,cx);render();};
const putStore=val=>storage.set(KEY,typeof val==="string"?val:JSON.stringify(val));
const getStore=()=>storage.get(KEY);
const readStore=()=>JSON.parse(getStore());
const count=fn=>v.todos.filter(fn).length;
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

  reload();
  const title=get("todo-title");
  assert.deepEqual([get("todo-panel").px,title.h,title.px,title.gap,title.rounded],[5,35,6,4,7]);
  assert.equal(title.hover(el()).props.bg,"#dce4ef");
  assert.equal(get("todo-add").size,27);
  assert.equal(title.children.at(-2).props.id,"todo-history");
  assert.equal(title.children.at(-1).props.id,"todo-add");
  click("todo-history");
  assert(nodes.has("todo-history-empty"));
  click("todo-history");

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

  // Every face shares a horizontal centreline. Only the right rims show.
  reload();
  const [first,second,third]=v.todos,body="todo-body-"+first.id;
  const grip="todo-grip-"+first.id;
  const layer=(slot,card)=>get("todo-stack-"+slot+"-"+card.id);
  const deck=()=>get("todo-deck").children.map(x=>x.props);
  const edge=item=>item.left+item.w;
  const area=JSON.parse(fs.readFileSync("layouts/studio.json")).children[0];
  assert.equal(area.padding[1],0);
  const sidebarWidth=area.children[0].size.px;
  function checkMask(expanded=false) {
    const wrap=get("todo-body-wrap"),mask=wrap.children[0].props;
    const inset=get("todo-panel").px;
    assert.equal(10+inset+wrap.ml,0);
    assert.equal(inset+wrap.mr,0);
    assert.equal(mask.pl,expanded?20:17);
    assert.equal(mask.pr,expanded?10:7);
    wrap.on_size_change({width:sidebarWidth},cx);
    assert.equal(v.todoDeckWidth,204);
  }
  const settled=()=>{
    const [waiting,far,near,front,previous]=deck();
    assert.deepEqual([edge(far),edge(near),edge(front)],[204,196,188]);
    checkMask();
    assert(edge(waiting)<edge(front) && edge(previous)<=-17-16);
    for(const item of [far,near,front]) {
      assert.equal(item.h+2*item.top,47);
      assert(item.leftMotion && item.widthMotion && "shadow_md" in item);
      assert(item.children[0].props.children.length>0);
    }
    assert(get("todo-deck").h-front.h>=16);
  };
  assert(!nodes.has("todo-list"));
  settled();
  const waiting=deck()[0];
  const near=layer(1,second);
  click("todo-page-1");
  assert.equal(v.todoTop,second.id);
  assert(layer(0,first).left<0 && layer(1,second).left===0);
  assert(near.w<layer(1,second).w);
  assert.equal(deck()[1].id,waiting.id);
  assert(deck()[1].leftMotion.delay>0);
  settled();
  click("todo-page--1");
  assert.equal(layer(0,first).left,0);
  assert.equal(edge(layer(1,second)),196);
  const wheel=x=>{get("todo-deck").on_scroll_wheel({delta:{x,y:2},touch_phase:"started"},cx);render();};
  wheel(40);
  assert.equal(v.todoTop,third.id);
  wheel(-40);
  assert.equal(v.todoTop,first.id);
  settled();

  // Wrapped hover preview popup (no native tooltip, breaks long tokens).
  assert.equal(get(body).tooltip,undefined);
  get(body).on_hover(true,cx);
  await flush(350);
  const previewCard=get("todo-preview-card-"+first.id);
  assert(previewCard.max_h<=144 && previewCard.w<=228);
  const textBlock=get("todo-preview-text-"+first.id);
  assert("overflow_y_scrollbar" in textBlock);
  assert("whitespace_normal" in textBlock.children[0].props);
  assert.equal(textBlock.children[0].props.line_height,"18px");
  assert(api.wrapPreviewText(longUrl).includes("\u200b"));
  get(body).on_hover(false,cx);
  previewCard.on_hover(true,cx);
  await flush(150);
  assert(nodes.has("todo-preview-card-"+first.id));
  previewCard.on_hover(false,cx);
  await flush(150);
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
  wheel(-40);
  const faces=deck().slice(1,4).map(x=>x.id);
  click("todo-title");
  assert.equal(v.todoExpanded,true);
  assert.deepEqual(deck().map(x=>x.id),faces);
  assert.deepEqual(deck().map(edge),[204,196,188]);
  await flush(30);
  assert.deepEqual(deck().map(x=>x.id),faces);
  assert.deepEqual(deck().map(x=>x.top),[106,54,2]);
  assert(deck().every(x=>x.opacity===undefined && x.left===3 && x.w===198));
  assert(deck()[0].leftMotion.delay>deck()[1].leftMotion.delay);
  assert.equal(get("todo-body-wrap").h,169);
  const finishFold=async()=>{await flush(30);await flush(450);};
  await finishFold();
  const list=()=>get("todo-list").children.map(x=>x.props);
  checkMask(true);
  assert(get("todo-list").pb>=16);
  assert.deepEqual(list().map(x=>x.id),[second,third,first].map(c=>"todo-"+c.id));
  click("todo-title");assert.equal(v.todoTop,second.id);
  assert.deepEqual(deck().map(x=>x.top),[106,54,2]);
  await finishFold();
  wheel(40);
  click("todo-title");
  click("todo-title");
  await finishFold();
  assert(!nodes.has("todo-list"));
  click("todo-title");
  await finishFold();
  assert(nodes.has("todo-list"));
  for(const c of [first,second,third]) assert("shadow_md" in get("todo-"+c.id));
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
  assert.equal(count(c=>!c.sent),2);
  assert.equal(v.todos[0].deleted,true);
  assert.equal(v.todos[0].id,second.id);
  const expToss=v.todoToss.seq;
  assert.equal(get("todo-toss-slot-"+expToss).h,47);
  assert.equal(get("todo-toss-"+expToss).left,0);
  assert.equal(get("todo-toss-"+expToss).w,198);
  await flush(40);
  assert(get("todo-toss-"+expToss).left>=sidebarWidth-20+16);
  assert.equal(get("todo-toss-"+expToss).top,0);
  assert.equal(get("todo-toss-"+expToss).opacityMotion,undefined);
  assert.equal(get("todo-toss-"+expToss).leftMotion.easing,"ease-in-out");
  await flush(250);
  assert.equal(get("todo-toss-slot-"+expToss).h,0);
  await flush(450);
  assert(!nodes.has("todo-toss-slot-"+expToss));
  // Collapse back to stacked deck.
  click("todo-title");
  assert.equal(v.todoExpanded,false);
  assert(nodes.has("todo-deck"));
  await finishFold();
  assert.deepEqual(deck().slice(1,3).map(edge),[204,196]);

  // Wheel flip & 1000-move drag throttling.
  get("todo-deck").on_scroll_wheel({delta:{y:-40},touch_phase:"started"},cx);render();
  assert.equal(v.todoTop,third.id);
  await flush(300);
  click("todo-page--1");
  await flush(300);
  const start=renders;
  down(body);
  for(let i=0;i<1000;i++) move(-i/10,0);
  assert(renders-start<=35);
  console.log("1000 moves, "+(renders-start)+" panel invalidations, "+reads+" pane reads");
  assert.equal(reads,0);assert.equal(v.todoTop,first.id);
  render();
  assert(deck().some(x=>x.left===-99 && x.top===0));
  assert(Math.max(...deck().map(edge))<204);
  await up(480,350,true);
  assert.equal(v.todoTop,third.id);
  down("todo-body-"+third.id);move(55,1);
  await up(480,350);
  assert.equal(v.todoTop,first.id);
  down(body);move(-14,0);
  await up(480,350,true);
  await flush(300);
  assert.equal(calls.length,0);

  assert.equal(v.todoTop,first.id);assert.equal(reads,0);

  // Guarded fill failures keep the original pending card intact.
  down(grip);for(let i=1;i<=500;i++) move(i,0);
  assert.equal(reads,1);
  await up(450,780);
  assert.equal(calls.length,0);
  down(grip);move(50,0);tab="b";await up(480,300);tab="a";
  down(grip);move(50,0);created++;await up(480,300);
  down(grip);move(50,0);busy=true;await up(480,300);busy=false;
  shared.set("studio.agentSleep",{t1:{sleeping:true,created}});
  down(grip);move(50,0);await up(480,300);
  shared.clear();
  assert.equal(calls.length,0);
  split=true;down(grip);move(50,0);await up(480,300);
  assert.equal(v.todoChoice.list.length,2);click("todo-dismiss");split=false;
  assert.equal(calls.length,0);
  const snapshot=getStore();
  switchAway=true;down(grip);move(50,0);await up(480,300);
  assert.equal(draft,"existing ");assert.equal(clip,"previous");assert.equal(operations.length,0);
  assert.equal(getStore(),snapshot);

  const promoted=deck()[1].id;
  // Successful drop pastes without submit, restores clipboard, and archives to history.
  switchAway=false;down("todo-grip-"+first.id);move(0,-80);await up(90,150,true);
  assert.deepEqual(operations,[["pane.focus",{pane:"p1"}],["terminal.paste",undefined]]);
  assert.equal(draft,"existing "+longUrl);assert.equal(clip,"previous");
  assert.equal(count(c=>!c.sent),1);
  const archived=v.todos.find(c=>c.id===first.id);
  assert(archived && typeof archived.sent==="number" && archived.to==="demo");
  assert(v.todoToss && v.todoToss.id===first.id);
  assert.equal(deck()[0].id,promoted);
  await flush(450);

  // Clipboard race preserved while still archiving the filled card.
  copyDuringPaste=true;
  down("todo-grip-"+third.id);move(60,0);await up(480,300);
  assert.equal(clip,"new copy");assert.equal(operations.length,3);
  assert.equal(count(c=>!c.sent),0);
  assert.equal(count(c=>c.sent),3);
  click("todo-history");
  assert(nodes.has("todo-"+second.id) && nodes.has("todo-"+first.id));
  assert.equal(get("todo-list").children.length,3);
  assert("shadow_md" in get("todo-"+first.id));
  assert.equal(count(c=>c.deleted),1);
  get("todo-body-"+first.id).on_hover(true,cx);
  await flush(350);
  assert(get("todo-preview-text-"+first.id).children[0].props.child.includes("已填入 demo"));
  click("todo-history");
  assert.deepEqual(calls,Array(3).fill(["--json","get","t1"]));
  assert(!/["'](?:send|keys|terminal[.]send_key)["']/.test(source.split("function fillTodo")[1].split("function routeTodo")[0]));
  await flush(450);

  // 7-day auto expiry on load and runtime; restore from history.
  const now=Date.now(),day=24*60*60*1000;
  putStore([
    {id:"old",text:"expired",sent:now-8*day,to:"demo"},
    {id:"recent",text:"keep me",sent:now-6*day,to:"demo"},
  ]);
  reload();
  assert.deepEqual(v.todos.map(c=>c.id),["recent"]);
  assert.deepEqual(readStore().map(c=>c.id),["recent"]);
  click("todo-history");
  assert(nodes.has("todo-recent"));
  // Runtime expiration prunes without needing restart.
  const realNow=Date.now;
  const beforeExpiry=timers.find(item=>item===v.todoExpiry);
  assert(beforeExpiry && beforeExpiry.ms<=day);
  Date.now=()=>now+day;
  try {await flush(day);} finally {Date.now=realNow;}
  assert.equal(v.todos.length,0);
  assert.deepEqual(readStore(),[]);

  // Restore + delete confirmation alignment + last-card toss stage.
  putStore([{id:"r1",text:"back again",sent:now-day,to:"demo"}]);
  reload();
  click("todo-history");
  click("todo-back-r1");
  assert.equal(v.todoHistory,false);
  assert(!v.todos[0].sent && !v.todos[0].to);
  assert.equal(deck().length,1);
  click("todo-delete-r1");
  assert.equal(get("todo-r1").pl,14);assert.equal(get("todo-r1").pr,9);
  click("todo-keep");
  const card=get("todo-r1");
  assert.deepEqual([card.pl,card.gap,card.pr],[10,8,8]);
  assert.equal(card.pl+get("todo-grip-r1").w/2,card.pr+get("todo-delete-r1").size/2);
  click("todo-delete-r1");click("todo-remove");
  assert.equal(v.todos.length,1);
  assert(v.todos[0].deleted && v.todos[0].sent);
  assert(nodes.has("todo-deck") && v.todoToss);
  const last="todo-toss-"+v.todoToss.seq;
  await flush(40);
  assert.equal(get(last).top,0);
  assert(get(last).left>=sidebarWidth-17+16);
  await flush(250);
  assert.equal(get("todo-body-wrap").h,0);
  await flush(450);
  assert(!nodes.has("todo-deck") && !v.todoToss);
  reload();
  click("todo-history");click("todo-back-r1");
  assert.deepEqual(v.todos,[{id:"r1",text:"back again"}]);
  click("todo-delete-r1");click("todo-remove");click("todo-history");
  click("todo-delete-r1");click("todo-remove");
  assert.deepEqual(readStore(),[]);
  await flush(450);
  assert(nodes.has("todo-history-empty"));

  // Multi-window localStorage merge preserves another window's new card, and dropping onto banner succeeds.
  putStore([{id:"a1",text:"winA"}]);
  reload();
  putStore([{id:"b1",text:"winB"},{id:"a1",text:"winA"}]);
  click("todo-add");v.todoInput.set_value("winA2");click("todo-save");
  assert.deepEqual(readStore().map(c=>c.id),[v.todos[0].id,"b1","a1"]);
  down("todo-grip-"+v.todos[0].id);move(60,0);await up(480,25);
  assert(v.todos.some(c=>c.text==="winA2" && c.sent));
  await flush(450);

  // Storage read failure must stop writes instead of overwriting latest storage.
  const kept=JSON.stringify([{id:"k1",text:"latest"}]);
  putStore(kept);reload();
  click("todo-add");v.todoInput.set_value("unsaved");
  failRead=true;click("todo-save");failRead=false;
  assert.equal(getStore(),kept);assert(v.todoEdit);
  putStore("{broken");click("todo-save");
  assert.equal(getStore(),"{broken");
  click("todo-cancel");

  // Editing an existing card must not revive one archived or deleted in another window.
  putStore([{id:"e1",text:"orig"}]);reload();
  click("todo-body-e1");v.todoInput.set_value("stale edit");
  const arch=JSON.stringify([{id:"e1",text:"orig",sent:Date.now(),to:"demo"}]);
  putStore(arch);click("todo-save");
  assert.equal(getStore(),arch);assert(!v.todoEdit);
  putStore([{id:"e2",text:"orig2"}]);reload();
  click("todo-body-e2");v.todoInput.set_value("revive");
  putStore("[]");click("todo-save");
  assert.equal(getStore(),"[]");assert(!v.todoEdit);
  console.log("Horizontal deck, staggered expansion, shadows, horizontal removal, wrapped preview, drop, history and 7-day expiry passed");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
