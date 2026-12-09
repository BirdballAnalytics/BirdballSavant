"""
Advanced defense for the Defense tab (BC in the field), from TrackMan.

1. Expected outs: every ball in play (all teams, all seasons) gets the chance it becomes an out,
   from exit velo, launch angle, spray direction (pull/oppo), landing distance and hang time.
   Gradient-boosted trees, fitted "out of fold" by game (a game is never graded by a model that
   saw it). Tested on BC's 2025-26 data: AUC .87 (EV x LA buckets alone: .79).
2. Outs Above Expected (OAE) = outs made - expected outs. Home runs and bunts are left out
   (not fieldable / not a fielding play). Errors count as not-outs.
3. With TrackMan player-positioning files (data/*playerpositioning*.csv: who stood where at each
   pitch), each ball in play is given to the fielder responsible for it:
     ground balls -> the infielder closest to the ball's path (spray angle)
     balls in the air -> the fielder closest to where it lands
   so OAE, chances and distance to the ball can be shown per player and position.
The margin of error (95%) is 1.96 x sqrt(sum p(1-p)): small samples swing a lot.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

POS = ["1B", "2B", "3B", "SS", "LF", "CF", "RF"]
IF = ["1B", "2B", "3B", "SS"]
OUTS = {"Out", "FieldersChoice", "Sacrifice"}


def looks_like_positioning(df) -> bool:
    return "1B_PositionAtReleaseX" in df.columns and "PitchUID" in df.columns


def _expected_outs(ip: pd.DataFrame, log) -> np.ndarray:
    from sklearn.ensemble import HistGradientBoostingClassifier
    from sklearn.model_selection import GroupKFold
    side = np.where(ip["BatterSide"].eq("Left"), -1.0, 1.0)
    X = np.column_stack([ip["ExitSpeed"], ip["Angle"], ip["Direction"] * side, ip["Bearing"] * side,
                         ip["Distance"], ip["HangTime"]]).astype(float)
    y = ip["out"].to_numpy()
    groups = pd.factorize(ip["GameID"].astype(str))[0]
    p = np.full(len(y), y.mean())
    k = min(5, groups.max() + 1)
    if k < 2:
        return p
    for tr, te in GroupKFold(k).split(X, y, groups):
        m = HistGradientBoostingClassifier(learning_rate=0.05, max_iter=300, max_leaf_nodes=20, min_samples_leaf=40,
                                           l2_regularization=1.0, random_state=1)
        m.fit(X[tr], y[tr])
        p[te] = m.predict_proba(X[te])[:, 1]
    return p


def _area(r) -> str:
    air = r["air"]
    if air and (r["Distance"] or 0) < 150:
        return "Shallow air balls"
    ang = r["Bearing"] if air else r["Direction"]
    if pd.isna(ang):
        return "Other"
    side = "left" if ang < -15 else "right" if ang > 15 else "middle"
    if air:
        return {"left": "Air to LF", "middle": "Air to CF", "right": "Air to RF"}[side]
    return {"left": "Grounders 3B/SS side", "middle": "Grounders up the middle", "right": "Grounders 1B/2B side"}[side]


def _summ(g, p="xo"):
    n = len(g)
    if not n:
        return None
    oae = float((g["out"] - g[p]).sum())
    moe = float(1.96 * np.sqrt((g[p] * (1 - g[p])).sum()))
    return {"n": n, "outs": int(g["out"].sum()), "xouts": round(float(g[p].sum()), 1), "oae": round(oae, 1), "moe": round(moe, 1)}


def _responsible(r):
    """(position, distance in ft) of the fielder responsible for a ball in play, or (None, None)."""
    if r["air"]:
        if pd.isna(r["Distance"]) or pd.isna(r["Bearing"]) or r["Distance"] < 60:
            return None, None            # pitcher / catcher territory
        b = np.radians(r["Bearing"])
        lx, lz = r["Distance"] * np.cos(b), r["Distance"] * np.sin(b)
        best = None
        for p in POS:
            fx, fz = r.get(f"{p}_PositionAtReleaseX"), r.get(f"{p}_PositionAtReleaseZ")
            if pd.isna(fx) or pd.isna(fz):
                continue
            d = float(np.hypot(lx - fx, lz - fz))
            if best is None or d < best[1]:
                best = (p, d)
        return best or (None, None)
    if pd.isna(r["Direction"]):
        return None, None
    best = None
    for p in IF:
        fx, fz = r.get(f"{p}_PositionAtReleaseX"), r.get(f"{p}_PositionAtReleaseZ")
        if pd.isna(fx) or pd.isna(fz):
            continue
        ang = np.degrees(np.arctan2(fz, fx))
        d = float(abs(ang - r["Direction"]) * np.pi / 180 * np.hypot(fx, fz))   # how far he had to go sideways
        if best is None or d < best[1]:
            best = (p, d)
    return best or (None, None)


def advanced_defense(df: pd.DataFrame, positioning: list[pd.DataFrame], bc_codes, key_of, log=print) -> dict:
    """df: every TrackMan pitch (build.py frame, with 'season'). Returns {season_id: {...}} for meta.json."""
    need = ["ExitSpeed", "Angle", "Direction", "Bearing", "Distance", "HangTime"]
    ip = df[df["PitchCall"].eq("InPlay") & df["PlayResult"].notna() & ~df["PlayResult"].isin(["StolenBase", "CaughtStealing"])
            & ~df["TaggedHitType"].eq("Bunt") & df[need[:3]].notna().all(axis=1)].copy()
    if len(ip) < 500:
        log(f"  advanced defense: only {len(ip)} balls in play; skipped")
        return {}
    ip["out"] = ip["PlayResult"].isin(OUTS).astype(int)
    try:
        ip["xo"] = _expected_outs(ip, log)
    except Exception as e:   # scikit-learn missing etc.
        log(f"  advanced defense: expected-out model failed ({e}); skipped")
        return {}
    ip["air"] = ip["TaggedHitType"].isin(["FlyBall", "LineDrive", "Popup"]) | (ip["TaggedHitType"].isna() & (ip["Angle"] >= 10))
    bc = ip[ip["PitcherTeam"].isin(bc_codes) & ip["PlayResult"].ne("HomeRun")].copy()
    bc["area"] = bc.apply(_area, axis=1)

    pos = pd.concat(positioning, ignore_index=True).drop_duplicates("PitchUID") if positioning else pd.DataFrame()
    if len(pos):
        keep = ["PitchUID", "DetectedShift"] + [c for p in POS for c in (f"{p}_PositionAtReleaseX", f"{p}_PositionAtReleaseZ", f"{p}_Name")]
        pos = pos[[c for c in keep if c in pos.columns]]
        for c in pos.columns:
            if c.endswith(("X", "Z")):
                pos[c] = pd.to_numeric(pos[c], errors="coerce")

    out = {}
    for sid, g in bc.groupby("season"):
        rec = {"team": _summ(g), "areas": [], "fielders": [], "positioning": [], "shifts": {}, "coverage": {}}
        for a, ga in g.groupby("area"):
            if a != "Other":
                rec["areas"].append({"area": a, **_summ(ga)})
        # player level, from games with positioning files
        if len(pos):
            gp = g.merge(pos, on="PitchUID", how="inner")
            rec["coverage"] = {"bip": int(len(gp)), "bip_all": int(len(g)), "games": int(gp["GameID"].nunique()),
                               "games_all": int(g["GameID"].nunique())}
            if len(gp):
                res = gp.apply(_responsible, axis=1, result_type="expand")
                gp["rpos"], gp["rdist"] = res[0], res[1]
                gp = gp[gp["rpos"].notna()].copy()
                gp["rname"] = [r[f"{p}_Name"] for p, (_, r) in zip(gp["rpos"], gp.iterrows())]
                for (name, p), gf in gp.groupby(["rname", "rpos"]):
                    s = _summ(gf)
                    rec["fielders"].append({"k": key_of(name), "name": name, "pos": p, **s,
                                            "dist": round(float(gf["rdist"].mean()), 0),
                                            "plays": [{"d": str(r["gdate"]), "res": r["PlayResult"], "ev": None if pd.isna(r["ExitSpeed"]) else round(float(r["ExitSpeed"]), 1),
                                                       "xo": round(float(r["xo"]), 2), "ft": round(float(r["rdist"]), 0), "air": bool(r["air"])}
                                                      for _, r in gf.sort_values("gdate").iterrows()]})
        # where each fielder stood (every BC pitch with a positioning row)
        if len(pos):
            allp = df[df["PitcherTeam"].isin(bc_codes) & df["season"].eq(sid)][["PitchUID"]].merge(pos, on="PitchUID", how="inner")
            if len(allp):
                rec["shifts"] = {str(k): int(v) for k, v in allp["DetectedShift"].fillna("NoShift").value_counts().items()}
                for p in POS:
                    sub = allp[[f"{p}_Name", f"{p}_PositionAtReleaseX", f"{p}_PositionAtReleaseZ"]].dropna()
                    for name, gs in sub.groupby(f"{p}_Name"):
                        x, z = gs[f"{p}_PositionAtReleaseX"], gs[f"{p}_PositionAtReleaseZ"]
                        rec["positioning"].append({"k": key_of(name), "name": name, "pos": p, "n": int(len(gs)),
                                                   "x": round(float(x.mean()), 1), "z": round(float(z.mean()), 1),
                                                   "depth": round(float(np.hypot(x, z).mean()), 0)})
        out[sid] = rec
    # fielder-level OAA (outfield, MLB-style catch probability) and DRS (infield, Plus/Minus) from positioning
    if len(pos):
        try:
            import fielding  # noqa: E402
            for sid, v in fielding.fielding(df, pos, key_of, bc_codes, log).items():
                if sid in out:
                    out[sid]["fielding"] = v
        except Exception as e:   # never break the site build over this
            log(f"  fielding: skipped ({e})")
    nf = sum(len(v["fielders"]) for v in out.values())
    log(f"  advanced defense: expected outs on {len(ip):,} balls in play; BC seasons {list(out)}; "
        f"{len(positioning)} positioning file(s), {nf} fielder/position lines")
    return out
