import { initWorkspaceMenu, workspaceMenu } from "./workspace_menu.js";
import { observeBranches, startCollection } from "./agent_branch.js";
import { initTodos } from "./todos.js";
import { todoHeader } from "./todo_drop.js";
import { watchSleep, protectEdits } from "./dormancy.js";
import { popupFrame } from "./popup.js";
import { initBranches, branchMenu } from "./branches.js";
import { syncMirrorGit, watchGit } from "./branch_status.js";
import { watchSpaces, workspaceFolder } from "./workspaces.js";
import { controls } from "./controls.js";
import { initControls } from "./services.js";
import { remoteFile, saveAs, stageDrop, transferBar } from "./transfer.js";
import { watchCard } from "./focus.js";
import { initLaunch, launchMenu } from "./launch.js";
import { closeDocument, documentStrip, openDocuments, stripHeight } from "./documents.js";
import { hasDraft, retire, prune, draftBar } from "./sessions.js";
import { beginEdit, editable, editKey, editPanel, checkDisk } from "./edit.js";
import { createPair, sources, tabHeight } from "./sources.js";
import { changes } from "./changes.js";
import { recenter, zoomTo } from "./pan.js";
import { discover, listMirror, mirrorFile, pollMirror, localFile } from "./mirror.js";
import { startMotion, stopMotion, transition, moving, rail } from "./motion.js";
import { startStatus, status } from "./status.js";
import { View, div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { spaces, focused, panes, home, theme, settings, exec, watchFolder, shared, setShared, checking, run, notify, layout, window as host } from "herdr";
import { files, initFilter, toolbar } from "./files.js";
import { action } from "./ui.js";
import { sidebar, brand, terminalHeader, watchInbox } from "./side.js";
import { live, syncWeb, previewInset } from "./web.js";
import { props } from "herdr";
import { prepareEditor, previewText, read, display, rich, presentation } from "./preview.js";

const ignore=/(^|\/)(\.|node_modules\/|dist\/|build\/|target\/|log\/|vendor\/|__pycache__\/)|(?:secret|credential|token|password|auth)\w*\.json$/i;
const parent=p=>p.slice(0,p.lastIndexOf("/"))||"/";
const sameBox=(a,b)=>a?.width===b.width && a?.height===b.height && a?.top===b.top;


export default class Studio extends View {
  init(_,cx) {
    if(props()?.part==="workspace-menu") return initWorkspaceMenu(this,props(),cx);
    if(props()?.part==="sessions") {
      this.workspaceScroll=ScrollHandle.new();
      return initTodos(this,cx);
    }
    if(props()?.part==="branches") return initBranches(this,props(),cx);
    if(props()?.part==="controls") return initControls(this,props(),cx);
    if(props()?.part==="launch") return initLaunch(this,props(),cx);
    if(props()?.part==="preview") {initFilter(this);this.editFocus=cx.focus_handle();}
    if(props()?.part==="status") {
      startStatus(this,cx);
      startMotion(this,cx);
      if(!checking()) startCollection(this,cx);
    }
  }
  sessions=new Map();
  width=450;
  showTab(key,cx) {
    this.drop=null;
    const pair=this.pair;
    if(!pair[key]) return;
    if(this.s && pair[pair.active]) {
      this.s.drag=null;
      if(this.s.draft) this.s.draft.confirm=null;
      this.pair[this.pair.active].query=this.filter.value();
    }
    pair.active=key;
    const s=this.s=pair[key].current||pair[key];
    const query=pair[key].query||"";
    if(this.filter.value()!==query) this.filter.set_value(query);
    if(s.changes) {
      if(!s.scroll) s.scroll=ScrollHandle.new();
      s.resume=true;
      this.generation=(this.generation||0)+1;
      this.pending?.cancel();
      this.watching=null;
    } else {
      this.watch(cx);
      if(s.browse) this.list(cx);
      else this.load(cx,"select");
    }
    cx.notify();
  }
  chooseMine(cx) {
    this.pair.auto=false;
    if(this.pair.active!=="mine") this.showTab("mine",cx);
  }
  select(cx) {
    const f=focused(), space=spaces().find(x=>x.active);
    const all=panes(),pane=all.find(p=>p.pane===f?.pane);
    const root=pane?.cwd || f?.cwd || (space && workspaceFolder(space,all));
    const on=space?.machine||null;
    const session=JSON.stringify([space?.id,f?.tab,f?.terminal,on]);
    const pinned=[...this.sessions.entries()].find(([,p])=>p.session===session && hasDraft(p));
    const key=pinned?.[0]||JSON.stringify([session,root]);
    if(this.key!==key) {
      this.recovery=null;
      this.drop=null;
      if(this.pair) {
        this.s.drag=null;
        if(this.s.draft) this.s.draft.confirm=null;
        this.pair.slide=null;
        this.pair[this.pair.active].query=this.filter.value();
      }
      this.key=key;
      let pair=this.sessions.get(key);
      if(!pair) {
        pair=createPair(root,on,f?.terminal);
        pair.session=session;
        this.sessions.set(key,pair);
        discover(this,pair,cx);
      }
      else if(pair.mine.detectError) discover(this,pair,cx);
      this.pair=pair;
      this.s=pair[pair.active].current||pair[pair.active];
      if(this.filter.value()!==(pair[pair.active].query||"")) {
        cx.spawn(async cx=>{
          await cx.sleep(1);
          if(this.closed || pair!==this.pair) return;
          this.filter.set_value(pair[pair.active].query||"");
        });
      }
      prune(this);
      if(this.s.changes) {
        this.s.resume=true;
        this.generation=(this.generation||0)+1;
        this.pending?.cancel();
        this.watching=null;
      } else {
        this.watch(cx);
        if(this.s.browse) this.list(cx);
        else this.load(cx,"select");
      }
    }
    if(this.s.remote) syncMirrorGit(this,cx);
    const link=shared("studio.open");
    if(link && (!link.tab || link.tab===f?.tab) && (!link.terminal || link.terminal===f?.terminal)) {
      if(link.mirror && this.pair.mine.discovering) return;
      if(link.mirror && this.pair.mine.mirror==null && !this.pair.mine.on && this.pair.mine.root && this.pair.mine.linkDiscover!==link.at) {
        this.pair.mine.linkDiscover=link.at;
        discover(this,this.pair,cx);
        if(this.pair.mine.discovering) return;
      }
      setShared("studio.open",null);
      const session=this.pair.mine;
      if(Date.now()-link.at<30000) cx.spawn(async cx=>{
        await cx.sleep(1);
        if(this.closed || session!==this.pair.mine) return;
        if(!link.mirror) localFile(this,link.path,cx);
        else if(link.mirror===session.mirror?.id) {
          if(this.pair.active!=="remote") this.showTab("remote",cx);
          this.open(link.path,cx);
        } else notify({title:session.detectError || "镜像未连接，请刷新后重试",level:"warning"});
        cx.notify();
      });
    }
  }
  list(cx) {
    const s=this.s, dir=s.dir;
    if(!dir) return;
    const serial=s.listId=(s.listId||0)+1;
    cx.spawn(async cx=>{
      if(s.remote) {
        await listMirror(s,dir,serial);
        if(!this.closed && serial===s.listId) cx.notify();
        return;
      }
      try {
        const script='cd -- "$1" || exit 1; for p in *; do [ -e "$p" ] || continue; if [ -d "$p" ]; then [ ! -L "$p" ] || continue; printf "d%s\\0" "$p"; elif [ -f "$p" ]; then printf "f%s\\0" "$p"; fi; done; exit 0';
        const r=await exec("sh",["-c",script,"studio",dir],{on:s.on});
        if(r.code!==0) throw Error();
        if(serial!==s.listId) return;
        s.entries=r.stdout.split("\0").filter(Boolean).sort();
        s.listError=null;
      } catch { if(serial===s.listId) s.listError="无法读取目录"; }
      if(!this.closed && serial===s.listId) cx.notify();
    });
  }
  open(path,cx,manual=true) {
    openDocuments(this,Array.isArray(path)?path:[path],cx,manual);
  }
  discardTab(cx) {
    closeDocument(this,this.pair[this.pair.active],this.s,cx,true);
  }
  load(cx,mode="render") {
    const s=this.s;
    if(!s.path || s.retired) return;
    if(s.draft) return checkDisk(s,cx,mode!=="poll");
    if(s.remote && mode==="refresh") s.error=null;
    const serial=s.serial=(s.serial||0)+1;
    if(!s.remote && live(s)) {
      s.data=null;
      s.revision=Date.now();
      s.updated=new Date().toTimeString().slice(0,8);
      s.error=null;
      if(mode!=="select") cx.notify();
      return;
    }
    cx.spawn(async cx=>{
      try {
        const path=s.remote?await mirrorFile(s,serial,mode):s.path;
        if(this.closed || !path || serial!==s.serial) return;
        if(s.remote) s.error=null;
        if(live(s)) {
          s.data=null;
          s.revision=Date.now();
          s.updated=new Date().toTimeString().slice(0,8);
          s.error=null;
          return;
        }
        const page=s.page;
        const deck=mode==="page" && !s.error && s.data?.deckSource===path?s.data.deck:null;
        const data=await read(path,s.on,page,s.raw,s.diff,deck);
        if(this.closed || serial!==s.serial) return;
        if(data.deck) data.deckSource=path;
        if(s.diff && s.editor && data.notice) {s.editor.release();s.editor=null;}
        if(s.editor && data.text!==undefined && (s.data?.text!==data.text || !!s.data?.cut!==!!data.cut))
          s.editor.set_value(previewText(data));
        s.data=data;
        prepareEditor(s);
        s.page=Math.min(page,data.count||1);
        s.renderedPage=s.page;
        s.error=null;
        s.updated=new Date().toTimeString().slice(0,8);
      } catch(e) {
        if(serial===s.serial) {const msg=String(e);s.error=msg.length<=120?msg:Array.from(msg).slice(0,120).join("");}
      } finally {
        if(serial===s.serial) {s.loading=false;if(!this.closed) cx.notify();}
      }
    });
  }
  watch(cx) {
    const s=this.s;
    const dir=s.browse?s.dir:parent(s.path);
    const root=s.root && s.root!==home() && s.root!=="/" && (dir===s.root || dir.startsWith(s.root+"/"))?s.root:dir;
    if(this.watching===s && this.root===root && this.isRemote===!!s.remote) return;
    this.isRemote=!!s.remote;
    this.watching=s;
    this.root=root;
    this.pending?.cancel();
    const id=this.generation=(this.generation||0)+1;
    if(!root) return;
    if(s.remote) return pollMirror(this,s,id,cx);
    cx.spawn(async cx=>{
      let pending;
      while(id===this.generation && !this.closed) {
        let paths=[];
        if(!s.on && root!==home() && root!=="/") {
          try {
            this.pending=pending||watchFolder(root);
            paths=await this.pending;
            if(id!==this.generation || this.closed) return;
            // Arm the next watch before rendering so rapid saves are queued.
            this.pending=pending=watchFolder(root);
            pending.catch(()=>{});
            if(s.diff && paths.some(p=>/\/\.git\/(HEAD|index|packed-refs|refs\/.*)$/.test(p))) paths=[];
            if(paths.length && paths.every(p=>p!==root && p!==s.path && ignore.test(p.slice(root.length+1)))) continue;
          } catch { pending=null; if(id!==this.generation || this.closed) return; await cx.sleep(4000); }
        } else {
          await cx.sleep(4000);
          if(id!==this.generation || this.closed) return;
          if(this.width<210 || host()?.visible===false ||
              layout()?.children?.find(n=>n.id==="workspace")?.children?.find(n=>n.id==="preview")?.hidden) continue;
        }
        if(id!==this.generation || this.closed) return;
        await cx.sleep(180);
        if(id!==this.generation || this.closed) return;
        if(s.browse && (!paths.length || paths.some(p=>p===root || parent(p)===s.dir))) this.list(cx);
        // A native remote deck is transferred in full on open or explicit refresh.
        if(s.on && !s.browse && presentation.test(s.path)) continue;
        if(live(s)) {
          const assets=paths.some(p=>p.startsWith(parent(s.path)+"/") && /\.(css|js|mjs|svg|png|webp|jpe?g|json|woff2?)$/i.test(p) && !ignore.test(p.slice(root.length+1)));
          if(paths.includes(s.path) || paths.includes(root) || assets || (!paths.length && root!==home() && root!=="/")) this.load(cx);
          continue;
        }
        if(!s.browse && (!paths.length || paths.includes(root) || paths.includes(s.path) || paths.includes(parent(s.path)))) this.load(cx);
      }
    });
  }
  close() {
    if(this.s) this.s.drag=null;
    this.closed=true;
    if(this.move) stopMotion(this);
    if(this.todoDrag?.token && shared("studio.todoGesture")?.token===this.todoDrag.token)
      setShared("studio.todoGesture",null);
    this.todoDrag=null;
    this.sleepTimer?.cancel();
    this.gitTimer?.cancel();
    this.branchTimer?.cancel();
    this.lidControlTimer?.cancel();
    this.lidWatchTimer?.cancel();
    this.todoExpiry?.cancel();
    this.todoHoverTimer?.cancel?.();
    this.workspaceScroll?.release();
    this.todoPanel?.release();
    this.todoInput?.release();
    this.todoFocus?.release();
    this.editFocus?.release();
    this.handle?.release();
    this.filter?.release();
    this.search?.release();
    this.titleInput?.release();
    if(this.flow) {this.flow.closed=true;this.flow.handle?.release();}
    this.generation=(this.generation||0)+1;
    for(const pair of this.sessions.values()) retire(pair);
    this.sessions.clear();
    this.reviewTimer?.cancel();
    this.pending?.cancel();
  }
  webBody(s) {
    return div().id("web-slot").flex_1().min_h(0).overflow_hidden()
      .on_size_change((size,cx)=>{
        const next={width:size.width,height:size.height,top:46+tabHeight};
        if(sameBox(this.webSize,next)) return;
        this.webSize=next;
        cx.notify();
      })
      .child(div().p(16).text_color(theme().muted).child("正在载入网页…"));
  }
  render(cx) {
    if(props()?.part==="workspace-menu") return popupFrame(workspaceMenu(this));
    if(props()?.part==="branches") return popupFrame(branchMenu(this));
    if(props()?.part==="controls") return popupFrame(controls(this));
    if(props()?.part==="launch") return popupFrame(launchMenu(this));
    if(props()?.part==="terminal-rail") return rail(this,true);
    if(props()?.part==="terminal-title") {
      return todoHeader(this,watchCard(this,terminalHeader().id("studio-terminal-header"),cx),theme());
    }
    if(props()?.part==="status") {
      if(!moving) {
        watchSpaces(this,cx);
        if(!checking()) observeBranches(this,cx);
        watchInbox(this,cx);
        watchSleep(this,cx);
        watchGit(this,cx);
      }
      return div().relative().size_full().child(transition(this,cx)).child(status(this));
    }
    if(props()?.part==="brand") return brand().on_size_change((size,cx)=>{
      if(typeof host==="function" && host()?.active===false) return;
      if(size.width===shared("studio.sideWidth")) return;
      cx.spawn(async()=>{
        if(!this.closed && size.width!==shared("studio.sideWidth")) setShared("studio.sideWidth",size.width);
      });
    });
    if(props()?.part==="sessions") return sidebar(this,cx);
    if(checking()) return div();
    this.select(cx);
    protectEdits(this,cx);
    const bar=draftBar(this,checkDisk);
    const documents=documentStrip(this);
    this.extraTop=(bar?32:0)+(documents?stripHeight:0);
    syncWeb(this,cx);
    const t=theme(),s=this.s;
    const body=v_flex().id("studio").size_full().min_h(0).overflow_hidden().text_size(13).text_color(t.foreground)
      .on_size_change((size,cx)=>{
        const width=size.width/(settings().zoom||1)-2*previewInset;
        if(width===this.width) return;
        this.width=width;
        cx.notify();
      });

    if(this.width<210 && shared("studio.compact")?.active) return body.child(rail(this,false));
    body.p(previewInset);
    if(this.width<210) {
      return body.items_center().justify_center().when(!moving,x=>x.child(
        action("expand-preview","expandPreview",this.width>108?"展开预览":"","恢复预览宽度",
          ()=>run("layout.resize",{id:"preview",weight:10}))));
    }
    if(this.recovery?.draft && this.recovery!==s) {
      const recovered={s:this.recovery,width:this.width,recovered:true,
        load:()=>{this.recovery=null;this.key=null;}};
      return body.track_focus(this.editFocus).on_key_down((e,cx)=>editKey(recovered,e,cx))
        .child(action("back-draft","back",this.width<320?"":"返回当前对话","返回当前对话 · "+recovered.s.path,()=>this.recovery=null))
        .child(editPanel(recovered));
    }
    body.child(sources(this)).track_focus(this.editFocus).on_key_down((e,cx)=>editKey(this,e,cx));
    if(bar) body.child(bar);
    if(documents) body.child(documents);
    if(s.draft) return body.child(editPanel(this));
    if(s.changes) return body.child(changes(this,cx));
    const showLabels=this.width>=(s.data?.count>1?560:420);
    return body
      .on_drop((e,cx)=>{if(this.s===s) stageDrop(this,e.paths,cx);})
      .when(!s.browse,x=>x.child(toolbar(this)))
      .child(s.browse?files(this):live(s)?this.webBody(s):
        v_flex().id("preview-content").flex_1().min_h(0)
          .when(editable(s),x=>x.on_mouse_down("left",(e,cx)=>{
            if(e.click_count===2) beginEdit(this,cx);
            else if(!s.editor || (!s.raw && rich.test(s.path))) this.editFocus.focus();
          }))
          .on_size_change((size,cx)=>{
            const next={width:size.width,height:size.height,top:46+tabHeight};
            if(sameBox(this.bodySize,next)) return;
            this.bodySize=next;
            cx.notify();
          }).child(display(s,this.width)))
      .child(transferBar(this) || h_flex().h(42).flex_none().border_t(1).border_color(t.border).px(this.width<340?4:12).gap(this.width<340?2:6).items_center().id("preview-tools").overflow_x_scroll()
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(s.browse?
          (s.remote?(s.listing?"正在连接远程目录…":(s.mirror.writable?"可拖入上传 · ":"远程只读 · ")+s.mirror.name):s.on?"可拖入上传":s.detectError?"镜像识别失败，点刷新重试":"可拖入文件"):
          (s.data?.file && !s.error ? (s.remote?"远程 · ":"")+"双击居中" : (s.remote?(s.loading?"正在读取远程文件":editable(s)?"远程":"远程只读"):live(s)?"网页实时预览":"自动刷新")+" · "+(s.updated||"读取中")+(s.data?.cut?" · 已截断":""))))
        .when(remoteFile(s) && !s.browse,x=>x.child(action("download","download",
          showLabels?"另存到本地":"","另存到本地",cx=>saveAs(this,s.path,cx))))
        .when(!s.remote && !s.browse && (s.diff || live(s) || s.data?.text!==undefined || (s.data?.rows && /\.(csv|tsv)$/i.test(s.path)) || s.error),x=>x
          .child(action("diff",s.diff?"back":"diff",showLabels?(s.diff?"返回":"差异"):"",s.diff?"返回预览":"与 Git HEAD 比较",cx=>{
            s.diff=!s.diff;s.editor?.release();s.editor=null;s.data=null;s.error=null;this.load(cx);
          },s.diff)))
        .when(!s.browse && !s.error && s.data?.count>1,x=>{
          const step=(delta,cx)=>{
            const nextPage=Math.max(1,Math.min(s.data.count,s.page+delta));
            if(nextPage===s.page) return;
            s.page=nextPage;s.renderedPage=null;this.load(cx,"page");
          };
          return x
            .child(action("prev","prevPage","","上一页",cx=>step(-1,cx)))
            .child(div().flex_none().text_size(12).child(s.page+" / "+s.data.count))
            .child(action("next","nextPage","","下一页",cx=>step(1,cx)));
        })
        .when(!s.browse && !s.error && !!s.data?.file,x=>x
          .child(action("minus","zoomOut","","缩小",()=>zoomTo(s,s.zoom-.25)))
          .child(action("scale","fit",this.width>=340?Math.round(s.zoom*100)+"%":"","适应窗口 · 当前 "+Math.round(s.zoom*100)+"%",()=>recenter(s)))
          .child(action("plus","zoomIn","","放大",()=>zoomTo(s,s.zoom+.25))))
        .child(action("refresh","refresh",showLabels?"刷新":"","重新读取",cx=>{
          if(!this.pair.remote || s.error || s.listError) discover(this,this.pair,cx);
          if(s.browse) this.list(cx);
          else this.load(cx,"refresh");
        })));
  }
}
