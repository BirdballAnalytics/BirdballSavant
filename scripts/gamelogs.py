"""
Outside game logs (TruMedia per-game player exports), e.g. a transfer's stats from his previous school.

Drop the CSVs TruMedia gives for one player ("Season Summary", "Swing Data", "Exit Data", "Bat Tracking": any
TruMedia report broken down by game) into data/. Files are recognized by their columns (playerFullName, gameId,
seasonYear, scatterName), merged game by game, matched to the BC player by name, and shown on his profile as a
separate section ("Spring 2026 · Georgetown"). They are NOT mixed into BC's leaderboards or team stats.

Season totals are rebuilt from the per-game lines: hits = AVG x AB and total bases = SLG x AB (exact), times on
base = OBP x PA (exact except sacrifice flies), wOBA weighted by PA, swing rates weighted by pitches, miss rate by
swings, bat speed by tracked swings. Max EV and barrels are exact.
"""
from __future__ import annotations

import re

import numpy as np
import pandas as pd

KEY_COLS = {"playerFullName", "gameId", "seasonYear", "scatterName"}


def looks_like_gamelog(df: pd.DataFrame) -> bool:
    return KEY_COLS.issubset(set(map(str, df.columns)))


def _num(v):
    """'.333' / '33.3%' / '94.5' / '-' -> float (percent -> fraction) or None"""
    if v is None or (isinstance(v, float) and np.isnan(v)):
        return None
    s = str(v).strip()
    if s in ("", "-", "nan", "None"):
        return None
    pct = s.endswith("%")
    try:
        x = float(s.rstrip("%"))
    except ValueError:
        return None
    return x / 100 if pct else x


# TruMedia column -> our field (first file that has a value wins)
FIELDS = {
    "PA": "PA", "AB": "AB", "AVG": "avg", "OBP": "obp", "SLG": "slg", "OPS": "ops", "wOBA": "woba", "BABIP": "babip",
    "P": "P", "Swing%": "swing", "FPSwing%": "fpSwing", "IZ Swing%": "izSwing", "Chase%": "chase", "Contact%": "contact",
    "IZ Contact%": "izContact", "Miss%": "miss", "InZoneWhiff%": "izWhiff",
    "ExitVel": "ev", "MxExitVel": "maxEV", "LaunchAng": "la", "Hit95+%": "hh", "HardHit%": "hh", "LA10-30%": "sweet",
    "Barrel": "barrels", "Barrel%": "barrelPct", "FBDst": "fbDist", "HardOut": "hardOut", "SoftHit": "softHit",
    "Ground%": "gb", "xAVG": "xavg", "xSLG": "xslg",
    "Swing#": "swings", "BatSpeed": "batSpeed", "BatAttackAngle": "attack", "BatImpactAngle": "impact",
}


