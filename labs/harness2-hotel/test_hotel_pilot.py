"""Tests for the Harness² hotel pilot. Standard library only.

Run:  python -m unittest discover -s labs/harness2-hotel -v
Needs `harness2` importable (see README.md); otherwise every test is skipped.
"""

from __future__ import annotations

import json
import os
import random
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent

try:
    import hotel_pilot as hp
    from harness2.core import context as h2context

    HAVE_H2 = True
except ImportError:  # pragma: no cover
    HAVE_H2 = False

needs_h2 = unittest.skipUnless(HAVE_H2, "harness2 is not installed")


def run_script(script_text: str, csv_text: str, tmp: Path) -> tuple[int, str]:
    script = tmp / "kpi.py"
    source = tmp / "night_audit.csv"
    script.write_text(script_text, encoding="utf-8")
    source.write_text(csv_text, encoding="utf-8")
    done = subprocess.run(
        [sys.executable, "-I", str(script), str(source)], capture_output=True, text=True, timeout=20
    )
    return done.returncode, done.stdout


def random_night(rng: random.Random) -> str:
    statuses = ["SOLD", "sold ", " Sold", "VACANT", "OOO", " ooo", "COMP", "comp"]
    lines = ["room,status,rate"]
    for room in range(rng.randint(0, 25)):
        status = rng.choice(statuses)
        if status.strip().upper() == "SOLD":
            rate = rng.choice(
                [str(rng.randint(100000, 3000000)), f"{rng.randint(1, 99999)}.{rng.randint(0, 999):03d}", ""]
            )
        else:
            rate = rng.choice(["", "0"])
        lines.append(f"{100 + room},{status},{rate}")
    return "\n".join(lines) + "\n"


@needs_h2
class ReferenceTests(unittest.TestCase):
    def report(self, night: str) -> list[str]:
        return hp.reference_report(hp.NIGHTS[night]).splitlines()

    def test_known_nights_match_hand_computed_values(self):
        self.assertEqual(
            self.report("night-1"),
            ["Rooms available: 9", "Rooms sold: 6", "Occupancy: 66.7%", "ADR: 1300000.00", "RevPAR: 866666.67"],
        )
        self.assertEqual(
            self.report("night-2"),
            ["Rooms available: 10", "Rooms sold: 6", "Occupancy: 60.0%", "ADR: 983333.33", "RevPAR: 590000.00"],
        )

    def test_nothing_available_gives_na_everywhere(self):
        self.assertEqual(
            self.report("night-3"),
            ["Rooms available: 0", "Rooms sold: 0", "Occupancy: n/a", "ADR: n/a", "RevPAR: n/a"],
        )

    def test_nothing_sold_gives_zero_occupancy_and_na_adr(self):
        self.assertEqual(
            self.report("night-4"),
            ["Rooms available: 3", "Rooms sold: 0", "Occupancy: 0.0%", "ADR: n/a", "RevPAR: 0.00"],
        )

    def test_rounds_half_up_not_half_even(self):
        out = hp.reference_report("room,status,rate\n1,SOLD,0.125\n").splitlines()
        self.assertEqual(out[3:], ["ADR: 0.13", "RevPAR: 0.13"])  # half-even would give 0.12

    def test_header_only_and_empty_file(self):
        for text in ("room,status,rate\n", ""):
            self.assertEqual(hp.reference_report(text).splitlines()[0], "Rooms available: 0")

    def test_blank_rate_on_a_sold_room_counts_as_zero(self):
        out = hp.reference_report("room,status,rate\n1,SOLD,\n2,SOLD,100\n").splitlines()
        self.assertEqual(out[1], "Rooms sold: 2")
        self.assertEqual(out[3], "ADR: 50.00")

    def test_garbage_rate_raises_instead_of_guessing(self):
        with self.assertRaises(ArithmeticError):
            hp.reference_report("room,status,rate\n1,SOLD,abc\n")


@needs_h2
class ScriptTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    def run_kpi(self, script: str, night: str) -> tuple[int, str]:
        return run_script(script, night, self.tmp)

    def matches(self, script: str, csv_text: str) -> bool:
        code, out = self.run_kpi(script, csv_text)
        return code == 0 and out == hp.reference_report(csv_text)

    def test_patches_are_idempotent_and_commute(self):
        both = hp.INVARIANT_PATCHES + hp.DOMAIN_PATCHES
        fixed = hp.fixed_script()
        self.assertEqual(hp.apply_patches(fixed, both), fixed)
        reverse = hp.apply_patches(hp.apply_patches(hp.BASE_SCRIPT, hp.DOMAIN_PATCHES), hp.INVARIANT_PATCHES)
        self.assertEqual(reverse, fixed)
        self.assertNotEqual(fixed, hp.BASE_SCRIPT)

    def test_base_script_is_wrong_on_every_night(self):
        for name, night in hp.NIGHTS.items():
            self.assertFalse(self.matches(hp.BASE_SCRIPT, night), f"base unexpectedly right on {name}")

    def test_fixed_script_matches_reference_on_every_night(self):
        for name, night in hp.NIGHTS.items():
            self.assertTrue(self.matches(hp.fixed_script(), night), name)

    def test_fixed_script_matches_reference_on_random_nights(self):
        rng = random.Random(20261216)
        for i in range(60):
            night = random_night(rng)
            self.assertTrue(self.matches(hp.fixed_script(), night), f"case {i}:\n{night}")

    def test_neither_edit_alone_survives_the_edge_nights(self):
        only_invariant = hp.apply_patches(hp.BASE_SCRIPT, hp.INVARIANT_PATCHES)
        only_domain = hp.apply_patches(hp.BASE_SCRIPT, hp.DOMAIN_PATCHES)
        for name in ("night-3", "night-4"):
            self.assertFalse(self.matches(only_invariant, hp.NIGHTS[name]), f"invariant alone, {name}")
            self.assertFalse(self.matches(only_domain, hp.NIGHTS[name]), f"domain alone, {name}")

    def test_garbage_rate_crashes_the_script_loudly(self):
        code, out = self.run_kpi(hp.fixed_script(), "room,status,rate\n1,SOLD,abc\n")
        self.assertNotEqual(code, 0)
        self.assertEqual(out, "")


