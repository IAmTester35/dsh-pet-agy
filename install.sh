#!/usr/bin/env bash
set -euo pipefail

# One-command installer for DSH Pet for Antigravity (dsh-pet-agy) on macOS (arm64 / x64).
REPO="${AGY_PET_REPO:-khoadz2609/dsh-pet-agy}"
BRANCH="${AGY_PET_BRANCH:-main}"
ELECTRON_VERSION="${AGY_PET_ELECTRON_VERSION:-45.5.0}"
SKIP_ELECTRON="${AGY_PET_SKIP_ELECTRON:-0}"

PLUGINS_ROOT="$HOME/.gemini/config/plugins"
INSTALL_DIR="$PLUGINS_ROOT/dsh-pet-agy"
DSH_ELECTRON="$HOME/.dsh/electron/Electron.app/Contents/MacOS/Electron"
DSH_ASSETS_DESKTOP="$HOME/.dsh/profiles/desktop/node_modules/dsh-pet/assets/webm"
DSH_ASSETS_WEB="$HOME/.dsh/profiles/web/node_modules/dsh-pet/assets/webm"

echo ""
echo "=== DSH Pet for Antigravity (dsh-pet-agy) macOS Installer ==="

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Note: This script is tailored for macOS. Continuing anyway..."
fi

# 1. Clone or download plugin repository
mkdir -p "$PLUGINS_ROOT"

if [[ -d "$INSTALL_DIR/.git" ]] && command -v git >/dev/null 2>&1; then
  echo "[1/3] Updating existing plugin in $INSTALL_DIR ..."
  git -C "$INSTALL_DIR" pull --ff-only
elif [[ ! -d "$INSTALL_DIR" ]] && command -v git >/dev/null 2>&1; then
  echo "[1/3] Cloning https://github.com/$REPO.git ..."
  git clone --depth 1 --branch "$BRANCH" "https://github.com/$REPO.git" "$INSTALL_DIR"
else
  echo "[1/3] Downloading repository archive ($REPO@$BRANCH) ..."
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT
  curl -fsSL "https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz" -o "$TMP_DIR/repo.tar.gz"
  tar -xzf "$TMP_DIR/repo.tar.gz" -C "$TMP_DIR"
  INNER_DIR="$(find "$TMP_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  mkdir -p "$INSTALL_DIR"
  cp -R "$INNER_DIR/." "$INSTALL_DIR/"
fi

# 2. Fetch base dsh-pet WebM + sound assets (if not already available)
VENDOR_ROOT="$INSTALL_DIR/vendor/dsh-pet"
VENDOR_WEBM="$VENDOR_ROOT/assets/webm"

count_webm() {
  local dir="$1"
  if [[ -d "$dir" ]]; then
    find "$dir" -maxdepth 1 -name '*.webm' 2>/dev/null | wc -l | tr -d ' '
  else
    echo "0"
  fi
}

VENDOR_COUNT="$(count_webm "$VENDOR_WEBM")"
DSH_COUNT="$(count_webm "$DSH_ASSETS_DESKTOP")"
if [[ "$DSH_COUNT" -lt 50 ]]; then
  DSH_COUNT="$(count_webm "$DSH_ASSETS_WEB")"
fi

if [[ "$VENDOR_COUNT" -ge 50 ]]; then
  echo "[2/3] Base dsh-pet animations already present ($VENDOR_COUNT clips)."
elif [[ "$DSH_COUNT" -ge 50 ]]; then
  echo "[2/3] Reusing existing dsh-pet animations from ~/.dsh ($DSH_COUNT clips)."
