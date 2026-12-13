#!/usr/bin/env python3
"""
Импорт истории начислений из старого TCPM (analytics/<user>/*.json).

Считает дельту баланса между соседними событиями и агрегирует её по дням
в выбранном часовом поясе. Пишет channel-history.json для панели.

  python3 import-analytics.py \
    --analytics /root/Twitch-Channel-Points-Miner-v2/analytics/your_twitch_login \
    --account-id acc_12345678 \
    --out /root/twitch-miner/channel-history.json \
    --timezone Europe/Moscow
"""
import argparse
import glob
import json
import os
from datetime import datetime
from zoneinfo import ZoneInfo


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--analytics", required=True)
    parser.add_argument("--account-id", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--timezone", default="Europe/Moscow")
    args = parser.parse_args()

    tz = ZoneInfo(args.timezone)
    result: dict[str, dict[str, list[dict]]] = {args.account_id: {}}

    for path in sorted(glob.glob(os.path.join(args.analytics, "*.json"))):
        login = os.path.splitext(os.path.basename(path))[0].lower()
        try:
            payload = json.load(open(path, encoding="utf-8"))
        except Exception:
            continue

        series = payload.get("series")
        if not isinstance(series, list) or not series:
            continue

        points = [p for p in series if isinstance(p.get("x"), (int, float)) and isinstance(p.get("y"), (int, float))]
        points.sort(key=lambda p: p["x"])

        days: dict[str, dict] = {}
        previous = None
        for point in points:
            balance = float(point["y"])
            if previous is not None:
                delta = balance - previous
                if delta > 0:
                    date = datetime.fromtimestamp(point["x"] / 1000, tz).date().isoformat()
                    entry = days.setdefault(date, {"date": date, "earned": 0, "balance": 0})
                    entry["earned"] += int(round(delta))
                    entry["balance"] = int(round(balance))
            previous = balance

        if days:
            result[args.account_id][login] = sorted(days.values(), key=lambda d: d["date"])

    with open(args.out, "w", encoding="utf-8") as handle:
        json.dump(result, handle, ensure_ascii=False, separators=(",", ":"))
    print(f"written {args.out}: {sum(len(v) for v in result[args.account_id].values())} days, "
          f"{len(result[args.account_id])} channels")


if __name__ == "__main__":
    main()