@needs_h2
class AdapterTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        cls.root = Path(cls._tmp.name)
        cls.adapter = hp.HotelAdapter(cls.root)

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def test_base_crash_is_recorded_as_error_and_not_delivered(self):
        run = self.adapter.execute("night-3", None, "t/base-night-3")
        self.assertFalse(self.adapter.delivered(run))
        self.assertIn("[ERROR]", self.adapter.trajectory(run, obs_trunc=50_000))
        self.assertEqual(self.adapter.deliverable_text(run), "")

    def test_fixed_harness_is_delivered_and_scores_full(self):
        harness = self.root / "t-fixed"
        (harness / "scripts").mkdir(parents=True)
        (harness / hp.SCRIPT).write_text(hp.fixed_script(), encoding="utf-8")
        run = self.adapter.execute("night-1", harness, "t/fixed-night-1")
        self.assertTrue(self.adapter.delivered(run))
        self.assertIn("[OBSERVATION]", self.adapter.trajectory(run, obs_trunc=50_000))
        score = self.adapter.score(run, "night-1")
        self.assertEqual((score["n_passed"], score["n_criteria"], score["all_pass"]), (5, 5, True))

    def test_crashed_run_scores_zero_not_none(self):
        run = self.adapter.execute("night-1", None, "t/base-night-1")
        score = self.adapter.score(run, "night-1")
        self.assertEqual((score["n_passed"], score["n_criteria"]), (0, 5))

    def test_partial_answer_gets_partial_credit(self):
        run = self.root / "t-partial"
        run.mkdir()
        expected = hp.reference_report(hp.NIGHTS["night-1"]).splitlines()
        (run / "answer.txt").write_text("\n".join(expected[:2] + ["Occupancy: 1%", "ADR: 0", "RevPAR: 0"]))
        self.assertEqual(self.adapter.score(run, "night-1")["n_passed"], 2)

    def test_a_hanging_script_times_out_into_an_error(self):
        harness = self.root / "t-hang"
        (harness / "scripts").mkdir(parents=True)
        (harness / hp.SCRIPT).write_text("import time\ntime.sleep(30)\n", encoding="utf-8")
        run = self.adapter.execute("night-1", harness, "t/hang", timeout=1)
        self.assertFalse(self.adapter.delivered(run))
        self.assertIn("TimeoutExpired", self.adapter.trajectory(run, obs_trunc=50_000))

    def test_a_script_cannot_shadow_a_stdlib_module(self):
        harness = self.root / "t-shadow"
        (harness / "scripts").mkdir(parents=True)
        (harness / hp.SCRIPT).write_text(hp.fixed_script(), encoding="utf-8")
        (harness / "scripts" / "csv.py").write_text("raise SystemExit(9)\n", encoding="utf-8")
        run = self.adapter.execute("night-1", harness, "t/shadow")
        self.assertTrue(self.adapter.delivered(run))

    def test_validate_tree_requires_the_kpi_script(self):
        with self.assertRaises(ValueError):
            self.adapter.validate_tree({})
        self.adapter.validate_tree({hp.SCRIPT: "print(1)\n"})

    def test_task_prompt_states_the_rules_and_omits_measurement_words(self):
        prompt = self.adapter.task_prompt("night-1")
        for rule in ("OOO", "Round half up", "n/a"):
            self.assertIn(rule, prompt)
        self.assertEqual(sorted(p.name for p in self.adapter.task_files("night-1").iterdir()), ["night_audit.csv"])


