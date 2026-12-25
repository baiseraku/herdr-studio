const fs=require("node:fs"),assert=require("node:assert/strict");
let disk="A\r\nB\r\n", pending=[],pasted=[],notices=[],newTyping=false,agent=true;
const events=[];
const editor=(s,t)=>({
 text:t.replaceAll("\r\n","\n"),value(){return this.text},focus(){},on(k,f){this.change=f},
 set_value(v){this.text=v.replaceAll("\r\n","\n");this.change(null,cx)},
 selected_range(){return this.range||{start:0,end:this.text.length}},
 set_selected_range(r){this.range=r},release(){events.push("release");}
});
const src=fs.readFileSync("mods/studio/edit.js","utf8").replace(/^import .*$/gm,"").replaceAll("export ","");
const view={s:{path:"a.md",data:{text:disk}},pair:{terminal:"t1"},load(){}};
const cx={notify(){},spawn(f){pending.push(f(cx))},async sleep(){},write_to_clipboard(t){pasted.push(t)}};
async function flush(){while(pending.length) await Promise.all(pending.splice(0))}
const texts=[];
const el=new Proxy({},{get:(_,m)=>(...a)=>{if(m==='child' && typeof a[0]==='string')texts.push(a[0]);return el;}});
const {beginEdit,checkDisk,save,finish,sendSelection,editable,compare}=new Function("createEditor","readTextFile","writeTextFile","notify","run","focused","panes","theme","settings","div","v_flex","disposeSplit",src+";return {beginEdit,checkDisk,save,finish,sendSelection,editable,compare}")(
 editor,async()=>disk,async(path,text,expected)=>{
 if(expected!==disk)throw Error("stale");
 disk=text;if(newTyping)view.s.draft.code.set_value("changed during save");
 },n=>notices.push(n),cmd=>pasted.push(cmd),()=>({terminal:"t1",pane:"p1"}),()=>[{pane:"p1",program:{agent}}],()=>({}),()=>({font_family:"mono"}),()=>el,()=>el,d=>{d.disposed=true;events.push("disposeSplit");});
(async()=>{
const s=view.s;
for(const flag of ["remote","on","diff","browse"])assert(!editable({...s,[flag]:true}));
assert(!editable({...s,data:{text:"x",cut:true}}));
s.data.text="first\r\nsecond\n";
beginEdit(view,cx);assert(!s.draft);assert.match(notices.pop().title,/混用/);
s.data.text=disk;
beginEdit(view,cx);await flush();
const d=s.draft;
d.code.set_value("C\nD\n");save(s,cx);await flush();
assert.equal(disk,"C\r\nD\r\n");assert(!d.dirty);
// CRLF auto-reload clamps selection to normalized baseline length, not raw CRLF length.
d.code.range={start:5,end:6};
disk="1\r\n2\r\n";checkDisk(s,cx);await flush();
assert.equal(d.code.range.end,d.baseline.length);
d.code.range=null;
// Mixed-line reload becomes a conflict instead of silently corrupting baseline.
disk="mixed\r\ntest\n";checkDisk(s,cx);await flush();
assert.equal(d.conflict.text,"mixed\r\ntest\n");
d.code.set_value("replaced");save(s,cx);await flush();
assert.equal(disk,"mixed\r\ntest\n");
d.conflict={text:"1\r\n2\r\n3\r\n"};
d.code.set_value("1\nX\n3\n");
texts.length=0;compare(d);
assert.ok(texts.some(t=>t.includes("从第 2 行起")));
assert.ok(texts.includes("2") && texts.includes("X"));
// Force overwrite uses expected (not stale original) for CRLF restoration.
d.original="old\r\nlines\r\n";d.conflict={text:"clean\n"};
d.code.set_value("fixed\nline\n");disk="clean\n";save(s,cx,true);await flush();
assert.equal(disk,"fixed\nline\n");
d.original="clean\n";d.conflict={text:"win\r\nfile\r\n"};
d.code.set_value("a\nb\n");disk="win\r\nfile\r\n";save(s,cx,true);await flush();
assert.equal(disk,"a\r\nb\r\n");
// Lone UTF-16 surrogate does not throw URIError in byte-size check.
d.original="a\n";d.conflict=null;disk="a\n";
d.code.set_value("ok\ud800end\n");save(s,cx);await flush();
assert.equal(disk,"ok\ud800end\n");
d.original="clean\n";
d.code.set_value(d.baseline);
disk="new";checkDisk(s,cx);await flush();assert.equal(d.code.value(),"new");
d.code.set_value("mine");disk="other";save(s,cx);await flush();
assert.equal(disk,"other");assert.equal(d.conflict.text,"other");assert.equal(d.code.value(),"mine");
disk="changed again";save(s,cx,true);await flush();assert.equal(disk,"changed again");
newTyping=true;save(s,cx,true);await flush();assert.equal(disk,"mine");assert(d.dirty);
d.code.range=null;
d.code.set_value("行一\n行二\n");sendSelection(view,d.code,cx);
assert.deepEqual(pasted,["a.md:1-2（未保存）\n行一\n行二","terminal.paste"]);
agent=false;sendSelection(view,d.code,cx);assert.equal(pasted.length,2);
disk=null;checkDisk(s,cx);await flush();assert.equal(d.conflict.text,null);
finish(view,cx);assert.equal(d.confirm,"discard");events.length=0;
finish(view,cx);assert.equal(s.draft,null);assert.equal(d.disposed,true);
assert.deepEqual(events,["disposeSplit","release"]);
console.log("edit, CRLF, external changes, atomic conflicts, concurrent edits, selection, deleted file, discard passed")
})();
