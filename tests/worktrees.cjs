const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {spawnSync}=require("node:child_process");
const src=name=>fs.readFileSync("mods/studio/"+name+".js","utf8")
  .replace(/^import .*$/gm,"").replaceAll("export ","");
const bundle=(names,bindings,outputs)=>new Function(...Object.keys(bindings),
  names.map(src).join("\n")+";return {"+outputs+"}")(...Object.values(bindings));

fs.mkdirSync(".cache",{recursive:true});
const root=fs.realpathSync(fs.mkdtempSync(path.resolve(".cache/worktrees-"))),name="项目 A";
const repo=path.join(root,name),local={cwd:root,on:null};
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
  if(cmd==="/usr/bin/python3") {
    assert.equal(machine,null);
    assert(args[2].endsWith("/git_mirror.py"));
    return {code:0,stdout:'{"local":true}'};
  }
  assert.equal(opts.on,machine);
  return shell(cmd,args,opts.cwd);
};
const gitAPI=bundle(["git"],{exec,appHome:()=>"/test"},"locate,branches,dirty,localName,switchBranch");
const trees=bundle(["worktrees"],{exec,...gitAPI},"readTrees,newTree,prepareTree,selectBranchTree,locateTree");
const {readTrees,newTree,prepareTree}=trees;

const clicks=new Map(),runs=[],warnings=[];
const space={id:"s1",machine:null,name:"Demo",folder:root,tabs:[]};
let active=true,task;
function widget(){
  let id;
  const node=new Proxy({},{get:(_,method)=>(...args)=>{
    if(method==="id") id=args[0];
    if(method==="on_click") clicks.set(id,args[0]);
    if(method==="when" && args[0]) args[1](node);
    return node;
  }});
  return node;
}
const input={value:()=>input.text,set_value:v=>input.text=v,on(){},focus(){},release(){}};
const scope={space:space.id,key:"tab",on:null,choice:name};
const menu=bundle(["workspaces","tree_menu","launch","branches"],{...trees,spaces:()=>active?[space]:[],panes:()=>[],
  gitScope:()=>scope,branchHeight:380,shared:()=>null,theme:()=>({}),div:widget,h_flex:widget,v_flex:widget,icon:widget,programIcon:widget,
  knownAgents:async()=>[{installed:true,key:"demo",name:"Test",run:["demo","--flag"]}],
  closeOverlay(){},notify:e=>warnings.push(e),run:(...args)=>runs.push(args),
  InputState:{new:()=>input},Input:{new:widget},
  action:(id,glyph,label,tip,fn)=>{clicks.set(id,(_,cx)=>fn(cx));return widget();}
},"initLaunch,launchMenu,branchMenu");
const cx={focus_handle:()=>({focus(){}}),notify(){},spawn:f=>task=f(cx),timer:{after(){}}};
async function open() {
  const view={scope,rows:[],search:{value:()=>""},handle:cx.focus_handle(),info:{repo:{cwd:repo}}};
  await click(view,"git-worktrees");
  return view;
}
function click(view,id,api=menu) {
  clicks.clear();
  api.branchMenu(view);
  assert(clicks.has(id),id+" missing: "+(view.warning||view.flow?.treePicker?.error));
  clicks.get(id)({},cx);
  return task;
}

