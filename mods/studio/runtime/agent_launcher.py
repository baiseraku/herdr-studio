"""Local Herdr entry point for managed codex, agy and mcode sessions."""
import os
from pathlib import Path
import sys

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    __package__ = "runtime"

from . import helper_options, store
from .launcher import ManagedLauncher


def main(args):
    if not args or args[0] not in store.AGENTS:
        sys.exit("Usage: agent_launcher.py {codex|agy|mcode} [CLI arguments...]")
    agent, cli = args[0], args[1:]
    address = os.getenv("HC_TERMINAL_ID") or os.getenv("HERDR_PANE_ID")
    settings = None
    if cli == ["--herdr-template"]:
        settings = helper_options.template_options(agent, address)
        cli = helper_options.arguments(agent, settings)
    elif address:
        retries = 6 if os.getenv("OSC7577_TOKEN") else 1
        settings = helper_options.recover_template_options(agent, address, retries=retries, delay=0.2)
    code = ManagedLauncher(agent, settings).run(cli)
    return code if code >= 0 else 128 - code


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except (OSError, ValueError, store.StoreError) as error:
        sys.exit(f"Studio launcher: {error}")
