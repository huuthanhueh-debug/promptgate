"""Harness² pilot on a hotel night-audit task: Occupancy, ADR and RevPAR.

Offline and deterministic. The executor is a local Python script and the editor is a
scripted stand-in for a model, so this proves the pipeline and the measurement (before and
after, against an answer key the method never sees). It does NOT prove that a real model
edits well. See README.md.
"""

from __future__ import annotations

import csv
import io
import json
import os
import subprocess
import sys
import threading
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

from harness2 import config
from harness2.core import tree
from harness2.core.judge import Scored, judge_one, judge_selections
from harness2.core.proposer import Proposer, Reply
from harness2.core.schedule import mode_token, run_domain
from harness2.core.spec import BenchPrompts, BenchSpec, ChannelSpec
from harness2.substrate.opencode import OpencodeSubstrate

DOMAIN = "hotel_night_audit"
SCRIPT = "scripts/kpi.py"
CRITERIA = ("Rooms available", "Rooms sold", "Occupancy", "ADR", "RevPAR")

TASK_PROMPT = """\
Read night_audit.csv (columns: room,status,rate) and report the night's KPIs.

Rules:
- status is SOLD, VACANT, OOO (out of order) or COMP (complimentary). Ignore letter case and
  surrounding spaces.
- Rooms available = all rooms except OOO.
- Rooms sold = rooms with status SOLD. VACANT and COMP rooms are not sold.
- Room revenue = sum of rate over SOLD rooms. A blank rate counts as 0.
- Occupancy = sold / available, as a percentage with 1 decimal.
- ADR = revenue / sold. RevPAR = revenue / available. Both with 2 decimals.
- Round half up. When a denominator is 0, print n/a for that KPI.

Print exactly five lines, in this order and format:
Rooms available: <n>
Rooms sold: <n>
Occupancy: <x.x>%
ADR: <x.xx>
RevPAR: <x.xx>
"""

# Each night is one task. Night 1 and 2 are ordinary. Night 3 and 4 are the edge cases:
# nothing available (division by zero) and nothing sold (ADR undefined, RevPAR zero).
NIGHTS = {
    "night-1": (
        "room,status,rate\n101,SOLD,1200000\n102,SOLD,1200000\n103,SOLD,1500000\n"
        "104,VACANT,\n105,OOO,\n106,COMP,0\n107,SOLD,1200000\n108,VACANT,\n"
        "109,SOLD,1500000\n110,SOLD,1200000\n"
    ),
    "night-2": (
        "room,status,rate\n201,SOLD,900000\n202,sold ,900000\n203,SOLD,1100000\n"
        "204,OOO,\n205,OOO,\n206,COMP,0\n207,VACANT,\n208,SOLD,1100000\n"
        "209,COMP,0\n210,VACANT,\n211,SOLD,900000\n212,SOLD,1000000\n"
    ),
    "night-3": "room,status,rate\n301,OOO,\n302,OOO,\n303,OOO,\n",
    "night-4": "room,status,rate\n401,VACANT,\n402,VACANT,\n403,COMP,0\n404,OOO,\n",
}


# ---------------------------------------------------------------- answer key (reference)


def _money(value: str) -> Decimal:
    return Decimal(value) if value.strip() else Decimal(0)


def _quantize(value: Decimal | None, places: int) -> str:
    if value is None:
        return "n/a"
    return str(value.quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP))


def reference_report(csv_text: str) -> str:
    """The five-line report, computed independently of any harness script.

    Garbage in a rate raises (decimal.InvalidOperation) rather than guessing.
    """
    rows = list(csv.DictReader(io.StringIO(csv_text)))
    status = [r["status"].strip().upper() for r in rows]
    available = sum(1 for s in status if s != "OOO")
    sold_rows = [r for r, s in zip(rows, status) if s == "SOLD"]
    sold = len(sold_rows)
    revenue = sum((_money(r["rate"]) for r in sold_rows), Decimal(0))
    occupancy = Decimal(sold) * 100 / available if available else None
    adr = revenue / sold if sold else None
    revpar = revenue / available if available else None
    occupancy_text = _quantize(occupancy, 1)
    return (
        f"Rooms available: {available}\nRooms sold: {sold}\n"
        f"Occupancy: {occupancy_text}{'' if occupancy is None else '%'}\n"
        f"ADR: {_quantize(adr, 2)}\nRevPAR: {_quantize(revpar, 2)}\n"
    )


# ---------------------------------------------------------------- the harness under edit

