import { readDiff } from "./diff.js";
import { diffView } from "./diff_view.js";
import { icon } from "./ui.js";
import { picture } from "./pan.js";
import { div } from "gpui-kit";
import { h_flex, v_flex, Editor, EditorState, TextView } from "gpui-base";
import { exec, appHome, readTextFile, theme, settings } from "herdr";

export const nameOf = p=>p.split("/").pop();
export const visual=/\.(png|jpe?g|gif|webp|heic|heif|avif|icns|ico|bmp|tiff?|svg|pdf|docx?|pptx?|xls|pages|key|numbers)$/i;
export const presentation=/\.pptx?$/i;
export const table=/\.(csv|tsv|xlsx)$/i;
export const rich=/\.(md|markdown|html?)$/i;
const alias={ts:"js",tsx:"js",jsx:"js",py:"python",rs:"rust",sh:"bash",toml:"yaml"};
const htmlCache=new WeakMap();
function cleanHtml(data) {
  let clean=htmlCache.get(data);
  if(clean===undefined) {
    clean=data.text
      .replace(/<(script|style|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,"")
      .replace(/<(script|style|head)\b[^>]*>[\s\S]*$/gi,"");
    htmlCache.set(data,clean);
  }
  return clean;
}
async function helper(program,args) {
  const result=await exec(program,args,{timeout:12000});
  if(result.code!==0) throw Error("无法渲染，请用系统预览");
  return result.stdout.trim();
}
async function slidePreview(dir,path,on) {
  const args=["-I","-B",dir+"slides.py",path,on||""];
  const result=await exec("/usr/bin/python3",args,{timeout:on?260000:105000});
  if(result.code!==0) throw Error("无法生成演示文稿预览，请刷新重试");
  const data=JSON.parse(result.stdout);
  if(!data.file) throw Error(data.error||"无法打开演示文稿");
  return data.file;
}

async function source(dir,path,on,root,text=false) {
  const op=root?(text?"reply-text":"reply-file"):"native";
  const args=["-I","-B",dir+"mirror.py",op,on||"",path];
  if(root) args.push(root);
  const result=await exec("/usr/bin/python3",args,{timeout:on?155000:15000});
  if(result.code!==0) throw Error("无法读取预览文件");
  const data=JSON.parse(result.stdout);
  const value=text?data.text:data.file;
  if(typeof value!=="string") throw Error(data.error||"无法读取预览文件");
  return value;
}

export function replyText(path,root,on) {
  return source(appHome()+"/mods/studio/",path,on,root,true);
}

export async function read(path,on,page,raw,diff,currentDeck,root) {
  if(diff) return readDiff(path,on);
  const dir=appHome()+"/mods/studio/";
  if(visual.test(path)) {
    let deck=currentDeck||null;
    if(!deck && root) deck=await source(dir,path,on,root);
    if(!currentDeck && presentation.test(path)) deck=await slidePreview(dir,deck||path,root?null:on);
    if(!deck && on) deck=await source(dir,path,on);
    const data=await helper(dir+"render",[deck||path,appHome()+"/data/studio",String(page)]);
    const [file,count,w,h]=data.split(" ");
    return {file:"data/studio/"+file,count:+count,ratio:h/w,deck};
  }
  if(table.test(path) && !raw && (!on || /\.xlsx$/i.test(path))) {
    const file=on || root?await source(dir,path,on,root):path;
    return {rows:JSON.parse(await helper("/usr/bin/python3",["-I",dir+"table.py",file]))};
  }
  const text=root?await replyText(path,root,on):await readTextFile(path,{on});
  if(text==null || text.includes("\0")) throw Error("文件不存在或为二进制格式");
  return {text:text.slice(0,400000),cut:text.length>400000};
}
export function display(d,width) {
  const t=theme();
  if(d.error || !d.data) return v_flex().flex_1().items_center().justify_center().gap(12).p(24).text_color(t.muted)
    .child(icon(d.error?"error":"loading",26,d.error?t.blocked:t.muted))
    .child(div().font_medium().text_color(t.foreground).child(d.error?"预览不可用":presentation.test(d.path)?"正在生成幻灯片预览…":"正在读取文件…"))
    .when(!!d.error,x=>x.child(div().text_size(12).child(d.error.replace(/^Error: /,""))));
  if(d.diff) return diffView(d);
  const {file,rows,text}=d.data;
  const scroll=()=>div().id("doc"+d.path).flex_1().min_h(0).overflow_scrollbar().track_scroll(d.scroll).p(16);
  if(file) return picture(d);
  if(rows) {
    const n=Math.max(1,...rows.map(r=>r.length));
    return scroll().child(v_flex().w(n*142).children(rows.map((r,i)=>
      h_flex().h(34).items_center().flex_none().when(!i,x=>x.font_semibold().text_color(t.accent)).bg(i===0?t.selected:i%2?t.surface:t.chrome)
        .children(Array.from({length:n},(_,j)=>div().w(142).flex_none().px(7).py(5).truncate().child(r[j]||"")))))
      .child(div().p(8).text_color(t.muted).child("最多显示 100 行 × 24 列，每格前 120 字符")));
  }
  if(!d.raw && rich.test(d.path)) {
    const html=/\.html?$/i.test(d.path);
    const content=html ? TextView.html("html"+d.path,cleanHtml(d.data))
      : TextView.markdown("md"+d.path,text);
    return div().id("rich"+d.path).flex_1().min_h(0).overflow_y_scrollbar()
      .track_scroll(d.scroll).px(width>440?25:16).py(20).child(content.selectable(true).text_size(15));
  }
  if(!d.editor) return div();
  return Editor.new(d.editor).font_family(settings().font_family).text_size(13).flex_1().min_h(0);
}

export const previewText=({text,cut})=>text+(cut?"\n… 已截断":"");

export function prepareEditor(d) {
  if(d.diff) return;
  const {text}=d.data;
  if(text===undefined || (!d.raw && rich.test(d.path))) return;
  if(!d.editor) d.editor=createEditor(d,previewText(d.data),true);
}

export function createEditor(d,value,readonly) {
  const t=theme();
  const name=nameOf(d.path);
  const dot=name.lastIndexOf(".");
  const ext=dot>0?name.slice(dot+1).toLowerCase():"";
  return EditorState.new({readonly,language:alias[ext]||ext,
    value,soft_wrap:/\.(md|markdown|txt)$/i.test(d.path),
    syntax:{keyword:t.ansi5,string:t.ansi2,comment:t.dim,function:t.ansi4,type:t.ansi3,number:t.ansi1,constant:t.ansi6}});
}
