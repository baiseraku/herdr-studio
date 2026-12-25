const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {spawnSync}=require("node:child_process");
const src=name=>fs.readFileSync("mods/studio/"+name+".js","utf8")
  .replace(/^import .*$/gm,"").replaceAll("export ","");
const bundle=(names,bindings,outputs)=>new Function(...Object.keys(bindings),
  names.map(src).join("\n")+";return {"+outputs+"}")(...Object.values(bindings));

fs.mkdirSync(".cache",{recursive:true});
const root=fs.realpathSync(fs.mkdtempSync(path.resolve(".cache/agent-branches-"))),name="项目 A";
const repo=path.join(root,name);
const env={...process.env,GIT_CONFIG_GLOBAL:"/dev/null",GIT_CONFIG_NOSYSTEM:"1",
  GIT_CEILING_DIRECTORIES:path.dirname(root),GIT_AUTHOR_NAME:"Test",GIT_AUTHOR_EMAIL:"test@example.org",
  GIT_COMMITTER_NAME:"Test",GIT_COMMITTER_EMAIL:"test@example.org"};
for(const key of ["GIT_DIR","GIT_WORK_TREE","GIT_INDEX_FILE","GIT_COMMON_DIR"]) delete env[key];
function shell(cmd,args,cwd) {
  const r=spawnSync(cmd,args,{env,cwd,encoding:"utf8"});
  if(r.error) throw r.error;
  return {code:r.status,stdout:r.stdout,stderr:r.stderr};
}
function git(...args) {
  const r=shell("git",args,repo);
  assert.equal(r.code,0,r.stderr);
  return r.stdout.trim();
}
let machine=null;
const exec=async (cmd,args,opts)=>{
  if(args[2]==="-c") {
    assert.equal(opts.on,machine);
    return shell(cmd,args,opts.cwd);
  }
  if(cmd==="/usr/bin/python3") {
    assert.equal(machine,null);
    assert(args[2].endsWith("/git_mirror.py"));
    return {code:0,stdout:'{"local":true}'};
  }
  assert.equal(opts.on,machine);
  assert(!args.includes("worktree"));
  return shell(cmd,args,opts.cwd);
};
const gitAPI=bundle(["git"],{exec,appHome:()=>"/test"},"locate,branches,dirty,localName,switchBranch");
const clicks=new Map(),texts=[];
const space={id:"s1",name:"Demo",active:true};
let task;
function widget(){
  let id;
  const node=new Proxy({},{get:(_,method)=>(...args)=>{
    if(method==="child" && typeof args[0]==="string") texts.push(args[0]);
    if(method==="id") id=args[0];
    if(method==="on_click") clicks.set(id,args[0]);
    if(method==="when" && args[0]) args[1](node);
    return node;
  }});
  return node;
}
const input={value:()=>input.text,set_value:v=>input.text=v,on(){},focus(){},release(){}};
const cx={focus_handle:()=>({focus(){}}),notify(){},spawn:f=>task=f(cx),timer:{after(){}}};
function click(view,id,api) {
  clicks.clear();
  api.branchMenu(view);
  assert(clicks.has(id),id+" missing: "+view.warning);
  clicks.get(id)({},cx);
  return task;
}

