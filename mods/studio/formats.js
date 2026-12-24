import { div, image } from "gpui-kit";
import { theme } from "herdr";
import { icon } from "./ui.js";

// Asset names come exclusively from these tables. Aliases of one format
// share artwork, e.g. JPEG/JPG and FASTA/FA.
const extensions={
  "txt":"document", "text":"document", "nfo":"line-info", "rst":"line-book-open", "org":"line-list-checks",
  "adoc":"asciidoc", "doc":"word", "docx":"word-x", "docm":"word-gear", "odt":"line-notebook-text",
  "pages":"pages", "rtf":"line-text-quote", "wps":"line-pen-line", "pdf":"pdf", "ppt":"powerpoint",
  "pptx":"slide-x", "pptm":"slide-m", "pps":"slide-play", "ppsx":"slide-stack", "key":"keynote",
  "odp":"line-presentation", "xls":"excel", "xlsx":"excel-x", "xlsm":"excel-m", "xlsb":"excel-b",
  "numbers":"line-chart-column", "ods":"line-sheet", "et":"line-table-properties", "csv":"csv",
  "tsv":"tsv", "tab":"line-columns-3", "psv":"line-rows-3", "md":"markdown", "markdown":"markdown",
  "mdx":"mdx", "mdown":"markdown", "ipynb":"jupyter", "rmd":"rmd", "qmd":"quarto",
  "rnw":"line-notebook-tabs", "js":"javascript", "mjs":"js-module", "cjs":"js-common", "jsx":"react",
  "ts":"typescript", "tsx":"react_ts", "py":"python", "pyw":"python-window", "pyi":"python-type", "r":"r",
  "jl":"julia", "swift":"swift", "go":"go", "rs":"rust", "zig":"zig", "java":"java", "kt":"kotlin",
  "kts":"kotlin-script", "scala":"scala", "c":"c", "h":"h", "hh":"hpp", "hpp":"hpp", "cc":"cpp",
  "cpp":"cpp", "cxx":"cpp", "cs":"csharp", "m":"objective-c", "mm":"objective-cpp", "php":"php",
  "rb":"ruby", "lua":"lua", "dart":"dart", "pl":"perl", "pm":"perl-module", "vue":"vue", "svelte":"svelte",
  "astro":"astro", "ex":"elixir", "exs":"elixir-script", "erl":"erlang", "hs":"haskell", "fs":"fsharp",
  "groovy":"groovy", "f90":"fortran", "cu":"cuda", "cl":"lisp", "sh":"console",
  "bash":"line-square-terminal", "zsh":"line-chevrons-right-left", "fish":"line-fish", "ps1":"powershell",
  "bat":"line-app-window-mac", "cmd":"command", "command":"shell-mac", "scpt":"applescript", "json":"json",
  "jsonc":"json-comment", "jsonl":"json-lines", "ndjson":"json-lines", "xml":"xml",
  "plist":"line-list-tree", "xsd":"xml-schema", "geojson":"line-map-pin", "yaml":"yaml", "yml":"yaml",
  "toml":"toml", "ini":"settings", "cfg":"line-sliders-vertical", "conf":"line-wrench", "env":"tune",
  "properties":"line-list-filter", "xcconfig":"line-square-slash", "rproj":"rproject", "html":"html",
  "htm":"html", "xhtml":"xhtml", "webloc":"line-globe-code", "url":"url", "css":"css", "scss":"sass",
  "sass":"sass-alt", "less":"less", "styl":"stylus", "png":"image", "gif":"line-image-play",
  "jpg":"line-camera", "jpeg":"line-camera", "webp":"webp", "heic":"line-aperture", "heif":"line-aperture",
  "avif":"line-image-upscale", "icns":"line-flower-2", "ico":"favicon", "bmp":"line-grid-3x3",
  "tif":"line-layers-2", "tiff":"line-layers-2", "psd":"adobe-photoshop", "raw":"line-scan-line",
  "dng":"line-focus", "svg":"svg", "svgz":"svg-zip", "eps":"line-pen-tool", "ai":"adobe-illustrator",
  "fig":"figma", "sketch":"sketch", "zip":"zip", "gz":"line-archive", "bz2":"line-file-archive",
  "tar":"line-package-open", "rar":"line-archive-restore", "7z":"seven", "xz":"line-package-2",
  "tgz":"line-archive-arrow-down", "zst":"line-package-check", "lz4":"line-zap", "br":"line-wind",
  "jar":"jar", "war":"line-boxes-linked", "db":"database", "db3":"db3", "sql":"sql", "sqlite":"sqlite",
  "sqlite3":"sqlite", "duckdb":"duck", "mdb":"line-database-cog", "rds":"rds", "rda":"rda", "rdata":"rda",
  "h5":"h5", "hdf5":"h5", "h5ad":"h5ad", "h5seurat":"seurat", "loom":"line-grid-lines-vertical",
  "mtx":"mtx", "npy":"numpy", "npz":"npz", "parquet":"parquet", "arrow":"line-move-right",
  "feather":"line-feather", "sav":"line-chart-pie", "dta":"line-chart-spline", "pkl":"pickle",
  "pickle":"pickle", "fst":"line-database-zap", "sas7bdat":"sas", "mat":"matlab", "fa":"line-dna",
  "fasta":"line-dna", "fna":"line-whole-word", "fq":"fastq", "fastq":"fastq", "bam":"bam", "sam":"sam",
  "cram":"cram", "bed":"line-align-start-horizontal", "vcf":"vcf", "bcf":"bcf", "gff":"line-chart-gantt",
  "gff3":"line-chart-gantt", "gtf":"line-list-end", "wig":"line-chart-area",
  "bw":"line-chart-no-axes-column", "mp3":"line-music", "aac":"line-headphones", "flac":"line-audio-lines",
  "wav":"line-audio-waveform", "opus":"line-mic-vocal", "m4a":"line-disc-3", "ogg":"line-volume-2",
  "aiff":"line-speaker", "mid":"line-piano", "midi":"line-piano", "mp4":"video", "mov":"mov",
  "mkv":"line-film", "avi":"line-clapperboard", "webm":"line-monitor-play", "m4v":"line-videotape",
  "mpg":"line-monitor-speaker", "ttf":"line-type", "otf":"line-case-sensitive", "woff":"line-text-initial",
  "woff2":"woff2", "ttc":"line-type-outline", "bin":"line-binary", "dat":"hex", "o":"line-component",
  "a":"lib", "so":"line-blocks", "dylib":"line-layers-3", "dll":"dll", "exe":"exe", "wasm":"webassembly",
  "pyc":"bytecode", "class":"javaclass", "pkg":"line-package", "dmg":"disc", "ipa":"line-apple",
  "apk":"android", "deb":"debian", "rpm":"rpm", "whl":"wheel", "pem":"key", "crt":"certificate",
  "cer":"certificate", "p12":"line-vault", "pfx":"line-shield-keyhole", "pub":"line-key-round",
  "asc":"line-fingerprint", "bib":"bibliography", "ris":"line-book-marked", "csl":"citation",
  "enw":"line-library", "nbib":"line-book-search", "log":"log", "out":"line-text-align-start",
  "err":"line-file-warning", "obj":"3d", "stl":"line-triangle-right", "glb":"line-box",
  "gltf":"line-box-dashed", "fbx":"line-vector-square", "usdz":"line-scan-box", "blend":"blender",
  "drawio":"drawio", "mmd":"mermaid", "mermaid":"mermaid", "dot":"line-workflow", "gv":"line-workflow",
  "tex":"tex", "latex":"tex", "sty":"style", "cls":"line-book-template", "typ":"typst", "lock":"lock",
  "bak":"line-history", "backup":"line-database-backup", "old":"line-clock-arrow-down", "tmp":"line-timer",
};

