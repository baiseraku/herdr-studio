import { checking, machines, openOverlay, panes, pickFolder, run, shared, setShared, spaces } from "herdr";

const rootsKey="studio.workspaceRoots";
const homeMod="studio-home";
const pendingKey="studio.pendingWorkspaces";
const orderKey="studio.workspaceOrder";
let pickingFolder=false;

function folderName(path) {
  return path?.split(/[\\/]/).filter(Boolean).pop() || (path?"/":"");
}

// space.new always starts a process. Keep picked local folders in Studio
// until the first explicit launch, then pass that choice to space.new itself.
export function pendingSpaces() {
  const entries=shared(pendingKey);
  if(!Array.isArray(entries)) return [];
  return entries.filter(e=>e && typeof e.id==="string" && typeof e.folder==="string")
    .map(({id,folder,title})=>({
      id,folder,name:title||folderName(folder),named:!!title,
      machine:null,pending:true,active:false,tabs:[]
    }));
}

function savePending(list) {
  setShared(pendingKey,list.map(({id,folder,named,name})=>({id,folder,title:named?name:null})));
}

export function removePending(id) {
  savePending(pendingSpaces().filter(s=>s.id!==id));
  const order=workspaceOrder();
  if(order.items.some(item=>item.id===id)) {
    order.items=order.items.filter(item=>item.id!==id);
    setShared(orderKey,order);
  }
}

export function renameWorkspace(id,value) {
  const name=value.trim();
  const pending=pendingSpaces();
  const target=pending.find(s=>s.id===id);
  if(target) {
    target.named=!!name;
    target.name=name;
    savePending(pending);
  } else if(spaces().some(s=>s.id===id)) run("space.rename",{id,name});
}

// Herdr orders spaces in machine blocks. Studio can also interleave pending
// folders and offline hosts, so keep its sidebar order local to this layout.
function workspaceOrder() {
  const data=shared(orderKey);
  return {items:Array.isArray(data?.items)?data.items:[],starts:Array.isArray(data?.starts)?data.starts:[]};
}

export function orderedSpaces(list) {
  const {items}=workspaceOrder();
  const rank=new Map(items.map((item,i)=>[item.id,{i,pinned:item.pinned}]));
  const index=s=>rank.get(s.id)?.i??(s.pending?-1:items.length);
  return list.map(s=>({...s,pinned:!!rank.get(s.id)?.pinned}))
    .sort((a,b)=>Number(b.pinned)-Number(a.pinned) || index(a)-index(b));
}

export function workspaceList() {
  return orderedSpaces([...pendingSpaces(),...spaces()]);
}

export function arrangeWorkspace(id,target) {
  const list=workspaceList();
  const from=list.findIndex(s=>s.id===id);
  if(from<0) return;
  const source=list[from];
  let to;
  if(typeof target==="boolean") {
    if(source.pinned===target) return;
    source.pinned=target;
    to=target?0:list.filter(s=>s.pinned).length;
  } else {
    to=list.findIndex(s=>s.id===target && s.pinned===source.pinned);
    if(to<0 || from===to) return;
  }
  list.splice(from,1);
  list.splice(to,0,source);
  const order=workspaceOrder();
  const items=list.map(({id,machine,pinned})=>({id,machine,pinned}));
  const visible=new Set(items.map(s=>s.id));
  // Keep unavailable machines and launches in flight in their original slots.
  order.items.forEach((item,i)=>{if(!visible.has(item.id)) items.splice(i,0,item);});
  setShared(orderKey,{...order,items});
}

// space.new returns no id. Match only a new local space created with this
// exact launch folder. The selected folder may be a parent of the checkout.
export function startPending(space,args) {
  const order=workspaceOrder();
  const start={id:space.id,folder:args.folder,origin:space.folder,at:Date.now(),
    existing:spaces().map(s=>s.id)};
  if(space.named) args.name=space.name;
  run("space.new",args);
  order.starts.push(start);
  setShared(orderKey,order);
  savePending(pendingSpaces().filter(s=>s.id!==space.id));
}

