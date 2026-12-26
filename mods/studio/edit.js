import { toggleSplit, splitView, disposeSplit } from "./scroll.js";
import { remoteText, saveRemote } from "./mirror.js";
import { div } from "gpui-kit";
import { Editor, h_flex, v_flex } from "gpui-base";
import { readTextFile, writeTextFile, focused, panes, notify, run, theme, settings } from "herdr";
import { action, header } from "./ui.js";
import { nameOf, createEditor, replyText } from "./preview.js";

const markdown=p=>/\.(md|markdown)$/i.test(p);
const warn=title=>notify({title,level:"warning"});
function mixedLines(text) {
  return text.includes("\r\n") && /(^|[^\r])\n/.test(text);
}
function utf8Bytes(text) {
  let bytes=0;
  for(let i=0;i<text.length;i++) {
    const c=text.charCodeAt(i);
    if(c<0x80) bytes+=1;
    else if(c<0x800) bytes+=2;
    else if(c>=0xd800 && c<=0xdbff && i+1<text.length) {
      const next=text.charCodeAt(i+1);
      if(next>=0xdc00 && next<=0xdfff) {bytes+=4;i++;}
      else bytes+=3;
    } else bytes+=3;
  }
  return bytes;
}
export function editable(s) {
  return !(s.interactive && !s.raw) && !s.on && (!s.remote || !!s.mirror?.writable) && !s.browse && !s.error && !s.diff &&
    s.data?.text!==undefined && !s.data.cut && !s.draft;
}

function refreshDirty(d) {
  d.dirty=d.code.value()!==d.baseline;
}
function setBase(d,text) {
  d.original=text;
  d.saved=false;
  d.baseline=d.code.value();
  d.dirty=false;
  d.conflict=null;
  d.confirm=null;
  d.compare=false;
  d.compareCache=null;
}

export function beginEdit(view,cx) {
  const s=view.s;
  if(!editable(s)) return;
  const text=s.data.text;
  if(mixedLines(text)) return warn("文件混用 CRLF 和 LF，已保持只读，避免改写未编辑的行");
  const selection=s.editor?.selected_range();
  const code=createEditor(s,text,false);
  const d=s.draft={code,split:false,saving:false};
  setBase(d,text);
  s.serial=(s.serial||0)+1;
  s.loading=false;
  view.pair.auto=false;
  code.on("change",(_,cx)=>{
    if(s.draft!==d || d.syncing) return;
    refreshDirty(d);
    d.confirm=null;
    cx.notify();
  });
  if(selection) code.set_selected_range(selection);
  cx.spawn(async cx=>{
    await cx.sleep(30);
    if(view.s===s && s.draft===d) code.focus();
  });
  cx.notify();
}

// A watcher may finish while a save is in flight. Only the newest read can change the draft.
export function checkDisk(s,cx,force=true) {
  const d=s.draft;
  if(s.retired || !d || d.saving || (!force && d.checking)) return;
  d.checking=true;
  const serial=++s.serial;
  cx.spawn(async cx=>{
    let text;
    try {
      text=s.remote?await remoteText(s,force):
        s.replyRoot?await replyText(s.path,s.replyRoot):await readTextFile(s.path);
    } catch { text=null; }
    if(s.serial!==serial || d!==s.draft || d.saving) return;
    d.checking=false;
    refreshDirty(d);
    if(d.conflict && d.conflict.text!==text) d.confirm=null;
    if(text===d.original) {
      d.conflict=null;
      d.compare=false;
    } else if(text==null || text.includes("\0") || text.length>400000) {
      d.conflict={text:null};
      d.confirm=null;
      d.compare=false;
    } else if(!d.dirty && !d.conflict) {
      if(mixedLines(text)) {
        d.conflict={text};
        d.confirm=null;
      } else {
        const range=d.code.selected_range();
        d.code.set_value(text);
        setBase(d,text);
        const limit=d.baseline.length;
        d.code.set_selected_range({start:Math.min(range.start,limit),end:Math.min(range.end,limit)});
      }
    } else if(d.conflict?.text!==text) {
      d.conflict={text};
      d.confirm=null;
    }
    cx.notify();
  });
}

