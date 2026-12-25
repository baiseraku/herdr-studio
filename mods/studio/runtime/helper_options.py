"""Per-terminal model options shared by Herdr dispatch and Studio launchers."""
import re
import time

EFFORTS = {
    "codex": ("none", "minimal", "low", "medium", "high", "xhigh"),
    "agy": ("none", "low", "medium", "high", "xhigh", "max"),
    "mcode": (),
}
FIELDS = ("model", "effort")


def options(agent, job):
    if "model" in job:
        model = job["model"]
        if not isinstance(model, str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,159}", model):
            raise ValueError("model 须为单个模型 ID")
    if agent == "mcode" and "effort" in job:
        raise ValueError("mcode 请用完整 model ID 同时选择模型和思考强度，省略 effort")
    if "effort" in job and job["effort"] not in EFFORTS[agent]:
        raise ValueError(f"{agent} 不支持该 effort")
    return {key: job[key] for key in FIELDS if key in job}


def _label(labels, key):
    for prefix in ("studio.", "ferret."):
        name = prefix + key
        if name in labels:
            return labels[name]
    return None


def _options_from_labels(agent, labels):
    raw = {}
    for key in FIELDS:
        val = _label(labels, key)
        if val is not None:
            raw[key] = val
    settings = options(agent, raw)
    mcp = _label(labels, "mcp")
    if mcp is not None:
        items = [item.strip() for item in mcp.split(",") if item.strip()]
        if items:
            settings["require_mcp"] = items
    scope = _label(labels, "scope")
    if scope is not None:
        settings["mcp_scope"] = scope
    return settings


def template_options(agent, address):
    from . import store
    if not address:
        raise ValueError("缺少 Herdr 终端地址")
    row = store.hc_get(address)
    if not isinstance(row, dict) or row.get("address") != address or row.get("template") != agent:
        raise ValueError("Herdr 模板与终端不匹配")
    labels = row.get("labels")
    return _options_from_labels(agent, labels if isinstance(labels, dict) else {})


def recover_template_options(agent, address, *, retries=1, delay=0.2):
    from . import store
    if not address:
        return None
    total = max(1, retries)
    for attempt in range(total):
        try:
            row = store.hc_get(address)
            if not isinstance(row, dict) or row.get("address") != address or row.get("template") not in (None, agent):
                return None
            labels = row.get("labels")
            if labels is not None and not isinstance(labels, dict):
                return None
            settings = _options_from_labels(agent, labels or {})
            return settings if (settings or row.get("template") == agent) else None
        except (OSError, ValueError):
            if attempt + 1 >= total:
                return None
            time.sleep(delay)
        except Exception:
            return None
    return None


def arguments(agent, settings):
    args = ["--model", settings["model"]] if "model" in settings else []
    if "effort" in settings:
        effort = settings["effort"]
        if agent == "codex":
            args.extend(["-c", f'model_reasoning_effort="{effort}"'])
        elif agent == "agy":
            args.extend(["--effort", effort])
        else:
            raise ValueError("不支持 effort")
    return args
