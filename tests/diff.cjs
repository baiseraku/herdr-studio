const fs=require("node:fs"), path=require("node:path"),assert=require("node:assert/strict");
const {spawnSync}=require("node:child_process");
fs.mkdirSync(".cache",{recursive:true});
const root=fs.mkdtempSync(path.resolve(".cache/diff-"));
const file=name=>path.join(root,name);
const write=(name,text)=>fs.writeFileSync(file(name),text);
const src=name=>fs.readFileSync("mods/studio/"+name+".js","utf8")
  .replace(/^import .*$/gm,"").replaceAll("export ","");
const env={...process.env,GIT_CONFIG_GLOBAL:"/dev/null",GIT_CONFIG_NOSYSTEM:"1",
  GIT_CEILING_DIRECTORIES:path.dirname(root),LC_ALL:"C"};
const exec=(command,args,{cwd})=>{
  const {status,stdout,stderr,error}=spawnSync(command,args,{cwd,env,encoding:"utf8",maxBuffer:8*1024*1024});
  if(error) throw error;
  return {code:status,stdout,stderr};
};
const git=(...args)=>{
  const r=exec("git",args,{cwd:root});
  assert.equal(r.code,0,r.stderr);
  return r.stdout;
};
const {readDiff,parsePatch}=new Function("exec",src("diff")+";return {readDiff,parsePatch}")(exec);
const diff=name=>readDiff(file(name),null);
const {read,display,prepareEditor}=new Function("readDiff","diffView","theme",
  src("preview")+";return {read,display,prepareEditor}")(readDiff,d=>d.data.patch,()=>({}));
async function test(){
  const boundary="中".repeat(2796200)+"📄📄";
  assert.equal(Buffer.byteLength(boundary),8*1024*1024);
  assert.throws(()=>parsePatch(boundary),/8 MiB/);
  assert.throws(()=>parsePatch("a".repeat(8*1024*1024)),/8 MiB/);
  assert.throws(()=>parsePatch(boundary.slice(0,-2)),/不完整/);
  write("a.md","---\n标题\n");
  assert.match((await diff("a.md")).notice,/工作区/);
  git("init","-q");
  assert.equal((await diff("a.md")).patch.added,2);
  git("add","a.md");
  assert.equal((await diff("a.md")).patch.added,2);
  write(".gitignore","ignored.md\n");
  write("ignored.md","ignored\n");
  assert.match((await diff("ignored.md")).notice,/忽略/);
  fs.mkdirSync(file("docs"));
  const md="docs/:中文 [1]*.markdown", between=Array.from({length:16},(_,i)=>"第"+i+"行");
  const content=(first,last)=>[first,"---","",...between,last].join("\r\n");
  write(md,content("-- before","旧"));
  write("b","\0one");
  write("delete","gone\n");
  write("mode","test\n");
  git("add","-A");
  git("-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm","base");
  assert.match((await diff("a.md")).notice,/相同/);
  git("rm","--cached","--","a.md");
  assert.match((await diff("a.md")).notice,/相同/);
  write("a.md","---\n新标题\n");
  const cached=await diff("a.md");
  assert.equal(cached.patch.added,1);assert.equal(cached.patch.removed,1);
  assert.equal(git("ls-files","a.md"),"");
  // Construct the staged entries of an unmerged UD path directly.
  const blob=git("rev-parse","HEAD:a.md").trim();
  const ud=spawnSync("git",["update-index","--index-info"],{cwd:root,env,
    input:"100644 "+blob+" 1\ta.md\n100644 "+blob+" 2\ta.md\n"});
  assert.equal(ud.status,0);assert.match((await diff("a.md")).notice,/冲突/);
  git("restore","--source=HEAD","--staged","--worktree","--","a.md");
  write(md,content("++ after","旧"));
  git("add","--",md);
  write(md,content("++ after","新"));
  const data=await diff(md);
  assert.equal(data.text,git("-c","core.quotePath=false","diff","--no-color","HEAD","--",md));
  assert.ok(data.text.includes(md));
  const {rows,added,removed}=data.patch;
  assert.deepEqual([added,removed],[2,2]);
  assert.equal(rows.filter(r=>r.kind==="hunk").length,2);
  assert.deepEqual(rows.filter(r=>r.kind==="+").map(r=>[r.next,r.text]),[[1,"++ after\r"],[20,"新"]]);
  assert.deepEqual(rows.filter(r=>r.kind==="-").map(r=>[r.old,r.text]),[[1,"-- before\r"],[20,"旧"]]);
  assert.equal(rows.filter(r=>r.kind==="note").length,2);
  assert.deepEqual(rows.find(r=>r.text==="---\r"),{old:2,next:2,kind:" ",text:"---\r"});
  for(const raw of [true,false]) {
    for(const name of [md,"a.md","x.html","data.csv"]) {
      if(name!==md) write(name,"# 变更\n");
      const d={diff:true,raw,path:file(name),data:await read(file(name),null,1,raw,true)};
      prepareEditor(d);
      assert.ok(!d.editor && d.data.patch);
      assert.equal(display(d,340),d.data.patch);
    }
  }
  const patch="2\t2\tfile\0\0"+data.text;
  assert.throws(()=>parsePatch(patch.slice(0,patch.indexOf("\n@@ -",patch.indexOf("@@")+1)+1)),/不完整/);
  assert.throws(()=>parsePatch(patch.slice(0,-2)),/不完整/);
  write("b","\0two");
  assert.match((await diff("b")).notice,/二进制/);
  fs.unlinkSync(file("delete"));
  assert.equal((await diff("delete")).patch.removed,1);
  fs.chmodSync(file("mode"),0o755);
  assert.match((await diff("mode")).text,/new mode/);
  write("-新.md","\n\t\t# 标题\n");
  assert.ok((await diff("-新.md")).text.includes("-新.md"));
  assert.equal((await diff("-新.md")).patch.added,2);
  git("add","--","-新.md");
  assert.equal((await diff("-新.md")).patch.added,2);
  write("empty","");
  assert.equal((await diff("empty")).patch.added,0);
  write("long.md","a".repeat(401000)+"\n"+"row\n".repeat(2500)+"end");
  const large=await diff("long.md");
  assert.equal(large.patch.added,2502);
  assert.equal(large.patch.rows.find(r=>r.next===2502).text,"end");
  const typechange="0\t2\titem\x001\t0\titem\x00\x00"+
    "diff --git a/item b/item\ndeleted file mode 100644\nindex 1..0\n--- a/item\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-old1\n-old2\n"+
    "diff --git a/item b/item\nnew file mode 120000\nindex 0..2\n--- /dev/null\n+++ b/item\n@@ -0,0 +1 @@\n+target\n";
  const tc=parsePatch(typechange,"HEAD → 工作区");
  assert.deepEqual([tc.patch.added,tc.patch.removed],[1,2]);
  console.log("Git diff and Markdown preview passed");
}
test().finally(()=>fs.rmSync(root,{recursive:true,force:true}));
