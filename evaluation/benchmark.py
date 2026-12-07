"""Reproducible evaluation of production rankings with separate relevance labels."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import random
import statistics
import subprocess


def metrics(ranking, labels, k):
    top = ranking[:k]
    relevant = {key for key, grade in labels.items() if grade > 0}
    gains = [labels[key] for key in top]
    dcg = sum((2 ** g - 1) / math.log2(i + 2) for i, g in enumerate(gains))
    ideal = sorted(labels.values(), reverse=True)[:k]
    idcg = sum((2 ** g - 1) / math.log2(i + 2) for i, g in enumerate(ideal))
    hits = sum(key in relevant for key in top)
    return dict(precision=hits / k, recall=hits / len(relevant) if relevant else 0,
                ndcg=dcg / idcg if idcg else 0,
                mrr=next((1 / (i + 1) for i, key in enumerate(top) if key in relevant), 0))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", type=Path, default=Path(__file__).with_name("synthetic.json"))
    parser.add_argument("--output", type=Path, default=Path(__file__).parent / "results/offline.json")
    parser.add_argument("--k", type=int, default=10)
    args = parser.parse_args()
    data = json.loads(args.dataset.read_text(encoding="utf8"))
    assert args.k > 0 and data["queries"], "Positive k and nonempty queries required"
    ids = {e["id"] for e in data["events"]}
    assert len(ids) == len(data["events"]), "Duplicate event IDs"
    assert len({q["id"] for q in data["queries"]}) == len(data["queries"]), "Duplicate queries"
    for query in data["queries"]:
        candidates = set(query["candidateIds"])
        assert candidates and candidates <= ids and len(candidates) == len(query["candidateIds"])
        assert set(query["judgments"]) == candidates, "Every candidate needs an explicit judgment"
        assert all(type(g) is int and 0 <= g <= 3 for g in query["judgments"].values())
    process = subprocess.run(["node", str(Path(__file__).with_name("rank.mjs")), str(args.dataset.resolve())],
                             capture_output=True, text=True, check=True,
                             env={**os.environ, "TZ": "UTC", "LOG_LEVEL": "silent"})
    rankings = json.loads(process.stdout)
    report = dict(kind=data["kind"], labelSource=data["labelSource"], k=args.k,
                  datasetSha256=hashlib.sha256(args.dataset.read_bytes()).hexdigest(),
                  queries=len(rankings), variants={}, perQuery=[])
    catalog = set()
    for row, query in zip(rankings, data["queries"], strict=True):
        eligible = set(row["variants"]["full"])
        catalog.update(eligible)
        labels = {key: value for key, value in query["judgments"].items() if key in eligible}
        report["perQuery"].append(dict(id=row["id"], metrics={
            name: metrics(ranking, labels, args.k) for name, ranking in row["variants"].items()
        }))
    for name in rankings[0]["variants"]:
        scores = [row["metrics"][name] for row in report["perQuery"]]
        result = {key: statistics.mean(score[key] for score in scores) for key in scores[0]}
        recommended = {key for row in rankings for key in row["variants"][name][:args.k]}
        result["coverage"] = len(recommended) / len(catalog) if catalog else 0
        deltas = [row["metrics"][name]["ndcg"] - row["metrics"]["baseline_static"]["ndcg"]
                  for row in report["perQuery"]]
        rng = random.Random(42)
        samples = sorted(statistics.mean(rng.choices(deltas, k=len(deltas))) for _ in range(2000))
        result["ndcgDelta"] = statistics.mean(deltas)
        result["ndcgDelta95BootstrapCI"] = [samples[49], samples[1949]]
        result["ndcgDeltaVsFull"] = statistics.mean(
            row["metrics"][name]["ndcg"] - row["metrics"]["full"]["ndcg"]
            for row in report["perQuery"]
        )
        report["variants"][name] = result
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2), encoding="utf8")
    print(json.dumps(report["variants"], indent=2))


if __name__ == "__main__":
    main()