const exactNames={
  "readme":"readme", "readme.md":"readme", "changelog":"changelog", "changelog.md":"changelog",
  "license":"license", "copying":"license", "authors":"authors", "makefile":"makefile",
  "cmakelists.txt":"cmake", "dockerfile":"docker", "docker-compose.yml":"docker",
  "docker-compose.yaml":"docker", ".editorconfig":"editorconfig", ".gitignore":"git",
  ".gitattributes":"git", ".gitmodules":"git", ".npmrc":"npm", "package.json":"nodejs",
  "package-lock.json":"npm", "pnpm-lock.yaml":"pnpm", "yarn.lock":"yarn", "cargo.toml":"rust",
  "cargo.lock":"lock", "go.mod":"go-mod", "tsconfig.json":"tsconfig", "jsconfig.json":"jsconfig",
  "pyproject.toml":"python", "requirements.txt":"python-misc", "agents.md":"agent", "claude.md":"claude",
  "skill.md":"skill", "handoff.md":"roadmap", "todo.md":"todo", "robots.txt":"robots",
  "vite.config.js":"vite", "vite.config.ts":"vite", "eslint.config.js":"eslint", "jest.config.js":"jest",
  "jest.config.ts":"jest", "vitest.config.ts":"vitest", ".prettierrc":"prettier", "renv.lock":"lock",
  ".rprofile":"r",
};
const tests={"js":"test-js","jsx":"test-jsx","ts":"test-ts"};
const known=new Map(Object.entries(exactNames));
const suffixes=new Map(Object.entries(extensions));

export function fileGlyph(path) {
  const name=path.split("/").pop().toLowerCase();
  if(known.has(name)) return known.get(name);
  if(/^(licen[sc]e|copying|notice)(\.|$)/.test(name)) return "license";
  if(/^dockerfile\./.test(name)) return "docker";
  if(/^\.env(\.|$)/.test(name)) return extensions.env;
  // Preserve the content type of compressed genomics and data files.
  const parts=name.split(".");
  let ext=parts.length>1?parts.pop():"";
  if(ext==="gz" && parts.length>1 && /^(fa|fna|fasta|fq|fastq|gtf|vcf|bed|gff3?|csv|tsv|mtx)$/.test(parts.at(-1)))
    ext=parts.at(-1);
  if(/^(js|jsx|ts)$/.test(ext) && /(^test_|[._-](spec|test)\.)/.test(name)) return tests[ext];
  return suffixes.get(ext);
}

export function fileIcon(path,size,dir=false) {
  const t=theme();
  if(dir) return icon("directory",size,t.muted);
  const glyph=fileGlyph(path);
  if(glyph) return image("mods/studio/formats/"+glyph+".svg").size(size).flex_none();
  // For a new extension, show its own initials rather than a generic document.
  const suffix=path.split("/").pop().split(".").pop();
  const letters=Array.from(suffix.toUpperCase()).slice(0,2).join("");
  return div().size(size).flex_none().rounded(4).bg(t.selected).text_color(t.accent)
    .font_family("Menlo").font_weight(700).text_size(10).line_height(size).text_center()
    .overflow_hidden().child(letters);
}
