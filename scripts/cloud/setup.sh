#!/usr/bin/env bash
# Готує хмарний контейнер Claude Code on the web до роботи з Sergeant:
# ставить бінарник графа коду codebase-memory-mcp і TypeScript LSP для
# плагіна typescript-lsp. Ідемпотентний: повторний запуск нічого не ламає.
#
# Два місця виклику:
#   1. Setup script хмарного середовища: вставляй ВМІСТ цього файлу, а не
#      `bash scripts/cloud/setup.sh`. Setup біжить до старту Claude Code з
#      гілки за замовчуванням, де файлу може не бути, і робоча тека не
#      гарантована: виклик за шляхом валить setup (так і сталось
#      2026-12-08). Це основний шлях, і єдиний для тредів Claude Projects:
#      вони не запускають хуки й `.mcp.json`, граф там лише через
#      `codebase-memory-mcp cli`.
#   2. SessionStart-хук у `.claude/settings.json` з `--index`: доставляє
#      бінарник, якщо setup script не налаштований, і будує індекс з
#      поточної гілки у фоні. Контейнер щоразу клонує репо заново, тож
#      індекс завжди відповідає гілці сесії; нічний переіндекс не потрібен.
#
# Локально (Windows) цей скрипт не потрібен: хук викликає його лише при
# CLAUDE_CODE_REMOTE=true.
#
# Будь-який збій мережі чи релізу не валить сесію: скрипт пише причину в
# stderr і виходить з 0, агент тоді бере Grep/Glob.

set -u

CBM_VERSION="0.12.1"
# SHA-256 з checksums.txt релізу v0.12.1 (portable = статична збірка без
# залежності від glibc контейнера). Оновлюєш версію: онови і суми.
CBM_SHA256_AMD64="8c3d0341064301e78ecc84cf7348d4e2c6562a0f57448243ea560aaa34de36c1"
CBM_SHA256_ARM64="ed0f1f548cd79b121c401c2e9f7841c189a001af26d3768368088c24f6a53533"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

if [ -w /usr/local/bin ]; then BIN_DIR=/usr/local/bin; else BIN_DIR="$HOME/.local/bin"; fi
mkdir -p "$BIN_DIR"
case ":$PATH:" in *":$BIN_DIR:"*) ;; *) export PATH="$BIN_DIR:$PATH" ;; esac

warn() { echo "cloud-setup: $*" >&2; }

install_cbm() {
  if command -v codebase-memory-mcp >/dev/null 2>&1 &&
    codebase-memory-mcp --version 2>/dev/null | grep -q "$CBM_VERSION"; then
    return 0
  fi
  case "$(uname -m)" in
    x86_64 | amd64) arch=amd64 sum="$CBM_SHA256_AMD64" ;;
    aarch64 | arm64) arch=arm64 sum="$CBM_SHA256_ARM64" ;;
    *) warn "невідома архітектура $(uname -m), граф пропущено"; return 1 ;;
  esac
  asset="codebase-memory-mcp-linux-${arch}-portable.tar.gz"
  url="https://github.com/DeusData/codebase-memory-mcp/releases/download/v${CBM_VERSION}/${asset}"
  tmp="$(mktemp -d)"
  if ! curl -fsSL --retry 3 -o "$tmp/$asset" "$url"; then
    warn "не вдалося завантажити $url (мережева політика середовища?)"
    rm -rf "$tmp"; return 1
  fi
  if ! echo "$sum  $tmp/$asset" | sha256sum -c --quiet -; then
    warn "SHA-256 не збігся для $asset, бінарник не встановлено"
    rm -rf "$tmp"; return 1
  fi
  tar -xzf "$tmp/$asset" -C "$tmp"
  bin="$(find "$tmp" -type f -name codebase-memory-mcp | head -1)"
  [ -n "$bin" ] || { warn "в архіві немає бінарника"; rm -rf "$tmp"; return 1; }
  install -m 0755 "$bin" "$BIN_DIR/codebase-memory-mcp"
  rm -rf "$tmp"
}

install_ts_lsp() {
  command -v typescript-language-server >/dev/null 2>&1 && return 0
  npm install -g --silent --prefix "$(dirname "$BIN_DIR")" typescript-language-server typescript >/dev/null 2>&1 ||
    warn "typescript-language-server не встановлено, плагін typescript-lsp працюватиме без LSP"
}

cbm_ok=0
install_cbm && cbm_ok=1
install_ts_lsp

if [ "${1:-}" = "--index" ] && [ "$cbm_ok" = 1 ]; then
  # ponytail: повний індекс у фоні на кожну сесію; інкрементальний кеш між
  # сесіями неможливий, бо контейнер щоразу новий.
  nohup codebase-memory-mcp cli --quiet index_repository "{\"repo_path\":\"$ROOT\"}" \
    >/tmp/codebase-memory-index.log 2>&1 &
  echo "Граф коду (codebase-memory): індекс репо $ROOT будується у фоні (лог /tmp/codebase-memory-index.log)." \
    "Назва проєкту в хмарі НЕ D-Sergeant: візьми її з list_projects перед першим search_graph."
elif [ "${1:-}" = "--index" ]; then
  echo "Граф коду (codebase-memory) у цій хмарній сесії недоступний: бінарник не встановився. Бери Grep/Glob."
fi

exit 0
