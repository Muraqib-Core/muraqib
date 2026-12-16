#!/bin/sh
# Verifies the offline claim with the CURRENT checkout (run `npm run build` first).
# Needs: unshare (util-linux, user namespaces allowed), strace, git, node.
# Usage: sh validation/offline-check.sh
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/.." && pwd)
T=$(mktemp -d)
M="node $ROOT/bin/muraqib.js"
A="node $ROOT/bin/muraqib-agent.js"
DEMO="$ROOT/examples/demo-app"

# connect() calls that are not AF_UNIX (local sockets are not network connections)
net_connects() { grep 'connect(' "$1" | grep -v 'AF_UNIX' || true; }

echo "## 1. audit inside a network namespace with no connectivity (only a down loopback)"
unshare -rn sh -c 'cat /proc/net/dev | tail -n +3 | cut -d: -f1 | tr -d " " | tr "\n" " "; echo "(interfaces)"'
unshare -rn $M audit --no-interactive --project "$DEMO" > "$T/ns.txt" 2>&1; echo "exit code: $?"
grep -E 'Total Issues|Critical|Error:|Warning:|Info:' "$T/ns.txt"

echo; echo "## 2. audit under strace -f -e trace=connect"
strace -f -e trace=connect -o "$T/audit.strace" $M audit --no-interactive --project "$DEMO" > /dev/null 2>&1; echo "exit code: $?"
echo "connect() calls total: $(grep -c 'connect(' "$T/audit.strace")"
echo "non-AF_UNIX connect() calls: $(net_connects "$T/audit.strace" | wc -l | tr -d ' ')"

echo; echo "## 3. muraqib-agent run --yes on a git copy of examples/demo-app"
cp -r "$DEMO" "$T/demo" && rm -rf "$T/demo/node_modules"
git -C "$T/demo" init -q && git -C "$T/demo" add -A \
  && git -C "$T/demo" -c user.name=validation -c user.email=validation@example.invalid commit -q -m "demo"
strace -f -e trace=connect -o "$T/agent.strace" unshare -rn $A run --yes --project "$T/demo" > "$T/agent.txt" 2>&1; echo "exit code (inside netns, under strace): $?"
tail -n 12 "$T/agent.txt"
echo "connect() calls total: $(grep -c 'connect(' "$T/agent.strace")"
echo "non-AF_UNIX connect() calls: $(net_connects "$T/agent.strace" | wc -l | tr -d ' ')"

echo; echo "## 4. the scan-layer flags need the network: with no connectivity they must fail closed"
for flags in "--osv" "--docker" "--env build" "--engine zod"; do
  unshare -rn $M audit --no-interactive $flags --project "$DEMO" > "$T/scan.txt" 2>&1; code=$?
  echo "$flags: exit code $code; $(grep -c 'OSV scan failed' "$T/scan.txt") 'OSV scan failed' finding(s); $(grep -m1 'Diagnostic: OSV' "$T/scan.txt" | sed 's/^ *//' | cut -c1-110)"
done

echo; echo "## 5. control: strace does see a network connect() (proves the method is not vacuous)"
strace -f -e trace=connect -o "$T/control.strace" node -e 'require("node:net").connect(65000, "127.0.0.1").on("error", () => {})' > /dev/null 2>&1
echo "non-AF_UNIX connect() calls: $(net_connects "$T/control.strace" | wc -l | tr -d ' ')"
rm -rf "$T"
