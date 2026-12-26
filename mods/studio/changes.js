import { branchLabel } from "./branch_visibility.js";
import { fileIcon } from "./formats.js";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { action, icon } from "./ui.js";
import { chooseRepo } from "./branch_status.js";
import { back, expandCommit, moreHistory, openDiff, refreshReview, watchReview } from "./review.js";
import { diffView } from "./diff_view.js";

const groups=[["work","未暂存"],["index","已暂存"],["new","未跟踪"]];
const kinds={M:"已修改",A:"已添加",D:"已删除",R:"重命名",C:"复制",T:"类型变化",U:"冲突","?":"未跟踪"};
// Only the display changes. Git returns '?' for untracked and 'U' for unmerged.
const statusCode={"?":"U",U:"!"};
const name=path=>path.split("/").pop();
const label=(value,color)=>div().flex_none().text_size(12).text_color(color||theme().muted).child(value);
const muted=value=>div().px(12).py(9).flex_none().text_size(12).text_color(theme().muted).child(value);

function clickable(id,tip,fn) {
  const t=theme();
  return h_flex().id(id).flex_none().items_center().px(9).gap(8).rounded(7)
    .cursor_pointer().hover(x=>x.bg(t.hover)).tooltip(tip).accessibility_label(tip)
    .on_click((_,cx)=>{cx.stop_propagation();fn(cx);cx.notify();});
}

function section(s,id,title,total) {
  const t=theme();
  return clickable("section-"+id,(s.fold[id]?"展开":"收起")+title,()=>{s.fold[id]=!s.fold[id];})
    .h(36).child(icon(s.fold[id]?"expand":"collapse",14,t.muted))
    .child(div().font_semibold().child(title))
    .when(total!=null,x=>x.child(div().rounded(5).bg(t.chrome).px(6).py(1)
      .text_color(t.muted).text_size(11).child(String(total))));
}

function fileRows(view,group,files,sha,initial=60) {
  const s=view.s,t=theme(),limit=s.limits[group]||(files.length===initial+1?files.length:initial);
  const rows=files.slice(0,limit).map((file,i)=>{
    const {path,old,kind,added,removed}=file,base=name(path);
    const dir=old?"← "+old:path.slice(0,-base.length-1);
    const color=kind==="D"?t.ansi1:kind==="A" || kind==="?"?t.ansi2:kind==="U"?t.blocked:t.accent;
    const tip=[kinds[kind],old,path].filter(Boolean).join(" · ");
    return clickable("change-"+group+"-"+i,tip,cx=>openDiff(view,cx,file,sha))
      .h(32).ml(sha?18:6).gap(8)
      .child(div().w(15).text_center().flex_none()
        .font_family("Menlo").text_size(12).font_weight(700)
        .text_color(color).child(statusCode[kind]||kind))
      .child(fileIcon(path,17))
      .child(div().min_w(0).max_w(Math.max(72,view.width*0.47)).truncate().text_ellipsis_start().child(base))
      .child(div().flex_1().min_w(0).truncate().text_ellipsis_start().text_color(t.dim).text_size(12).child(dir))
      .when(added>0,x=>x.child(label("+"+added,t.ansi2)))
      .when(removed>0,x=>x.child(label("−"+removed,t.ansi1)));
  });
  if(files.length>initial+1) {
    const footer=h_flex().ml(sha?18:6).h(28).flex_none().items_center();
    const n=Math.min(100,files.length-limit);
    if(n>0) {
      const title="再显示 "+n+" 项";
      footer.child(clickable("more-"+group,title,()=>{s.limits[group]=limit+n;})
        .h(28).child(icon("showMore",14,t.accent)).child(label(title,t.accent)));
    }
    if(limit>initial) {
      footer.child(clickable("less-"+group,"收起文件",()=>{
        delete s.limits[group];
        s.scroll?.scroll_to_item(0);
      }).h(28).child(icon("showLess",14,t.accent))
        .when(n<=0 || view.width>=280,x=>x.child(label("收起文件",t.accent))));
    }
    rows.push(footer);
  }
  return rows;
}

