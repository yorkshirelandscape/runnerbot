#!/usr/bin/env bash
# Push Code.js + appsscript.json to the HUDs in huds.tsv (and huds.local.tsv, if present) and verify each; see README.md.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
clasp=(npx --yes @google/clasp@3 ${CLASP_AUTH:+--auth "$CLASP_AUTH"})
lists=("$here/huds.tsv")
[ -f "$here/huds.local.tsv" ] && lists+=("$here/huds.local.tsv")
ids=("$@")  # bash 3.2-safe (macOS): no mapfile
if [ ${#ids[@]} -eq 0 ]; then
  while IFS= read -r id; do ids+=("$id"); done < <(for l in "${lists[@]}"; do tail -n +2 "$l"; done | cut -f3)
fi
want=$(cd "$here" && shasum -a 256 Code.js appsscript.json | cut -d' ' -f1)
for id in "${ids[@]}"; do
  work=$(mktemp -d)
  mkdir "$work/src" "$work/check"
  cp "$here/Code.js" "$here/appsscript.json" "$work/src/"
  printf '{"scriptId":"%s","rootDir":"."}\n' "$id" > "$work/src/.clasp.json"
  (cd "$work/src" && "${clasp[@]}" push --force >/dev/null)
  (cd "$work/check" && "${clasp[@]}" clone "$id" >/dev/null)
  got=$(cd "$work/check" && shasum -a 256 Code.js appsscript.json | cut -d' ' -f1)
  extra=$(cd "$work/check" && ls | grep -v -x -e Code.js -e appsscript.json || true)
  name=$(awk -F'\t' -v id="$id" 'FNR > 1 && $3 == id { print $1 }' "${lists[@]}")
  if [ "$got" = "$want" ] && [ -z "$extra" ]; then echo "ok        ${name:-$id}"; else echo "MISMATCH  ${name:-$id}"; fi
  rm -rf "$work"
done
