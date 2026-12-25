const fs=require("node:fs"),assert=require("node:assert/strict");
const source=["frame","todo_store","todo_motion","todo_drop","todos"]
  .map(f=>fs.readFileSync(`mods/studio/${f}.js`,"utf8"))
  .join("\n").replace(/^import .*$/gm,"").replaceAll("export ","");

const KEY="studio.todos.v1";

function createHarness() {
  const storage=new Map(),shared=new Map();
  const makeWindow=()=>{
    const nodes=new Map(),messages=[],timers=[];
    function el() {
      const props={children:[]},w=new Proxy({props},{get:(obj,k)=>k==="props"?props:(...args)=>{
        if(k==="when") return args[0]?args[1](w):w;
        if(k==="id") nodes.set(args[0],w);
        if(k==="on_action") props[args[0]]=args[1];
        if(k==="child") props.children.push(args[0]);
        else props[k]=args.at(-1);
        return w;
      }});
      return w;
    }
    const cx={
      focus_handle:()=>({}),bind_keys(){},read_from_clipboard:()=>"",write_to_clipboard(){},
      sleep:async()=>{},new:Panel=>new Panel(),notify(){},stop_propagation(){},
      timer:{after:(ms,fn)=>{const item={ms,fn,cancelled:false,cancel(){this.cancelled=true;}};timers.push(item);return item;}},
      spawn:fn=>fn(cx),
    };
    const env={
      div:el,h_flex:el,v_flex:el,icon:el,View:class{},theme:()=>({}),
      Popup:{new:(id,trigger)=>el().id(id).child(trigger)},
      action:(id,g,l,t,fn)=>el().id(id).on_click(()=>fn(cx)),
      settings:()=>({zoom:1}),checking:()=>false,host:()=>({active:true}),focused:()=>({}),
      run(){},Textarea:{new:el},
      TextareaState:{new:()=>({set_value(s){this.s=s;},value(){return this.s;},focus(){},blur(){}})},
      localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
      notify:m=>messages.push(m.title),shared:k=>shared.get(k),setShared:(k,v)=>shared.set(k,v),
      spaces:()=>[],panes:()=>[],terminals:()=>[],agents:()=>[],
      layout:()=>({children:[]}),window:{viewport_size:()=>({height:800})},
      hc:async()=>({code:1,stdout:""}),
    };
    const api=new Function(...Object.keys(env),source+"\nreturn {initTodos};")(...Object.values(env));
    const view={};
    const render=()=>{nodes.clear();view.todoPanel.render();};
    api.initTodos(view,cx);
    render();
    const click=id=>{assert(nodes.has(id),`missing node ${id}`);nodes.get(id).props.on_click({},cx);render();};
    return {view,nodes,messages,timers,render,click};
  };
  const putStore=val=>storage.set(KEY,typeof val==="string"?val:JSON.stringify(val));
  const readStore=()=>JSON.parse(storage.get(KEY)??"[]");
  return {makeWindow,putStore,readStore,getRaw:()=>storage.get(KEY)};
}