def build(frames: list[pd.DataFrame], key_of, log=print) -> dict:
    """frames: TruMedia game-log tables. key_of('Last, First') -> BC player key or None.
    Returns {player_key: [{sid, label, team, games: [...], tot: {...}}]}"""
    games: dict[tuple, dict] = {}
    for df in frames:
        for _, r in df.iterrows():
            name = str(r.get("playerFullName") or "").strip()
            gid = str(r.get("gameId") or "").strip()
            if not name or not gid:
                continue
            g = games.setdefault((name, gid), {"name": name, "first": str(r.get("playerFirstName") or ""), "last": str(r.get("player") or "")})
            if "d" not in g:
                d = str(r.get("date") or "")
                m = re.match(r"(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2}))?", d)
                if not m:
                    continue
                g.update(d=f"{m.group(1)}-{m.group(2)}-{m.group(3)}", t=f"{m.group(4) or '00'}:{m.group(5) or '00'}",
                         dh=(re.search(r"\((\d)\)", d) or [None, None])[1],
                         year=int(m.group(1)), month=int(m.group(2)),
                         team=str(r.get("newestTeamName") or r.get("team") or ""), teamAbbr=str(r.get("team") or ""),
                         opp=str(r.get("opponent") or r.get("opponentToken") or ""), oppName=str(r.get("scatterName") or ""),
                         home=str(r.get("home")).lower() == "true", res=str(r.get("result") or "").strip())
            for col, f in FIELDS.items():
                if col in df.columns and g.get(f) is None:
                    v = _num(r.get(col))
                    if v is not None:
                        g[f] = v
    out: dict[str, list] = {}
    for (name, _), g in games.items():
        if "d" not in g:
            continue
        last = g["last"] or name.split(" ", 1)[-1]
        first = g["first"] or name.split(" ", 1)[0]
        k = key_of(f"{last}, {first}")
        if not k:
            continue
        sid = f"{g['year']}-{'spring' if g['month'] <= 7 else 'fall'}"
        out.setdefault(k, {}).setdefault((sid, g["team"]), []).append(g)
    res = {}
    for k, by in out.items():
        res[k] = []
        for (sid, team), gl in sorted(by.items()):
            gl.sort(key=lambda g: (g["d"], g.get("dh") or "", g["t"]))
            for g in gl:   # exact counting stats from the rate stats
                ab, pa = g.get("AB"), g.get("PA")
                g["H"] = int(round(g["avg"] * ab)) if g.get("avg") is not None and ab else (0 if ab == 0 else None)
                g["TB"] = int(round(g["slg"] * ab)) if g.get("slg") is not None and ab else (0 if ab == 0 else None)
                g["OB"] = int(round(g["obp"] * pa)) if g.get("obp") is not None and pa else None
            tot = _totals(gl)
            yr, half = sid.split("-")
            res[k].append({"sid": sid, "label": f"{half.title()} {yr}", "team": team, "abbr": gl[0].get("teamAbbr", ""),
                           "games": [{f: (round(g[f], 3) if isinstance(g[f], float) else g[f]) for f in ["d", "dh", "opp", "oppName", "home", "res", "PA", "AB", "H", "TB", "OB", *sorted(set(FIELDS.values()))]
                                      if g.get(f) is not None} for g in gl],
                           "tot": tot})
        log(f"  outside game logs: {k}: " + "; ".join(f"{s['label']} {s['team']} ({len(s['games'])} games, {s['tot']['PA']} PA)" for s in res[k]))
    return res


def _totals(gl: list[dict]) -> dict:
    def s(f):
        return sum(g.get(f) or 0 for g in gl)

    def wavg(f, w):
        num = sum((g.get(f) or 0) * (g.get(w) or 0) for g in gl if g.get(f) is not None and g.get(w))
        den = sum(g.get(w) or 0 for g in gl if g.get(f) is not None and g.get(w))
        return num / den if den else None
    PA, AB, H, TB, OB = s("PA"), s("AB"), s("H"), s("TB"), s("OB")
    swings = sum((g.get("swing") or 0) * (g.get("P") or 0) for g in gl)
    t = {"G": len(gl), "PA": int(PA), "AB": int(AB), "H": int(H), "TB": int(TB),
         "avg": H / AB if AB else None, "obp": OB / PA if PA else None, "slg": TB / AB if AB else None,
         "woba": wavg("woba", "PA"), "P": int(s("P")),
         "swing": swings / s("P") if s("P") else None,
         "miss": (sum((g.get("miss") or 0) * (g.get("swing") or 0) * (g.get("P") or 0) for g in gl) / swings) if swings else None,
         "maxEV": max((g["maxEV"] for g in gl if g.get("maxEV") is not None), default=None),
         "barrels": int(s("barrels")),
         "batSpeed": wavg("batSpeed", "swings"), "attack": wavg("attack", "swings"),
         "evGames": sum(1 for g in gl if g.get("ev") is not None)}
    if t["obp"] is not None and t["slg"] is not None:
        t["ops"] = t["obp"] + t["slg"]
    return {k: (round(v, 3) if isinstance(v, float) else v) for k, v in t.items() if v is not None}