function timeText(seconds) {
  const d=new Date(seconds*1000),pad=n=>String(n).padStart(2,"0");
  return [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join("-")+" "+pad(d.getHours())+":"+pad(d.getMinutes());
}

function commitRow(view,row,i) {
  const t=theme(),s=view.s,open=s.expanded===row.sha,time=timeText(row.time);
  const short=row.sha.slice(0,8);
  return clickable("commit-"+row.sha,[row.title,row.author,time,row.sha].join("\n"),
    cx=>expandCommit(view,cx,row.sha)).h(54).gap(10)
    .when(open,x=>x.bg(t.selected))
    .child(icon("commit",17,i===0 || open?t.accent:t.muted))
    .child(v_flex().flex_1().min_w(0).gap(4)
      .child(div().truncate().font_medium().child(row.title))
      .child(h_flex().items_center().gap(9)
        .child(label(short,open?t.accent:t.muted))
        .when(view.width>=340,x=>x.child(div().min_w(0).truncate().text_size(12).text_color(t.muted).child(row.author)))
        .child(label(view.width>=410?time:time.slice(5,10)))))
    .child(icon(open?"collapse":"expand",14,t.dim));
}

// Overview refreshes replace the snapshot. Pagination only appends commits.
const counts=new WeakMap();
function changeCount(data) {
  if(!counts.has(data)) {
    const paths=new Set();
    for(const [key] of groups) for(const file of data[key]) paths.add(file.path);
    counts.set(data,paths.size);
  }
  return counts.get(data);
}

function overview(view) {
  const s=view.s,t=theme(),info=s.info,data=info?.review;
  const panel=v_flex().id("review-list").flex_1().min_h(0).px(10).py(6)
    .overflow_y_scrollbar().track_scroll(s.scroll);
  if(!data) {
    if(s.busy) return panel.items_center().justify_center().child(muted("正在读取 Git 仓库…"));
    if(s.error) return panel;
    if(info?.folders?.length) return panel.child(muted("选择仓库")).children(info.folders.map((folder,i)=>
      clickable("review-repo-"+i,folder,()=>chooseRepo(s.scope,folder)).h(37)
        .child(icon("repo",16,t.muted)).child(div().flex_1().truncate().child(folder))));
    return panel.items_center().justify_center().child(icon("repo",26,t.muted))
      .child(muted("当前目录没有 Git 仓库"));
  }
  const active=groups.filter(([k])=>data[k].length);
  const count=changeCount(data);
  // Leave room for recent history, even with large working trees.
  const initial=active.length===1?7:active.length===2?4:3;
  panel.child(section(s,"changes","工作区变更",count));
  if(!s.fold.changes) {
    if(!count && !data.warnings.length) panel.child(h_flex().h(42).flex_none().px(12).gap(8).items_center()
      .child(icon("clean",16,t.ansi2)).child(label("工作区干净")));
    for(const warning of data.warnings) panel.child(muted(warning));
    for(const [key,title] of active) {
      const files=data[key];
      panel.child(clickable("group-"+key,title,()=>{
        s.fold[key]=!s.fold[key];
        if(s.fold[key]) delete s.limits[key];
      }).ml(6).h(29)
        .child(icon(s.fold[key]?"expand":"collapse",12,t.dim))
        .child(label(title)).child(label(String(files.length),t.dim)));
      if(!s.fold[key]) panel.children(fileRows(view,key,files,null,initial));
    }
  }
  panel.child(div().h(1).mx(9).my(9).flex_none().bg(t.border))
    .child(section(s,"history","版本历史"));
  if(!s.fold.history) {
    if(!data.commits.length) panel.child(muted("尚无提交"));
    data.commits.forEach((row,i)=>{
      panel.child(commitRow(view,row,i));
      if(s.expanded!==row.sha) return;
      for(const notice of s.commitWarnings||[]) panel.child(muted(notice));
      if(s.busy==="commit") panel.child(muted("正在读取提交…"));
      else if(s.files?.length) panel.children(fileRows(view,"commit",s.files,row.sha));
      else if(s.files) panel.child(muted("本次提交没有文件变更"));
    });
    if(data.more) panel.child(action("more-history","",s.busy==="more"?"正在读取…":"加载更早的提交",
      "继续读取版本历史",cx=>moreHistory(view,cx)));
  }
  return panel;
}

export function changes(view,cx) {
  watchReview(view,cx);
  const s=view.s,info=s.info,t=theme(),repo=info?.repo,detail=s.detail;
  const title=detail?detail.file.path:(info?.choice||(
    info?.mirror && info.mirror.root===repo?.cwd?s.scope?.name:name(s.scope?.project||repo?.cwd||s.scope?.cwd||""))||"Git");
  const bar=h_flex().h(42).px(12).gap(8).items_center().flex_none().border_b(1).border_color(t.border)
    .when(!!detail,x=>x.child(action("review-back","back","","返回变更和版本历史",()=>{
      back(s);s.resume=true;
    })))
    .when(!detail,x=>x.child(icon("repo",16,t.muted)))
    .child(div().min_w(0).truncate().text_ellipsis_start().font_medium()
      .tooltip(detail?title:repo?.cwd||title).child(title))
    .when(!detail && !!repo,x=>x.child(icon("branch",14,t.accent))
      .child(div().min_w(0).truncate().text_size(12).text_color(t.accent).tooltip(branchLabel(repo)).child(branchLabel(repo))))
    .child(div().flex_1())
    .when(!!s.busy,x=>x.child(icon("wait",15,t.muted)))
    .when(!s.busy,x=>x.child(action("review-refresh","refresh","","刷新变更与历史",cx=>refreshReview(view,cx))));
  const body=v_flex().flex_1().min_h(0).child(bar);
  if(s.error) body.child(div().px(15).py(8).text_size(12).text_color(t.blocked).child(s.error));
  if(detail) return s.data?body.child(diffView(s)):body.child(muted(s.busy?"正在读取差异…":""));
  return body.child(overview(view));
}