function save(s,cx,replace=false) {
  const d=s.draft;
  if(!d || d.saving || (!replace && d.conflict)) return;
  const expected=replace?d.conflict?.text:d.original;
  if(expected==null) return;
  if(mixedLines(expected) || (!replace && mixedLines(d.original)))
    return warn("文件混用 CRLF 和 LF，未保存");
  const snapshot=d.code.value();
  if(!replace && snapshot===d.baseline) return;
  // Restore CRLF for files whose editor normalized line endings.
  const text=expected.includes("\r\n") && !/(^|[^\r])\n/.test(expected)
    ?snapshot.replace(/\r?\n/g,"\r\n"):snapshot;
  if(text.length>400000 || text.includes("\0") || utf8Bytes(text)>1048576) return warn("内容过长或包含空字符，未保存");
  d.saving=true;
  d.confirm=null;
  ++s.serial;
  cx.notify();
  cx.spawn(async cx=>{
    try {
      if(s.remote) await saveRemote(s,text,expected);
      else await writeTextFile(s.path,text,expected);
      if(s.draft!==d) return;
      d.original=text;
      d.baseline=snapshot;
      d.conflict=null;
      d.compare=false;
      d.compareCache=null;
      refreshDirty(d);
      d.saved=true;
    } catch(error) {
      warn(s.remote?error.message||"远端未确认保存，请核对版本":"未保存，正在检查文件变化和写入权限");
    } finally {
      d.saving=false;
      checkDisk(s,cx);
      cx.notify();
    }
  });
}

function finish(view,cx) {
  const s=view.s,d=s.draft;
  if(d.saving) return;
  refreshDirty(d);
  if(d.dirty && d.confirm!=="discard") {d.confirm="discard";return;}
  s.draft=null;
  if(typeof disposeSplit==="function") disposeSplit(d);
  (d.source||d.code).release();
  d.input?.release();
  d.probe?.release();
  s.editor?.release();
  s.editor=null;
  s.data=null;
  view.load(cx,"select");
}

export function sendSelection(view,code,cx) {
  const s=view.s, f=focused();
  const {start,end}=code.selected_range();
  const value=code.value(), piece=value.slice(start,end);
  if(!piece.trim()) return warn("请先在正文中选中文字");
  if(piece.length>32000) return warn("选区超过 32000 字符，请缩小范围");
  if(!f?.terminal || f.terminal!==view.pair.terminal || !panes().some(p=>p.pane===f.pane && p.program?.agent))
    return warn("请在 Agent 对话中发送选区");
  const first=value.slice(0,start).split("\n").length;
  const last=first+piece.replace(/\n$/,"").split("\n").length-1;
  const where=s.path+":"+first+(last>first?"-"+last:"");
  const message=where+(s.draft?.dirty?"（未保存）":"")+"\n"+piece.replace(/\r\n?/g,"\n").replace(/\n+$/,"");
  cx.write_to_clipboard(message.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g,""));
  run("terminal.paste");
}

function compare(d) {
  const t=theme();
  const conflictText=d.conflict.text, snapshot=d.code.value();
  let diff=d.compareCache;
  if(!diff || diff.conflict!==conflictText || diff.snapshot!==snapshot) {
    const old=conflictText.replace(/\r\n/g,"\n").split("\n");
    const mine=snapshot.replace(/\r\n/g,"\n").split("\n");
    let start=0,end=0;
    while(start<old.length && old[start]===mine[start]) start++;
    while(end<Math.min(old.length,mine.length)-start && old[old.length-1-end]===mine[mine.length-1-end]) end++;
    diff=d.compareCache={
      conflict:conflictText,
      snapshot,
      start,
      oldText:old.slice(start,old.length-end).join("\n")||"（空）",
      mineText:mine.slice(start,mine.length-end).join("\n")||"（空）",
    };
  }
  const section=(title,body,color)=>v_flex().gap(6)
    .child(div().font_semibold().text_color(color).child(title))
    .child(div().font_family(settings().font_family).child(body));
  return v_flex().id("compare").flex_1().min_h(0).overflow_y_scrollbar().p(14).gap(16)
    .child(div().text_color(t.muted).child("从第 "+(diff.start+1)+" 行起，省略相同的开头和结尾"))
    .child(section("文件版本",diff.oldText,t.blocked)).child(section("我的版本",diff.mineText,t.accent));
}

