import { exec } from "herdr";

// Ask Git for totals and the patch in the same read. This also catches a
// partial transport response ending exactly between two valid hunks.
const readOnly=["--no-pager","--literal-pathspecs","--no-optional-locks",
  "-c","core.quotePath=false","-c","core.fsmonitor=false","-c","diff.autoRefreshIndex=false",
  "-c","diff.suppressBlankEmpty=false","-c","diff.submodule=short"];
const options=["--no-ext-diff","--no-textconv","--no-color","--no-renames",
  "--patch","--numstat","-z","--unified=3"];
const incomplete="差异内容不完整或格式异常，无法核对。请刷新或用 Git 查看。";

export async function readDiff(path,on) {
  const slash=path.lastIndexOf("/"), cwd=path.slice(0,slash)||"/", name=path.slice(slash+1);
  const git=async args=>{
    try { return await exec("env",["LC_ALL=C","GIT_TERMINAL_PROMPT=0","git",...readOnly,...args],{cwd,on,timeout:15000}); }
    catch { throw Error("Git 读取失败，请检查目录、连接或差异大小（输出上限 8 MiB）"); }
  };
  const repo=await git(["rev-parse","--is-inside-work-tree"]);
  if(repo.code!==0 || repo.stdout.trim()!=="true") {
    if(/not a git repository|不是.*[Gg]it.*仓库/i.test(repo.stderr) || repo.code===0)
      return {notice:"该文件不在 Git 工作区中，无法与 HEAD 比较"};
    throw Error(repo.stderr.trim()||"无法访问 Git 仓库");
  }
  const head=await git(["rev-parse","--verify","--quiet","HEAD^{commit}"]);
  if(head.code!==0 && head.code!==1) throw Error(head.stderr||"无法读取 HEAD");
  const index=await git(["ls-files","--stage","-z","--",name]);
  if(index.code!==0) throw Error(index.stderr||"无法检查跟踪状态");
  if(index.stdout.split("\0").some(row=>/^\d+ [a-f0-9]+ [123]\t/.test(row)))
    return {notice:"有未解决的合并冲突，请在工作区处理"};
  if(head.code===0) {
    const oid=head.stdout.trim();
    const args=["diff",...options,oid,"--",name];
    let result;
    if(index.stdout) result=await git(args);
    else {
      const base=await git(["ls-tree","-z",oid,"--",name]);
      if(base.code!==0) throw Error("无法检查原版本");
      if(base.stdout) {
        // rm --cached leaves a file on disk. Compare against a disposable
        // HEAD index so Git still applies its normal text and mode rules.
        const script=[
          'tmp=$(mktemp -d) || exit 1',
          'trap \'rm -f "$tmp/index" "$tmp/index.lock"; rmdir "$tmp"\' EXIT',
          'LC_ALL=C GIT_TERMINAL_PROMPT=0 GIT_INDEX_FILE="$tmp/index" git -c core.hooksPath=/dev/null -c core.fsmonitor=false read-tree "$1" || exit 1',
          'shift', 'LC_ALL=C GIT_TERMINAL_PROMPT=0 GIT_INDEX_FILE="$tmp/index" git "$@"'
        ].join("\n");
        try {
          result=await exec("sh",["-c",script,"studio",oid,...readOnly,...args],{cwd,on,timeout:15000});
        } catch {
          throw Error("Git 读取失败，请检查目录、连接或差异大小（输出上限 8 MiB）");
        }
      }
    }
    if(result) {
      if(result.code!==0) throw Error(result.stderr||"Git 比较失败");
      if(result.stdout && result.stdout!=="\0") return parsePatch(result.stdout,"HEAD → 工作区");
      return {notice:"当前文件与 HEAD 相同"};
    }
  }
  if(!index.stdout) {
    const ignored=await git(["ls-files","--others","--ignored","--exclude-standard","-z","--",name]);
    if(ignored.code!==0) throw Error(ignored.stderr||"无法检查忽略规则");
    if(ignored.stdout) return {notice:"该文件已被 Git 忽略"};
  }
  // No HEAD (new repository) or untracked file: compare the actual file
  // against an empty file, without staging it or changing the index.
  const result=await git(["diff","--no-index",...options,"--","/dev/null","./"+name]);
  if(result.code!==0 && result.code!==1) throw Error(result.stderr||"无法读取新文件");
  if(!result.stdout) throw Error("未获得新文件差异");
  return parsePatch(result.stdout,head.code===1?"首次提交前 · 新文件":"未跟踪 · 新文件");
}

