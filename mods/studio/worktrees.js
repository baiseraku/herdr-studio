import { exec } from "herdr";
import { localName, locate } from "./git.js";

const stale="仓库、分支或提交已变化，请重新选择工作树";
const mirror="Ferret 镜像不能直接作为独立工作树，请在仓库所在机器操作";
const badPath=path=>!path?.startsWith("/") || /[\r\n\0\uFFFD]/.test(path);

async function command(scope,argv,write=false) {
  let result;
  try {
    result=await exec("git",["--no-pager","--no-optional-locks","-c","core.fsmonitor=false",...argv],
      {cwd:scope.cwd,on:scope.on,timeout:write?120000:12000});
  } catch {
    throw Error(write?"创建结果未确认，请重新查看工作树列表":"无法运行 Git，请检查目录、权限和连接");
  }
  if(result.code!==0) {
    if(/already exists|已存在/i.test(result.stderr)) throw Error("分支或目录已存在，请更换名称");
    if(/permission denied|权限不足/i.test(result.stderr)) throw Error("没有写入权限");
    if(argv[0]==="check-ref-format") throw Error("分支名无效");
    const detail=result.stderr.trim().split("\n")[0].slice(0,180);
    throw Error(detail || (write?"创建失败，请重新查看工作树列表":"读取工作树失败"));
  }
  return result.stdout.replace(/\r?\n$/,"");
}

// Keep path bytes out of the shell program. A new tree must never take over
// even an empty folder or a dangling symlink. The mirror parent is protected
// as well when a workspace contains several repositories.
async function checkPath(scope,path,create=false) {
  if(badPath(path)) throw Error("无法识别工作树路径");
  const script=`
    if [ "$2" = create ]; then
      if [ -e "$1" ] || [ -L "$1" ]; then exit 3; fi
      cd -P "\${1%/*}/" || exit 1
      [ -w . ] || exit 1
    else
      cd -P "$1" || exit 1
    fi
    while :; do
      if [ -f .ferret/binding.json ] || [ -f .ferret/meta.json ]; then exit 2; fi
      [ "$PWD" = / ] && exit 0
      cd -P .. || exit 1
    done`;
  const result=await exec("sh",["-c",script,"studio",path,create?"create":"read"],
    {on:scope.on,timeout:5000}).catch(()=>null);
  if(result?.code===3) throw Error("目标目录已存在，请更换分支名");
  if(result?.code===2) throw Error(mirror);
  if(result?.code!==0) throw Error("无法访问工作树目录，请检查路径和权限");
}

