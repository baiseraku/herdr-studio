import { agents, checking, panes, spaces, terminals } from "herdr";
import { inboxSignature, syncInbox } from "./inbox.js";
import { visibleSpaces } from "./workspaces.js";

export function titleOf(p,tab,titles) {
  const raw=tab?.named?tab.name:p?.name||titles?.get(p?.terminal)||p?.title||"";
  const clean=raw.replace(/^[⠂⠐⠒⠔⠦⠶⠷⠿✳✻✽●○◐✢\s]+/u,"").trim();
  return !clean || clean===p?.terminal ? "终端 "+(tab?.index||"") : clean;
}

function inboxStatus(status,terminal) {
  // Herdr can mark AGY as seen before the inbox observes the completion.
  // Only recover a confirmed report, never infer completion from idle.
  const report=terminal.report;
  if(status==="idle" && terminal.status==="done" && terminal.reported &&
    report?.state==="done" && (report.app==="antigravity" || report.app==="agy")) return "done";
  return status;
}

// Resolve by terminal address, including the machine prefix. A background
// helper has no pane. Walk from every pane, including unfocused splits.
export function conversationTree(list,all,core,titles) {
  const tabs=new Map(), attached=new Map(), children=new Map();
  for(const space of list) {
    for(const tab of space.tabs) tabs.set(tab.id,{space,tab,helpers:[]});
  }
  for(const pane of all) {
    if(pane.terminal && tabs.has(pane.tab)) attached.set(pane.terminal,pane);
  }
  for(const k of core) {
    if(k.state!=="live" || !k.parent || !k.address || k.parent===k.address) continue;
    if(!children.has(k.parent)) children.set(k.parent,[]);
    children.get(k.parent).push(k);
  }
  const running=[], seen=new Set(), conversations=new Map();
  const live=new Map(core.map(k=>[k.address,k]));
  const busy=status=>status==="working" || status==="blocked";
  for(const [terminal,pane] of attached) {
    const {space,tab,helpers}=tabs.get(pane.tab);
    const title=tab.panes>1 ? titleOf(pane,{index:tab.index},titles) : titleOf(pane,tab,titles);
    const entry={terminal,pane:pane.pane,status:pane.status,title,
      space:space.name,program:pane.program,active:space.active && tab.active && pane.focused};
    if(busy(pane.status)) running.push(entry);
    if(live.get(terminal)?.state==="live") conversations.set(terminal,entry);
    function append(parent,parentTitle,depth) {
      for(const k of children.get(parent)||[]) {
        if(seen.has(k.address) || k.address===terminal) continue;
        seen.add(k.address);
        const ownPane=attached.get(k.address);
        const child={terminal:k.address,pane:ownPane?.pane,status:k.status,parent,created:k.created_ms,
          title:titles?.get(k.address) || k.name || k.title || k.template || k.address,program:k.program,
          space:space.name,helper:true,parentTitle,depth};
        helpers.push(child);
        // A helper kept as a tab has its own activity and descendants there.
        if(ownPane) continue;
        conversations.set(k.address,child);
        if(busy(k.status)) running.push(child);
        append(k.address,child.title,depth+1);
      }
    }
    append(terminal,title,1);
  }
  running.sort((a,b)=>Number(b.status==="blocked")-Number(a.status==="blocked"));
  for(const [address,entry] of conversations) {
    const k=live.get(address);
    const status=inboxStatus(entry.status,k);
    conversations.set(address,{...entry,status,created:k.created_ms??null,turn:k.turn??null});
  }
  return {tabs,running,conversations};
}

export function liveConversations() {
  const all=panes();
  return conversationTree(visibleSpaces(spaces(),all),all,terminals()).conversations;
}

// The status block stays mounted even while the sidebar is hidden.
export function watchInbox(view,cx) {
  if(checking() || view.closed) return;
  const all=panes(), core=terminals(), report=agents();
  const sig=inboxSignature(all,core,report);
  if(view.inboxRawSig===sig) return;
  view.inboxRawSig=sig;
  syncInbox(view,cx,conversationTree(visibleSpaces(spaces(),all),all,core).conversations,report);
}
