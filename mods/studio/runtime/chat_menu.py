"""Local skill names and a narrow projection of the live CLI's model picker."""
import os
from pathlib import Path
import re
import subprocess

from . import store

LEVEL = r"(?:none|minimal|low|medium|high|xhigh|max|ultra|persistent|auto|default)"


def skills(row):
    home, cwd = Path.home(), Path(row["cwd"])
    roots = [home / ".agents/skills"]
    dirs = [".agents/skills"]
    if row["agent"] == "codex":
        base = Path(row.get("codexHome") or home / ".codex") / "skills"
        roots.extend([base, base / ".system"])
        dirs.append(".codex/skills")
    elif row["agent"] == "mcode":
        roots.append(Path(row.get("runtime") or home / ".minimax") / "skills")
        dirs.extend([".minimax/skills", ".mcode/skills"])
    else:
        roots.extend([home / ".gemini/antigravity/skills", home / ".gemini/antigravity-cli/skills"])
        dirs.append(".agent/skills")
    for folder in [cwd, *cwd.parents]:
        roots.extend(folder / name for name in dirs)
        if folder == home or (folder / ".git").exists():
            break
    names = set()
    for root in dict.fromkeys(roots):
        try:
            for child in root.iterdir():
                if re.fullmatch(r"[\w-][\w.:-]{0,90}", child.name) and (child / "SKILL.md").is_file():
                    names.add(child.name)
        except OSError:
            continue
    return sorted(names)[:512]


def prompt(text):
    # The suggestion appears only with zero typed characters and no attachments.
    # Never treat a filled prompt or an arbitrary placeholder as empty.
    lines = [x.strip() for x in text.splitlines() if x.strip()]
    if (len(lines) >= 5 and lines[-5] in ("Suggested next message · Tab accept", "Suggestion · Tab accept")
            and lines[-3].startswith("›  ")):
        lines[-3] = "›  Ask Mcode to do anything"
    return "\n".join(lines)


def codex_picker(lines):
    if not lines or lines[-1] not in ("enter select · esc back", "enter session · esc back"):
        return
    start = next((i for i in range(len(lines)-2, -1, -1)
                  if lines[i] == "Select Model and Effort" or lines[i].startswith("Select Reasoning Level for ")), None)
    if start is None:
        return
    lines = lines[start:]
    heading = lines[0]
    if heading == "Select Model and Effort":
        kind = "model"
    elif heading.startswith("Select Reasoning Level for "):
        kind = "effort"
    else:
        return
    labels, selected = [], None
    for line in lines[1:-1]:
        if line in ("↑", "↓"):
            continue
        match = re.fullmatch(r"(› )?(\d+)\. (.+)", line)
        if not match:
            return
        name = match[3].split("  ")[0].replace(" (current)", "").replace(" (default)", "")
        if match[1]:
            selected = len(labels)
        labels.append(name[:75])
    if selected is not None:
        return dict(kind=kind, labels=labels, selected=selected, up="↑" in lines, down="↓" in lines)


def mcode_picker(lines):
    start = next((i for i, s in enumerate(lines) if s.startswith("╭─ Models ─")), None)
    if start is None or not any("enter apply" in s and "esc cancel" in s for s in lines[-6:]):
        return
    labels, selected, levels, current = [], None, [], None
    for i in range(start+1, len(lines)-1):
        line = lines[i].strip(" │")
        if line.startswith("Think effort"):
            choices = lines[i+1].strip(" │")
            match = re.search(r"\[\s*(" + LEVEL + r")\s*\]", choices)
            if match:
                levels = re.findall(r"\b" + LEVEL + r"\b", choices)
                current = levels.index(match[1])
        model = re.fullmatch(r"(› )?(?:● )?(.+?)\s{2,}[\w.:-]+/[\w.:/+-]+ (?:· .+)", line)
        if model:
            if model[1]:
                selected = len(labels)
            labels.append(model[2][:75])
    if selected is not None:
        return dict(kind="both", labels=labels, selected=selected, levels=levels, current=current)


def projection(agent, text):
    lines = [x.strip() for x in text.splitlines() if x.strip()]
    if not lines:
        return {}
    if agent == "codex":
        picker = codex_picker(lines)
        if picker:
            return {"picker": picker}
        for i in range(len(lines)-2, max(-1, len(lines)-10), -1):
            if lines[i] == "› Ask Codex to do anything":
                match = re.match(r"(?i)^([\w./:+-]+) \(?(" + LEVEL + r")\)?(?: ·|$)", lines[i+1])
                if match:
                    return {"model": match[1], "effort": match[2]}
    if agent == "mcode":
        result = {}
        match = re.search(r"✦ ([\w./:+ -]{1,80}) · Effort (" + LEVEL + r")\b", lines[-1])
        if match:
            result.update(model=match[1], effort=match[2])
        picker = mcode_picker(lines)
        if picker:
            result["picker"] = picker
        return result
    return {}


def screen(address, agent):
    if agent not in ("codex", "mcode"):
        return {}
    try:
        result = store.rpc("terminal.read", dict(terminal=address, lines=0,
                           caller=f"ppid:{os.getppid()}"), timeout=.65)
        if result.get("how") == "screen" and result.get("complete"):
            return projection(agent, result.get("text") or "")
    except (ValueError, OSError, store.StoreError, subprocess.SubprocessError):
        pass
    return {}
