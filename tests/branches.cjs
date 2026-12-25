const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {spawnSync}=require("node:child_process");
const src=file=>fs.readFileSync("mods/studio/"+file+".js","utf8")
  .replace(/^import .*$/gm,"").replaceAll("export ","");
fs.mkdirSync(".cache",{recursive:true});
const root=fs.mkdtempSync(path.resolve(".cache/git-test-"));
const cwd=path.join(root,"项目 A");
const env={...process.env,GIT_CONFIG_GLOBAL:"/dev/null",GIT_CONFIG_NOSYSTEM:"1",
  GIT_AUTHOR_NAME:"Test",GIT_AUTHOR_EMAIL:"test@example.org",
  GIT_COMMITTER_NAME:"Test",GIT_COMMITTER_EMAIL:"test@example.org"};
for(const key of ["GIT_DIR","GIT_WORK_TREE","GIT_INDEX_FILE","GIT_COMMON_DIR"]) delete env[key];
const run=(command,args,at)=>{
  const r=spawnSync(command,args,{cwd:at,env,encoding:"utf8"});
  if(r.error)throw r.error;
  return {code:r.status,stdout:r.stdout,stderr:r.stderr};
};
const git=(...args)=>{
  const r=run("git",args,cwd);
  assert.equal(r.code,0,r.stderr);
  return r.stdout.trim();
};
let on=null,bridge=null;
const exec=async (cmd,args,options)=>{
  if(cmd==="/usr/bin/python3") {
    assert.equal(on,null);
    assert.equal(args[2],"/studio-test/mods/studio/git_mirror.py");
    return {code:0,stdout:JSON.stringify(bridge?bridge(args[3],JSON.parse(args[4])):{local:true})};
  }
  assert(!bridge,"Ferret calls must never use local Git");
  assert.equal(options.on,on);
  return run(cmd,args,options.cwd);
};
const api=new Function("exec","appHome",src("git")+";return {branches,dirty,locate,switchBranch}")(exec,()=>"/studio-test");
const scope={cwd:root,on:null};
let repo,rows;
const write=(file,text)=>fs.writeFileSync(path.join(cwd,file),text);
const get=file=>fs.readFileSync(path.join(cwd,file),"utf8");
async function read() {
  repo=(await api.locate(scope,"项目 A")).repo;
  rows=await api.branches(repo);
}
const change=(name,guard=()=>true)=>api.switchBranch(repo,rows.find(r=>r.name===name),guard);
(async()=>{
  fs.mkdirSync(cwd);
  git("init","-b","main");
  // Isolate parent-folder discovery from the enclosing checkout.
  env.GIT_CEILING_DIRECTORIES=path.dirname(root);
  fs.symlinkSync(cwd,path.join(root,"link"));
  assert.deepEqual((await api.locate(scope)).folders,["项目 A"]);
  await read();
  assert(rows[0].current && rows[0].unborn);
  write("doc","base");
  write(".gitignore","ignored\n");
  git("add","doc",".gitignore");
  git("commit","-m","base");
  git("switch","-c","topic");
  write("doc","other");
  git("commit","-am","other");
  git("switch","main");
  await read();
  assert.equal(repo.branch,"main");
  assert(!await api.dirty(repo));
  write("doc","local");
  assert(await api.dirty(repo));
  await assert.rejects(change("topic"),{message:"未提交文件\ndoc"});
  assert.equal(get("doc"),"local");
  assert.equal(git("branch","--show-current"),"main");
  write("doc","base");
  await assert.rejects(change("topic",()=>false),/对话/);
  assert.equal(git("branch","--show-current"),"main");
  await change("topic");
  assert.equal(get("doc"),"other");
  await assert.rejects(change("topic"),/已变化/);
  await read();
  for(const name of ["--force","@{-1}","bad name","a..b","HEAD"])
    await assert.rejects(api.switchBranch(repo,{name,create:true},()=>true),/分支/);
  await api.switchBranch(repo,{name:"fix/中文",create:true},()=>true);
  assert.equal(git("branch","--show-current"),"fix/中文");
  write("ignored","tracked");
  git("add","-f","ignored");
  git("commit","-m","add");
  git("switch","main");
  write("ignored","mine");
  await read();
  await assert.rejects(change("fix/中文"),{message:"未提交文件\nignored"});
  assert.equal(get("ignored"),"mine");
  git("remote","add","origin","https://example.invalid/example.git");
  git("update-ref","refs/remotes/origin/fix/demo","HEAD");
  git("symbolic-ref","refs/remotes/origin/HEAD","refs/remotes/origin/fix/demo");
  await read();
  assert(!rows.some(r=>r.name==="origin/HEAD"));
  await change("origin/fix/demo");
  assert.equal(git("branch","--show-current"),"fix/demo");
  assert.equal(git("rev-parse","--abbrev-ref","@{u}"),"origin/fix/demo");
  git("worktree","add",path.join(root,"other"),"topic");
  await read();
  assert(rows.find(r=>r.name==="topic").occupied);
  await assert.rejects(change("topic"),/其他目录检出/);
  git("switch","--detach");
  await read();
  assert.equal(repo.branch,null);
  assert.equal(repo.label,git("rev-parse","HEAD").slice(0,8));
  on=scope.on="test-machine";
  await read();
  await change("main");
  assert.equal(git("branch","--show-current"),"main");
  on=scope.on=null;
  let switches=0;
  const mirror={local:root,root:"/remote",binding:"bound",choice:"项目 A"};
  bridge=(dir,payload)=>{
    assert.equal(dir,root);
    assert.equal(payload.choice,mirror.choice);
    if(payload.op==="menu") return {mirror,repo:{cwd:"/remote/项目 A",gitDir:"/remote/项目 A/.git",
      head:"refs/heads/main",branch:"main",commit:"abc",dirty:true,
      refs:"refs/heads/main\tabc\t\t\t/remote/项目 A\nrefs/heads/next\tdef\t\t\t"}};
    assert.equal(payload.op,"switch");
    assert.equal(payload.expected.commit,"abc");
    assert.equal(payload.binding,mirror.binding);
    assert.equal(payload.row.oid,"def");
    switches++;
    return {mirror,switched:"next"};
  };
  repo=(await api.locate(scope,mirror.choice,true)).repo;
  rows=await api.branches(repo);
  assert(rows[0].current && await api.dirty(repo));
  await assert.rejects(change("next",()=>false),/对话/);
  assert.equal(switches,0);
  assert.equal(await change("next"),"next");
  assert.equal(switches,1);
  bridge=()=>({error:"远端连接不可用"});
  await assert.rejects(api.locate(scope),/远端连接/);
  console.log("Branch picker, switch, conflict, ignored files, tracking, worktree and detached HEAD passed");
})().finally(()=>fs.rmSync(root,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1;});
