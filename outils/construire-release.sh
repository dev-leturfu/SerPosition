#!/usr/bin/env bash
# Construit le zip à joindre à la release : release-assets/v<version>/SerPosition-<version>.zip
# Le zip contient un dossier « SerPosition » avec les fichiers de l'extension (rien d'autre).
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(python3 -c "import json; print(json.load(open('extension/manifest.json'))['version'])")
OUT="release-assets/v$VERSION"
TMP=$(mktemp -d)
mkdir -p "$OUT" "$TMP/SerPosition"
cp -r extension/. "$TMP/SerPosition/"
( cd "$TMP" && zip -rqX "SerPosition-$VERSION.zip" SerPosition )
mv "$TMP/SerPosition-$VERSION.zip" "$OUT/"
rm -rf "$TMP"
echo "$OUT/SerPosition-$VERSION.zip"
