import { appHome, exec, readTextFile } from "herdr";

const readFlags=["--no-pager","--no-optional-locks","-c","core.fsmonitor=false"];
const writeFlags=["--no-pager","-c","core.fsmonitor=false"];
const gitEnv=["LC_ALL=C","GIT_TERMINAL_PROMPT=0"];
const stripLine=text=>text.replace(/\r?\n$/,"");
const mirrorProbe=new Map();
const probeTtl=15000;

async function git(at,args,write=false) {
  const options={cwd:at.cwd,on:at.on,timeout:write?120000:12000};
  const flags=write?writeFlags:readFlags;
  try {
    return await exec("env",[...gitEnv,"git",...flags,...args],options);
  } catch {
    throw Error(write?"无法确认切换结果，请刷新查看当前分支":"无法运行 Git，请检查目录、Git 安装和连接");
  }
}

async function hasFerretMarker(cwd,force=false) {
  if(typeof readTextFile!=="function" || !cwd || !cwd.startsWith("/")) return true;
  const now=Date.now(), cached=mirrorProbe.get(cwd);
  if(!force && cached && now-cached.at<probeTtl) return cached.marked;
  const dirs=[];
  let dir=cwd.replace(/\/+$/,"")||"/";
  while(true) {
    dirs.push(dir);
    if(dir==="/") break;
    const slash=dir.lastIndexOf("/");
    dir=slash<=0?"/":dir.slice(0,slash);
  }
  const paths=dirs.flatMap(d=>{
    const prefix=d==="/"?"/.ferret/":d+"/.ferret/";
    return [prefix+"binding.json",prefix+"meta.json"];
  });
  let uncertain=false;
  const checks=await Promise.all(paths.map(async file=>{
    try {
      return await readTextFile(file);
    } catch {
      uncertain=true;
      return null;
    }
  }));
  if(uncertain) {
    mirrorProbe.delete(cwd);
    return true;
  }
  const marked=checks.some(v=>v!=null);
  if(mirrorProbe.size>256) mirrorProbe.clear();
  mirrorProbe.set(cwd,{at:now,marked});
  return marked;
}

function output(result) {
  if(result.code!==0) throw Error(result.stderr.trim()||"Git 命令执行失败");
  return stripLine(result.stdout);
}

async function repository(at) {
  const info=await git(at,["rev-parse","--show-toplevel","--absolute-git-dir","--path-format=absolute","--git-common-dir"]);
  if(info.code!==0) {
    if(/not a git repository|不是.*[Gg]it.*仓库/i.test(info.stderr)) return null;
    if(info.code===128) {
      const exists=await exec("sh",["-c",'test -d "$1" && test -r "$1"',"studio",at.cwd],
        {on:at.on,timeout:4000}).catch(()=>null);
      if(exists?.code===0) return null;
    }
    throw Error(info.stderr.trim()||"无法读取 Git 仓库");
  }
  const paths=output(info).split(/\r?\n/);
  if(paths.length!==3 || !paths.every(Boolean)) throw Error("无法识别仓库路径");
  const [cwd,gitDir,common]=paths;
  const repo={cwd,gitDir,common,on:at.on};
  const ref=await git(repo,["symbolic-ref","--quiet","HEAD"]);
  if(ref.code===1) {
    const commit=output(await git(repo,["rev-parse","--verify","HEAD"]));
    return {...repo,branch:null,head:commit,label:commit.slice(0,8)};
  }
  const head=output(ref);
  if(!head.startsWith("refs/heads/")) throw Error("无法识别当前分支");
  return {...repo,head,branch:head.slice(11),label:head.slice(11)};
}

