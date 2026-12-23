import { appHome, exec, run, shared, setShared } from "herdr";

// Local paths keep Herdr's verified resolution. Unresolved links can name a
// remote file only when the source terminal belongs to a registered mirror.
export async function handleLink({link, source}) {
  if(source.machine || link.kind!=="file") return "pass";
  let path=link.path, mirror=null;
  if(!path) {
    if(!source.cwd || !link.raw.startsWith("/")) return "pass";
    try {
      const r=await exec("/usr/bin/python3",["-I","-B",appHome()+"/mods/studio/mirror.py",
        "detect",source.cwd],{timeout:3500});
      const info=JSON.parse(r.stdout);
      if(!info.id) return "pass";
      path=link.line?link.raw.replace(/(?::\d+(?::\d+)?(?:-\d+)?|#L\d+(?:-L?\d+)?)$/,""):link.raw;
      if(!path.startsWith(info.root.replace(/\/$/,"")+"/") || path.split("/").includes("..")) return "pass";
      mirror=info.id;
    } catch { return "pass"; }
  }
  if(shared("studio.compact")?.active) run("studio.open-preview");
  else run("layout.show",{id:"preview"});
  setShared("studio.open",{path,mirror,tab:source.tab,terminal:source.terminal,at:Date.now()});
  return "handled";
}
