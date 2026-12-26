const assert=require("node:assert/strict"),fs=require("node:fs");
function setup(file,exports,bindings) {
  const code=fs.readFileSync("mods/studio/"+file+".js","utf8")
    .replace(/^import .*$/gm,"").replaceAll("export default ","").replaceAll("export ","");
  return new Function(...Object.keys(bindings),code+";return {"+exports+"}")(...Object.values(bindings));
}

let calls=[],fail=false,version=1,snap="/cache/1.pptx";
const exec=async(program,args)=>{
  if(program.endsWith("/python3")){
    assert.equal(args[2],"/app/mods/studio/slides.py");
    calls.push([args[3],args[4]]);
    const data=fail?{error:"无法生成预览"}:{file:"/cache/preview"+version+".pdf"};
    return {code:0,stdout:JSON.stringify(data)};
  }
  assert.equal(program,"/app/mods/studio/render");
  return {code:0,stdout:"slide"+args[2]+".png 8 1600 900"};
};
const {read,prepareEditor}=setup("preview","read,prepareEditor",{exec,appHome:()=>"/app"});
const {mirrorFile}=setup("mirror","mirrorFile",{request:async()=>({file:snap})});
const {Studio}=setup("main","Studio",{read,mirrorFile,prepareEditor,View:class{},live:()=>false});
const v=new Studio(),tasks=[],cx={notify(){},spawn(task){tasks.push(task(cx));}};
async function load(mode) {
  v.load(cx,mode);
  await Promise.all(tasks.splice(0));
}
(async()=>{
  for(const [path,on,remote] of [["/本地 演示.PPT",null,false],["/project/test.pptx",null,true],
      ["/project/native.PPTX","machine",false]]){
    calls=[];version=1;snap="/cache/1.pptx";
    const s=v.s={path,on,remote,page:1};
    await load("select");
    assert.equal(s.error,null);
    assert.equal(s.data.count,8);
    assert.equal(s.data.deck,"/cache/preview1.pdf");
    for(const page of [2,8,1]){
      s.page=page;
      await load("page");
      assert.equal(s.renderedPage,page);
      assert.equal(s.data.file,"data/studio/slide"+page+".png");
    }
    // Same-version page turns reuse deck without re-running slides.py.
    assert.deepEqual(calls,[[remote?"/cache/1.pptx":path,on||""]]);
    // Switching back after a remote/local update never reuses the old deck.
    version=2;snap="/cache/2.pptx";
    await load("select");
    assert.equal(s.data.deck,"/cache/preview2.pdf");
    assert.deepEqual(calls,[[remote?"/cache/1.pptx":path,on||""],[remote?"/cache/2.pptx":path,on||""]]);
    version=3;
    await load("refresh");
    assert.equal(s.data.deck,"/cache/preview3.pdf");
    assert.equal(calls.length,3);
  }
  // Even on mode="page", a mismatched deckSource must not reuse an older deck.
  calls=[];version=4;snap="/cache/2.pptx";
  const mismatched=v.s={path:"/project/test.pptx",on:null,remote:true,snapshot:"/cache/2.pptx",page:2,
    error:null,data:{deck:"/cache/preview1.pdf",deckSource:"/cache/1.pptx",count:8}};
  await load("page");
  assert.equal(mismatched.data.deck,"/cache/preview4.pdf");
  assert.equal(mismatched.data.deckSource,"/cache/2.pptx");
  assert.deepEqual(calls,[["/cache/2.pptx",""]]);
  fail=true;
  await assert.rejects(read("/bad.pptx",null,1),/无法生成预览/);
  fail=false;
  // An errored remote slide must not revive stale snapshot or deck on page navigation.
  const staleState=v.s={path:"/project/test.pptx",remote:true,snapshot:"/cache/stale.pptx",
    error:"离线",page:2,data:{deck:"/cache/stale.pdf",count:8}};
  let requested=false;
  const mf=setup("mirror","mirrorFile",{request:async()=>{requested=true;throw Error("still offline");}}).mirrorFile;
  await assert.rejects(mf(staleState,1,"page"),/still offline/);
  assert.ok(requested);
  const pdf=await read("/ordinary.pdf",null,2);
  assert.equal(pdf.file,"data/studio/slide2.png");
  assert.equal(pdf.deck,null);
  const transfers=[];
  const native=setup("preview","read",{appHome:()=>"/app",exec:async(bin,args)=>{
    if(args[2]==="/app/mods/studio/mirror.py"){
      assert.equal(args[3],"native");
      assert.equal(args[4],"machine");
      transfers.push(args[5]);
      return {code:0,stdout:JSON.stringify({file:"/snap"+args[5]})};
    }
    if(args[1]==="/app/mods/studio/table.py"){
      assert.equal(args[2],"/snap/table.xlsx");
      return {code:0,stdout:'[["hi"]]'};
    }
    assert(args[0].startsWith("/snap/"));
    return exec(bin,args);
  }});
  const first=await native.read("/doc.pdf","machine",1);
  await native.read("/doc.pdf","machine",2,false,false,first.deck);
  await native.read("/plot.png","machine",1);
  const sheet=await native.read("/table.xlsx","machine",1);
  assert.deepEqual(sheet.rows,[["hi"]]);
  assert.deepEqual(transfers,["/doc.pdf","/plot.png","/table.xlsx"]);
  const reads=[];
  const guarded=setup("preview","read,prepareEditor",{appHome:()=>"/app",exec:async(bin,args)=>{
    if(args[2]==="/app/mods/studio/mirror.py"){
      const [op,on,path,root]=args.slice(3);
      assert.equal(root,"/repo");
      reads.push([op,on,path]);
      const value=op==="reply-text"?{text:"checked"}:{file:"/snap"+path};
      return {code:0,stdout:JSON.stringify(value)};
    }
    if(args[2]==="/app/mods/studio/slides.py"){
      assert.deepEqual(args.slice(3),["/snap/repo/doc.pptx",""]);
    } else if(args[1]==="/app/mods/studio/table.py"){
      assert.equal(args[2],"/snap/repo/doc.xlsx");
      return {code:0,stdout:"[]"};
    } else assert(args[0].startsWith("/snap/") || args[0].startsWith("/cache/"));
    return exec(bin,args);
  }});
  const guardedView=setup("main","Studio",{...guarded,View:class{},live:()=>false});
  const viewer=new guardedView.Studio();
  for(const on of [null,"machine"]){
    for(const ext of ["pdf","pptx","xlsx","md"]){
      const path="/repo/doc."+ext;
      viewer.s={path,on,replyRoot:"/repo",page:1,suggested:false};
      const count=reads.length;
      for(const mode of ["select","refresh",...(["pdf","pptx"].includes(ext)?["page"]:[])]) {
        viewer.load(cx,mode);
        await Promise.all(tasks.splice(0));
        assert.equal(viewer.s.error,null);
      }
      const args=[ext==="md"?"reply-text":"reply-file",on||"",path];
      assert.deepEqual(reads.slice(count),[args,args]);
    }
  }
  console.log("PPT/PPTX page navigation, refresh, Ferret snapshot, native remote and PDF checks passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