async function conversationBranches(linked) {
  const state=new Map(),bar={},focus={tab:"a",pane:"one",terminal:"t1"};
  const host={
    spaces:()=>[{...space,active:true}],focused:()=>focus,
    panes:()=>[{...focus,cwd:root,program:{agent:true}}],
    shared:k=>state.get(k),setShared:(k,v)=>state.set(k,JSON.parse(JSON.stringify(v))),
    agents:()=>[],checking:()=>false,host:()=>({visible:true})
  };
  cx.sleep=async()=>{};
  const status=bundle(["branch_status"],{...host,locate:trees.locateTree},
    "gitScope,chooseRepo,watchGit,refreshGit,branchHeight");
  const api=bundle(["branches"],{...gitAPI,...trees,...status,theme:()=>({}),
    div:widget,h_flex:widget,v_flex:widget,icon:widget,closeOverlay(){},notify(){},
    InputState:{new:()=>input},Input:{new:widget},
    action:(id,glyph,label,tip,fn)=>{clicks.set(id,(_,cx)=>fn(cx));return widget();}
  },"initBranches,branchMenu");
  const review=bundle(["review"],{...host,...status,locate:trees.locateTree,
    appHome:()=>process.cwd(),readTextFile:file=>fs.readFileSync(file,"utf8"),
    exec:async(cmd,args,opts)=>shell(cmd,args,opts.cwd)
  },"watchReview");
  async function popup() {
    const view={};
    api.initBranches(view,{key:status.gitScope().key},cx);
    await task;
    return view;
  }
  async function check(branch,dir) {
    status.watchGit(bar,cx);
    await task;
    assert.equal(bar.gitInfo.repo?.label,branch,bar.gitInfo.error);
    assert.equal(bar.gitInfo.repo.cwd,dir);
  }
  const a={...focus},b={tab:"b",pane:"two",terminal:"t2"};
  const select=async ref=>{
    const view=await popup();
    await click(view,"ref-refs/"+ref,api);
    assert.equal(view.warning,null);
  };
  const start=await popup();
  await click(start,"repo-"+start.info.folders.indexOf(name),api);
  await check("main",repo);
  const old=status.gitScope().key;
  await select("heads/agent/图表");
  assert.notEqual(status.gitScope().key,old);
  await check("agent/图表",linked);
  const panel={s:{changes:true},reviewTimer:true};
  review.watchReview(panel,cx);
  await task;
  assert.equal(panel.s.info?.repo.cwd,linked,panel.s.error);
  assert.deepEqual(panel.s.info.review.work,[]);
  focus.pane="split";
  focus.terminal="t3";
  assert.equal(status.gitScope().tree,undefined);
  status.chooseRepo(status.gitScope(),name);
  await check("main",repo);
  Object.assign(focus,a);
  focus.terminal="replacement";
  assert.equal(status.gitScope().tree,undefined);
  Object.assign(focus,a);
  await check("agent/图表",linked);
  Object.assign(focus,b);
  assert.equal(status.gitScope().choice,undefined);
  status.chooseRepo(status.gitScope(),name);
  await check("main",repo);
  git("branch","topic");
  const outdated=await popup();
  git("branch","-m","topic","renamed");
  await click(outdated,"ref-refs/heads/topic",api);
  assert(outdated.warning);
  assert(!fs.existsSync(repo+"-topic"));
  git("branch","-m","renamed","topic");
  await select("heads/topic");
  const topic=repo+"-topic";
  await check("topic",topic);
  assert.equal(git("-C",topic,"branch","--show-current"),"topic");
  fs.writeFileSync(path.join(topic,"example"),"topic work");
  const fresh=await popup();
  input.set_value("feature/新");
  await click(fresh,"git-create",api);
  assert.equal(fresh.warning,null);
  await check("feature/新",repo+"-feature-新");
  assert.equal(fs.readFileSync(path.join(topic,"example"),"utf8"),"topic work");
  Object.assign(focus,a);
  await check("agent/图表",linked);
  let copied;
  cx.write_to_clipboard=text=>copied=text;
  await click(await popup(),"git-copy-path",api);
  assert.equal(copied,linked);
  await click(await popup(),"git-follow",api);
  await check("main",repo);
  review.watchReview(panel,cx);
  await task;
  assert.equal(panel.s.info?.repo.cwd,repo,panel.s.error);
  assert.equal(panel.s.info.review.work[0].path,"example");
  git("remote","add","origin","https://example.invalid/repo");
  git("update-ref","refs/remotes/origin/fix/view","HEAD");
  await select("remotes/origin/fix/view");
  await check("fix/view",repo+"-fix-view");
  assert.equal(git("-C",repo+"-fix-view","rev-parse","--abbrev-ref","@{u}"),"origin/fix/view");
  const pending=await popup();
  input.set_value("cancelled");
  const switching=click(pending,"git-create",api);
  Object.assign(focus,b);
  await switching;
  assert(!fs.existsSync(repo+"-cancelled"));
  await check("feature/新",repo+"-feature-新");
  git("worktree","remove",repo+"-feature-新");
  const gone=await popup();
  assert.match(gone.warning,/跟随终端/);
  await click(gone,"git-follow",api);
  await check("main",repo);
  assert.equal(git("branch","--show-current"),"main");
  assert.equal(fs.readFileSync(path.join(repo,"example"),"utf8"),"unsaved");
  assert.equal(runs.length,2,"a branch pick must not start or replace a conversation");
  console.log("Per-agent branch menus, status, review, remote tracking, stale popup and recovery passed");
}