else
  echo "[2/3] Fetching base dsh-pet animations from npm registry ..."
  PKG_JSON="$(curl -fsSL "https://registry.npmjs.org/dsh-pet/latest")"
  if command -v node >/dev/null 2>&1; then
    TAR_URL="$(printf '%s' "$PKG_JSON" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.dist?.tarball||'');")"
  elif command -v python3 >/dev/null 2>&1; then
    TAR_URL="$(printf '%s' "$PKG_JSON" | python3 -c "import sys,json; print(json.load(sys.stdin).get('dist',{}).get('tarball',''))")"
  else
    TAR_URL="$(printf '%s' "$PKG_JSON" | sed -n 's/.*"tarball":"\([^"]*\)".*/\1/p' | head -n 1)"
  fi

  if [[ -z "$TAR_URL" ]]; then
    echo "ERROR: Could not resolve dsh-pet tarball URL from npm registry." >&2
    exit 1
  fi

  TMP_PKG="$(mktemp -d)"
  echo "      Downloading $TAR_URL ..."
  curl -fsSL "$TAR_URL" -o "$TMP_PKG/dsh-pet.tgz"
  tar -xzf "$TMP_PKG/dsh-pet.tgz" -C "$TMP_PKG" "package/assets/webm" "package/assets/sound"
  mkdir -p "$VENDOR_ROOT/assets"
  cp -R "$TMP_PKG/package/assets/webm" "$VENDOR_ROOT/assets/"
  if [[ -d "$TMP_PKG/package/assets/sound" ]]; then
    cp -R "$TMP_PKG/package/assets/sound" "$VENDOR_ROOT/assets/"
  fi
  rm -rf "$TMP_PKG"
  echo "      Extracted $(count_webm "$VENDOR_WEBM") base WebM clips."
fi

# 3. Ensure Electron.app is present for the floating Antigravity overlay
LOCAL_ELECTRON_DIR="$INSTALL_DIR/electron"
LOCAL_ELECTRON_EXE="$LOCAL_ELECTRON_DIR/Electron.app/Contents/MacOS/Electron"

if [[ "$SKIP_ELECTRON" == "1" ]]; then
  echo "[3/3] Skipped Electron download (AGY_PET_SKIP_ELECTRON=1). Side Pane mode still works."
elif [[ -x "$LOCAL_ELECTRON_EXE" ]]; then
  echo "[3/3] Electron already installed at $LOCAL_ELECTRON_EXE."
elif [[ -x "$DSH_ELECTRON" ]]; then
  echo "[3/3] Reusing existing Electron binary from $DSH_ELECTRON."
else
  RAW_ARCH="$(uname -m)"
  if [[ "$RAW_ARCH" == "arm64" ]]; then
    ARCH="arm64"
  else
    ARCH="x64"
  fi
  ZIP_NAME="electron-v${ELECTRON_VERSION}-darwin-${ARCH}.zip"
  URLS=(
    "https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/${ZIP_NAME}"
    "https://npmmirror.com/mirrors/electron/${ELECTRON_VERSION}/${ZIP_NAME}"
  )

  TMP_EL="$(mktemp -d)"
  EL_ZIP="$TMP_EL/electron.zip"
  DOWNLOADED="0"
  echo "[3/3] Downloading Electron v${ELECTRON_VERSION} (darwin-${ARCH}) for transparent overlay ..."
  for U in "${URLS[@]}"; do
    echo "      Trying $U ..."
    if curl -fsSL "$U" -o "$EL_ZIP"; then
      DOWNLOADED="1"
      break
    fi
    echo "      Mirror failed, trying next ..."
  done

  if [[ "$DOWNLOADED" != "1" ]]; then
    echo "      Could not download Electron automatically. Side Pane mode still works."
  else
    mkdir -p "$LOCAL_ELECTRON_DIR"
    if command -v ditto >/dev/null 2>&1; then
      ditto -x -k "$EL_ZIP" "$LOCAL_ELECTRON_DIR"
    else
      unzip -q -o "$EL_ZIP" -d "$LOCAL_ELECTRON_DIR"
    fi
    if command -v xattr >/dev/null 2>&1 && [[ -d "$LOCAL_ELECTRON_DIR/Electron.app" ]]; then
      xattr -cr "$LOCAL_ELECTRON_DIR/Electron.app" || true
    fi
    if [[ -x "$LOCAL_ELECTRON_EXE" ]]; then
      echo "      Electron ready at $LOCAL_ELECTRON_EXE."
    fi
  fi
  rm -rf "$TMP_EL"
fi

# 4. Optional: compile native Swift window tracker on macOS (~0% CPU, no System Events)
OVERLAY_DIR="$INSTALL_DIR/sidecars/pet_pane/overlay"
SWIFT_SRC="$OVERLAY_DIR/mac-tracker.swift"
NATIVE_BIN="$OVERLAY_DIR/mac-tracker-native"
if [[ "$(uname -s)" == "Darwin" ]] && [[ -f "$SWIFT_SRC" ]]; then
  if command -v swiftc >/dev/null 2>&1; then
    echo "[+] Compiling native macOS window tracker (mac-tracker-native) ..."
    if swiftc -O "$SWIFT_SRC" -o "$NATIVE_BIN" && chmod +x "$NATIVE_BIN"; then
      echo "    Native tracker ready (zero System Events overhead)."
    else
      echo "    Swift compile failed; mac-tracker.mjs will fall back to low-frequency osascript."
      rm -f "$NATIVE_BIN"
    fi
  else
    echo "[+] swiftc not found; mac-tracker.mjs will use low-frequency osascript fallback."
  fi
fi

echo ""
echo "Install complete!"
echo "Next steps:"
echo "  1. Open (or restart) Google Antigravity Desktop."
echo "  2. The transparent pet will appear automatically at the bottom-right corner of Antigravity."
echo "  3. Optional (for exact window-resize tracking on macOS): grant Accessibility access"
echo "     in System Settings -> Privacy & Security -> Accessibility if prompted."
echo "  4. Right-click the pet for Vietnamese controls, or open 'DSH Pet for Antigravity' in Side Pane."
echo ""