(async()=>{
  fs.mkdirSync(repo);
  git("init","-b","main");
  const example=path.join(repo,"example");
  fs.writeFileSync(example,"base");
  git("add","example");
  git("commit","-m","initial");
  git("branch","agent/图表");
  fs.writeFileSync(example,"unsaved");
  const second=path.join(root,"second");
  fs.mkdirSync(second);
  assert.equal(shell("git",["init","-b","other"],second).code,0);
  const state=new Map(),opened=[],runs=[],alerts=[];
  let now=1000,collect,layout="ready";
  let live=[],extra=[];
  const focus={tab:"one",pane:"first",terminal:"t1"};
  const host={
    spaces:()=>[{...space,machine,tabs:[{id:"one"}],folder:root}],focused:()=>focus,
    panes:()=>[{...focus,cwd:root,program:{agent:true}},...extra],
    terminals:()=>live,machines:()=>[{name:machine,layout}],
    shared:k=>state.get(k),setShared:(k,v)=>state.set(k,structuredClone(v)),
    agents:()=>[],checking:()=>false,host:()=>({visible:true}),Date:{now:()=>now},
    appHome:()=>process.cwd(),readTextFile:f=>fs.readFileSync(f,"utf8"),exec,
    knownAgents:async({on})=>{
      assert.equal(on,machine);
      return [{installed:true,key:"test",name:"Test",run:["example","--dev"]}];
    },
    theme:()=>({}),div:widget,h_flex:widget,v_flex:widget,icon:widget,programIcon:widget,
    run:(cmd,args)=>runs.push([cmd,args]),notify:m=>alerts.push(m),
    closeOverlay(){},openOverlay:spec=>opened.push(spec.props),
    InputState:{new:()=>input},Input:{new:widget},
    action:(id,glyph,label,tip,fn)=>{clicks.set(id,(_,cx)=>fn(cx));return widget();}
  };
  const jobs=bundle(["agent_branch"],host,"prepareBranch,branchJob,observeBranches,startCollection");
  const status=bundle(["branch_status"],host,"gitScope,chooseRepo,refreshGit,branchHeight");
  const launch=bundle(["workspaces","launch"],{...host,...jobs},"initLaunch,launchMenu,launchTarget,workspaceFolder");
  const api=bundle(["branches"],{...host,...gitAPI,...status,...jobs,...launch},"initBranches,branchMenu");
  const view={};
  cx.timer.every=(ms,fn)=>{assert.equal(ms,60000);collect=async()=>{now+=61000;fn(cx);await task;};return {};};
  jobs.startCollection(view,cx);
  const observe=async()=>{jobs.observeBranches(view,cx);await task;};
  async function popup(options={key:status.gitScope().key}) {
    const menu={};
    api.initBranches(menu,options,cx);
    await task;
    if(menu.picker) await click(menu,"repo-"+menu.info.folders.indexOf(name),api);
    assert.equal(menu.info?.repo.cwd,repo,menu.warning);
    return menu;
  }
  async function choose(menu,ref) {
    if(ref.startsWith("refs/")) await click(menu,"ref-"+ref,api);
    else {input.set_value(ref);await click(menu,"git-create",api);}
    assert(menu.flow?.loaded,menu.warning);
    assert(!menu.flow.started);
  }
  async function start(menu) {
    await click(menu,"launch-test",api);
    assert(!menu.flow.error,menu.flow.error);
    assert.deepEqual(runs.at(-1)[1].argv,["example","--dev"]);
    return runs.at(-1)[1].folder;
  }
  const initial=await popup();
  await choose(initial,"ui/card");
  assert(!git("branch","--list","ui/card"));
  await click(initial,"branch-back",api);
  assert.equal(initial.flow,null);
  await choose(initial,"ui/card");
  const first=await start(initial);
  assert.deepEqual(runs[0],["tab.new",{space:space.id,folder:first,argv:["example","--dev"]}]);
  assert.equal(git("-C",first,"branch","--show-current"),"ui/card");
  assert.equal(fs.readFileSync(path.join(first,"example"),"utf8"),"base");
  assert.equal(git("branch","--show-current"),"main");
  assert.equal(fs.readFileSync(example,"utf8"),"unsaved");
  extra=[{tab:"a",terminal:"a",cwd:first}];
  await observe();
  assert.equal(launch.workspaceFolder({id:"s",tabs:[{id:"a"}]},extra),repo);
  const taken=await popup();
  clicks.clear();
  api.branchMenu(taken);
  assert(!clicks.has("ref-refs/heads/ui/card"));
  assert(texts.includes("对话使用中"));
  assert.equal(runs.length,1);

  const plus={};
  launch.initLaunch(plus,{space:space.id,machine},cx);
  await task;
  launch.launchMenu(plus);
  clicks.get("launch-branch")();
  assert.equal(opened[0].workspace.folder,root);
  const next=await popup(opened[0]);
  await choose(next,"refs/heads/agent/图表");
  const secondDir=await start(next);
  assert.notEqual(secondDir,first);
  assert.equal(git("-C",secondDir,"branch","--show-current"),"agent/图表");
  for(const [dir,file] of [[first,"ui"],[secondDir,"api"]]) {
    fs.writeFileSync(path.join(dir,file),file);
    git("-C",dir,"add",file);
    git("-C",dir,"commit","-m",file);
  }
  assert(!fs.existsSync(path.join(first,"api")) && !fs.existsSync(path.join(secondDir,"ui")));
  assert.equal(git("branch","--show-current"),"main");
  await collect();
  assert(fs.existsSync(first) && fs.existsSync(secondDir));
  git("merge","--no-ff","ui/card","-m","merged");
  await collect();
  assert(fs.existsSync(first),"active pane");
  extra=[];
  live=[{address:"a",state:"live",cwd:root}];
  await observe();
  await collect();
  assert(fs.existsSync(first),"parked terminal");
  live=[];
  await observe();
  layout="unavailable";
  await collect();
  assert(fs.existsSync(first),"offline host");
  layout="ready";
  git("worktree","lock",first);
  await collect();
  assert(fs.existsSync(first),"locked");
  git("worktree","unlock",first);
  fs.writeFileSync(path.join(first,"ui"),"modified");
  await collect();
  assert(fs.existsSync(first),"uncommitted");
  git("-C",first,"update-index","--assume-unchanged","ui");
  await collect();
  assert(fs.existsSync(first),"assume unchanged");
  git("-C",first,"update-index","--no-assume-unchanged","ui");
  fs.writeFileSync(path.join(first,"ui"),"ui");
  const scratch=path.join(first,"scratch");
  fs.writeFileSync(scratch,"draft");
  await collect();
  assert(fs.existsSync(scratch),"untracked");
  fs.appendFileSync(path.join(repo,".git/info/exclude"),"\nscratch\n");
  assert.equal(git("-C",first,"status","--porcelain"),"");
  await collect();
  assert(fs.existsSync(scratch),"ignored");
  fs.unlinkSync(scratch);
  const admin=git("-C",first,"rev-parse","--absolute-git-dir");
  const marker=path.join(admin,"herdr-studio.json");
  fs.renameSync(marker,marker+".saved");
  await collect();
  assert(fs.existsSync(first),"missing ownership marker");
  fs.renameSync(marker+".saved",marker);
  const shellProcess=require("node:child_process").spawn("/bin/sleep",["40"],{cwd:first});
  try {
    await collect();
    assert(fs.existsSync(first),"external working directory");
  } finally {
    shellProcess.kill();
    await new Promise(resolve=>shellProcess.once("exit",resolve));
  }
  await collect();
  assert(!fs.existsSync(first),"merged, clean and closed");
  assert(git("branch","--list","ui/card"));
  assert(fs.existsSync(secondDir),"unmerged");
  const again=await popup();
  await choose(again,"refs/heads/agent/图表");
  assert.equal(await start(again),secondDir);
  const stale=await popup();
  await choose(stale,"outdated");
  git("commit","--allow-empty","-m","new HEAD");
  await click(stale,"launch-test",api);
  assert.match(stale.flow.error,/变化/);
  assert.equal(git("branch","--list","outdated"),"");
  git("remote","add","origin","https://example.invalid/repo");
  git("update-ref","refs/remotes/origin/fix/test","HEAD");
  machine="lab";
  const remote=await popup();
  await choose(remote,"refs/remotes/origin/fix/test");
  const tracked=await start(remote);
  assert.equal(git("-C",tracked,"rev-parse","--abbrev-ref","@{u}"),"origin/fix/test");
  assert.equal(git("branch","--show-current"),"main");
  assert.equal(fs.readFileSync(example,"utf8"),"unsaved");
  assert.deepEqual(alerts,[]);
  console.log("Independent Agent checkouts, workspace and branch menus, reuse, tracking and guarded post-merge cleanup passed");
})().finally(()=>fs.rmSync(root,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1;});
