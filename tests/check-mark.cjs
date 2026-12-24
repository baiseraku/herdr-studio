const fs=require('fs'),assert=require('assert').strict;
const code=fs.readFileSync('mods/studio/mark.js','utf8').replace(/^import .*$/gm,'').replace('export function','function');
async function check(mode,swap,cancel) {
 let terminal='t1',job,runs=[],notes=[],notified=0;
 const s={path:'/file',data:mode==='image'?{file:'data/file.png'}:mode==='table'?{rows:[['a']]}:{text:'a'}};
 const view={s,bodySize:{}};
 const exec=async (cmd,args)=>{
   if(cmd.endsWith('/annotate')) {
     assert.match(args[0],/mark-[0-9]+\.png$|data\/file\.png$/);
     assert.equal(args.length,mode==='text'||mode==='table'?8:2);
     if(swap==="page") s.page=2;
     else if(swap==="version") s.data.file="new.png";
     else if(swap==="rows") s.data.rows=[['b']];
     else if(swap==="closed") view.closed=true;
     else if(swap) terminal='t2';
     return {stdout:cancel?'':'send\n',code:0};
   }
   return {code:0}
 };
 const f=new Function('appHome','exec','focused','home','notify','run','live','slot','nameOf',code+';return annotate')(()=>'/app',exec,()=>({terminal}),()=>'/home',x=>notes.push(x),x=>runs.push(x),()=>mode==='web',()=>({}),x=>x);
 const cx={notify(){notified++;},sleep:async()=>{},spawn(fn){job=fn(cx)}};
 f(view,cx);await job;
 assert.equal(view.marking,false);assert.deepEqual(runs,swap||cancel?[]:['terminal.paste_image']);
 assert.equal(notes.length,swap&&!cancel?1:0);
 if(swap==='closed') assert.equal(notified,1);
}
Promise.all([check('table','rows',false),check('image','closed',false),check('image','page',false),check('image','version',false),...['image','text','web'].flatMap(m=>[check(m,false,false),check(m,true,false),check(m,false,true)])]).then(()=>console.log('13 send, cancel and target checks passed'));
