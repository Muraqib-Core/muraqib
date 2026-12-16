#!/bin/sh
# Real-project validation: clone the pinned corpus, audit each repo with the
# CURRENT checkout of Muraqib, record time / peak RSS / exit code / findings.
# Usage: sh validation/run.sh            (needs git, node >= 22, npm, python3, network to github.com)
# Env:   VALIDATION_WORKDIR  where clones go   (default: new temp dir)
#        VALIDATION_OUT      where results go  (default: $VALIDATION_WORKDIR/results)
#        VALIDATION_ONLY     space-separated repo names to run (default: all)
#        VALIDATION_TYPESCRIPT  folder of a `typescript` package; made resolvable from the clones (their parent
#                            folder gets node_modules/typescript) so the type-only cycle filter can run. Without it the
#                            clones have no typescript, the filter is skipped and the cycle counts are the unfiltered ones.
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/.." && pwd)
WORK=${VALIDATION_WORKDIR:-$(mktemp -d)}
OUT=${VALIDATION_OUT:-$WORK/results}
mkdir -p "$WORK/repos" "$OUT"
# The clones have no node_modules: typescript is resolvable for them only when asked for.
if [ -n "${VALIDATION_TYPESCRIPT:-}" ]; then
  mkdir -p "$WORK/repos/node_modules"
  ln -sfn "$(cd "$VALIDATION_TYPESCRIPT" && pwd)" "$WORK/repos/node_modules/typescript"
else
  rm -f "$WORK/repos/node_modules/typescript"
fi

echo "== Muraqib checkout: $(git -C "$ROOT" rev-parse HEAD)"
if [ ! -d "$ROOT/node_modules" ]; then (cd "$ROOT" && npm ci --silent); fi
(cd "$ROOT" && npm run build --silent)
MURAQIB="$ROOT/bin/muraqib.js"

NAMES=""
# corpus.tsv: name <TAB> url <TAB> sha <TAB> kind ; lines starting with # are comments
while IFS='	' read -r name url sha _kind; do
  case "$name" in ''|'#'*) continue ;; esac
  if [ -n "${VALIDATION_ONLY:-}" ]; then
    case " $VALIDATION_ONLY " in *" $name "*) ;; *) continue ;; esac
  fi
  dir="$WORK/repos/$name"
  if [ ! -d "$dir/.git" ]; then
    echo "== clone $name @ $sha"
    git init -q "$dir"
    git -C "$dir" remote add origin "$url"
    git -C "$dir" fetch -q --depth 1 origin "$sha"
    git -C "$dir" checkout -q FETCH_HEAD
  fi
  head=$(git -C "$dir" rev-parse HEAD)
  [ "$head" = "$sha" ] || { echo "SHA mismatch for $name: $head != $sha" >&2; exit 1; }

  # Source files = .ts/.tsx/.js/.jsx/.mjs/.cjs/.mts/.cts tracked by git, excluding .d.ts
  git -C "$dir" ls-files | grep -E '\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$' | grep -vE '\.d\.(ts|mts|cts)$' | wc -l | tr -d ' ' > "$OUT/$name.files"

  echo "== audit $name"
  python3 "$HERE/measure.py" "$OUT/$name.json" "$OUT/$name.stderr" -- \
    node "$MURAQIB" audit --project "$dir" --no-interactive --format json > "$OUT/$name.meas.json"
  NAMES="$NAMES$name
"
done < "$HERE/corpus.tsv"

printf '%s' "$NAMES" > "$OUT/names.txt"
echo
node "$HERE/summarize.mjs" "$OUT" "$OUT/names.txt"
echo
echo "Results: $OUT"
