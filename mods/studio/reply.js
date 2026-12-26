import { agents, appHome, exec, focused, layout, terminals, window as host } from "herdr";
import { showReplyFiles } from "./documents.js";

function current(view) {
  const pair=view.pair;
  if(view.closed || !pair || pair.retired || !pair.root ||
     !pair.terminal || pair.mine.discovering || pair.mine.detectError || view.width<210 ||
     host()?.visible===false) return null;
  const f=focused();
  if(f?.terminal!==pair.terminal || (f.shown && f.shown!==pair.terminal)) return null;
  const term=terminals().find(t=>t.address===pair.terminal);
  if(term?.state!=="live" || !term.created_ms || term.cwd!==pair.root) return null;
  // A focused helper can be displayed without an attached pane in agents().
  const agent=agents().find(a=>a.address===f.terminal && a.pane===f.pane) ||
    (term.parent && term.reported && {app:term.report?.app,status:term.status,since:term.status_ms});
  if(!agent || !["codex","mcode","agy","antigravity"].includes(agent.app) ||
     !["idle","done"].includes(agent.status)) return null;
  const preview=layout()?.children?.find(n=>n.id==="workspace")?.children?.find(n=>n.id==="preview");
  if(preview?.hidden) return null;
  const {address,created_ms:created,turn}=term;
  const {on,mirror}=pair.mine;
  if(mirror && (!mirror.id || !mirror.binding || pair.remote?.mirror!==mirror)) return null;
  const channel=on?{on}:mirror?{id:mirror.id,binding:mirror.binding}:null;
  return {address,created,channel,key:JSON.stringify([address,created,agent.app,turn,agent.since,channel])};
}

// Herdr reports completion even for a background tab. First paint on return
// catches up, while repeated renders (including done -> idle) do no IO.
export function watchReply(view,cx) {
  const pair=view.pair,reply=current(view);
  if(!reply) {
    view.replyRequest=null;
    view.failedReply=null;
    return;
  }
  if(pair.replyKey===reply.key ||
     (view.failedReply?.pair===pair && view.failedReply.key===reply.key) ||
     (view.replyRequest?.pair===pair && view.replyRequest.key===reply.key)) return;
  view.failedReply=null;
  const request=view.replyRequest={pair,key:reply.key};
  const valid=()=>view.replyRequest===request && view.pair===pair && current(view)?.key===reply.key;
  cx.spawn(async cx=>{
    try {
      const args=["-I","-B",appHome()+"/mods/studio/reply_files.py",
        reply.address,String(reply.created),pair.root];
      if(reply.channel) args.push(JSON.stringify(reply.channel));
      // Allow a CLI flush, then retry transient failures twice. A successful
      // empty result is final. Never let a retry follow a turn or focus change.
      for(const delay of [350,1500,4500]) {
        await cx.sleep(delay);
        if(!valid()) return;
        let paths;
        try {
          const result=await exec("/usr/bin/python3",args,{timeout:reply.channel?80000:6000});
          if(result.code===0) paths=JSON.parse(result.stdout);
        } catch { /* disconnected or still starting */ }
        if(!valid()) return;
        if(!Array.isArray(paths) || paths.some(p=>typeof p!=="string")) continue;
        pair.replyKey=reply.key;
        showReplyFiles(view,paths,cx);
        return;
      }
      // Avoid retrying on every paint. Reopening this view permits a fresh attempt.
      view.failedReply=request;
    } finally {
      if(view.replyRequest===request) view.replyRequest=null;
    }
  });
}
