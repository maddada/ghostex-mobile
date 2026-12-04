#!/usr/bin/env bash
# Writes assets/fonts/JetBrainsMonoNerdFont-Regular.ttf, the terminal's font on both platforms, as
# the characters terminals use, cut from the full JetBrains Mono Nerd Font Regular.
#
#   scripts/subset-terminal-font.sh <full JetBrainsMonoNerdFont-Regular.ttf> [pyftsubset]
#
# The full font is Nerd Fonts v3.2.1's JetBrainsMono.zip (third-party/jetbrains-mono-nerd-font-3.2.1),
# 2,285,836 bytes, SHA-256 a2f4268a1719b95d1f1448376173a42317919cb598423f18ea327eaca13dd916; this
# repo carried it whole before 2026-12-03 (`git show <commit before>:assets/fonts/...`). pyftsubset is
# fonttools' (`python3 -m venv <dir> && <dir>/bin/pip install fonttools`, outside this repo).
#
# CDXC:Terminal 2026-12-03 DECISION: User (Q5949, "Do it"): the terminal font keeps only what
# terminals use. Kept: every character of JetBrains Mono itself (Latin, Greek, Cyrillic,
# punctuation, arrows, maths, box drawing, blocks, shapes, ❯ ✓ ⏎ and the rest); and the Nerd Font
# icon sets that the default icons of powerlevel10k (nerdfont-v3), starship (nerd-font-symbols) and
# oh-my-posh (its default and themes) draw from, whole: Powerline and Powerline Extra, Font
# Awesome and its Extension, Devicons, Seti-UI, Font Logos, Octicons, Codicons, Pomicons and IEC
# Power. Of Material Design Icons (6,896 glyphs, most of the font) and Weather Icons (228) only the
# ones those prompts use are kept. The full font was 11,431 characters; this keeps 4,340.
# WHY: The font was 2.29 MB in both apps for thousands of icons no prompt draws. On iOS a character
# missing here still draws, from the Symbols Nerd Font GhosttyKit embeds; on Android it shows as a
# box, so an icon set a common prompt starts using goes back in here.
set -euo pipefail

SOURCE="${1:?usage: subset-terminal-font.sh <full JetBrainsMonoNerdFont-Regular.ttf> [pyftsubset]}"
PYFTSUBSET="${2:-pyftsubset}"
cd "$(dirname "$0")/.."

# JetBrains Mono's own characters: everything outside the Private Use Area.
TEXT="U+0000-DFFF,U+F900-FFFF,U+10000-EFFFF"
# Whole Nerd Font sets (code points from Nerd Fonts' glyphnames.json, v3).
POWERLINE="U+E0A0-E0D7"
POMICONS="U+E000-E00A"
FONT_AWESOME="U+ED00-F2FF"
FONT_AWESOME_EXTENSION="U+E200-E2A9"
SETI_UI="U+E5FA-E6B7"
DEVICONS="U+E700-E8EF"
CODICONS="U+EA60-EC1E"
FONT_LOGOS="U+F300-F381"
OCTICONS="U+F400-F533"
# The Material Design and Weather icons powerlevel10k, starship and oh-my-posh use by default.
MATERIAL_DESIGN="U+F0018,U+F0037,U+F0079,U+F0083,U+F0084,U+F008E,U+F0091,U+F0238,U+F02AD,U+F033E,U+F035B,U+F0372,U+F0378,U+F03D7,U+F0537,U+F06F3,U+F078C,U+F07D4,U+F07E2,U+F0E4D,U+F0EA1,U+F10FE,U+F111B,U+F11F6,U+F137C,U+F158A,U+F1617,U+F179C"
WEATHER="U+E311,U+E315,U+E31E,U+E370,U+E3BF"

"$PYFTSUBSET" "$SOURCE" \
	--unicodes="$TEXT,$POWERLINE,$POMICONS,$FONT_AWESOME,$FONT_AWESOME_EXTENSION,$SETI_UI,$DEVICONS,$CODICONS,$FONT_LOGOS,$OCTICONS,$MATERIAL_DESIGN,$WEATHER" \
	--layout-features='*' --name-IDs='*' --name-languages='*' --name-legacy --notdef-outline \
	--output-file=assets/fonts/JetBrainsMonoNerdFont-Regular.ttf
shasum -a 256 assets/fonts/JetBrainsMonoNerdFont-Regular.ttf
wc -c <assets/fonts/JetBrainsMonoNerdFont-Regular.ttf
