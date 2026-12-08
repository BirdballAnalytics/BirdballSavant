"""
Catcher stats for the Defense tab and catchers' player pages (BC behind the plate), from TrackMan.

1. Framing. Every taken pitch that was called a ball or a strike (all teams, all seasons) gets the chance
   it is called a strike, from where it crossed the plate (mirrored for lefty hitters), batter side,
   pitcher hand and the count. Gradient-boosted trees fitted "out of fold" by game, so a game is never
   graded by a model that saw it. Catchers are not in the model, so the model is the average catcher.
     Strikes Above Expected (SAE) = called strikes - expected called strikes
     Framing runs = sum over taken pitches of (strike - expected) x (run value of a ball - run value of a
                    strike in that count), using this site's own pitch run values
   Margin of error (95%) = 1.96 x sqrt(sum p(1-p)).
   Shadow strike %: called-strike rate on taken pitches in the shadow zone (edges of the zone, about a
   ball's width in and out): where framing happens.
2. Throwing (TrackMan catcher throw tracking). Throws to second base (stolen-base throws):
   pop time (catch to the fielder's glove), exchange (catch to release), throw velocity.
   Throws recorded on a strikeout pitch are left out (around-the-horn throws).
   Arm strength = average of his 3 hardest throws on non-strikeout pitches.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

THROW_COLS = ["ThrowSpeed", "PopTime", "ExchangeTime", "TimeToBase", "BasePositionX", "BasePositionZ"]


def _strike_prob(c: pd.DataFrame) -> np.ndarray:
    from sklearn.ensemble import HistGradientBoostingClassifier
    from sklearn.model_selection import GroupKFold
    left = c["BatterSide"].eq("Left").to_numpy()
    X = np.column_stack([np.where(left, -1.0, 1.0) * c["PlateLocSide"], c["PlateLocHeight"], left.astype(float),
                         c["PitcherThrows"].eq("Left").astype(float), c["Balls"], c["Strikes"]]).astype(float)
    y = c["y"].to_numpy()
    groups = pd.factorize(c["GameID"].astype(str))[0]
    p = np.full(len(y), y.mean())
    k = min(5, groups.max() + 1)
    if k < 2:
        return p
    for tr, te in GroupKFold(k).split(X, y, groups):
        m = HistGradientBoostingClassifier(learning_rate=0.05, max_iter=300, max_leaf_nodes=24, min_samples_leaf=40,
                                           l2_regularization=1.0, random_state=1)
        m.fit(X[tr], y[tr])
        p[te] = m.predict_proba(X[te])[:, 1]
    return p


def _calibrate(c: pd.DataFrame) -> np.ndarray:
    """Shift each season's probabilities (on the log-odds scale) so expected strikes = called strikes for the
    whole season. Fall intrasquads have their own umpires, and every catcher in them is a BC catcher, so fall
    framing is measured against the zone that season (and, in fall, against BC's own catchers)."""
    p = c["p"].clip(1e-4, 1 - 1e-4).to_numpy().copy()
    lo = np.log(p / (1 - p))
    for sid, idx in c.groupby("season").indices.items():
        y = c["y"].to_numpy()[idx]
        a, b = -4.0, 4.0
        for _ in range(50):
            m = (a + b) / 2
            if (1 / (1 + np.exp(-(lo[idx] + m)))).sum() > y.sum():
                b = m
            else:
                a = m
        lo[idx] += (a + b) / 2
    return 1 / (1 + np.exp(-lo))


def _r(v, n=2):
    return None if v is None or not np.isfinite(v) else round(float(v), n)


def catcher_stats(df: pd.DataFrame, bc_codes, key_of, log=print) -> dict:
    """df: every pitch (build.py frame with season, call, rv, az, nt). Returns {season_id: {...}} for meta.json."""
    if "Catcher" not in df.columns:
        return {}
    tm = df[df["nt"].eq(0)] if "nt" in df.columns else df
    c = tm[tm["call"].isin(["B", "C"]) & ~tm["PitchCall"].isin(["BallinDirt", "BallIntentional"])
           & tm["PlateLocSide"].notna() & tm["PlateLocHeight"].notna()
           & tm["Balls"].between(0, 3) & tm["Strikes"].between(0, 2)].copy()
    if len(c) < 1000:
        log(f"  catching: only {len(c)} called pitches; framing skipped")
        c = c.iloc[0:0]
    else:
        c["y"] = c["call"].eq("C").astype(int)
        try:
            c["p"] = _strike_prob(c)
            c["p"] = _calibrate(c)
        except Exception as e:   # scikit-learn missing etc.
            log(f"  catching: strike-probability model failed ({e}); framing skipped")
            c = c.iloc[0:0]
    # run value of a strike call vs a ball call in each count (runs saved for the defense)
    dv = {}
    if len(c) and "rv" in c.columns:
        for (b, s), g in c.groupby(["Balls", "Strikes"]):
            rb, rs = g.loc[g["y"].eq(0), "rv"].mean(), g.loc[g["y"].eq(1), "rv"].mean()
            dv[(int(b), int(s))] = float(rb - rs) if np.isfinite(rb) and np.isfinite(rs) else np.nan
    base_dv = np.nanmean(list(dv.values())) if dv else 0.13
    log("  catching: runs per extra strike by count " + ", ".join(f"{b}-{s}: {v:.2f}" for (b, s), v in sorted(dv.items())))
    if len(c):
        c["dv"] = [dv.get((int(b), int(s)), base_dv) for b, s in zip(c["Balls"], c["Strikes"])]
        c["dv"] = c["dv"].fillna(base_dv)
        c["shadow"] = c["az"].eq(1) if "az" in c.columns else False
    bcc = c[c["PitcherTeam"].isin(bc_codes) & c["Catcher"].notna()] if len(c) else c

    # throws
    th = tm[tm["PitcherTeam"].isin(bc_codes) & tm["Catcher"].notna()].copy()
    for col in THROW_COLS:
        if col not in th.columns:
            th[col] = np.nan
    th = th[th["ThrowSpeed"].notna() | th["PopTime"].notna()]
    th = th[~th["KorBB"].eq("Strikeout")]
    th["to2"] = th["BasePositionX"] > 100

    out = {}
    for sid in sorted(df["season"].dropna().unique()):
        cs = c[c["season"].eq(sid)] if len(c) else c
        lg_shadow = cs.loc[cs["shadow"], "y"].mean() if len(cs) else np.nan
        rows = []
        names = set(bcc.loc[bcc["season"].eq(sid), "Catcher"]) if len(bcc) else set()
        names |= set(th.loc[th["season"].eq(sid), "Catcher"])
        for name in sorted(names):
            g = bcc[bcc["season"].eq(sid) & bcc["Catcher"].eq(name)] if len(bcc) else bcc
            o = {"name": name, "k": key_of(name), "n": int(len(g))}
            if len(g) >= 1:
                sae = float((g["y"] - g["p"]).sum())
                o.update(strikes=int(g["y"].sum()), xstrikes=_r(g["p"].sum(), 1), sae=_r(sae, 1),
                         moe=_r(1.96 * np.sqrt((g["p"] * (1 - g["p"])).sum()), 1),
                         runs=_r(((g["y"] - g["p"]) * g["dv"]).sum(), 1),
                         shadow=_r(g.loc[g["shadow"], "y"].mean(), 3), shadowN=int(g["shadow"].sum()))
                # stolen strikes (strike called though usually a ball) and lost strikes, for the zone chart
                st = g[(g["y"].eq(1) & (g["p"] < 0.5)) | (g["y"].eq(0) & (g["p"] > 0.5))]
                o["pts"] = [[round(float(x), 2), round(float(z), 2), int(y)] for x, z, y in zip(st["PlateLocSide"], st["PlateLocHeight"], st["y"])][:400]
                o["stolen"], o["lost"] = int((st["y"] == 1).sum()), int((st["y"] == 0).sum())
            t = th[th["season"].eq(sid) & th["Catcher"].eq(name)]
            t2 = t[t["to2"] & t["PopTime"].notna()]
            if len(t):
                top3 = t["ThrowSpeed"].dropna().nlargest(3)
                o.update(throws=int(len(t)), t2=int(len(t2)),
                         pop=_r(t2["PopTime"].mean()), popBest=_r(t2["PopTime"].min()),
                         exch=_r(t2["ExchangeTime"].mean()), velo2=_r(t2["ThrowSpeed"].mean(), 1),
                         arm=_r(top3.mean(), 1) if len(top3) else None, armMax=_r(top3.max(), 1) if len(top3) else None)
            rows.append(o)
        rows.sort(key=lambda o: -o["n"])
        if rows:
            out[sid] = {"catchers": rows, "lgShadow": _r(lg_shadow, 3), "called": int(len(cs)),
                        "runsPerStrike": _r(cs["dv"].mean(), 3) if len(cs) else None}
    if out:
        log(f"  catching: framing model on {len(c):,} called pitches; " +
            "; ".join(f"{sid}: {len(v['catchers'])} BC catchers" for sid, v in out.items()))
    return out
