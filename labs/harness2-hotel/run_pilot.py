#!/usr/bin/env python3
"""Run the Harness² hotel night-audit pilot. See README.md."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=HERE / "runs" / "pilot")
    parser.add_argument("--k", type=int, default=1, help="task-level recursion budget")
    parser.add_argument("--mode", choices=("parallel", "sequential", "both"), default="both")
    parser.add_argument(
        "--proposer",
        choices=("scripted", "model"),
        default="scripted",
        help="scripted runs offline; model needs HARNESS2_IMPROVER_MODEL and a provider key",
    )
    args = parser.parse_args(argv)
    if args.k < 1:
        parser.error("--k must be positive")

    try:
        import hotel_pilot as pilot
    except ImportError as exc:
        print(f"harness2 is not importable ({exc}). Install it first, see README.md.", file=sys.stderr)
        return 2

    modes = ("parallel", "sequential") if args.mode == "both" else (args.mode,)
    try:
        report = pilot.run_pilot(args.output, k=args.k, modes=modes, proposer=args.proposer)
    except RuntimeError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    print(pilot.format_report(report))
    print(f"report: {Path(args.output).expanduser().resolve() / 'report.json'}")
    return int(report["failed"] > 0)


if __name__ == "__main__":
    raise SystemExit(main())
