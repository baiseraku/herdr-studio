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
  console.log("PPT/PPTX page navigation, refresh, Ferret snapshot, native remote and PDF checks passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
