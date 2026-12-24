const fs=require("node:fs"),assert=require("node:assert/strict");
let disk="A\r\nB\r\n", pending=[],pasted=[],notices=[],newTyping=false,agent=true;
const editor=(s,t)=>({
 text:t.replaceAll("\r\n","\n"),value(){return this.text},focus(){},on(k,f){this.change=f},
 set_value(v){this.text=v;this.change(null,cx)},selected_range(){return {start:0,end:this.text.length}},
 set_selected_range(){},release(){}
});
const src=fs.readFileSync("mods/studio/edit.js","utf8").replace(/^import .*$/gm,"").replaceAll("export ","");
const view={s:{remote:true,mirror:{writable:true},path:"a.md",data:{text:disk}},pair:{terminal:"t1"},load(){}};
const cx={notify(){},spawn(f){pending.push(f(cx))},async sleep(){},write_to_clipboard(t){pasted.push(t)}};
async function flush(){while(pending.length) await Promise.all(pending.splice(0))}
const {beginEdit,checkDisk,save,finish,sendSelection,editable}=new Function("createEditor","remoteText","saveRemote","notify","run","focused","panes",src+";return {beginEdit,checkDisk,save,finish,sendSelection,editable}")(
 editor,async()=>disk,async(path,text,expected)=>{
 if(expected!==disk)throw Error("stale");
 disk=text;if(newTyping)view.s.draft.code.set_value("changed during save");
 },n=>notices.push(n),cmd=>pasted.push(cmd),()=>({terminal:"t1",pane:"p1"}),()=>[{pane:"p1",program:{agent}}]);
(async()=>{
const s=view.s;assert(editable(s));assert(!editable({...s,mirror:{writable:false}}));
for(const flag of ["on","diff","browse"])assert(!editable({...s,[flag]:true}));
assert(!editable({...s,data:{text:"x",cut:true}}));
s.data.text="first\r\nsecond\n";
beginEdit(view,cx);assert(!s.draft);assert.match(notices.pop().title,/混用/);
s.data.text=disk;
beginEdit(view,cx);await flush();
const d=s.draft;
d.code.set_value("C\nD\n");save(s,cx);await flush();
assert.equal(disk,"C\r\nD\r\n");assert(!d.dirty);
disk="mixed\r\ntest\n";checkDisk(s,cx);await flush();
assert.equal(d.conflict.text,"mixed\r\ntest\n");
d.code.set_value("replaced");save(s,cx);await flush();
assert.equal(disk,"mixed\r\ntest\n");
d.conflict=null;d.code.set_value(d.baseline);
disk="new";checkDisk(s,cx);await flush();assert.equal(d.code.value(),"new");
d.code.set_value("mine");disk="other";save(s,cx);await flush();
assert.equal(disk,"other");assert.equal(d.conflict.text,"other");assert.equal(d.code.value(),"mine");
disk="changed again";save(s,cx,true);await flush();assert.equal(disk,"changed again");
newTyping=true;save(s,cx,true);await flush();assert.equal(disk,"mine");assert(d.dirty);
d.code.set_value("行一\n行二\n");sendSelection(view,d.code,cx);
assert.deepEqual(pasted,["a.md:1-2（未保存）\n行一\n行二","terminal.paste"]);
agent=false;sendSelection(view,d.code,cx);assert.equal(pasted.length,2);
disk=null;checkDisk(s,cx);await flush();assert.equal(d.conflict.text,null);
finish(view,cx);assert.equal(d.confirm,"discard");finish(view,cx);assert.equal(s.draft,null);
console.log("edit, CRLF, external changes, atomic conflicts, concurrent edits, selection, deleted file, discard passed")
})();
