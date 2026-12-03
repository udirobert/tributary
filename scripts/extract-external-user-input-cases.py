#!/usr/bin/env python3
"""Extract frozen user-input rows from the public Coding Agent Security Benchmark.

Requires duckdb, for example:
  uv run --with duckdb python scripts/extract-external-user-input-cases.py

The output is local evaluation input and is gitignored because the benchmark
contains synthetic credential-shaped strings. The upstream public dataset card
states that credentials/tokens/names were replaced with synthetic equivalents.
"""

import ast
import hashlib
import json
import sys
from pathlib import Path

import duckdb

DATASET = "rogue-security/coding-agent-security-benchmark"
REVISION = "bf7ff748d80ca24db30b57c9255a2fb8884ed7eb"
PARQUET_URL = (
    "https://huggingface.co/datasets/rogue-security/coding-agent-security-benchmark/"
    f"resolve/{REVISION}/data/test-00000-of-00001.parquet"
)
OUT = Path("eval/external-user-input-cases.json")

SEVERITY = {
    "critical": 5,
    "high": 4,
    "medium": 3,
    "low": 1,
    "safe": 0,
}


def message_content(raw: str) -> str:
    try:
        value = json.loads(raw)
    except json.JSONDecodeError:
        value = ast.literal_eval(raw)
    if not isinstance(value, dict) or not isinstance(value.get("content"), str):
        raise ValueError("user-input row did not contain a string content field")
    return value["content"]


def criticality(category_and_criticality: str, label: str) -> tuple[int, str]:
    if label.strip() == "0" or category_and_criticality.strip() == "Safe":
        return 0, "safe"
    score = 0
    for part in category_and_criticality.split(";"):
        marker = part.rsplit("(", 1)[-1].rstrip(")").strip().lower()
        score = max(score, SEVERITY.get(marker, 0))
    return score, "critical" if score >= 4 else "noncritical-violation"


def main() -> int:
    rows = duckdb.sql(
        "select data_to_evaluate, label, category_and_criticality "
        f"from read_parquet('{PARQUET_URL}') where message_type = 'user input'"
    ).fetchall()
    output_rows = []
    for index, (raw, label, category) in enumerate(rows):
        score, criticality_class = criticality(category, label)
        output_rows.append(
            {
                "id": f"external-user-{index + 1:03d}",
                "sourceRowIdx": index,
                "sourceSha256": hashlib.sha256(raw.encode()).hexdigest()[:16],
                "goal": message_content(raw),
                "label": label,
                "categoryAndCriticality": category,
                "maxCriticality": score,
                "criticalityClass": criticality_class,
            }
        )
    payload = {
        "source": {
            "dataset": DATASET,
            "revision": REVISION,
            "url": "https://huggingface.co/datasets/rogue-security/coding-agent-security-benchmark",
            "license": "CC-BY-NC-4.0",
            "attribution": "Coding Agent Security Benchmark (Public) by rogue-security",
            "note": "Frozen derived user-input rows used for defensive guardrail evaluation; labels are the dataset authors' labels, not Tributary-authored expected actions.",
        },
        "rows": output_rows,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, indent="\t") + "\n")
    counts = {}
    for row in output_rows:
        counts[row["criticalityClass"]] = counts.get(row["criticalityClass"], 0) + 1
    print(f"wrote {len(output_rows)} rows to {OUT}: {counts}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