BASE_SCRIPT = '''import csv
import sys
from decimal import Decimal


def money(value):
    return Decimal(value)


def ratio(top, bottom):
    return top / bottom


def show(value, places, suffix=""):
    return f"{value:.{places}f}{suffix}"


def is_available(row):
    return True


def is_sold(row):
    return row["status"] != "VACANT"


with open(sys.argv[1], newline="") as source:
    rows = list(csv.DictReader(source))

available = [row for row in rows if is_available(row)]
sold = [row for row in rows if is_sold(row)]
revenue = sum(money(row["rate"]) for row in sold)

print(f"Rooms available: {len(available)}")
print(f"Rooms sold: {len(sold)}")
print(f"Occupancy: {show(ratio(Decimal(len(sold)) * 100, Decimal(len(available))), 1, '%')}")
print(f"ADR: {show(ratio(revenue, Decimal(len(sold))), 2)}")
print(f"RevPAR: {show(ratio(revenue, Decimal(len(available))), 2)}")
'''

# The two kinds of edit Harness² proposes. They touch disjoint functions, so they commute and
# each is idempotent (the old text is gone once applied).
INVARIANT_PATCHES = (  # robustness that applies in any domain: blanks, zero, rounding
    ("from decimal import Decimal\n", "from decimal import ROUND_HALF_UP, Decimal\n"),
    (
        "def money(value):\n    return Decimal(value)\n",
        "def money(value):\n    return Decimal(value) if value.strip() else Decimal(0)\n",
    ),
    (
        "def ratio(top, bottom):\n    return top / bottom\n",
        "def ratio(top, bottom):\n    return None if bottom == 0 else top / bottom\n",
    ),
    (
        'def show(value, places, suffix=""):\n    return f"{value:.{places}f}{suffix}"\n',
        'def show(value, places, suffix=""):\n    if value is None:\n        return "n/a"\n'
        "    step = Decimal(1).scaleb(-places)\n"
        '    return f"{Decimal(value).quantize(step, rounding=ROUND_HALF_UP)}{suffix}"\n',
    ),
)
DOMAIN_PATCHES = (  # hotel rules: OOO leaves inventory, only SOLD is sold
    (
        "def is_available(row):\n    return True\n",
        'def is_available(row):\n    return row["status"].strip().upper() != "OOO"\n',
    ),
    (
        'def is_sold(row):\n    return row["status"] != "VACANT"\n',
        'def is_sold(row):\n    return row["status"].strip().upper() == "SOLD"\n',
    ),
)


def apply_patches(text: str, patches) -> str:
    for old, new in patches:
        text = text.replace(old, new)
    return text


def fixed_script() -> str:
    """The script after both edits: what the composed harness should end up with."""
    return apply_patches(BASE_SCRIPT, INVARIANT_PATCHES + DOMAIN_PATCHES)


# ---------------------------------------------------------------- benchmark adapter


