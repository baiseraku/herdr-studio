import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme } from "herdr";
import { action } from "./ui.js";
import { checkDisk } from "./edit.js";

export function retire(pair) {
  pair.retired=true;
  for(const state of [pair.mine,pair.remote,pair.changes].filter(Boolean)) {
    state.retired=true;
    state.serial=(state.serial||0)+1;
    state.listId=(state.listId||0)+1;
    state.editor?.release();
    state.scroll?.release();
    const d=state.draft;
    if(d) {
      state.draft=null;
      (d.source||d.code).release();
      d.input?.release();
      d.probe?.release();
    }
  }
}

export function prune(view) {
  for(const [key,pair] of view.sessions) {
    if(view.sessions.size<=24) break;
    if(pair===view.pair || pair.mine.draft || pair.remote?.draft || pair.mine.transfer || pair.remote?.transfer) continue;
    retire(pair);
    view.sessions.delete(key);
  }
}

// A closed terminal has no tab to navigate to. Keep the original path and
// mirror binding attached to its draft, never rebind them to the active cwd.
export function draftBar(view) {
  const others=[];
  for(const pair of view.sessions.values()) {
    for(const s of [pair.mine,pair.remote]) if(s?.draft && s!==view.s) others.push(s);
  }
  if(!others.length) return null;
  const index=(view.draftIndex||0)%others.length;
  const target=others[index];
  return h_flex().h(32).flex_none().items_center().px(10).text_size(12)
    .child(div().flex_1().min_w(0).truncate().text_color(theme().muted).tooltip(target.path)
      .child((target.remote?"远程草稿 · ":"草稿 · ")+target.path.split("/").pop()))
    .when(others.length>1,x=>x.child(action("cycle-draft","chevron-right",String(index+1)+"/"+others.length,
      "下一个草稿",()=>view.draftIndex=index+1)))
    .child(action("recover-draft","","继续编辑","在原路径继续编辑",cx=>{
      view.recovery=target;
      checkDisk(target,cx);
    }));
}
