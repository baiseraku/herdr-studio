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
const gitAPI=bundle(["git"],{exec,appHome:()=>"/test"},"locate,childRepos,branches,dirty,localName,switchBranch");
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
    panes:()=>[{...focus,cwd:focus.cwd||root,program:{agent:true}},...extra],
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
  const jobs=bundle(["agent_branch"],host,"prepareBranch,abandonBranch,observeBranches,startCollection");
  const status=bundle(["branch_status"],host,"gitScope,chooseRepo,refreshGit,branchHeight");
  const launch=bundle(["workspaces","launch"],{...host,...jobs,childRepos:gitAPI.childRepos},"initLaunch,launchMenu,launchTarget,workspaceFolder");
  const api=bundle(["branch_visibility","branch_ui","branches"],{...host,...gitAPI,...status,...jobs,...launch},"initBranches,branchMenu");
  const view={};
  cx.timer.every=(ms,fn)=>{assert.equal(ms,60000);collect=async()=>{now+=61000;fn(cx);await task;};return {};};
  jobs.startCollection(view,cx);
  const observe=async()=>{jobs.observeBranches(view,cx);await task;};
  async function popup(options={key:status.gitScope().key}) {
    const menu={};
    api.initBranches(menu,options,cx);
    await task;
    if(menu.picker) await click(menu,"repo-"+menu.info.folders.indexOf(name),api);
    assert.equal(menu.info?.repo.cwd,focus.cwd||repo,menu.warning);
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
  // Hide across worktrees, search and the workspace launcher without
  // affecting refs, terminals, dirty files, or another machine's repository.
  git("update-ref","refs/remotes/origin/ui/card","HEAD");
  const beforeClose=git("show-ref");
  const manage=await popup();
  await click(manage,"close-refs/heads/ui/card",api);
  assert.equal(runs.length,1);
  assert.equal(git("show-ref"),beforeClose);
  assert.equal(fs.readFileSync(example,"utf8"),"unsaved");
  assert(fs.existsSync(first));
  assert(!clicks.has("close-refs/heads/main"));
  const draw=menu=>{
    clicks.clear();
    texts.length=0;
    api.branchMenu(menu);
  };
  const hidden=menu=>{
    draw(menu);
    assert(!clicks.has("ref-refs/heads/ui/card"));
    assert(!texts.includes("origin/ui/card"));
    assert(!texts.includes("ui/card"));
  };
  hidden(manage);
  input.set_value("ui/card");
  hidden(manage);
  assert(!clicks.has("git-create"));
  input.set_value("origin/ui/card");
  hidden(manage);
  assert(!clicks.has("git-create"));
  const add=await popup({workspace:{spaceId:space.id,machine,folder:repo}});
  hidden(add);
  assert(!clicks.has("git-closed"));
  machine="lab";
  const otherHost=await popup();
  draw(otherHost);
  assert(clicks.has("ref-refs/heads/ui/card"));
  machine=null;
  focus.cwd=first;
  const fromLinked=await popup();
  hidden(fromLinked);
  assert(texts.includes("分支已关闭"));
  await click(fromLinked,"git-closed",api);
  draw(fromLinked);
  assert(texts.includes("已关闭分支") && texts.includes("ui/card"));
  assert(!clicks.has("ref-refs/heads/main"));
  assert(!clicks.has("delete-ui/card") && !clicks.has("manage-ui/card"));
  assert(clicks.has("restore-ui/card"));
  input.set_value("no match");
  draw(fromLinked);
  assert(texts.includes("没有匹配的已关闭分支") && !clicks.has("git-create"));
  input.set_value("card");
  await click(fromLinked,"restore-ui/card",api);
  draw(fromLinked);
  assert(texts.includes("没有匹配的已关闭分支"));
  await click(fromLinked,"git-closed",api);
  draw(fromLinked);
  assert(clicks.has("ref-refs/heads/ui/card"));
  assert(texts.includes("origin/ui/card"));
  assert.equal(git("show-ref"),beforeClose);
  assert.equal(runs.length,1);
  delete focus.cwd;
  const taken=await popup();
  clicks.clear();
  api.branchMenu(taken);
  assert(clicks.has("ref-refs/heads/ui/card") && clicks.has("ref-refs/heads/main"));
  assert(texts.includes("共享目录") && texts.includes("当前 · 共享目录"));
  const jobsNow=()=>Object.values(state.get("studio.agentBranches"));
  const firstLease=jobsNow()[0].job.lease;
  fs.writeFileSync(path.join(first,"shared-edit"),"pending");
  await choose(taken,"refs/heads/ui/card");
  assert.equal(await start(taken),first);
  assert(texts.includes("同一分支的对话共享文件和未提交的修改"));
  assert.equal(fs.readFileSync(path.join(runs.at(-1)[1].folder,"shared-edit"),"utf8"),"pending");
  fs.unlinkSync(path.join(first,"shared-edit"));
  assert.notEqual(jobsNow()[0].job.lease,firstLease);
  assert.deepEqual(jobsNow()[0].owners,["a"]);
  extra.push({tab:"b",terminal:"b",cwd:first});
  await observe();
  assert.deepEqual(jobsNow()[0].owners,["a","b"]);
  // A second launch from the managed directory must also reuse that checkout.
  focus.cwd=first;
  const same=await popup();
  await choose(same,"refs/heads/ui/card");
  assert.equal(await start(same),first);
  const primary=await popup();
  await choose(primary,"refs/heads/main");
  assert.equal(await start(primary),repo);
  delete focus.cwd;
  const current=await popup();
  await choose(current,"refs/heads/main");
  assert.equal(await start(current),repo);
  assert.equal(jobsNow().length,1);
  assert.equal(git("worktree","list","--porcelain").match(/^worktree /gm).length,2);
  assert.deepEqual(jobsNow()[0].owners,["a","b"]);

  // The first pane has entered A. The workspace must still offer sibling B.
  focus.cwd=repo;
  const chooseFolder=async (folder,rootPath=root)=>{
    const menu={};
    launch.initLaunch(menu,{space:space.id,machine},cx);
    await task;
    const draw=()=>{clicks.clear();texts.length=0;launch.launchMenu(menu);};
    draw();
    assert(clicks.has("launch-repo"),"missing repository picker");
    clicks.get("launch-repo")({},cx);
    await task;
    draw();
    assert.equal(menu.root,rootPath);
    assert(texts.includes("工作区根目录"));
    assert(!texts.includes("alias"));
    assert.equal(texts.includes("nested"),rootPath===repo);
    const index=folder===rootPath?0:menu.picker.names.indexOf(path.basename(folder))+1;
    assert(index || folder===rootPath);
    clicks.get("launch-folder-"+index)({},cx);
    draw();
    assert.equal(menu.folder,folder);
    assert(texts.includes(folder));
    return menu;
  };
  fs.symlinkSync(repo,path.join(root,"alias"));
  git("init","-b","inner",path.join(repo,"nested"));
  await chooseFolder(second);
  clicks.get("launch-test")({},cx);
  assert.deepEqual(runs.pop(),["tab.new",{space:space.id,folder:second,argv:["example","--dev"]}]);
  await chooseFolder(second);
  clicks.get("launch-branch")();
  const chosen=opened.pop();
  assert.equal(chosen.workspace.folder,second);
  const branchView={};
  api.initBranches(branchView,chosen,cx);
  await task;
  assert.equal(branchView.info.repo.branch,"other");
  assert.equal(focus.cwd,repo);
  assert.equal(git("branch","--show-current"),"main");
  await chooseFolder(root);
  clicks.get("launch-terminal")();
  assert.deepEqual(runs.pop(),["tab.new",{space:space.id,folder:root}]);
  // Even a Git root can contain another directly checked-out repository.
  state.set("studio.workspaceRoots",{s1:{titleFolder:repo,folder:root}});
  await chooseFolder(path.join(repo,"nested"),repo);
  clicks.get("launch-terminal")();
  assert.equal(runs.pop()[1].folder,path.join(repo,"nested"));
  state.delete("studio.workspaceRoots");
  delete focus.cwd;
  fs.unlinkSync(path.join(root,"alias"));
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
  assert(fs.existsSync(first),"active panes");
  extra.shift();
  await observe();
  await collect();
  assert.deepEqual(jobsNow().find(e=>e.job.folder===first).owners,["b"]);
  assert(fs.existsSync(first),"second conversation still active");
  extra=[];
  live=[{address:"b",state:"live",cwd:root}];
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
    const shared=await popup();
    await choose(shared,"refs/heads/ui/card");
    assert.equal(await start(shared),first);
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
  const unmanaged=path.join(root,"external");
  git("worktree","add","-b","external",unmanaged);
  const external=await popup();
  await choose(external,"refs/heads/external");
  assert.equal(await start(external),unmanaged);
  assert(!jobsNow().some(e=>e.job.folder===unmanaged));
  const moved=await popup();
  await choose(moved,"refs/heads/external");
  git("-C",unmanaged,"switch","-c","other-topic");
  const count=runs.length;
  await click(moved,"launch-test",api);
  assert.match(moved.flow.error,/变化/);
  assert.equal(runs.length,count);
  const stale=await popup();
  await choose(stale,"outdated");
  git("commit","--allow-empty","-m","new HEAD");
  await click(stale,"launch-test",api);
  assert.match(stale.flow.error,/变化/);
  assert.equal(git("branch","--list","outdated"),"");
  git("remote","add","origin","https://example.invalid/repo");
  git("update-ref","refs/remotes/origin/fix/test","HEAD");
  machine="lab";
  await chooseFolder(repo);
  clicks.get("launch-terminal")();
  assert.deepEqual(runs.pop(),["tab.new",{space:space.id,folder:repo}]);
  const remote=await popup();
  await choose(remote,"refs/remotes/origin/fix/test");
  const tracked=await start(remote);
  assert.equal(git("-C",tracked,"rev-parse","--abbrev-ref","@{u}"),"origin/fix/test");
  assert.equal(git("branch","--show-current"),"main");
  assert.equal(fs.readFileSync(example,"utf8"),"unsaved");
  // Re-adopt valid Studio marker when frontend lost prior record.
  machine=null;
  state.set("studio.agentBranches",{});
  const readopt=await popup();
  await choose(readopt,"refs/heads/agent/图表");
  assert.equal(await start(readopt),secondDir);
  assert(jobsNow().some(e=>e.job.folder===secondDir),"re-adopted marker must be registered");
  // Allow launching main when root is checked out on a non-main branch.
  git("checkout","--","example");
  git("switch","-c","feature-root");
  const launchMain=await popup();
  await choose(launchMain,"refs/heads/main");
  const mainWorktree=await start(launchMain);
  assert.equal(git("-C",mainWorktree,"branch","--show-current"),"main");
  assert.equal(jobsNow().find(e=>e.job.folder===mainWorktree).job.base,null);
  assert.equal(await jobs.abandonBranch(mainWorktree,null),true);
  assert(!fs.existsSync(mainWorktree),"abandoned fresh worktree must be removed");
  assert.deepEqual(alerts,[]);
  console.log("Independent Agent checkouts, shared branch conversations, workspace and branch menus, reuse, tracking and guarded post-merge cleanup passed");
})().finally(()=>fs.rmSync(root,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1;});
