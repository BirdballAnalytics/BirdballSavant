"""
Fielder-level defense from TrackMan player positioning (where every fielder stood at each pitch).

OUTFIELD: Outs Above Average, built like MLB Statcast's OAA.
  Catch probability for every ball in the air comes from what the fielder had to do: how far he was from where
  the ball came down (from his starting spot at the pitch), how long it hung in the air, and whether he had to go
  back (toward the wall) or come in. MLB uses the same ingredients (distance, opportunity time, direction).
  The play belongs to the fielder closest to where it landed. OAA = catches - catch probability, added up.
  Runs prevented = OAA x the run value of a catch vs a hit on balls in the air (from this site's run values).
  Catch-probability "stars" follow MLB: 5 star 0-25%, 4 star 26-50%, 3 star 51-75%, 2 star 76-90%, 1 star 91-95%.

INFIELD: Defensive Runs Saved, built like Sports Info Solutions' Plus/Minus (the range part of DRS).
  Out probability for every ground ball comes from exit velocity, launch angle, how far the ball's path was from
  the infielder's starting spot (sideways), how deep he was along that path, and how far the throw to first is.
  The play belongs to the infielder whose starting spot was closest to the ball's path.
  Plus/Minus = outs made - out probability; Range runs saved = Plus/Minus x the run value of an out vs a hit
  on a ground ball. Positioning runs (a team / coaching number, as in DRS) = how many more outs the actual
  alignment was expected to make than a standard alignment on the same balls, x the same run value.
  Not included from full DRS: double plays, bunts, and good-play / misplay tags (TrackMan doesn't record them).
  Errors count as plays not made.

Models: gradient-boosted trees, monotone in the obvious directions (farther = harder), fitted "out of fold" by game
on every tracked ball in play (games without positioning files use each position's average spot by batter side),
then calibrated. Only games with positioning files are credited to individual fielders.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

POS = ["1B", "2B", "3B", "SS", "LF", "CF", "RF"]
IF, OF = POS[:4], POS[4:]
STARS = [(5, 0.0, 0.25), (4, 0.25, 0.50), (3, 0.50, 0.75), (2, 0.75, 0.90), (1, 0.90, 0.95)]


def _oof(X, y, groups, mono):
    from sklearn.ensemble import HistGradientBoostingClassifier
    from sklearn.isotonic import IsotonicRegression
    from sklearn.model_selection import GroupKFold
    p = np.full(len(y), y.mean())
    k = min(5, len(set(groups)))
    if k < 2:
        return p
    for tr, te in GroupKFold(k).split(X, y, groups):
        m = HistGradientBoostingClassifier(learning_rate=0.05, max_iter=250, max_leaf_nodes=15, min_samples_leaf=30,
                                           l2_regularization=1.0, monotonic_cst=mono, random_state=1)
        m.fit(X[tr], y[tr])
        p[te] = m.predict_proba(X[te])[:, 1]
    iso = IsotonicRegression(y_min=0.005, y_max=0.995, out_of_bounds="clip").fit(p, y)
    return iso.predict(p)


def _auc(y, p):
    try:
        from sklearn.metrics import roc_auc_score
        return round(float(roc_auc_score(y, p)), 3)
    except Exception:
        return None


def _moe(p):
    return round(float(1.96 * np.sqrt((p * (1 - p)).sum())), 1)


def fielding(df: pd.DataFrame, pos: pd.DataFrame, key_of, bc_codes, log=print) -> dict:
    """df: every pitch (build.py frame). pos: positioning rows (PitchUID + <POS>_PositionAtReleaseX/Z/_Name).
    Returns {season_id: {"of": [...], "inf": [...], "team": {...}, "stars": [...], "model": {...}}}."""
    if pos is None or not len(pos):
        return {}
    cols = ["PitchUID"] + [f"{p}_{c}" for p in POS for c in ("PositionAtReleaseX", "PositionAtReleaseZ", "Name")]
    pos = pos[[c for c in cols if c in pos.columns]]
    ip = df[df["PitchCall"].eq("InPlay") & df["PlayResult"].notna() & df["nt"].eq(0)
            & ~df["PlayResult"].isin(["StolenBase", "CaughtStealing", "HomeRun"]) & ~df["TaggedHitType"].eq("Bunt")].copy()
    ip = ip.merge(pos, on="PitchUID", how="left")
    ip["haspos"] = ip["SS_PositionAtReleaseX"].notna()
    if not ip["haspos"].any():
        return {}
    # standard spot of each position (median over every pitch with positioning), by batter side
    allp = df[["PitchUID", "BatterSide"]].merge(pos, on="PitchUID")
    std = {}
    for p in POS:
        for c in ("X", "Z"):
            col = f"{p}_PositionAtRelease{c}"
            med = allp.groupby("BatterSide")[col].median()
            std[col] = ip["BatterSide"].map(med).fillna(allp[col].median())
    for col, fill in std.items():
        ip[col + "_std"] = fill
        ip[col] = ip[col].fillna(fill)
    ip["out"] = ip["PlayResult"].isin(["Out", "FieldersChoice", "Sacrifice"]).astype(int)
    ip["groups"] = pd.factorize(ip["GameID"].astype(str))[0]

    # run value of a play made vs not made (hitter's point of view, this site's pitch run values)
    def rv_gap(mask, outs):
        g = df[df["PitchCall"].eq("InPlay") & mask & df["rv"].notna()]
        hit = g["PlayResult"].isin(["Single", "Double", "Triple", "Error"])
        made = g["PlayResult"].isin(outs)
        v = g.loc[hit, "rv"].mean() - g.loc[made, "rv"].mean()
        return float(v) if np.isfinite(v) else 0.8
    rv_air = rv_gap(df["TaggedHitType"].isin(["FlyBall", "LineDrive", "Popup"]) & df["PlayResult"].ne("HomeRun"), ["Out", "Sacrifice"])
    rv_gb = rv_gap(df["TaggedHitType"].eq("GroundBall"), ["Out", "FieldersChoice"])

    # ---------- balls in the air: catch probability ----------
    A = ip[ip["TaggedHitType"].isin(["FlyBall", "LineDrive", "Popup"]) & ip[["HangTime", "Distance", "Bearing"]].notna().all(axis=1)].copy()
    b = np.radians(A["Bearing"].to_numpy())
    lx, lz = A["Distance"].to_numpy() * np.cos(b), A["Distance"].to_numpy() * np.sin(b)
    FX = np.stack([A[f"{p}_PositionAtReleaseX"].to_numpy() for p in POS], 1)
    FZ = np.stack([A[f"{p}_PositionAtReleaseZ"].to_numpy() for p in POS], 1)
    d = np.hypot(lx[:, None] - FX, lz[:, None] - FZ)
    k = d.argmin(1)
    r = np.arange(len(A))
    A["rpos"] = [POS[i] for i in k]
    A["D"] = d[r, k]
    A["back"] = A["Distance"].to_numpy() - np.hypot(FX[r, k], FZ[r, k])
    X = np.column_stack([A["D"], A["HangTime"], A["back"], A["Distance"]]).astype(float)
    A["p"] = _oof(X, A["out"].to_numpy(), A["groups"].to_numpy(), [-1, 1, -1, 0])
    A["rname"] = [row.get(f"{p}_Name") for p, (_, row) in zip(A["rpos"], A.iterrows())]

    # ---------- ground balls: out probability from the infielder's spot ----------
    G = ip[ip["TaggedHitType"].eq("GroundBall") & ip[["ExitSpeed", "Direction"]].notna().all(axis=1)].copy()
    th = np.radians(G["Direction"].to_numpy())

    def geom(sfx):
        lat, dep = [], []
        for p in IF:
            fx, fz = G[f"{p}_PositionAtReleaseX{sfx}"].to_numpy(), G[f"{p}_PositionAtReleaseZ{sfx}"].to_numpy()
            rr, ang = np.hypot(fx, fz), np.arctan2(fz, fx)
            lat.append(rr * np.sin(ang - th))      # sideways distance from his spot to the ball's path
            dep.append(rr * np.cos(ang - th))      # how far out along the path he was
        lat, dep = np.stack(lat, 1), np.stack(dep, 1)
        kk = np.abs(lat).argmin(1)
        rr = np.arange(len(G))
        L, Dp = lat[rr, kk], dep[rr, kk]
        thr = np.hypot(Dp * np.cos(th) - 63.6, Dp * np.sin(th) - 63.6)   # throw from where he meets it to first base
        return kk, np.column_stack([G["ExitSpeed"], np.abs(L), L, Dp, thr, G["Angle"]]).astype(float), np.abs(L)

    kk, XG, alat = geom("")
    G["rpos"] = [IF[i] for i in kk]
    G["lat"] = alat
    from sklearn.ensemble import HistGradientBoostingClassifier
    from sklearn.isotonic import IsotonicRegression
    yG, gG, mono = G["out"].to_numpy(), G["groups"].to_numpy(), [0, -1, 0, 0, -1, 0]
    XG = np.nan_to_num(XG, nan=0.0)
    G["p"] = _oof(XG, yG, gG, mono)
    # same balls with a standard alignment (each position's average spot) -> positioning value
    _, XS, _ = geom("_std")
    XS = np.nan_to_num(XS, nan=0.0)
    full = HistGradientBoostingClassifier(learning_rate=0.05, max_iter=250, max_leaf_nodes=15, min_samples_leaf=30,
                                          l2_regularization=1.0, monotonic_cst=mono, random_state=1).fit(XG, yG)
    raw_act, raw_std = full.predict_proba(XG)[:, 1], full.predict_proba(XS)[:, 1]
    iso = IsotonicRegression(y_min=0.005, y_max=0.995, out_of_bounds="clip").fit(raw_act, yG)
    G["p_act"], G["p_std"] = iso.predict(raw_act), iso.predict(raw_std)
    G["rname"] = [row.get(f"{p}_Name") for p, (_, row) in zip(G["rpos"], G.iterrows())]

    model = {"air": {"n": int(len(A)), "auc": _auc(A["out"], A["p"]), "aucPos": _auc(A.loc[A["haspos"], "out"], A.loc[A["haspos"], "p"])},
             "gb": {"n": int(len(G)), "auc": _auc(G["out"], G["p"]), "aucPos": _auc(G.loc[G["haspos"], "out"], G.loc[G["haspos"], "p"])},
             "rvAir": round(rv_air, 3), "rvGb": round(rv_gb, 3)}

    def r1(v):
        return round(float(v), 1)

    out = {}
    bcA = A[A["haspos"] & A["PitcherTeam"].isin(bc_codes)]
    bcG = G[G["haspos"] & G["PitcherTeam"].isin(bc_codes)]
    for sid in sorted(set(bcA["season"]) | set(bcG["season"])):
        a = bcA[bcA["season"].eq(sid) & bcA["rpos"].isin(OF) & bcA["rname"].notna()]
        g = bcG[bcG["season"].eq(sid) & bcG["rname"].notna()]
        ofl, ifl = [], []
        for (name, p), x in a.groupby(["rname", "rpos"]):
            oaa = float((x["out"] - x["p"]).sum())
            back, inn = x[x["back"] > 10], x[x["back"] < -10]
            ofl.append({"k": key_of(name), "name": name, "pos": p, "n": int(len(x)), "catches": int(x["out"].sum()),
                        "xcatches": r1(x["p"].sum()), "oaa": r1(oaa), "moe": _moe(x["p"]), "runs": r1(oaa * rv_air),
                        "cp": round(float(x["p"].mean()), 3), "sr": round(float(x["out"].mean()), 3),
                        "back": r1((back["out"] - back["p"]).sum()), "in": r1((inn["out"] - inn["p"]).sum()),
                        "plays": [{"d": str(row["gdate"]), "res": row["PlayResult"], "p": round(float(row["p"]), 2), "ft": int(round(row["D"])),
                                   "t": round(float(row["HangTime"]), 1), "dir": "back" if row["back"] > 10 else "in" if row["back"] < -10 else "side"}
                                  for _, row in x.sort_values("p").iterrows()]})
        for (name, p), x in g.groupby(["rname", "rpos"]):
            pm = float((x["out"] - x["p"]).sum())
            ifl.append({"k": key_of(name), "name": name, "pos": p, "n": int(len(x)), "outs": int(x["out"].sum()),
                        "xouts": r1(x["p"].sum()), "pm": r1(pm), "moe": _moe(x["p"]), "drs": r1(pm * rv_gb),
                        "posRuns": r1((x["p_act"] - x["p_std"]).sum() * rv_gb),
                        "plays": [{"d": str(row["gdate"]), "res": row["PlayResult"], "p": round(float(row["p"]), 2), "ev": round(float(row["ExitSpeed"]), 1),
                                   "ft": int(round(row["lat"]))} for _, row in x.sort_values("p").iterrows()]})
        stars = []
        for s, lo, hi in STARS:
            x = a[(a["p"] >= lo) & (a["p"] < hi)]
            stars.append({"stars": s, "n": int(len(x)), "caught": int(x["out"].sum())})
        team = {"ofN": int(len(a)), "oaa": r1((a["out"] - a["p"]).sum()), "oaaMoe": _moe(a["p"]),
                "ifN": int(len(g)), "pm": r1((g["out"] - g["p"]).sum()), "pmMoe": _moe(g["p"]),
                "drs": r1((g["out"] - g["p"]).sum() * rv_gb), "posRuns": r1((g["p_act"] - g["p_std"]).sum() * rv_gb),
                "games": int(pd.concat([a["GameID"], g["GameID"]]).nunique())}
        out[sid] = {"of": sorted(ofl, key=lambda o: -o["oaa"]), "inf": sorted(ifl, key=lambda o: -o["drs"]),
                    "stars": stars, "team": team, "model": model}
    log(f"  fielding: catch probability on {len(A):,} balls in the air (AUC {model['air']['auc']}, positioning games {model['air']['aucPos']}); "
        f"ground-ball outs on {len(G):,} (AUC {model['gb']['auc']}, positioning games {model['gb']['aucPos']}); "
        f"run value per play: air {rv_air:.2f}, ground {rv_gb:.2f}")
    return out
