#!/usr/bin/env python3
"""Run a command and print one JSON line: wall time, peak RSS of the process tree, exit code.

Usage: measure.py STDOUT_FILE STDERR_FILE -- COMMAND [ARGS...]
Peak RSS comes from wait4() via resource.getrusage(RUSAGE_CHILDREN): the largest
resident set of any single child, in KiB on Linux.
"""
import json
import resource
import subprocess
import sys
import time

def main() -> int:
    argv = sys.argv[1:]
    sep = argv.index("--")
    out_path, err_path = argv[0], argv[1]
    cmd = argv[sep + 1:]
    start = time.monotonic()
    with open(out_path, "wb") as out, open(err_path, "wb") as err:
        code = subprocess.run(cmd, stdout=out, stderr=err).returncode
    wall = time.monotonic() - start
    rss_kib = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
    print(json.dumps({"wall_s": round(wall, 2), "peak_rss_mib": round(rss_kib / 1024, 1), "exit_code": code}))
    return 0

sys.exit(main())
