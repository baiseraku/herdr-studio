const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {spawnSync}=require("node:child_process");
const src=name=>fs.readFileSync("mods/studio/"+name+".js","utf8")
  .replace(/^import .*$/gm,"").replaceAll("export ","");
const bundle=(names,bindings,outputs)=>new Function(...Object.keys(bindings),
  names.map(src).join("\n")+";return {"+outputs+"}")(...Object.values(bindings));

fs.mkdirSync(".cache",{recursive:true});
const root=fs.realpathSync(fs.mkdtempSync(path.resolve(".cache/branch-menu-"))),name="项目 A";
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
const clicks=new Map(),texts=[],styles=new WeakMap();
const space={id:"s1",name:"Demo",active:true};
let task;
function widget(){
  let id;
  const style={children:[]};
  const node=new Proxy({},{get:(_,method)=>(...args)=>{
    if(method==="child" && typeof args[0]==="string") texts.push(args[0]);
    if(method==="child") style.children.push(args[0]);
    if(method==="children") style.children.push(...args[0]);
    if(method==="bg" || method==="hover" || method==="rounded") style[method]=args[0];
    if(method==="id") id=args[0];
    if(method==="on_click") clicks.set(id,args[0]);
    if(method==="when" && args[0]) args[1](node);
    return node;
  }});
  styles.set(node,style);
  return node;
}
function checkHighlights() {
  const theme=()=>({selected:"selected",hover:"hover",popover:"popover",accent:"accent"});
  const {gitRow}=bundle(["branch_ui"],{theme,div:widget,h_flex:widget,v_flex:widget,icon:widget},"gitRow");
  const hoverBackground=style=>{
    const layer=widget();
    style.hover?.(layer);
    return styles.get(layer).bg;
  };
  const draw=(selected,choose)=>{
    const button=widget();
    const row=styles.get(gitRow({id:"sample",title:"feature",selected,choose,actions:[button]}));
    assert.equal(row.children.at(-1),button);
    const info=styles.get(row.children.at(-2));
    assert.equal(info.bg,undefined);
    assert.equal(info.hover,undefined,"the title must never paint a second background");
    return row;
  };
  const normal=draw(false,()=>{});
  assert.equal(hoverBackground(normal),"hover");
  assert.equal(hoverBackground(styles.get(normal.children.at(-1))),"popover");
  for(const choose of [null,()=>{}]) {
    const current=draw(true,choose);
    assert.equal(current.rounded,normal.rounded);
    assert.equal(current.bg,"selected");
    assert.equal(current.hover,undefined,"hover cannot override the current branch");
  }
  assert.equal(draw(false,null).hover,undefined,"disabled rows only highlight their buttons");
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
  checkHighlights();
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
  const state=new Map(),bar={},focus={tab:"a",pane:"one",terminal:"t1"};
  const host={
    spaces:()=>[{...space,machine}],focused:()=>focus,
    panes:()=>[{...focus,cwd:root,program:{shell:true}}],
    shared:k=>state.get(k),setShared:(k,v)=>state.set(k,JSON.parse(JSON.stringify(v))),
    agents:()=>[],checking:()=>false,host:()=>({visible:true})
  };
  cx.sleep=async()=>{};
  const status=bundle(["branch_status"],{...host,locate:gitAPI.locate},
    "gitScope,chooseRepo,watchGit,refreshGit,branchHeight");
  const api=bundle(["branch_visibility","branch_ui","branches"],{...host,...gitAPI,...status,theme:()=>({}),
    div:widget,h_flex:widget,v_flex:widget,icon:widget,closeOverlay(){},notify(){},
    InputState:{new:()=>input},Input:{new:widget},
    action:(id,glyph,label,tip,fn)=>{texts.push(label);clicks.set(id,(_,cx)=>fn(cx));return widget();}
  },"initBranches,branchMenu");
  const review=bundle(["review"],{...host,...status,locate:gitAPI.locate,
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
  const slot=status.gitScope().slot;
  state.set("studio.gitFolders",[{location:slot,name,tree:{path:second,source:repo+"/.git"}}]);
  const initial=await popup();
  assert.equal(initial.info.repo.cwd,repo);
  clicks.clear();
  api.branchMenu(initial);
  assert(texts.includes("Git 管理") && clicks.has("git-closed"));
  for(const id of ["git-worktrees","git-copy-path","git-follow"]) assert(!clicks.has(id));
  const panel={s:{changes:true},reviewTimer:true};
  async function checkReview(branch) {
    review.watchReview(panel,cx);
    await task;
    assert.equal(panel.s.info?.repo.cwd,repo,panel.s.error);
    assert.equal(panel.s.info.repo.branch,branch);
    assert.equal(panel.s.info.review.work[0].path,"example");
  }
  await checkReview("main");
  await select("heads/agent/图表");
  assert.equal(git("branch","--show-current"),"agent/图表");
  await check("agent/图表",repo);
  await checkReview("agent/图表");

  Object.assign(focus,b);
  assert.equal(status.gitScope().choice,undefined);
  status.chooseRepo(status.gitScope(),"second");
  await check("other",second);
  assert(!state.get("studio.gitFolders").some(item=>"tree" in item));
  status.chooseRepo(status.gitScope(),name);
  await check("agent/图表",repo);
  const fresh=await popup();
  input.set_value("feature/新");
  await click(fresh,"git-create",api);
  assert.equal(fresh.warning,null);
  Object.assign(focus,a);
  await check("feature/新",repo);
  await checkReview("feature/新");
  assert.equal(fs.readFileSync(example,"utf8"),"unsaved");

  git("branch","topic");
  const outdated=await popup();
  git("branch","-m","topic","renamed");
  await click(outdated,"ref-refs/heads/topic",api);
  assert.match(outdated.warning,/已变化/);
  assert(outdated.rows.some(r=>r.name==="renamed") && !outdated.rows.some(r=>r.name==="topic"),"failed switch refreshes rows");
  const hidden=await popup();
  await click(hidden,"close-refs/heads/renamed",api);
  assert.equal(git("branch","--show-current"),"feature/新");
  git("branch","-m","renamed","renamed-elsewhere");
  const history=await popup();
  await click(history,"git-closed",api);
  texts.length=0;
  await click(history,"restore-renamed",api);
  assert(texts.includes("移除记录"));
  texts.length=0;
  api.branchMenu(history);
  assert(texts.includes("还没有关闭的分支"));
  assert(git("branch","--list","renamed-elsewhere"));
  const closed=await popup();
  const refs=git("show-ref");
  await click(closed,"close-refs/heads/renamed-elsewhere",api);
  await click(closed,"git-closed",api);
  clicks.clear();
  texts.length=0;
  api.branchMenu(closed);
  assert(!texts.includes("删除") && !texts.includes("清理"));
  assert.deepEqual([...clicks.keys()].filter(id=>id.includes("renamed-elsewhere")),["restore-renamed-elsewhere"]);
  await click(closed,"restore-renamed-elsewhere",api);
  assert.equal(git("show-ref"),refs);
  assert.equal(git("branch","--show-current"),"feature/新");
  assert.equal(fs.readFileSync(example,"utf8"),"unsaved");
  const pending=await popup();
  input.set_value("cancelled");
  const switching=click(pending,"git-create",api);
  Object.assign(focus,b);
  await switching;
  assert.equal(git("branch","--list","cancelled"),"");
  await check("feature/新",repo);

  git("remote","add","origin","https://example.invalid/repo");
  git("update-ref","refs/remotes/origin/fix/view","HEAD");
  const remoteSearch=await popup();
  input.set_value("origin/fix/view");
  clicks.clear();
  api.branchMenu(remoteSearch);
  assert(!clicks.has("git-create"),"searching existing visible remote branch must not offer create");
  await select("remotes/origin/fix/view");
  await check("fix/view",repo);
  assert.equal(git("rev-parse","--abbrev-ref","@{u}"),"origin/fix/view");

  machine="lab";
  status.chooseRepo(status.gitScope(),name);
  await select("heads/main");
  await check("main",repo);
  assert.equal(git("branch","--show-current"),"main");
  assert.deepEqual(fs.readdirSync(root).sort(),["second",name]);
  console.log("Git menu, close and reopen, shared checkout, review and remote routing passed");
})().finally(()=>fs.rmSync(root,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1;});
