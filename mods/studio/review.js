import { agents, appHome, exec, layout, readTextFile, shared, window as host } from "herdr";
import { gitScope } from "./branch_status.js";
import { locate } from "./git.js";
import { parsePatch } from "./diff.js";

let program;
async function runHistory(repo,query) {
  // Local and native remote terminals run exactly the same read-only
  // queries as the Ferret worker. Paths and hashes travel as JSON data.
  const dir=appHome()+"/mods/studio/";
  if(!program) {
    const names=await readTextFile(dir+"private_names.py");
    const hist=await readTextFile(dir+"git_history.py");
    if(names==null || hist==null) throw Error("Studio Git 辅助脚本缺失，请重新安装");
    program=names+"\n"+hist+"\nreview_main()";
  }
  const result=await exec(repo.on?"python3":"/usr/bin/python3",
    ["-I","-B","-c",program,JSON.stringify(query)],{cwd:repo.cwd,on:repo.on,timeout:45000});
  if(result.code!==0) throw Error("无法运行 Git 查询，请检查 Python 3 和 Git");
  return JSON.parse(result.stdout);
}

async function readReview(scope,query,previous) {
  if(!scope) throw Error("当前工作区没有目录");
  if(previous && !previous.mirror) {
    let review;
    try { review=await runHistory(previous,query); }
    catch { review=null; }
    if(review && review.error!=="无法读取 Git 仓库") {
      if(review.error) throw Error(review.error);
      if((review.gitDir && previous.gitDir && review.gitDir!==previous.gitDir) ||
         (review.ref && previous.head && review.ref!==previous.head))
        throw Error("仓库或分支已变化，请刷新");
      if(previous.commit!==undefined && review.head!==previous.commit)
        throw Error("提交已变化，请刷新");
      return {repo:previous,review};
    }
  }
  const info=await locate(scope,scope.choice,false,previous?.mirror?.binding,query);
  const repo=info.repo;
  if(!repo) {
    if(previous) throw Error("仓库已变化，请刷新");
    return info;
  }
  if(previous && (repo.cwd!==previous.cwd || repo.gitDir!==previous.gitDir ||
      repo.mirror?.binding!==previous.mirror?.binding || repo.head!==previous.head))
    throw Error("仓库或分支已变化，请刷新");
  if(!info.mirror) {
    info.review=await runHistory(repo,query);
    repo.commit=info.review.head;
  }
  if(info.review.error) throw Error(info.review.error);
  if(previous && repo.commit!==previous.commit) throw Error("提交已变化，请刷新");
  return info;
}

export function back(s) {
  s.request=(s.request||0)+1;
  s.editor?.release();
  s.editor=null;
  s.data=null;
  s.path=null;
  s.detail=null;
  s.busy=null;
  s.error=null;
}

function clear(s) {
  s.expanded=null;
  s.files=null;
  s.commitWarnings=[];
  s.limits={};
}

function fetchReview(view,cx,kind,query,done) {
  const s=view.s, id=s.request=(s.request||0)+1;
  const repo=kind==="overview"?null:s.info?.repo;
  const scope=s.scope;
  const valid=()=>!view.closed && view.s===s && !s.retired && id===s.request;
  s.busy=kind;
  s.error=null;
  cx.spawn(async cx=>{
    try {
      await cx.sleep(60);
      if(!valid()) return;
      const info=await readReview(scope,{...query,cwd:repo?.cwd},repo);
      if(valid()) done(info);
    } catch(e) {
      if(valid()) s.error=e.message||"Git 读取失败，请重试";
    } finally {
      // Leaving the panel discards the reply, but must release its busy state.
      if(id===s.request && !s.retired && !view.closed) {
        s.busy=null;
        if(view.s===s) cx.notify();
      }
    }
  });
}