// Herdr returns success even when it clips stdout at exactly 8 MiB.
// Count UTF-8 bytes only for patches large enough to reach that boundary.
function atOutputLimit(text) {
  const limit=8*1024*1024;
  let bytes=text.length;
  if(bytes*3<limit) return false;
  for(let i=0;i<text.length && bytes<limit;i++) {
    const code=text.charCodeAt(i);
    if(code<128) continue;
    // Each half of a surrogate pair accounts for two UTF-8 bytes.
    bytes+=code<2048 || (code>=0xd800 && code<=0xdfff)?1:2;
  }
  return bytes>=limit;
}

export function parsePatch(output,label) {
  if(atOutputLimit(output)) throw Error("差异达到 8 MiB 输出上限，无法确认完整性，请在终端查看");
  const split=output.indexOf("\0\0");
  if(split<0 || !output.endsWith("\n")) throw Error(incomplete);
  let expectedAdded=0,expectedRemoved=0,hasText=false,hasBinary=false,seen=0;
  const fields=output.slice(0,split).split("\0");
  for(let i=0;i<fields.length;i++) {
    const rec=fields[i];
    if(!rec) continue;
    const stat=/^(\d+|-)\t(\d+|-)\t(.*)$/.exec(rec);
    if(!stat) throw Error(incomplete);
    // Rename or --no-index records put old and new paths in the next two NUL fields.
    if(!stat[3]) i+=2;
    seen++;
    if(stat[1]==="-" || stat[2]==="-") hasBinary=true;
    else {hasText=true;expectedAdded+=Number(stat[1]);expectedRemoved+=Number(stat[2]);}
  }
  const text=output.slice(split+2);
  if(!seen || !text.startsWith("diff --git ")) throw Error(incomplete);
  if(!hasText && hasBinary) return {notice:"二进制文件已变化，没有可显示的文本行",text};
  const rows=[];
  let old=0,next=0,left=0,right=0,added=0,removed=0,digits=2;
  const lines=text.slice(0,-1).split("\n");
  for(const line of lines) {
    if(line.startsWith("\\ ")) {
      rows.push({kind:"note",text:line});
      continue;
    }
    // Consume by hunk length, not just by prefix. Markdown rules and YAML
    // delimiters inside a hunk can look exactly like --- and +++ headers.
    if(left || right) {
      const sign=line[0];
      if(![" ","-","+"].includes(sign)) throw Error(incomplete);
      const row={kind:sign,text:line.slice(1)};
      if(sign!=="+") {row.old=old++;left--;}
      if(sign!=="-") {row.next=next++;right--;}
      if(left<0 || right<0) throw Error(incomplete);
      if(sign==="+") added++;
      if(sign==="-") removed++;
      rows.push(row);
      continue;
    }
    const match=/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if(match) {
      old=Number(match[1]);next=Number(match[3]);
      left=Number(match[2]??1);right=Number(match[4]??1);
      digits=Math.max(digits,String(Math.max(old+left-1,next+right-1)).length);
      rows.push({kind:"hunk",text:line});
    } else if(/^(diff --git |index |--- |\+\+\+ |(?:deleted|new) file mode |(?:old|new) mode )/.test(line)) {
      continue;
    } else if(/^[+@ -]/.test(line)) throw Error(incomplete);
    else rows.push({kind:"note",text:line});
  }
  if(left || right || added!==expectedAdded || removed!==expectedRemoved) throw Error(incomplete);
  return {text,patch:{rows,added,removed,digits,label}};
}
