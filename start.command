#!/bin/bash
set -e

cd -- "$(dirname "$0")"
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"

if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  echo '找不到 Node.js 或 npm。请安装 Node.js 24 LTS（含 npm），再双击 start.command。' >&2
  exit 1
fi

if [[ ! -x node_modules/.bin/vite || package-lock.json -nt node_modules/.package-lock.json ]]; then
  echo '正在安装项目依赖…'
  npm ci --include=dev
fi

echo '正在启动电学实验室，请保留此终端窗口。按 Ctrl+C 可停止服务。'
exec npm run dev -- --open
