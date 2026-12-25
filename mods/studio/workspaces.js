import { checking, machines, openOverlay, panes, pickFolder, run, shared, setShared, spaces } from "herdr";

const rootsKey="studio.workspaceRoots";
const homeMod="studio-home";
const pendingKey="studio.pendingWorkspaces";
let pickingFolder=false;

// space.new always starts a process. Keep picked local folders in Studio
// until the first explicit launch, then pass that choice to space.new itself.
export function pendingSpaces() {
  const entries=shared(pendingKey);
  if(!Array.isArray(entries)) return [];
  return entries.filter(e=>e && typeof e.id==="string" && typeof e.folder==="string")
    .map(({id,folder})=>({
      id,folder,name:folder.split("/").filter(Boolean).pop()||"/",
      machine:null,pending:true,active:false,tabs:[]
    }));
}

function savePending(list) {
  setShared(pendingKey,list.map(({id,folder})=>({id,folder})));
}

export function removePending(id) {
  savePending(pendingSpaces().filter(s=>s.id!==id));
}

export function launchWorkspace(s) {
  openOverlay({mod:"studio",kind:"popup",frame:"none",width:254,height:s.pending?449:415,
    props:{part:"launch",space:s.id,machine:s.machine}});
}

export async function addWorkspace(view) {
  if(pickingFolder) return;
  pickingFolder=true;
  try {
    const folder=await pickFolder();
    if(!folder || view.closed) return;
    const pending=pendingSpaces();
    const existing=pending.find(s=>s.folder===folder);
    if(existing) return launchWorkspace(existing);
    const id="pending-"+Date.now()+"-"+Math.random().toString(36).slice(2);
    const entry={id,folder,machine:null,pending:true};
    const latest=pendingSpaces();
    const match=latest.find(s=>s.folder===folder);
    if(match) return launchWorkspace(match);
    savePending([entry,...latest]);
    launchWorkspace(entry);
  } catch {
    // User cancelled or folder picker failed; leave existing workspaces untouched.
  } finally {
    pickingFolder=false;
  }
}

// Herdr closes a space together with its last tab. A saved mod pane keeps
// the original space id, order, machine and native Close confirmation intact.
function homeTabs(all) {
  const homes=new Set(),other=new Set();
  for(const p of all) {
    if(p.mod===homeMod && !p.terminal) homes.add(p.tab);
    else other.add(p.tab);
  }
  // A keyboard split can put a real terminal beside the home pane.
  for(const tab of other) homes.delete(tab);
  return homes;
}

function liveFolder(space,all) {
  const ids=new Set(space.tabs.map(t=>t.id));
  const cwd=all.find(p=>ids.has(p.tab) && p.cwd)?.cwd;
  // Keep the workspace launch root stable after a branch conversation closes.
  if(!cwd) return;
  const owner=Object.values(shared("studio.agentBranches")||{}).find(e=>e.job && e.on===(space.machine||null) &&
    (cwd===e.job.folder || cwd.startsWith(e.job.folder+"/")));
  return owner?.job.root||cwd;
}

export function workspaceFolder(space,all) {
  return liveFolder(space,all) || shared(rootsKey)?.[space.id]?.folder || space.folder;
}

export function visibleSpaces(list,all) {
  const homes=homeTabs(all);
  if(!homes.size) return list;
  const roots=shared(rootsKey);
  return list.map(space=>{
    const tabs=space.tabs.filter(tab=>!homes.has(tab.id))
      .map((tab,i)=>({...tab,index:i+1}));
    const saved=roots?.[space.id];
    const name=(space.named || tabs.length)?space.name:saved?.name||space.name;
    return {...space,name,tabs};
  });
}

function remember(list,all,ready) {
  const previous=shared(rootsKey) || {};
  const next={...previous};
  let changed=false;
  const current=new Set(list.map(s=>s.id));
  for(const [id,item] of Object.entries(previous)) {
    if(!current.has(id) && ready.has(item.machine)) {
      delete next[id];
      changed=true;
    }
  }
  for(const space of list) {
    if(!ready.has(space.machine)) continue;
    const cwd=liveFolder(space,all);
    const last=previous[space.id];
    const folder=cwd||last?.folder||space.folder;
    const name=(space.named || cwd)?space.name:last?.name||space.name;
    if(last && last.folder===folder && last.name===name && last.machine===space.machine) continue;
    next[space.id]={machine:space.machine,folder,name};
    changed=true;
  }
  if(changed) setShared(rootsKey,next);
}

function maintain(view) {
  const list=spaces(),all=panes(),homes=homeTabs(all);
  const ready=new Set(machines().filter(m=>m.layout==="ready").map(m=>m.name));
  remember(list,all,ready);
  const now=Date.now();
  const live=new Set(list.map(s=>s.id));
  for(const [id,at] of view.adding) if(!live.has(id) || now-at>5000) view.adding.delete(id);
  for(const s of list) {
    if(!ready.has(s.machine)) continue;
    const found=s.tabs.filter(tab=>homes.has(tab.id));
    if(!found.length) {
      // The window can publish tab ids one update before its panes.
      if(!s.tabs.length || !s.tabs.every(tab=>all.some(p=>p.tab===tab.id))) continue;
      if(s.tabs.some(tab=>all.some(p=>p.tab===tab.id && p.mod===homeMod))) continue;
      if(view.adding.has(s.id)) continue;
      view.adding.set(s.id,now);
      run("tab.new",{space:s.id,mod:homeMod,name:"工作区首页",focus:false});
      continue;
    }
    view.adding.delete(s.id);
    if(found.length>1) {
      for(const extra of found.slice(0,-1)) run("tab.close",{id:extra.id});
    }
    const home=found[found.length-1];
    if(s.tabs.length===1) {
      if(home.settled) run("tab.unsettle",{id:home.id});
      continue;
    }
    // Keep number shortcuts and next/previous tab on real conversations.
    if(home.index!==s.tabs.length) run("tab.move",{id:home.id,index:s.tabs.length});
    if(home.active) {
      if(s.active) {
        const target=s.tabs.find(t=>!homes.has(t.id) && !t.settled);
        if(target) run("tab.select",{id:target.id});
      }
    } else if(!home.settled) run("tab.settle",{id:home.id});
  }
}

// The status block stays mounted even with the sidebar collapsed. Reconcile
// after the frame, against fresh ids, never reconstruct a closed space.
export function watchSpaces(view,cx) {
  if(checking()) return;
  const key=JSON.stringify([machines(),spaces().map(s=>[s.id,s.name,s.named,s.active,
    s.tabs.map(t=>[t.id,t.active,t.settled])]),panes().map(p=>[p.tab,p.mod,p.cwd])]);
  if(view.workspaceKey===key || view.workspacePending) return;
  view.workspacePending=true;
  if(!(view.adding instanceof Map)) view.adding=new Map();
  cx.spawn(async cx=>{
    await cx.sleep(1);
    view.workspacePending=false;
    if(view.closed) return;
    view.workspaceKey=key;
    maintain(view);
    cx.notify();
  });
}
