#!/usr/bin/env python3
"""Sync Obsidian vault -> build Astro site -> deploy directly to Cloudflare Pages.

Reads CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID from the environment or
from a .env file in the project root (which is gitignored). No GitHub required.
"""
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_env():
    env_file = ROOT / ".env"
    if not env_file.exists():
        return
    for line in env_file.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def run(cmd, env):
    print(">", " ".join(cmd), flush=True)
    result = subprocess.run(cmd, cwd=str(ROOT), env=env)
    if result.returncode != 0:
        raise SystemExit(result.returncode)


def main():
    load_env()
    missing = [k for k in ("CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID") if not os.environ.get(k)]
    if missing:
        raise SystemExit("缺少环境变量：" + ", ".join(missing) + "。请在项目根目录创建 .env 填入。")

    env = os.environ.copy()
    npm = "npm.cmd" if os.name == "nt" else "npm"
    npx = "npx.cmd" if os.name == "nt" else "npx"
    project = os.environ.get("CLOUDFLARE_PAGES_PROJECT", "sivan")

    run([sys.executable, "scripts/sync_vault.py"], env)
    run([npm, "run", "build"], env)
    run([npx, "wrangler", "pages", "deploy", "dist", "--project-name", project], env)
    print("Deploy complete.", flush=True)


if __name__ == "__main__":
    main()