@needs_h2
class PipelineTests(unittest.TestCase):
    """One real run of the whole method (k=1, both modes), shared by the tests below."""

    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        cls.out = Path(cls._tmp.name) / "pilot"
        cls.report = hp.run_pilot(cls.out, k=1)

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def test_all_tasks_completed(self):
        self.assertEqual((self.report["done"], self.report["failed"]), (4, 0))

    def test_every_night_goes_from_wrong_to_fully_right_in_both_modes(self):
        self.assertEqual(len(self.report["tasks"]), 4)
        for row in self.report["tasks"]:
            self.assertLess(row["base"]["n_passed"], row["base"]["n_criteria"], row["task"])
            for mode in ("agg", "seq"):
                cell = row[mode]
                self.assertEqual(cell["n_passed"], cell["n_criteria"], f"{row['task']} {mode}")
                self.assertFalse(cell["chosen_is_base"], f"{row['task']} {mode}")

    def test_library_keeps_one_complete_lesson_per_task_and_mode(self):
        self.assertEqual(self.report["library_lessons"], {"agg": 4, "seq": 4})
        files = list((self.out / "library").rglob("EXPERIENCE.md"))
        self.assertEqual(len(files), 8)
        for path in files:
            text = path.read_text(encoding="utf-8")
            for field in ("**cue**:", "**lesson**:", "**evidence**:", "**confidence**:"):
                self.assertIn(field, text, path)

    def test_the_answer_key_never_enters_any_context(self):
        stray = [p for p in self.out.rglob("expected_report.txt") if "answers" not in p.relative_to(self.out).parts]
        self.assertEqual(stray, [])
        patterns = hp.HotelAdapter(self.out).spec.leak_globs
        for folder in ("base", "library", "sources"):
            h2context.assert_no_leak_paths(self.out / folder, patterns)  # must not raise
        with tempfile.TemporaryDirectory() as planted:
            (Path(planted) / "sub").mkdir()
            (Path(planted) / "sub" / "expected_report.txt").write_text("x")
            with self.assertRaises(ValueError):
                h2context.assert_no_leak_paths(planted, patterns)

    def test_rerunning_into_the_same_folder_is_stable(self):
        again = hp.run_pilot(self.out, k=1)
        self.assertEqual(again["failed"], 0)
        self.assertEqual(again["tasks"], self.report["tasks"])
        self.assertEqual(again["library_lessons"], self.report["library_lessons"])

    def test_format_report_lists_every_night(self):
        text = hp.format_report(self.report)
        for night in hp.NIGHTS:
            self.assertIn(night, text)
        self.assertIn("5/5", text)


@needs_h2
class SelectionTests(unittest.TestCase):
    """At k=1 Harness² skips selection (one final), so the selector needs its own coverage."""

    def test_scripted_selector_picks_the_candidate_that_matches_the_source(self):
        night = hp.NIGHTS["night-1"]
        right = hp.reference_report(night)
        wrong = right.replace("Rooms sold: 6", "Rooms sold: 8")
        with tempfile.TemporaryDirectory() as tmp:
            context = Path(tmp)
            (context / "source").mkdir()
            (context / "candidates").mkdir()
            (context / "source" / "night_audit.csv").write_text(night)
            (context / "candidates" / "A.md").write_text(wrong)
            (context / "candidates" / "B.md").write_text(right)
            reply = hp.ScriptedProposer._select(context)
        self.assertIn("```choice\nB\n```", reply)

    def test_scripted_selector_fails_loudly_with_no_candidates(self):
        with tempfile.TemporaryDirectory() as tmp:
            context = Path(tmp)
            (context / "source").mkdir()
            (context / "candidates").mkdir()
            (context / "source" / "night_audit.csv").write_text(hp.NIGHTS["night-1"])
            with self.assertRaises(ValueError):
                hp.ScriptedProposer._select(context)

    def test_k2_runs_the_selection_step_end_to_end(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "k2"
            report = hp.run_pilot(out, k=2)
            whys = [
                sel["why"]
                for summary in out.glob("runs/*/*/summary.json")
                for sel in json.loads(summary.read_text(encoding="utf-8"))["selections"].values()
            ]
        self.assertEqual(report["failed"], 0)
        for row in report["tasks"]:
            for mode in ("agg", "seq"):
                self.assertEqual(row[mode]["n_passed"], row[mode]["n_criteria"], f"{row['task']} {mode}")
        self.assertEqual(len(whys), 8)  # 4 nights x 2 modes, each decided by the selector
        self.assertTrue(all("reproduces" in why for why in whys), whys)


@needs_h2
class CliTests(unittest.TestCase):
    def cli(self, *args: str, env: dict | None = None) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, str(HERE / "run_pilot.py"), *args],
            capture_output=True, text=True, timeout=120, env=env,
        )

    def test_smoke_parallel_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            done = self.cli("--output", str(Path(tmp) / "o"), "--mode", "parallel")
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertIn("night-4", done.stdout)
            self.assertTrue((Path(tmp) / "o" / "report.json").is_file())

    def test_model_proposer_without_a_model_exits_2_with_a_clear_message(self):
        env = {k: v for k, v in os.environ.items() if k != "HARNESS2_IMPROVER_MODEL"}
        with tempfile.TemporaryDirectory() as tmp:
            done = self.cli("--output", tmp, "--proposer", "model", env=env)
        self.assertEqual(done.returncode, 2)
        self.assertIn("HARNESS2_IMPROVER_MODEL", done.stderr)

    def test_k_must_be_positive(self):
        self.assertEqual(self.cli("--k", "0").returncode, 2)


if __name__ == "__main__":
    unittest.main()