// Only an explicit local result may fall through to Git on this machine.
async function mirrorGit(cwd,data) {
  const write=data.op==="switch";
  let info;
  try {
    const result=await exec("/usr/bin/python3",["-I","-B",appHome()+"/mods/studio/git_mirror.py",
      cwd,JSON.stringify(data)],{timeout:write?130000:data.op==="review"?105000:45000});
    if(result.code!==0) throw Error();
    info=JSON.parse(result.stdout);
  } catch {
    throw Error(write?"无法确认远端切换结果，请刷新核对":"无法运行 Git 镜像检查，请确认 Studio 安装完整");
  }
  if(info.error) throw Error(write?switchError(info.error):info.error);
  if(info.local && !write && !data.binding) return null;
  if(!info.mirror?.binding) throw Error("无法确认 Ferret 镜像绑定");
  if(info.repo) info.repo.mirror=info.mirror;
  return info;
}

// A folder such as DSH can contain several independent repositories.
// Only inspect direct children, without following links or searching recursively.
export async function childRepos(scope) {
  const script='for d in */; do [ ! -L "${d%/}" ] && [ -e "$d.git" ] && printf "%s\\0" "${d%/}"; done; exit 0';
  let result;
  try {
    result=await exec("sh",["-c",script],{cwd:scope.cwd,on:scope.on,timeout:8000});
  } catch {
    throw Error("无法扫描子目录中的 Git 仓库");
  }
  return output(result).split("\0").filter(Boolean).sort();
}

export async function locate(scope,choice,details=false,binding,query) {
  const mirrorReq={op:query?"review":details?"menu":"summary",choice,binding,query};
  if(!scope.on && (binding || await hasFerretMarker(scope.cwd))) {
    const info=await mirrorGit(scope.cwd,mirrorReq);
    if(info) return info;
  }
  const repo=await repository(scope);
  if(repo) {
    if(!scope.on && !binding && repo.cwd!==scope.cwd && await hasFerretMarker(repo.cwd)) {
      const info=await mirrorGit(repo.cwd,mirrorReq);
      if(info) return info;
    }
    return {repo};
  }
  const folders=await childRepos(scope);
  if(!folders.includes(choice)) return {folders};
  const cwd=scope.cwd.replace(/\/$/,"")+"/"+choice;
  const selected=await repository({cwd,on:scope.on});
  if(!selected) return {folders};
  return {folders,choice,repo:selected};
}