function main() {
  const now=Date.now();

  // 1. Window A permanently deletes a history todo; Window B clicking "移回待办" must NOT revive it from [].
  {
    const h=createHarness();
    h.putStore([{id:"h1",text:"archived task",sent:now-1000,deleted:true}]);
    const winA=h.makeWindow(),winB=h.makeWindow();
    winA.click("todo-history");
    winB.click("todo-history");
    winA.click("todo-delete-h1");
    winA.click("todo-remove");
    assert.equal(h.getRaw(),"[]");
    winB.click("todo-back-h1");
    assert.equal(h.getRaw(),"[]");
    assert.deepEqual(winB.view.todos,[]);
    assert(winB.messages.some(m=>m.includes("其他窗口")));
  }

  // 2. Window A restores and edits a history todo; Window B clicking "移回待办" must stop writing and sync.
  {
    const h=createHarness();
    h.putStore([{id:"h2",text:"v1",sent:now-1000,to:"demo"}]);
    const winA=h.makeWindow(),winB=h.makeWindow();
    winA.click("todo-history");
    winB.click("todo-history");
    winA.click("todo-back-h2");
    winA.click("todo-body-h2");
    winA.view.todoInput.set_value("v2 edited");
    winA.click("todo-save");
    assert.deepEqual(h.readStore(),[{id:"h2",text:"v2 edited"}]);
    winB.click("todo-back-h2");
    assert.deepEqual(h.readStore(),[{id:"h2",text:"v2 edited"}]);
    assert.deepEqual(winB.view.todos,[{id:"h2",text:"v2 edited"}]);
    assert(winB.messages.some(m=>m.includes("其他窗口")));
  }

  // 3. Window A updates card text; Window B editing from stale base text must conflict-stop and keep Window A's text.
  {
    const h=createHarness();
    h.putStore([{id:"c1",text:"old text"}]);
    const winA=h.makeWindow(),winB=h.makeWindow();
    winB.click("todo-body-c1");
    winB.view.todoInput.set_value("window B stale edit");
    winA.click("todo-body-c1");
    winA.view.todoInput.set_value("window A latest");
    winA.click("todo-save");
    assert.deepEqual(h.readStore(),[{id:"c1",text:"window A latest"}]);
    winB.click("todo-save");
    assert.deepEqual(h.readStore(),[{id:"c1",text:"window A latest"}]);
    assert.deepEqual(winB.view.todos,[{id:"c1",text:"window A latest"}]);
    assert.equal(winB.view.todoEdit,null);
    assert(winB.messages.some(m=>m.includes("其他窗口")));
  }

  // 4. Window A updates card text; Window B deleting based on stale text must conflict-stop and keep Window A's card.
  {
    const h=createHarness();
    h.putStore([{id:"c2",text:"draft v1"}]);
    const winA=h.makeWindow(),winB=h.makeWindow();
    winB.click("todo-delete-c2");
    winA.click("todo-body-c2");
    winA.view.todoInput.set_value("draft v2");
    winA.click("todo-save");
    winB.click("todo-remove");
    assert.deepEqual(h.readStore(),[{id:"c2",text:"draft v2"}]);
    assert.deepEqual(winB.view.todos,[{id:"c2",text:"draft v2"}]);
    assert.equal(winB.view.todoDelete,null);
    assert(winB.messages.some(m=>m.includes("其他窗口")));
  }

  // 5. Window A archives a card; Window B deleting the stale active card must not overwrite Window A's record.
  {
    const h=createHarness();
    h.putStore([{id:"c3",text:"shared task"}]);
    const winA=h.makeWindow(),winB=h.makeWindow();
    winB.click("todo-delete-c3");
    const sentAt=now-500;
    h.putStore([{id:"c3",text:"shared task",sent:sentAt,to:"agent-1"}]);
    winB.click("todo-remove");
    assert.deepEqual(h.readStore(),[{id:"c3",text:"shared task",sent:sentAt,to:"agent-1"}]);
    assert.deepEqual(winB.view.todos,[{id:"c3",text:"shared task",sent:sentAt,to:"agent-1"}]);
    assert(winB.messages.some(m=>m.includes("其他窗口")));
  }

  // 6. Normal unconflicted history restore and edit still succeed.
  {
    const h=createHarness();
    h.putStore([{id:"ok1",text:"restore me",sent:now-2000,deleted:true}]);
    const winA=h.makeWindow();
    winA.click("todo-history");
    winA.click("todo-back-ok1");
    assert.deepEqual(h.readStore(),[{id:"ok1",text:"restore me"}]);
    assert.equal(winA.view.todoHistory,false);
    winA.click("todo-body-ok1");
    winA.view.todoInput.set_value("restored and updated");
    winA.click("todo-save");
    assert.deepEqual(h.readStore(),[{id:"ok1",text:"restored and updated"}]);
  }

  console.log("Multi-window todo sync conflict tests passed");
}

main();
