import { request } from "./transport.js";
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { home, appHome, agents, panes, watchFolder, theme, exec } from "herdr";
import { icon } from "./ui.js";


const ignored=/(^|\/)(\.|node_modules\/|dist\/|build\/|target\/|log\/|vendor\/|__pycache__\/)/;
const clean=p=>p.replace(/\/$/,"");

export function createPair(root,on,terminal) {
  const make=()=>({root,localRoot:root,on,dir:root,recent:[],browse:true});
  return {mine:make(),remote:on?make():null,agent:{...make(),agent:true},
    terminal,root,active:on?"remote":"mine",auto:true,lastWork:0};
}

export function trackWork(pair) {
  const current=agents().find(a=>a.address===pair.terminal);
  const now=Date.now();
  if(current?.status==="working") {
    pair.lastWork=now;
    pair.wasWorking=true;
  } else if(pair.wasWorking) {
    pair.lastWork=now;
    pair.wasWorking=false;
  }
  return !!current && (current.status==="working" || now-pair.lastWork<2500);
}

function receive(view,pair,cx,file,when,mirror,version) {
  if(view.pair!==pair || view.closed || when<(pair.latest||0)) return;
  if(mirror) {
    const base=clean(mirror.root);
    if(!file.startsWith("/")) file=base+"/"+file;
    if(!file.startsWith(base+"/") || file.split("/").includes("..")) return;
  }
  if(pair.latest===when && pair.lastFile===file && pair.lastVersion===version) return;
  pair.lastVersion=version;
  pair.latest=when;
  pair.lastFile=file;
  pair.pending={file,mirror};
  if(!pair.agent.pin && (pair.active==="agent" || pair.auto)) view.showTab("agent",cx);
  cx.notify();
}

export function follow(view,pair,cx) {
  const mirror=pair.mine.mirror;
  const root=mirror?.local||pair.root;
  const id=view.followId=(view.followId||0)+1;
  view.followPending?.cancel();
  if(!root || root===home() || root==="/" || pair.mine.on || !pair.terminal) return;
  const valid=()=>!view.closed && view.followId===id && view.pair===pair;
  let since=Date.now()-1000;
  let batch=0;
  cx.spawn(async cx=>{
    while(valid()) {
      let paths;
      try {
        view.followPending=watchFolder(root);
        paths=await view.followPending;
      } catch {
        await cx.sleep(5000);
        continue;
      }
      if(!valid()) return;
      const after=since;
      since=Date.now()-1000;
      if(!paths.length || !trackWork(pair)) continue;
      const names=paths.filter(path=>{
        if(!path.startsWith(clean(root)+"/")) return false;
        const rel=path.slice(root.length+1);
        if(mirror && rel===".ferret/audit.log") return true;
        return (!mirror || rel.startsWith("cache/")) && !ignored.test(rel);
      }).slice(-64);
      if(!names.length) continue;
      // Two active agents in one checkout cannot be distinguished by a directory watch.
      const jobs=agents().filter(a=>a.status==="working" && a.address!==pair.terminal);
      if(panes().some(p=>p.cwd && (p.cwd===root || p.cwd.startsWith(root+"/")) && jobs.some(a=>a.pane===p.pane))) continue;
      const observed=Date.now(), sequence=++batch;
      cx.spawn(async cx=>{
        await cx.sleep(mirror?500:140);
        if(!valid()) return;
        try {
          const result=await exec("/usr/bin/python3",["-I","-B",appHome()+"/mods/studio/edits.py",root,
            String(Math.max(after,observed-5000)),JSON.stringify(names),mirror?"mirror":"local"],{timeout:4000});
          if(!valid() || result.code!==0) return;
          const edits=JSON.parse(result.stdout);
          if(!edits.length) return;
          if(mirror) {
            // Ferret logs intent before SSH completion. Only follow a confirmed file.
            const records=edits.map(([when,path,order],i)=>[when,path,order||[0,i]]);
            for(const delay of [0,900,2500,6000]) {
              if(delay) await cx.sleep(delay);
              if(!valid() || sequence!==batch) return;
              const {confirmed=[]}=await request("confirm",pair.mine,JSON.stringify(records));
              if(!valid() || sequence!==batch) return;
              const latest=confirmed.sort(([a,,x],[b,,y])=>a-b || x[0]-y[0] || x[1]-y[1]).pop();
              if(latest) receive(view,pair,cx,latest[1],latest[0],mirror,latest[3]);
              if(confirmed.length===records.length && delay>=2500) break;
            }
          } else {
            const [when,path]=edits[edits.length-1];
            if(valid() && sequence===batch) receive(view,pair,cx,path,when,null);
          }
        } catch { /* A transient filesystem event must not stop the watcher. */ }
      });
    }
  });
}

export function waiting(s) {
  const t=theme();
  return v_flex().flex_1().items_center().justify_center().p(16).gap(10).text_color(t.muted)
    .child(icon("bot",28,t.accent))
    .child(div().font_medium().text_color(t.foreground).child(s.on?"此远程终端暂不支持跟随":"等待 Agent 修改文件"))
    .child(div().text_size(12).child(s.on?"可在「远程」中浏览":"检测到写入后会在这里预览"));
}

export async function permittedFollow(s,path) {
  if(s.remote) return true; // confirm already checked the full remote path.
  const result=await exec("/usr/bin/python3",["-I","-B",appHome()+"/mods/studio/edits.py",
    s.root,"0",path,"verify"],{timeout:4000});
  return result.code===0 && result.stdout.trim()==="true";
}
