#!/bin/zsh -f
set -eu
cd -- "${0:A:h}"
umask 077

# Finder 启动时可能没有加载 nvm。仅对当前进程选择安装 CLI 的 Node。
if command -v apifox >/dev/null; then
  export PATH="${commands[apifox]:h}:$PATH"
else
  for cli in "${NVM_DIR:-$HOME/.nvm}"/versions/node/v*/bin/apifox(N); do
    export PATH="${cli:h}:$PATH"
  done
fi
if ! node -e 'const [major,minor]=process.versions.node.split(".").map(Number); process.exit(major>22||major===22&&minor>=18?0:1)' 2>/dev/null; then
  echo '请使用 Node.js 22.18 或更高版本，并确认 Apifox CLI 安装在对应的 Node 环境。'
  exit 1
fi

if [[ "${1:-}" == --test ]]; then
  exec node --disable-warning=ExperimentalWarning --test tests/*.test.ts
fi
if [[ "${1:-}" == --clear-db ]]; then
  exec node --disable-warning=ExperimentalWarning src/clear-db.ts
fi
exec node --disable-warning=ExperimentalWarning src/index.ts "$@"
