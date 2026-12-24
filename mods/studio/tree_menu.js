import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { theme } from "herdr";
import { action, icon } from "./ui.js";
import { newTree, readTrees } from "./worktrees.js";

function selectTree(view,selection,cx) {
  view.tree=selection;
  view.treePicker=null;
  view.handle.focus();
  cx.notify();
}

function selectNew(view,cx) {
  const picker=view.treePicker;
  if(!picker?.info?.repo || picker.loading) return;
  try {
    selectTree(view,newTree(picker.info,view.search.value().trim()),cx);
  } catch(e) {
    picker.error=e.message;
    cx.notify();
  }
}

export function openTrees(view,cx) {
  if(view.closed || view.started || view.preparing) return;
  if(!view.search) {
    view.search=InputState.new({placeholder:"输入新分支名，如 agent/preview"});
    view.search.on("change",(_,cx)=>{
      if(view.treePicker) view.treePicker.error=null;
      cx.notify();
    });
    view.search.on("submit",(_,cx)=>selectNew(view,cx));
  }
  const picker=view.treePicker={loading:true};
  view.search.set_value("");
  cx.notify();
  cx.spawn(async cx=>{
    try {
      picker.info=await readTrees({cwd:view.folder,on:view.machine||null});
      if(picker.info.repo?.cwd!==view.folder) {
        picker.info=null;
        picker.error="仓库目录已变化，请重新打开分支菜单";
      }
    } catch(e) {picker.error=e.message;}
    picker.loading=false;
    if(view.closed || view.treePicker!==picker) return;
    cx.notify();
    if(picker.info?.repo) cx.timer.after(50,()=>{
      if(!view.closed && view.treePicker===picker) view.search.focus();
    });
  });
}

function treeRow(id,glyph,label,note,tip,fn) {
  const t=theme();
  return h_flex().id(id).h(34).flex_none().items_center().px(8).gap(8).rounded(7)
    .tooltip(tip).accessibility_label(tip).text_color(fn?t.foreground:t.muted)
    .when(!!fn,x=>x.cursor_pointer().hover(e=>e.bg(t.hover)).on_click((_,cx)=>fn(cx)))
    .child(icon(glyph,15,t.muted))
    .child(div().flex_1().min_w(0).truncate().child(label))
    .child(div().flex_none().text_size(11).text_color(t.muted).child(note));
}

export function treeMenu(view,menu) {
  const t=theme(),picker=view.treePicker,{info}=picker;
  const caption=text=>div().px(8).h(23).flex_none().text_size(12).text_color(t.muted).truncate().child(text);
  const body=menu.h(380).p(9).gap(5)
    .child(h_flex().items_center().h(30).gap(5).flex_none()
      .child(action("tree-back","back","","返回分支菜单",()=>view.back()))
      .child(div().flex_1().font_semibold().text_size(15).child("Git 工作树"))
      .child(action("tree-refresh","refresh","","重新读取",cx=>openTrees(view,cx))));
  if(picker.loading) return body.child(caption("正在读取工作树…"));
  if(picker.error) body.child(div().px(8).py(3).text_size(12).text_color(t.blocked).child(picker.error));
  if(!info) return body;
  const list=v_flex().id("tree-list").flex_1().min_h(0).overflow_y_scrollbar();
  const {repo,base,trees}=info;
  const name=view.search.value().trim();
  let tip="输入新分支名";
  if(name) {
    try {tip=newTree(info,name).path;} catch(e) {tip=e.message;}
  }
  return body.child(h_flex().items_center().px(8).gap(4).h(26).flex_none()
    .child(div().flex_1().min_w(0).truncate().tooltip(repo.cwd).text_size(12).text_color(t.accent)
      .child(repo.cwd.split("/").pop()+" · "+base.label+" · "+base.oid.slice(0,7))))
    .child(h_flex().h(34).flex_none().items_center().px(9).gap(6).rounded(7).border_1()
      .border_color(t.border).bg(t.chrome).child(icon("branch",15,t.muted))
      .child(Input.new(view.search).flex_1().min_w(0).h_full().text_color(t.foreground).text_size(13)))
    .child(treeRow("tree-new","newTree","新建独立工作树","下一步",tip,name?cx=>selectNew(view,cx):null))
    .child(caption("选程序后从此提交创建，不带未提交更改"))
    .child(div().h(1).flex_none().mx(7).bg(t.border))
    .child(caption("使用已有工作树"))
    .child(list.children(trees.map((tree,i)=>treeRow("tree-select-"+i,"worktree",tree.label,
      tree.disabled?"不可用":tree===base?"当前":i===0?"主工作树":tree.oid?.slice(0,7)||"",
      tree.path,tree.disabled?null:cx=>selectTree(view,{info,...tree},cx)))));
}
