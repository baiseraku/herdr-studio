import { shared, setShared } from "herdr";

// One preference per repository, shared by all of its linked worktrees.
// Closing a local name also hides its same-name remote tracking rows.
const visibilityKey="studio.closedBranches";
function scopeOf(repo) {
  return JSON.stringify([repo.on||null,repo.mirror?.binding||null,
    repo.common||repo.gitDir||repo.cwd]);
}

export function closedNames(repo) {
  return new Set(shared(visibilityKey)?.[scopeOf(repo)]||[]);
}

export function setBranchClosed(repo,name,closed) {
  const scope=scopeOf(repo), index={...shared(visibilityKey)};
  const names=new Set(index[scope]||[]);
  if(closed) names.add(name);
  else names.delete(name);
  if(names.size) index[scope]=[...names];
  else delete index[scope];
  setShared(visibilityKey,index);
  setShared("studio.gitRefresh",Date.now());
}

export function branchLabel(repo) {
  return repo.branch && closedNames(repo).has(repo.branch)?"分支已关闭":repo.label;
}