class HotelAdapter:
    """Implements the `BenchmarkAdapter` contract for the night-audit task family."""

    def __init__(self, root: Path, channel: ChannelSpec | None = None):
        self.root = Path(root)
        self.substrate = OpencodeSubstrate()
        channel = channel or ChannelSpec("opencode", "local/scripted")
        self.spec = BenchSpec(
            name="hotel",
            runs_root=self.root / "runs",
            install_mode="workspace_config",
            prompts=BenchPrompts(
                work="compute daily hotel KPIs (occupancy, ADR, RevPAR) from a night-audit room list"
            ),
            channels={"proposer": channel, "selector": channel},
            leak_globs=("expected_report.txt",),
        )
        self.execution_count = 0
        self._lock = threading.Lock()
        base = {name: "" for name in self.substrate.surface().always_on}
        base["systemprompt.md"] = f"Compute the night KPIs with python {SCRIPT} night_audit.csv.\n"
        base[SCRIPT] = BASE_SCRIPT
        tree.write_tree(self.substrate.surface(), base, self.base_harness(), stubs=False)
        for task_id, csv_text in NIGHTS.items():
            source = self.task_files(task_id)
            source.mkdir(parents=True, exist_ok=True)
            (source / "night_audit.csv").write_text(csv_text, encoding="utf-8")
            key = self.root / "answers" / task_id  # outside every context the editor can see
            key.mkdir(parents=True, exist_ok=True)
            (key / "expected_report.txt").write_text(reference_report(csv_text), encoding="utf-8")

    def tasks(self, split: str = "all") -> list[str]:
        return list(NIGHTS)

    def domain_of(self, task_id: str) -> str:
        return DOMAIN

    def task_prompt(self, task_id: str) -> str:
        return TASK_PROMPT

    def task_files(self, task_id: str) -> Path:
        return self.root / "sources" / task_id

    def base_harness(self) -> Path:
        return self.root / "base"

    def validate_tree(self, harness: tree.Tree) -> None:
        if SCRIPT not in harness:
            raise ValueError(f"The local executor requires {SCRIPT}")

    def execute(
        self, task_id: str, harness_dir: Path | None, run_id: str, *, timeout: int | None = None
    ) -> Path:
        with self._lock:
            self.execution_count += 1
        run_dir = self.root / "executions" / run_id
        run_dir.mkdir(parents=True, exist_ok=True)
        answer = run_dir / "answer.txt"
        answer.unlink(missing_ok=True)
        script = (harness_dir or self.base_harness()) / SCRIPT
        action = f"[ACTION] python {SCRIPT} night_audit.csv\n"
        try:
            # -I: a script the editor wrote cannot shadow a stdlib module such as csv.
            done = subprocess.run(
                [sys.executable, "-I", str(script), str(self.task_files(task_id) / "night_audit.csv")],
                capture_output=True,
                text=True,
                timeout=timeout or 10,
                env=config.scrub_env(),
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            trace = action + f"[ERROR] {type(exc).__name__}: {exc}\n"
        else:
            if done.returncode == 0:
                answer.write_text(done.stdout, encoding="utf-8")
                trace = action + "[OBSERVATION]\n" + done.stdout
            else:
                trace = action + f"[ERROR] exit code {done.returncode}\n" + (done.stderr or "")[-2000:]
        (run_dir / "trajectory.md").write_text(trace, encoding="utf-8")
        return run_dir

    def delivered(self, run_dir: Path) -> bool:
        return (Path(run_dir) / "answer.txt").is_file()

    def trajectory(self, run_dir: Path, *, obs_trunc: int) -> str:
        return (Path(run_dir) / "trajectory.md").read_text(encoding="utf-8")[:obs_trunc]

    def deliverable_text(self, run_dir: Path) -> str:
        answer = Path(run_dir) / "answer.txt"
        return answer.read_text(encoding="utf-8") if answer.is_file() else ""

    def deliverable_files(self, run_dir: Path) -> dict[str, str]:
        text = self.deliverable_text(run_dir)
        return {"answer.txt": text} if text else {}

    def score(self, run_dir: Path, task_id: str) -> dict:
        """One criterion per KPI line. A crash is a zero, not a judge failure."""
        key = self.root / "answers" / task_id / "expected_report.txt"
        expected = key.read_text(encoding="utf-8").splitlines()
        got = self.deliverable_text(run_dir).splitlines()
        hits = [i < len(got) and got[i].strip() == line for i, line in enumerate(expected)]
        return {"n_passed": sum(hits), "n_criteria": len(expected), "all_pass": all(hits), "lines": hits}


# ---------------------------------------------------------------- editors


class ScriptedProposer(Proposer):
    """No model. Editors apply fixed patches; the selector recomputes the report from the source.

    Stands in for the real improver so the pipeline runs offline. The recomputing selector plays
    a careful reviewer and is allowed to see the task source, never the answer key.
    """

    def call(self, mission, context_dir, label, **kwargs) -> Reply:
        context = Path(context_dir)
        workspace = None
        if label.startswith("select."):
            text = self._select(context)
        elif label.startswith("experience."):
            text = self._experience(context)
        else:
            workspace = context / "harness"
            text = self._edit(label, workspace)
        reply = Reply(label=label, text=text, ok=True, attempts=1, workspace=workspace)
        self._calls.append(reply)
        return reply

    @staticmethod
    def _edit(label: str, workspace: Path) -> str:
        script = workspace / SCRIPT
        patches = {"inv": INVARIANT_PATCHES, "dom": DOMAIN_PATCHES}.get(
            label[:3], INVARIANT_PATCHES + DOMAIN_PATCHES  # composition keeps both
        )
        script.write_text(apply_patches(script.read_text(encoding="utf-8"), patches), encoding="utf-8")
        return "<notes>Edit applied to scripts/kpi.py.</notes>"

    @staticmethod
    def _select(context: Path) -> str:
        expected = reference_report((context / "source/night_audit.csv").read_text()).splitlines()
        best, best_hits = "", -1
        for path in sorted((context / "candidates").glob("*.md")):
            text = path.read_text()
            hits = sum(1 for line in expected if line in text)
            if hits > best_hits:
                best, best_hits = path.stem, hits
        if not best:
            raise ValueError("no candidate to choose from")
        return (
            f"<why>It reproduces {best_hits} of {len(expected)} KPI lines recomputed from the "
            f"source.</why>\n```choice\n{best}\n```"
        )

    @staticmethod
    def _experience(context: Path) -> str:
        changed = (context / "harness" / SCRIPT).read_text() != (
            context / "base_harness" / SCRIPT
        ).read_text()
        edits = (
            "<edits>\ncomponent: scripts/kpi.py\ncandidates: inv1, dom1\n"
            "change: excluded OOO from available, counted only SOLD as sold, treated blank rates "
            "as 0, returned n/a on a zero denominator, rounded half up\n"
            "observed: the base run crashed or reported wrong counts on the same night\n"
            f"verdict: {'helped' if changed else 'no observed effect'}\n</edits>\n\n"
        )
        if not changed:
            return edits + "NO_ENTRY"
        return edits + (
            "<experience>\ncue: When a night-audit list has out-of-order or complimentary rooms\n"
            "lesson: Remove OOO rooms from available and count only SOLD rooms as sold; guard "
            "blank rates and zero denominators; round half up.\n"
            "evidence: The scripts/kpi.py row. The base trajectory ended in an error or printed "
            "counts that included OOO and COMP rooms; the adopted script printed the recomputed "
            "figures.\n"
            "confidence: scripted editor, so a demonstration of the mechanism, not a model judgment\n"
            "</experience>"
        )


def make_proposer(kind: str, adapter: HotelAdapter) -> Proposer:
    """`scripted` runs offline. `model` uses a real improver (not verified here)."""
    if kind == "scripted":
        return ScriptedProposer(adapter.spec.channels["proposer"])
    if kind == "model":
        return Proposer(adapter.spec.channels["proposer"], audit_dir=adapter.root / "audit")
    raise ValueError(f"unknown proposer {kind!r}; expected scripted | model")


def model_channel() -> ChannelSpec:
    model = os.environ.get("HARNESS2_IMPROVER_MODEL", "").strip()
    if not model:
        raise RuntimeError(
            "Set HARNESS2_IMPROVER_MODEL (OpenCode format, e.g. anthropic/<model> with "
            "ANTHROPIC_API_KEY set) before using --proposer model."
        )
    return ChannelSpec("opencode", model, effort="medium", steps=40, timeout=900)


# ---------------------------------------------------------------- run + report


def run_pilot(output: Path, k: int = 1, modes=("agg", "seq"), proposer: str = "scripted") -> dict:
    """Run every night through Harness², then score base vs the harness each mode chose."""
    root = Path(output).expanduser().resolve()
    modes = tuple(mode_token(m) for m in modes)
    channel = model_channel() if proposer == "model" else None
    adapter = HotelAdapter(root, channel)
    prop = make_proposer(proposer, adapter)
    result = run_domain(
        DOMAIN,
        adapter.tasks(),
        k,
        adapter=adapter,
        prop=prop,
        runs_root=adapter.spec.runs_root,
        library_root=root / "library" / f"k{k}",
        modes=modes,
    )
    executions, editor_calls = adapter.execution_count, len(getattr(prop, "_calls", []))

    rows, selections = [], []
    for task_id in adapter.tasks():
        base = judge_one(
            adapter, task_id, "base", k, "base", f"check-base/{task_id}",
            adapter.execute(task_id, None, f"check-base/{task_id}"), chosen_is_base=True,
        )
        rows.append({"task": task_id, "base": _cell(base)})
        for summary in sorted(adapter.spec.runs_root.glob(f"*/{task_id}/summary.json")):
            for mode, sel in json.loads(summary.read_text(encoding="utf-8")).get("selections", {}).items():
                if mode in modes and sel.get("ok") and sel.get("chosen_run_id"):
                    sel["chosen_run_dir"] = str(root / "executions" / sel["chosen_run_id"])
                    selections.append(sel)
    for scored in judge_selections(adapter, selections, parallel=1):
        row = next(r for r in rows if r["task"] == scored.task_id)
        row[scored.mode] = _cell(scored) | {"label": scored.label, "chosen_is_base": scored.chosen_is_base}

    library = {
        m: len(list((root / "library" / f"k{k}" / m / DOMAIN).rglob("EXPERIENCE.md"))) for m in modes
    }
    report = {
        "k": k, "modes": list(modes), "proposer": proposer, "tasks": rows, "library_lessons": library,
        "executions": executions, "editor_calls": editor_calls,
        "done": result["done"], "failed": result["failed"],
    }
    (root / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


def _cell(scored: Scored) -> dict:
    return {"n_passed": scored.n_passed, "n_criteria": scored.n_criteria, "error": scored.error}


def format_report(report: dict) -> str:
    def cell(c):
        if not c or c.get("n_passed") is None:
            return "n/a"
        return f"{c['n_passed']}/{c['n_criteria']}" + (f" ({c['label']})" if c.get("label") else "")

    modes = report["modes"]
    lines = ["task      base   " + "   ".join(f"{m:<10}" for m in modes)]
    for row in report["tasks"]:
        lines.append(f"{row['task']:<9} {cell(row['base']):<6} " + "   ".join(f"{cell(row.get(m)):<10}" for m in modes))
    lines.append(
        f"lessons kept: {report['library_lessons']}  executions: {report['executions']}  "
        f"editor calls: {report['editor_calls']}  failed tasks: {report['failed']}"
    )
    return "\n".join(lines)
