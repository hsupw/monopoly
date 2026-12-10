#!/bin/zsh
cd -- "${0:A:h}" || exit 1
if ! command -v node >/dev/null 2>&1; then
  export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
fi
if ! command -v node >/dev/null 2>&1; then
  echo '找不到 Node.js。請先安裝 Node.js，再重新開啟。'
  read '?按 Enter 結束'
  exit 1
fi
node scripts/prepare-static.cjs || exit 1
node scripts/serve-local.cjs --open