export function refreshReview(view,cx) {
  const s=view.s;
  if(s.detail) return openDiff(view,cx,s.detail.file,s.detail.sha);
  fetchReview(view,cx,"overview",{},info=>{
    const a=s.info?.repo,b=info.repo;
    if(a?.cwd!==b?.cwd || a?.head!==b?.head || a?.commit!==b?.commit ||
       a?.mirror?.binding!==b?.mirror?.binding) clear(s);
    else if(info.review && s.info?.review?.offset && info.review.more) {
      info.review.commits=s.info.review.commits;
      info.review.more=s.info.review.more;
      info.review.offset=s.info.review.offset;
    }
    s.info=info;
    // Resume a commit interrupted by a tab switch only after checking HEAD.
    if(s.expanded && !s.files && info.review) loadCommit(view,cx,s.expanded);
  });
}

export function expandCommit(view,cx,sha) {
  const s=view.s;
  back(s);
  s.expanded=s.expanded===sha?null:sha;
  s.files=null;
  s.commitWarnings=[];
  delete s.limits.commit;
  if(s.expanded) loadCommit(view,cx,sha);
}

function loadCommit(view,cx,sha) {
  const s=view.s;
  fetchReview(view,cx,"commit",{sha},info=>{
    s.files=info.review.files;
    s.commitWarnings=info.review.warnings||[];
  });
}

export function moreHistory(view,cx) {
  const s=view.s, data=s.info.review;
  if(s.busy) return;
  const offset=data.offset??data.commits.length;
  fetchReview(view,cx,"more",{offset},info=>{
    const seen=new Set(data.commits.map(row=>row.sha));
    for(const row of info.review.commits) {
      if(!seen.has(row.sha)) data.commits.push(row);
      seen.add(row.sha);
    }
    data.offset=offset+info.review.commits.length;
    data.more=info.review.more;
  });
}

export function openDiff(view,cx,file,sha) {
  const s=view.s;
  back(s);
  s.detail={file,sha};
  s.path=[sha||file.group,file.path].join("/");
  const label=sha?sha.slice(0,8)+" · 与父版本比较":
    file.group==="index"?"HEAD → 暂存区":file.group==="new"?"未跟踪 · 新文件":"暂存区 → 工作区";
  fetchReview(view,cx,"patch",{file,sha},info=>{
    const {output,notice}=info.review;
    s.data=notice?{notice}:parsePatch(output,label);
  });
}

const previewHidden=()=>typeof layout==="function" &&
  !!layout()?.children?.find(n=>n.id==="workspace")?.children?.find(n=>n.id==="preview")?.hidden;

// Only refresh the overview while it is visible. Never replace a patch
// halfway through reading, or let a late response reopen a closed detail.
export function watchReview(view,cx) {
  const s=view.s,scope=gitScope();
  const key=JSON.stringify([scope?.key,scope?.choice]);
  const signal=JSON.stringify([shared("studio.gitRefresh"),shared("studio.mirrorGitChanged")?.at,scope?.hint]);
  const working=!!scope && agents().some(a=>a.pane===scope.pane && a.status==="working");
  const changed=s.key!==key, switched=s.signal!==signal;
  const resume=s.resume;
  // A page visit owns its extra rows. Background refreshes keep the user's place.
  if(resume && Object.keys(s.limits||{}).length) {
    s.limits={};
    s.scroll?.scroll_to_item(0);
  }
  const refresh=changed || switched || s.resume || (s.working && !working);
  if(changed) {
    back(s);
    clear(s);
    s.info=null;
    s.fold={};
    s.pendingRefresh=false;
  }
  Object.assign(s,{scope,key,signal,working,resume:false});
  if(resume && s.detail && !s.data) refreshReview(view,cx);
  else if((refresh || s.pendingRefresh) && !s.detail) {
    // A branch change invalidates pagination even within the same directory.
    if(!changed && !switched && (s.busy==="commit" || s.busy==="more")) s.pendingRefresh=true;
    else {
      s.pendingRefresh=false;
      refreshReview(view,cx);
    }
  }
  if(!view.reviewTimer) view.reviewTimer=cx.timer.every(15000,cx=>{
    const current=view.s;
    if(!view.closed && !(view.width<210) && !previewHidden() && current?.changes && current.scope &&
       !current.detail && !current.busy && !current.error && host()?.visible!==false) refreshReview(view,cx);
  });
}
