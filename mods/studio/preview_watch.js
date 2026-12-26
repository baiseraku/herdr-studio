import { home, layout, watchFolder, window as host } from "herdr";
import { pollMirror } from "./mirror.js";
import { visual } from "./preview.js";
import { live } from "./web.js";

const ignore=/(^|\/)(\.|node_modules\/|dist\/|build\/|target\/|log\/|vendor\/|__pycache__\/)|(?:secret|credential|token|password|auth)\w*\.json$/i;
const parent=p=>p.slice(0,p.lastIndexOf("/"))||"/";

export function watchPreview(view,cx) {
  const s=view.s;
  const dir=s.browse?s.dir:parent(s.path);
  const root=s.root && s.root!==home() && s.root!=="/" && (dir===s.root || dir.startsWith(s.root+"/"))?s.root:dir;
  if(view.watching===s && view.root===root && view.isRemote===!!s.remote) return;
  view.isRemote=!!s.remote;
  view.watching=s;
  view.root=root;
  view.pending?.cancel();
  const id=view.generation=(view.generation||0)+1;
  if(!root) return;
  if(s.remote) return pollMirror(view,s,id,cx);
  cx.spawn(async cx=>{
    const busy=()=>s.browse?s.listing:s.loading || s.draft?.checking;
    const watching=!s.on && root!==home() && root!=="/";
    let pending;
    while(id===view.generation && !view.closed) {
      let paths=[];
      let recovering=false;
      if(watching) {
        try {
          view.pending=pending||watchFolder(root);
          paths=await view.pending;
          if(id!==view.generation || view.closed) return;
          // Arm the next watch before rendering so rapid saves are queued.
          view.pending=pending=watchFolder(root);
          pending.catch(()=>{});
          if(s.diff && paths.some(p=>/\/\.git\/(HEAD|index|packed-refs|refs\/.*)$/.test(p))) paths=[];
          if(paths.length && paths.every(p=>p!==root && p!==s.path && ignore.test(p.slice(root.length+1)))) continue;
        } catch {
          pending=null;
          if(id!==view.generation || view.closed) return;
          recovering=true;
          await cx.sleep(4000);
        }
      } else {
        await cx.sleep(4000);
        if(id!==view.generation || view.closed) return;
        if(view.width<210 || host()?.visible===false ||
            layout()?.children?.find(n=>n.id==="workspace")?.children?.find(n=>n.id==="preview")?.hidden) continue;
      }
      if(id!==view.generation || view.closed) return;
      // A failed watch may have missed changes. Always catch up once the
      // current read finishes. Regular timer polls can wait for the next tick.
      do {
        await cx.sleep(180);
        if(id!==view.generation || view.closed) return;
      } while(recovering && busy());
      if(!watching && busy()) continue;
      if(s.browse && (!paths.length || paths.some(p=>p===root || parent(p)===s.dir))) view.list(cx);
      // Fetch full binary snapshots only on open or explicit refresh.
      if(s.on && !s.browse && (visual.test(s.path) || /\.xlsx$/i.test(s.path))) continue;
      if(live(s)) {
        const assets=paths.some(p=>p.startsWith(parent(s.path)+"/") && /\.(css|js|mjs|svg|png|webp|jpe?g|json|woff2?)$/i.test(p) && !ignore.test(p.slice(root.length+1)));
        if(paths.includes(s.path) || paths.includes(root) || assets || (!paths.length && root!==home() && root!=="/")) view.load(cx);
        continue;
      }
      if(!s.browse && (!paths.length || paths.includes(root) || paths.includes(s.path) || paths.includes(parent(s.path)))) view.load(cx);
    }
  });
}