export function editPanel(view) {
  const s=view.s,d=s.draft,t=theme(),wide=view.width>=440;
  refreshDirty(d);
  const state=d.saving?"保存中":d.dirty?"未保存":d.saved?"已保存":"编辑中";
  const buttons=header()
    .child(div().flex_1().min_w(0).truncate().font_semibold().tooltip(s.path).child(nameOf(s.path)))
    .when(d.dirty,x=>x.child(div().size(6).rounded_full().bg(t.blocked)))
    .when(markdown(s.path),x=>x.child(action("split-md","splitMarkdown",wide?"预览":"","实时预览 Markdown",cx=>toggleSplit(d,cx),d.split)))
    .when(!view.recovered,x=>x.child(action("send-text","send",wide?"发送选区":"","将选区和行号粘贴到 Agent 输入框",cx=>sendSelection(view,d.code,cx))))
    .when(!d.conflict,x=>x.child(action("save-text","save",wide?(s.remote?"保存到远端":"保存"):"",s.remote?"保存到远端 ⌘S":"保存 ⌘S",cx=>save(s,cx),d.dirty)));
  const box=v_flex().flex_1().min_h(0).child(buttons);
  if(d.confirm) {
    const discard=d.confirm==="discard", overwrite=d.confirm==="overwrite", close=d.confirm==="close";
    box.child(h_flex().h(38).flex_none().items_center().px(8)
      .child(div().flex_1().truncate().text_color(t.blocked).child(overwrite?(s.remote?"覆盖远端文件？":"覆盖磁盘版本？"):close?"放弃未保存修改并关闭标签？":"放弃未保存修改？"))
      .child(action("no","","取消","返回编辑",()=>d.confirm=null))
      .child(action("yes","",overwrite?"覆盖":"放弃","确认操作",cx=>{
        if(close) view.discardTab(cx);
        else if(discard) finish(view,cx);
        else if(overwrite) save(s,cx,true);
        else if(d.conflict?.text!=null) {
          const text=d.conflict.text;
          if(mixedLines(text)) {d.confirm=null;warn("文件混用 CRLF 和 LF，无法重载");return;}
          d.code.set_value(text);setBase(d,text);checkDisk(s,cx);
        }
      })));
  } else if(d.conflict) {
    const available=d.conflict.text!=null;
    const mixed=available && mixedLines(d.conflict.text);
    box.child(h_flex().h(38).flex_none().items_center().px(6)
      .child(div().flex_1().truncate().text_color(t.blocked).child(available?"文件已变更":"文件不可用，已保留草稿"))
      .when(available,x=>x
        .child(action("compare","",d.compare?"返回":"对比","比较磁盘与草稿",()=>d.compare=!d.compare))
        .when(!mixed,y=>y.child(action("reload","","重载","使用文件最新内容",()=>d.confirm="reload")))
        .child(action("overwrite","","覆盖","用草稿覆盖文件",()=>d.confirm="overwrite")))
      .when(!available,x=>x.child(action("retry","","重试","重新读取文件",cx=>checkDisk(s,cx)))));
  }
  if(d.compare && d.conflict?.text!=null) box.child(compare(d));
  else if(d.split) box.child(splitView(d,s.path));
  else box.child(Editor.new(d.code).font_family(settings().font_family).text_size(13).flex_1().min_h(0));
  return box.child(h_flex().h(34).items_center().px(12).text_size(12).text_color(t.muted)
    .child(div().flex_1().child((s.remote?"远程 · ":"")+state)).child(action("finish","","完成","退出编辑",cx=>finish(view,cx))));
}

export function editKey(view,e,cx) {
  if(!e.modifiers.platform || e.modifiers.alt || e.modifiers.shift) return;
  if(e.key==="s" && view.s.draft) save(view.s,cx);
  else if(e.key==="e" && editable(view.s)) beginEdit(view,cx);
  else return;
  cx.stop_propagation();
}