export async function branches(repo) {
  const format="%(refname)%09%(objectname)%09%(symref)%09%(upstream:short)%09%(worktreepath)";
  const refs=repo.mirror?repo.refs:output(await git(repo,["for-each-ref","--sort=-committerdate","--format="+format,
    "refs/heads/","refs/remotes/"]));
  const rows=[];
  for(const line of refs.split("\n")) {
    if(!line) continue;
    const [ref,oid,sym,upstream,checkout]=line.split("\t");
    if(sym || !oid || !/^refs\/(heads|remotes)\//.test(ref)) continue;
    const remote=ref.startsWith("refs/remotes/");
    const name=ref.slice(remote?13:11);
    const current=ref===repo.head;
    rows.push({name,ref,oid,remote,current,upstream,checkout,occupied:!current && !!checkout});
  }
  if(repo.branch && !rows.some(b=>b.current))
    rows.unshift(repo.commit
      ? {name:repo.branch,ref:repo.head,oid:repo.commit,remote:false,current:true,unborn:false}
      : {name:repo.branch,ref:repo.head,remote:false,current:true,unborn:true});
  return rows.sort((a,b)=>Number(b.current)-Number(a.current) || Number(a.remote)-Number(b.remote));
}

export async function dirty(repo) {
  if(repo.mirror) return repo.dirty;
  const state=await git(repo,["status","--porcelain=v1","--untracked-files=normal","-z"]);
  return !!output(state);
}

export function localName(row) {
  if(!row.remote) return row.name;
  const slash=row.name.indexOf("/");
  return slash<0?"":row.name.slice(slash+1);
}

function switchError(error) {
  const raw=error.replace(/\x1b\[[0-9;]*m/g,"");
  // Git indents the paths in both tracked and untracked checkout conflicts.
  // Keep the path verbatim, including spaces, and omit advice and abort lines.
  const files=new Set();
  for(const line of raw.split(/\r?\n/)) {
    if(line.startsWith("\t") && line.length>1) files.add(line.slice(1));
    const unresolved=line.match(/^(.+): (?:needs merge|需要合并)$/);
    if(unresolved) files.add(unresolved[1]);
    const single=line.match(/^(?:error: )?(?:Entry|Untracked working tree file) '(.+)' (?:not uptodate|would be)/i);
    if(single) files.add(single[1]);
  }
  if(files.size) return ["未提交文件",...files].join("\n");
  if(/would be overwritten|would be removed|被覆盖|被移除/i.test(raw)) return "有未提交文件";
  if(/already (checked out|used by worktree)|工作树.*使用/i.test(raw)) return "分支已在其他目录检出";
  if(/already exists|已经存在/i.test(raw)) return "分支已存在";
  if(/needs merge|resolve your current index|解决.*冲突/i.test(raw)) return "有未解决的合并冲突";
  if(/permission denied|权限不足/i.test(raw)) return "没有切换权限";
  if(/index\.lock/.test(raw)) return "仓库正被占用";
  if(/invalid branch name|not a valid branch name/i.test(raw)) return "分支名称无效";
  const first=raw.trim().split("\n")[0];
  if(/^[\u4e00-\u9fff]/.test(first) && first.length<=48) return first;
  return "切换失败，请刷新分支列表";
}

// Revalidate the displayed repository and ref before dispatching. No shell
// expansion, forced checkout, implicit fetch, stash or branch reset.
export async function switchBranch(repo,row,stillHere) {
  const target=localName(row);
  if(!target || target.startsWith("-") || target.includes("@{") || target==="HEAD")
    throw Error("请输入有效的分支名");
  if(row.current) throw Error("当前已在此分支");
  if(row.occupied) throw Error("分支已在其他目录检出");
  if(repo.mirror) {
    if(!stillHere()) throw Error("当前对话或目录已变化，请重新打开分支菜单");
    const {local,binding,choice}=repo.mirror;
    const {cwd,gitDir,head,commit}=repo;
    const result=await mirrorGit(local,{op:"switch",binding,choice,row,expected:{cwd,gitDir,head,commit}});
    if(result.switched!==target) throw Error("无法确认远端切换结果，请刷新核对");
    return target;
  }
  if(!repo.on && await hasFerretMarker(repo.cwd,true)) {
    const probe=await mirrorGit(repo.cwd,{op:"summary"});
    if(probe) throw Error("镜像绑定已变化，请重新打开分支菜单");
  }
  const latest=await repository(repo);
  if(!latest || latest.cwd!==repo.cwd || latest.gitDir!==repo.gitDir || latest.head!==repo.head)
    throw Error("仓库或当前分支已变化，请刷新后重试");
  const args=["-c","core.quotePath=false","-c","advice.commitBeforeMerge=true","switch","--no-guess","--no-overwrite-ignore","--no-recurse-submodules"];
  if(row.create || row.remote) {
    const valid=await git(repo,["check-ref-format","--branch",target]);
    if(valid.code!==0 || output(valid)!==target) throw Error("分支名称无效");
    args.push("-c",target);
  }
  if(!row.create) {
    const ref=(row.remote?"refs/remotes/":"refs/heads/")+row.name;
    const result=await git(repo,["show-ref","--verify","--hash",ref]);
    if(ref!==row.ref || result.code!==0 || output(result)!==row.oid)
      throw Error("目标分支已变化，请刷新后重试");
    if(row.remote) args.push("--track","--",ref);
    else args.push("--",target);
  }
  if(!stillHere()) throw Error("当前对话或目录已变化，请重新打开分支菜单");
  const switched=await git(repo,args,true);
  if(switched.code!==0) throw Error(switchError(switched.stderr+"\n"+switched.stdout));
  return target;
}
