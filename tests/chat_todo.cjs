// The sidebar and GUI have independent mod instances. Only a gesture receipt
// crosses via shared state, never the body of the task or private draft text.
const fs=require("node:fs"),assert=require("node:assert/strict");
const source=["todo_store","todo_drop","chat_mode","chat"].map(n=>fs.readFileSync("mods/studio/"+n+".js","utf8"))
  .join("\n").replace(/^import .*$/gm,"").replaceAll("export ","");
for(const order of ["sidebar","gui"]) for(const changed of [true,false]) {
  const state=new Map([["studio.chatViews",["t1@123@codex"]],["studio.chatRevision",4]]);
  const card={id:"card",text:"new task\nwith detail"};
  let draft="existing",archived=0,move,up,finish;
  const pane={terminal:"t1",pane:"one",tab:"a",status:"working"};
  const api={
    shared:k=>state.get(k),setShared:(k,v)=>state.set(k,v),checking:()=>false,settings:()=>({zoom:1}),
    host:()=>({active:true}),focused:()=>pane,spaces:()=>[{active:true,tabs:[{id:"a",active:true}]}],
    terminals:()=>[{address:"t1",created_ms:123,state:"live",reported:true,status:"working"}],
    agents:()=>[{address:"t1",app:"codex",status:"working",pane:"one"}],panes:()=>[pane],
    localStorage:{getItem:()=>JSON.stringify([card])},
    layout:()=>({children:[{id:"workspace",children:[{id:"main",children:[{id:"session-body",active:"chat-page"}]}]}]})
  };
  const mod=new Function(...Object.keys(api),source+
    ";return {watchTodoDrag,grabTodo,todoInChat,chatTarget}")(...Object.values(api));
  const cx={notify(){},stop_propagation(){},timer:{after:(ms,fn)=>{finish=fn;}}};
  const sidebar={todoFilled:(c,t)=>{assert.equal(c,card);assert.equal(t.id,"t1");archived++;}};
  const input={value:()=>draft,set_value:s=>{draft=s;},focus(){}};
  const editor={terminal:"t1@123",input,files:[]},a={...mod.chatTarget(),editor};
  const view={chat:{owner:"one",active:a,editors:new Map([["draft",editor]])}};
  const root={on_window_mouse_move(fn){move=fn;return this;},on_window_mouse_up(button,fn){up=fn;return this;}};
  mod.watchTodoDrag(sidebar,root);
  mod.grabTodo(sidebar,card,{position:{x:2,y:2}},cx);
  const event={pressed_button:"left",position:{x:450,y:710},bounds:{x:410,y:40,width:430,height:700}};
  move(event,cx);
  if(changed) state.set("studio.chatRevision",5);
  if(order==="sidebar") up(event,cx);
  mod.todoInChat(view,a,event,cx);
  if(order==="gui") up(event,cx);
  finish(cx);
  assert.equal(archived,changed?0:1);
  assert.equal(draft,changed?"existing":"existing\nnew task\nwith detail");
  assert(!JSON.stringify([...state]).includes("new task"));
}
console.log("GUI todo drop, release ordering, working session and stale target passed");
