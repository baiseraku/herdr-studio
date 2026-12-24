const assert = require("node:assert/strict");
const fs = require("node:fs");

const load = (file, names, bindings = {}) => {
  const src = fs.readFileSync("mods/studio/" + file + ".js", "utf8")
    .replace(/^import .*$/gm, "")
    .replaceAll("export default ", "")
    .replaceAll("export ", "");
  return new Function(...Object.keys(bindings), src + ";return {" + names + "}")(...Object.values(bindings));
};

(async () => {
  // 1. link.js: hidden path filtering, #L stripping without link.line, pane.focus for unfocused split
  const calls = [], sharedState = new Map();
  const { handleLink } = load("link", "handleLink", {
    appHome: () => "/app",
    exec: async () => ({ code: 0, stdout: JSON.stringify({ id: "m1", root: "/srv/proj" }) }),
    focused: () => ({ terminal: "t1" }),
    run: (cmd, args) => calls.push([cmd, args]),
    shared: k => sharedState.get(k),
    setShared: (k, v) => sharedState.set(k, v)
  });
  assert.equal(await handleLink({
    link: { kind: "file", raw: "/srv/proj/.env" },
    source: { cwd: "/cache", tab: "tab1", terminal: "t2", pane: "p2" }
  }), "pass");
  assert.equal(await handleLink({
    link: { kind: "file", raw: "/srv/proj/src/app.js#L10-L20" },
    source: { cwd: "/cache", tab: "tab1", terminal: "t2", pane: "p2" }
  }), "handled");
  assert.equal(sharedState.get("studio.open").path, "/srv/proj/src/app.js");
  assert.equal(sharedState.get("studio.open").mirror, "m1");
  assert.deepEqual(calls[0], ["pane.focus", { pane: "p2" }]);

  // 2. files.js: toggling raw releases s.editor
  let released = 0, clickRaw;
  const el = new Proxy({}, { get: () => () => el });
  const { toolbar } = load("files", "toolbar", {
    remoteFile: () => false, writable: () => false, saveAs() {}, pickImports() {},
    beginEdit() {}, editable: () => false, sendSelection() {}, annotate() {}, localFile() {},
    div: () => el, h_flex: () => el, v_flex: () => el, Input: { new: () => el }, InputState: { new: () => el },
    theme: () => ({}), home: () => "/h", exec: async () => ({ code: 0 }), pickFiles: async () => [],
    header: () => el, icon: () => el, fileGlyph: () => "file",
    action: (id, _i, _l, _t, fn) => { if (id === "raw") clickRaw = fn; return el; },
    nameOf: p => p, rich: /\.(md|html)$/i, html: () => false, live: () => false
  });
  const fileState = { path: "notes.md", raw: false, data: { text: "hi" }, editor: { release() { released++; } } };
  toolbar({ s: fileState, width: 500, load() {} });
  clickRaw({});
  assert.equal(released, 1);
  assert.equal(fileState.editor, null);
  assert.equal(fileState.raw, true);

  // 3. sessions.js: active transfer protects session from LRU prune
  const { prune } = load("sessions", "prune");
  const sessions = new Map();
  sessions.set("transfer", { mine: { transfer: "上传 1/5" } });
  for (let i = 0; i < 25; i++) sessions.set("s" + i, { mine: {} });
  prune({ sessions, pair: sessions.get("s24") });
  assert.ok(sessions.has("transfer"));

  // 4. review.js: readTextFile returning null must not poison module-level program cache
  let scriptAvailable = false, ran = 0;
  const { readReview } = load("review", "readReview", {
    agents: () => [], appHome: () => "/app/",
    readTextFile: async () => scriptAvailable ? "# ok" : null,
    exec: async () => { ran++; return { code: 0, stdout: JSON.stringify({ head: "abc" }) }; },
    shared: () => null, host: () => ({ visible: true }),
    gitScope: () => null,
    locate: async () => ({ repo: { cwd: "/repo", gitDir: "/repo/.git", on: null } }),
    parsePatch: x => x
  });
  await assert.rejects(readReview({ cwd: "/repo" }, {}), /辅助脚本缺失/);
  assert.equal(ran, 0);
  scriptAvailable = true;
  const res = await readReview({ cwd: "/repo" }, {});
  assert.equal(ran, 1);
  assert.equal(res.review.head, "abc");

  console.log("link, files raw release, transfer prune protection and review cache recovery passed");
})().catch(e => { console.error(e); process.exitCode = 1; });