function parseList(raw) {
  if(!raw.endsWith("\0\0")) throw Error("工作树列表不完整");
  return raw.slice(0,-2).split("\0\0").map(item=>{
    const fields=item.split("\0");
    const value=key=>fields.find(x=>x.startsWith(key+" "))?.slice(key.length+1);
    const path=value("worktree"),oid=value("HEAD"),branch=value("branch")?.replace(/^refs\/heads\//,"");
    const disabled=fields.includes("bare") || fields.some(s=>/^prunable(?: |$)/.test(s)) || badPath(path);
    return {path,oid,branch,disabled,label:branch||oid?.slice(0,8)||"无分支"};
  });
}

async function identity(at) {
  const output=await command(at,["rev-parse","--path-format=absolute","--show-toplevel","--git-common-dir"]);
  const [path,common,...extra]=output.split(/\r?\n/);
  if(extra.length || path!==at.cwd || badPath(common)) throw Error(stale);
  return common;
}

// The saved path is a selection, not authority to inspect an arbitrary folder.
// Resolve it against the original repo every time, including for diff requests.
export async function locateTree(scope,choice,details=false,binding,query) {
  const info=await locate(scope,choice,details,binding,query);
  const tree=scope.tree;
  if(!tree || choice!==scope.choice) return info;
  const source=info.repo;
  const missing="工作树已变化，请在分支菜单点「跟随终端」";
  if(!source || info.mirror || source.gitDir!==tree.source) throw Error(missing);
  const list=parseList(await command(source,["worktree","list","--porcelain","-z"]));
  if(!list.some(t=>!t.disabled && t.path===tree.path)) throw Error(missing);
  await checkPath(scope,tree.path);
  const at={cwd:tree.path,on:scope.on};
  if(await identity(at)!==await identity(source)) throw Error(missing);
  const target=await locate(at);
  if(target.mirror || target.repo?.cwd!==tree.path) throw Error(missing);
  return {...info,repo:{...target.repo,origin:source.cwd}};
}

export async function readTrees(scope,choice) {
  await checkPath(scope,scope.cwd);
  const info=await locateTree(scope,choice);
  if(info.mirror) throw Error(mirror);
  if(!info.repo) return {folders:info.folders||[]};
  const {repo}=info;
  await checkPath(scope,repo.cwd);
  const trees=parseList(await command(repo,["worktree","list","--porcelain","-z"]));
  const base=trees.find(row=>row.path===repo.cwd);
  if(!base || base.disabled || !base.oid || /^0+$/.test(base.oid)) throw Error("请先完成首次 Git 提交");
  const common=await identity(repo);
  return {scope,choice,repo,trees,base,common,folders:info.folders};
}

// Generate a sibling of the main checkout even when launching from a linked
// tree. A slash in a branch name is never a directory component.
export function newTree(info,name) {
  const root=info.trees[0].path;
  if(badPath(root) || root==="/") throw Error("无法确定新工作树的上级目录");
  if(!name || name.startsWith("-") || name==="HEAD" || /[\x00-\x20~^:?*\[\\]|\.\.|@\{/.test(name))
    throw Error("分支名无效");
  if(info.trees.some(row=>row.branch===name)) throw Error("该分支已有工作树，请从下方选择");
  const path=root+"-"+name.replaceAll("/","-");
  return {info,path,branch:name,create:true};
}

export async function prepareTree(selection,valid) {
  const {info}=selection;
  const {scope,choice,repo}=info;
  const latest=await readTrees(scope,choice);
  if(!latest.repo || latest.common!==info.common || latest.repo.cwd!==repo.cwd ||
      latest.repo.gitDir!==repo.gitDir || latest.base.oid!==info.base.oid ||
      latest.base.branch!==info.base.branch) throw Error(stale);
  return checkoutTree(latest,selection,valid);
}

async function checkoutTree(latest,selection,valid) {
  const {scope,repo,common,base}=latest;
  const {path,branch,create,ref}=selection;
  if(!valid()) throw Error("目标工作区已关闭");
  if(create) {
    if(newTree(latest,branch).path!==path) throw Error(stale);
    if(await command(repo,["check-ref-format","--branch",branch])!==branch) throw Error("分支名无效");
    await checkPath(scope,path,true);
    if(ref) {
      const expected=(ref.remote?"refs/remotes/":"refs/heads/")+ref.name;
      if(ref.ref!==expected || await command(repo,["show-ref","--verify","--hash",expected])!==ref.oid)
        throw Error(stale);
    }
    if(!valid()) throw Error("目标工作区已关闭");
    // A local branch needs no -b. Passing its short name attaches HEAD.
    // Tracking a remote ref creates a new local branch in the new tree.
    const args=ref && !ref.remote?["--",path,branch]:
      [ref?"--track":"--no-track","-b",branch,"--",path,ref?.ref||base.oid];
    await command(repo,["worktree","add",...args],true);
  } else {
    const row=latest.trees.find(r=>r.path===path);
    if(!row || row.disabled || row.branch!==branch || row.oid!==selection.oid) throw Error(stale);
  }
  await checkPath(scope,path);
  const at={cwd:path,on:scope.on};
  if(await identity(at)!==common) throw Error(stale);
  const current=await command(at,["branch","--show-current"]);
  if(current!==(branch||"")) throw Error(stale);
  return path;
}

// Resolve the clicked ref to a real checkout. Never switch the source or
// another conversation's worktree, even when both began in the same folder.
export async function selectBranchTree(scope,repo,row,currentOid,valid) {
  const info=await readTrees(scope,scope.choice);
  if(!info.repo || info.repo.cwd!==repo.cwd || info.repo.gitDir!==repo.gitDir ||
      info.repo.head!==repo.head || (currentOid && info.base.oid!==currentOid)) throw Error(stale);
  const branch=localName(row);
  const existing=info.trees.find(t=>t.branch===branch);
  if(existing && (row.create || row.remote || existing.oid!==row.oid || row.ref!=="refs/heads/"+branch))
    throw Error(stale);
  const selection=existing||newTree(info,branch);
  if(!existing && !row.create) selection.ref=row;
  const path=await checkoutTree(info,selection,valid);
  const origin=repo.origin||repo.cwd;
  const tree=path===origin?undefined:{path,source:scope.tree?.source||repo.gitDir};
  return {tree,path,branch,created:selection.create};
}
