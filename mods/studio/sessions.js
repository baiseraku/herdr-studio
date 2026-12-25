import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme } from "herdr";
import { action } from "./ui.js";
import { disposeSplit } from "./scroll.js";

// Each source keeps its directory browser for the life of the session.
// Documents are separate objects so pending reads/saves never change targets.
export function states(source) {
  return source?[source,...(source.tabs||[])]:[];
}

export function hasDraft(pair) {
  return [pair.mine,pair.remote].some(source=>states(source).some(s=>s.draft));
}

export function releaseState(state) {
  if(state.retired) return;
  state.retired=true;
  state.serial=(state.serial||0)+1;
  state.listId=(state.listId||0)+1;
  state.editor?.release();
  state.scroll?.release();
  const d=state.draft;
  if(d) {
    state.draft=null;
    if(typeof disposeSplit==="function") disposeSplit(d);
    (d.source||d.code).release();
    d.input?.release();
    d.probe?.release();
  }
}

export function retire(pair) {
  pair.retired=true;
  for(const source of [pair.mine,pair.remote,pair.changes]) {
    for(const state of states(source)) releaseState(state);
  }
}

export function prune(view) {
  if(view.key!==undefined && view.sessions.get(view.key)===view.pair) {
    view.sessions.delete(view.key);
    view.sessions.set(view.key,view.pair);
  }
  for(const [key,pair] of view.sessions) {
    if(view.sessions.size<=24) break;
    if(pair===view.pair || [pair.mine,pair.remote].some(source=>
      states(source).some(s=>s.draft || s.transfer))) continue;
    retire(pair);
    view.sessions.delete(key);
  }
}

// A closed terminal has no tab to navigate to. Keep the original path and
// mirror binding attached to its draft, never rebind them to the active cwd.
export function draftBar(view,checkDisk) {
  const others=[];
  for(const pair of view.sessions.values()) {
    for(const source of [pair.mine,pair.remote]) {
      if(source===view.pair[view.pair.active]) continue;
      for(const s of states(source)) if(s.draft) others.push(s);
    }
  }
  if(!others.length) return null;
  const index=(view.draftIndex||0)%others.length;
  const target=others[index];
  return h_flex().h(32).flex_none().items_center().px(10).text_size(12)
    .child(div().flex_1().min_w(0).truncate().text_color(theme().muted).tooltip(target.path)
      .child((target.remote?"远程草稿 · ":"草稿 · ")+target.path.split("/").pop()))
    .when(others.length>1,x=>x.child(action("cycle-draft","cycleDraft",String(index+1)+"/"+others.length,
      "下一个草稿",()=>view.draftIndex=index+1)))
    .child(action("recover-draft","draft",view.width<360?"":"继续编辑","在原路径继续编辑",cx=>{
      target.draft.confirm=null;
      view.recovery=target;
      checkDisk(target,cx);
    }));
}
