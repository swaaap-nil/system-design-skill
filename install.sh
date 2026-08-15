#!/bin/sh
# system-design-interview — installer (no Node required)
#
#   curl -fsSL https://raw.githubusercontent.com/swaaap-nil/system-design-skill/main/install.sh | sh
#
# Flags (pass after `-s --` when piping, e.g. `... | sh -s -- --global`):
#   --global     install to $HOME instead of the current repository
#   --all        install into every known tool directory
#   --dir PATH   install into PATH instead of the current directory
#   --ref REF    install from a specific git ref (default: main)

set -eu

SKILL="system-design-interview"
REPO="swaaap-nil/system-design-skill"
REF="main"
TARGET_ROOT="$PWD"
SCOPE="project"
ALL=0

while [ $# -gt 0 ]; do
  case "$1" in
    --global|-g)  SCOPE="global"; TARGET_ROOT="$HOME" ;;
    --all|-a)     ALL=1 ;;
    --dir)        shift; TARGET_ROOT="$1" ;;
    --ref)        shift; REF="$1" ;;
    -h|--help)
      cat <<'USAGE'
system-design-interview — installer (no Node required)

  curl -fsSL https://raw.githubusercontent.com/swaaap-nil/system-design-skill/main/install.sh | sh

Flags (pass after `-s --` when piping, e.g. `... | sh -s -- --global`):
  --global     install to $HOME instead of the current repository
  --all        install into every known tool directory
  --dir PATH   install into PATH instead of the current directory
  --ref REF    install from a specific git ref (default: main)
USAGE
      exit 0 ;;
    *) printf 'error  unknown option: %s\n' "$1" >&2; exit 1 ;;
  esac
  shift
done

[ -d "$TARGET_ROOT" ] || { printf 'error  no such directory: %s\n' "$TARGET_ROOT" >&2; exit 1; }

printf '\n  system-design-interview\n  %s install → %s\n\n' "$SCOPE" "$TARGET_ROOT"

# ---------------------------------------------------------------- source skill
# Run from a clone, use the checkout. Piped from curl, download the tarball.

SRC=""
case "${0:-}" in
  ''|sh|-sh|dash|bash|-) ;;
  *) HERE="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
     [ -f "$HERE/skills/$SKILL/SKILL.md" ] && SRC="$HERE/skills/$SKILL" ;;
esac

if [ -n "$SRC" ]; then
  printf '  source: local checkout\n\n'
else
  TMP="$(mktemp -d 2>/dev/null || mktemp -d -t sdi)"
  trap 'rm -rf "$TMP"' EXIT INT TERM

  TARBALL="https://codeload.github.com/$REPO/tar.gz/refs/heads/$REF"
  printf '  source: %s@%s\n\n' "$REPO" "$REF"

  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$TARBALL" | tar -xz -C "$TMP" --strip-components=1
  elif command -v wget >/dev/null 2>&1; then
    wget -qO- "$TARBALL" | tar -xz -C "$TMP" --strip-components=1
  else
    printf 'error  need curl or wget\n' >&2; exit 1
  fi

  SRC="$TMP/skills/$SKILL"
  [ -f "$SRC/SKILL.md" ] || { printf 'error  skill not found in downloaded archive\n' >&2; exit 1; }
fi

# --------------------------------------------------------------- pick targets
# Format: "label|project-dir|home-dir|detect-dir|always|covered"
#
# `covered=1` means the tool already reads .agents/skills, so it is installed
# only under --all; otherwise the same skill would register twice.

TOOLS="Universal (.agents)|.agents/skills|.agents/skills||1|0
Claude Code|.claude/skills|.claude/skills|.claude|1|0
Codex / ChatGPT|.codex/skills|.codex/skills|.codex|0|0
GitHub Copilot|.github/skills|.copilot/skills|.github|0|1
Cursor (native)|.cursor/skills|.cursor/skills|.cursor|0|1
Gemini CLI|.gemini/skills|.gemini/skills|.gemini|0|1
OpenCode|.opencode/skill|.config/opencode/skill|.opencode|0|1"

install_one() {
  dest="$TARGET_ROOT/$1"
  mkdir -p "$dest"
  rm -rf "$dest/$SKILL"
  cp -R "$SRC" "$dest/$SKILL"
}

printf '%s\n' "$TOOLS" | while IFS='|' read -r label proj home detect always covered; do
  if [ "$SCOPE" = "global" ]; then rel="$home"; else rel="$proj"; fi

  want=0
  if [ "$ALL" -eq 1 ] || [ "$always" = "1" ]; then
    want=1
  elif [ "$covered" = "0" ] && [ -n "$detect" ] && [ -d "$TARGET_ROOT/$detect" ]; then
    want=1
  fi

  if [ "$want" -eq 1 ]; then
    install_one "$rel"
    printf '  ✓ %-24s %s\n' "$label" "$rel/$SKILL"
  fi
done

# ------------------------------------------------------------ AGENTS.md hook

if [ "$SCOPE" = "project" ]; then
  AGENTS="$TARGET_ROOT/AGENTS.md"
  START="<!-- $SKILL:start -->"
  END="<!-- $SKILL:end -->"

  if [ -f "$AGENTS" ] && grep -qF "$START" "$AGENTS" 2>/dev/null; then
    printf '  ✓ %-24s %s\n' "AGENTS.md pointer" "AGENTS.md (already present)"
  else
    [ -f "$AGENTS" ] || printf '# AGENTS.md\n\nInstructions for AI coding agents working in this repository.\n' > "$AGENTS"
    cat >> "$AGENTS" <<EOF

$START
## Skill: system design interview

This repository ships an Agent Skill at \`.agents/skills/$SKILL/SKILL.md\`.

Read that file and follow it whenever the user asks to generate a system design interview
question from this codebase, wants an architectural walkthrough in interview format, or asks
how this system would scale, what would break first, or where the bottlenecks are.

Invoke directly with \`/$SKILL\` in tools that support slash commands.
$END
EOF
    printf '  ✓ %-24s %s\n' "AGENTS.md pointer" "AGENTS.md"
  fi
fi

printf '\n  Next  open your AI tool in this repo and run:\n\n        /%s\n\n' "$SKILL"
printf '  or just ask: "turn this codebase into a system design interview question"\n'
printf '  modes: /%s quick | interview | deep caching\n\n' "$SKILL"