(async()=>{
  assert.deepEqual((await readTrees(local)).folders,[]);
  fs.mkdirSync(repo);
  git("init","-b","main");
  await assert.rejects(readTrees(local,name),/首次/);
  fs.writeFileSync(path.join(repo,"example"),"base");
  git("add","example");
  git("commit","-m","initial");
  fs.writeFileSync(path.join(repo,"example"),"unsaved");
  fs.mkdirSync(path.join(root,"second"));
  assert.equal(shell("git",["init","-b","main"],path.join(root,"second")).code,0);
  const folders=(await readTrees(local)).folders;
  assert.deepEqual(folders,["second",name]);
  const info=await readTrees(local,name);
  for(const bad of ["","-force","HEAD","../escape","a b","@{-1}"])
    assert.throws(()=>newTree(info,bad),/无效/);
  const blocked=newTree(info,"reserved");
  fs.mkdirSync(blocked.path);
  await assert.rejects(prepareTree(blocked,()=>true),/目录已存在/);
  const stale=newTree(info,"later");
  await assert.rejects(prepareTree(stale,()=>false),/关闭/);
  assert.equal(fs.existsSync(stale.path),false);
  const branch="agent/图表";
  const ordinary={};
  menu.initLaunch(ordinary,{space:space.id,machine:null},cx);
  await task;
  menu.launchMenu(ordinary);
  assert(clicks.has("launch-demo"));
  assert(!clicks.has("launch-tree"),"ordinary launch must not show worktrees");
  clicks.clear();
  const menu1=await open();
  assert.equal(menu1.flow.folder,repo);
  input.set_value(branch);
  await click(menu1,"tree-new");
  assert.equal(menu1.flow.tree.path,repo+"-agent-图表");
  assert.equal(fs.existsSync(menu1.flow.tree.path),false,"selection should be read-only");
  await click(menu1,"launch-demo");
  assert.deepEqual(warnings,[]);
  const linked=menu1.flow.tree.path;
  assert.deepEqual(runs,[["tab.new",{space:space.id,folder:linked,argv:["demo","--flag"]}]]);
  assert.equal(git("branch","--show-current"),"main");
  assert.equal(git("-C",linked,"branch","--show-current"),branch);
  assert.equal(fs.readFileSync(path.join(repo,"example"),"utf8"),"unsaved");
  assert.equal(fs.readFileSync(path.join(linked,"example"),"utf8"),"base");
  const fromLinked=await readTrees({cwd:linked,on:null});
  assert.equal(newTree(fromLinked,"two").path,repo+"-two");
  assert.throws(()=>newTree(fromLinked,branch),/已有工作树/);
  space.folder=repo;
  const menu2=await open();

  await click(menu2,"tree-select-1");
  await click(menu2,"launch-terminal");
  assert.deepEqual(runs.at(-1),["tab.new",{space:space.id,folder:linked}]);
  const menu3=await open();
  await click(menu3,"tree-select-1");
  await click(menu3,"launch-tree");
  await click(menu3,"tree-back");
  assert.equal(menu3.flow,null);
  assert.equal(runs.length,2);
  menu3.mirror={};
  clicks.clear();
  menu.branchMenu(menu3);
  assert(!clicks.has("git-worktrees"));
  await conversationBranches(linked);
  git("commit","-am","changed source");
  await assert.rejects(prepareTree(stale,()=>true),/变化/);
  assert.equal(fs.existsSync(stale.path),false);
  machine="lab";
  const remote=await readTrees({cwd:repo,on:machine});
  const other=newTree(remote,"remote/test");
  assert.equal(await prepareTree(other,()=>true),other.path);
  machine=null;
  fs.mkdirSync(path.join(repo,".ferret"));
  fs.writeFileSync(path.join(repo,".ferret","binding.json"),"{}");
  await assert.rejects(readTrees(local,name),/Ferret/);
  console.log("Worktree creation, reuse, launch, multiple repos, stale HEAD, isolation and routing passed");
})().finally(()=>fs.rmSync(root,{recursive:true,force:true}));