function reconcileOrder(list,ready) {
  const order=workspaceOrder();
  const origins=new Map(),replacements=new Map();
  if(!order.items.length && !order.starts.length) return origins;
  const starts=order.starts.filter(start=>{
    if(Date.now()-start.at>60000) return false;
    const matches=list.filter(s=>!s.machine && s.folder===start.folder &&
      !start.existing.includes(s.id) && !origins.has(s.id));
    if(matches.length!==1 || !ready.has(null)) return true;
    const id=matches[0].id;
    origins.set(id,start.origin);
    replacements.set(start.id,id);
    return false;
  });
  const keep=new Set([...list,...pendingSpaces(),...starts].map(s=>s.id));
  const items=order.items.map(item=>replacements.has(item.id)?
    {...item,id:replacements.get(item.id)}:item)
    .filter(item=>keep.has(item.id) || !ready.has(item.machine));
  const present=new Set(items.map(item=>item.id));
  const inserted=[];
  for(const id of replacements.values()) {
    if(!present.has(id)) {
      inserted.push({id,machine:null,pinned:false});
      present.add(id);
    }
  }
  if(inserted.length) {
    const firstUnpinned=items.findIndex(item=>!item.pinned);
    items.splice(firstUnpinned<0?items.length:firstUnpinned,0,...inserted);
  }
  if(starts.length!==order.starts.length || items.length!==order.items.length || replacements.size)
    setShared(orderKey,{items,starts});
  return origins;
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
    savePending([entry,...pending]);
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

function liveFolder(space,all,branches) {
  const ids=new Set(space.tabs.map(t=>t.id));
  const cwd=all.find(p=>ids.has(p.tab) && p.cwd)?.cwd;
  return originalFolder(space,cwd,branches);
}

function originalFolder(space,cwd,branches) {
  if(!cwd) return;
  const list=branches??Object.values(shared("studio.agentBranches")||{});
  const owner=list.find(e=>e.job && e.on===(space.machine||null) &&
    (cwd===e.job.folder || cwd.startsWith(e.job.folder+"/")));
  return owner?.job.root||cwd;
}

export function workspaceFolder(space,all) {
  return liveFolder(space,all) || shared(rootsKey)?.[space.id]?.folder || space.folder;
}

// The picker stays anchored even when the first pane enters a child checkout.
export function workspaceRoot(space) {
  const saved=shared(rootsKey)?.[space.id];
  return saved?.titleFolder || originalFolder(space,space.folder) || saved?.folder;
}

// The title follows the chosen folder, independently of the launch cwd and
// Herdr's automatic repo/branch label. Only explicit renames take precedence.
function titleFolder(space,saved,cwd,branches) {
  return saved?.titleFolder || originalFolder(space,saved?.folder || space.folder,branches) || cwd;
}

export function workspaceTitle(space,all,roots,branches) {
  if(space.named || space.pending) return space.name;
  const saved=(roots===undefined?shared(rootsKey):roots)?.[space.id];
  const origin=titleFolder(space,saved,undefined,branches) || liveFolder(space,all,branches);
  return folderName(origin) || saved?.name || space.name;
}

export function visibleSpaces(list,all) {
  const homes=homeTabs(all);
  const roots=shared(rootsKey);
  const branches=Object.values(shared("studio.agentBranches")||{});
  return list.map(space=>{
    const tabs=space.tabs.filter(tab=>!homes.has(tab.id))
      .map((tab,i)=>({...tab,index:i+1}));
    return {...space,name:workspaceTitle(space,all,roots,branches),tabs};
  });
}

function remember(list,all,ready) {
  const origins=reconcileOrder(list,ready);
  const previous=shared(rootsKey) || {};
  const branches=Object.values(shared("studio.agentBranches")||{});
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
    const cwd=liveFolder(space,all,branches);
    const last=previous[space.id];
    const folder=cwd||last?.folder||space.folder;
    const origin=origins.get(space.id)||titleFolder(space,last,cwd,branches);
    const name=space.named?space.name:folderName(origin)||last?.name||space.name;
    if(last && last.folder===folder && last.name===name && last.machine===space.machine &&
      last.titleFolder===origin) continue;
    next[space.id]={machine:space.machine,folder,name,titleFolder:origin};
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
  const key=JSON.stringify([machines(),spaces().map(s=>[s.id,s.folder,s.name,s.named,s.active,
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
