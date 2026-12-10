#!/usr/bin/env python3
"""
Swing movement tracker: AI skeleton tracking on AWRE "Open side" swing video.

For every BC swing (swing and miss, foul or ball in play) that has an Open side clip, this tracks the hitter's
body in every frame (Google MediaPipe Pose: 33 points - nose, ears, shoulders, elbows, wrists, hips, knees,
ankles, heels, toes) and measures:

  Head          how far the head moves toward the pitcher and up/down, stance -> foot down -> contact,
                and how much it moves during the swing itself (foot down -> contact)
  Belt buckle   the point between the hips: forward drift and drop, stance -> foot down -> contact
  Stride        front-foot stride length (inches and % of height), leg-lift height, stride time
  Hands         lead-hand load depth (how far back the hands go), hand path from foot down to contact,
                peak hand speed
  Barrel        the end of the barrel, found in every frame (see 2b): bat tilt at foot down, barrel path
                (foot down to contact), barrel-end speed around contact, swing time (barrel starts forward to
                contact). Also kept for checking: the barrel's direction and height vs the hands at contact.

Scale: pixels -> inches from the hitter's own body. Thigh + shin + torso length in the stance is about 78% of
standing height (anthropometric tables), and his height comes from the roster (scripts/roster.json).
Directions: + forward = toward the pitcher (found from the way his stride goes), + up = up.
Events: contact ~ the frame where the hands are moving fastest (they peak just before contact, so this is within a
frame or two); leg lift = when the front foot starts its stride; foot down = heel plant (front heel back down at its
stance height). AWRE clips are cut to the frames while he is still in the box (he runs out of the picture after).
The hitter is found first (YOLO person detection: tallest standing person; the catcher beside him shows which way
the pitcher is) and the skeleton and bat are tracked on an enlarged crop around him.

Input:  site/data/swing-candidates.json (written by build.py: swing pitches with an Open side clip)
Output: site/data/swing-track/<PitchUID>.json (one per swing; kept between runs by the workflow cache)
        site/data/swingtrack.json (per-player summaries the website reads)
        --qa DIR: also writes a marked-up still and video of each swing for checking

Run in GitHub Actions ("Track swing movement" workflow) on Python 3.11 with mediapipe 0.10.21 (its pose model
ships inside the package) and ultralytics (the bat model, yolo11s-seg.pt, downloads from GitHub on first use).
SWING_BARREL=0 turns barrel tracking off. Locally: python scripts/swing_track.py --video clip.mp4 --height 75 --qa out/
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
import tempfile
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "site" / "data"
CAND = DATA / "swing-candidates.json"
OUTD = DATA / "swing-track"
SUMMARY = DATA / "swingtrack.json"
VERSION = 2            # bump to re-measure every swing after a change to the math

# MediaPipe Pose landmark ids
NOSE, L_EAR, R_EAR = 0, 7, 8
L_SH, R_SH, L_EL, R_EL, L_WR, R_WR = 11, 12, 13, 14, 15, 16
L_HIP, R_HIP, L_KN, R_KN, L_AN, R_AN = 23, 24, 25, 26, 27, 28
L_HEEL, R_HEEL, L_TOE, R_TOE = 29, 30, 31, 32
STANCE_FRACTION = 0.779   # thigh + shin + torso (shoulder-hip) as a share of standing height
EDGES = [(L_SH, R_SH), (L_SH, L_EL), (L_EL, L_WR), (R_SH, R_EL), (R_EL, R_WR), (L_SH, L_HIP), (R_SH, R_HIP), (L_HIP, R_HIP),
         (L_HIP, L_KN), (L_KN, L_AN), (R_HIP, R_KN), (R_KN, R_AN), (L_AN, L_HEEL), (L_HEEL, L_TOE), (R_AN, R_HEEL), (R_HEEL, R_TOE)]


def log(*a):
    print(*a, flush=True)


# ---------------------------------------------------------------------------------------------------------------
# 1. Pose: video -> (frames, 33, 3) array of x, y (pixels) and visibility
# ---------------------------------------------------------------------------------------------------------------
def find_hitter(path: str) -> dict | None:
    """Find the hitter in the first second of the clip (the camera is set before the pitch, hitter in his stance).
    People are found with the YOLO model; the hitter is the tallest standing person. The catcher (crouched, beside
    him at the same depth) tells which way the pitcher is: the opposite side. Returns the area to crop around him:
    room for the stride and the bat toward the pitcher, less behind him."""
    import cv2
    cap = cv2.VideoCapture(path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 60.0
    W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    want = {int(fps * t) for t in (0.0, 0.25, 0.5, 0.75, 1.0)}
    hit, side, f = [], [], 0
    while f <= max(want):
        ok, img = cap.read()
        if not ok:
            break
        if f in want:
            res = _model().predict(img, classes=[0], conf=0.3, verbose=False)[0]
            bx = [b for b in res.boxes.xyxy.cpu().numpy() if (b[3] - b[1]) > 0.15 * H]
            st = [b for b in bx if (b[3] - b[1]) / max(1, b[2] - b[0]) > 1.25]
            if st:
                hb = max(st, key=lambda b: b[3] - b[1])
                hh, hc = hb[3] - hb[1], (hb[0] + hb[2]) / 2
                hit.append(hb)
                cat = [b for b in bx if b is not hb and abs(b[3] - hb[3]) < 0.4 * hh and (b[3] - b[1]) < 0.9 * hh
                       and abs((b[0] + b[2]) / 2 - hc) < 3 * hh]
                if cat:
                    c = min(cat, key=lambda b: abs((b[0] + b[2]) / 2 - hc))
                    side.append(1.0 if (c[0] + c[2]) / 2 > hc else -1.0)
        f += 1
    cap.release()
    if not hit:
        return None
    x0, y0, x1, y1 = np.median(np.array(hit), axis=0)
    h = y1 - y0
    s = -float(np.sign(np.sum(side))) if side and np.sum(side) != 0 else 0.0   # pitcher: away from the catcher
    fwd, back = (1.3 * h, 0.75 * h) if s else (1.1 * h, 1.1 * h)
    left, right = (back, fwd) if s > 0 else (fwd, back)
    r = [max(0, int(x0 - left)), max(0, int(y0 - 0.4 * h)), min(W, int(x1 + right)), min(H, int(y1 + 0.12 * h))]
    sc = float(np.clip(800 / max(1, r[3] - r[1]), 1.0, 3.0))                 # enlarge small hitters
    return {"box": [int(v) for v in (x0, y0, x1, y1)], "crop": r, "scale": round(sc, 3), "dir": s}


def _crop(cv2, img, roi):
    if not roi:
        return img
    x0, y0, x1, y1 = roi["crop"]
    sc = roi["scale"]
    c = img[y0:y1, x0:x1]
    return cv2.resize(c, None, fx=sc, fy=sc, interpolation=cv2.INTER_CUBIC) if sc != 1 else c


def track_pose(path: str, roi: dict | None = None):
    """skeleton in every frame, in full-frame pixels (found on the enlarged crop around the hitter)"""
    import cv2
    import mediapipe as mp
    cap = cv2.VideoCapture(path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 60.0
    w, h = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    ox, oy, cw, ch = (roi["crop"][0], roi["crop"][1], roi["crop"][2] - roi["crop"][0], roi["crop"][3] - roi["crop"][1]) if roi else (0, 0, w, h)
    pts, missing, seen, gone = [], 0, False, 0
    bh = (roi["box"][3] - roi["box"][1]) if roi else None    # his height in the picture (stance box)
    home = []
    with mp.solutions.pose.Pose(static_image_mode=False, model_complexity=1, smooth_landmarks=True,
                                min_detection_confidence=0.5, min_tracking_confidence=0.5) as pose:
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            res = pose.process(cv2.cvtColor(_crop(cv2, frame, roi), cv2.COLOR_BGR2RGB))
            if res.pose_landmarks:
                pts.append([[ox + lm.x * cw, oy + lm.y * ch, lm.visibility] for lm in res.pose_landmarks.landmark])
                missing, seen = 0, True
                hx = (pts[-1][L_HIP][0] + pts[-1][R_HIP][0]) / 2
                if len(home) < fps:                              # where his hips are in the first second
                    home.append(hx)
                elif bh and abs(hx - float(np.median(home))) > bh:
                    gone += 1
                    if gone > fps / 3:                           # a body-length from his spot: running to first
                        break
                else:
                    gone = 0
            else:
                pts.append([[np.nan, np.nan, 0.0]] * 33)
                missing += 1
                if seen and missing > fps * 0.5:               # he has run out of the picture: stop here
                    break
    cap.release()
    return np.array(pts, dtype=float), float(fps), (w, h)


def clean(P: np.ndarray, min_vis=0.35, win=5) -> np.ndarray:
    """drop low-visibility points, fill gaps by interpolation, light moving-average smoothing (win frames:
    5 at 60 fps, 3 at 30 fps - about 1/12 s either way)"""
    P = P.copy()
    n = len(P)
    for j in range(33):
        bad = ~(P[:, j, 2] >= min_vis) | np.isnan(P[:, j, 0])
        for c in (0, 1):
            y = P[:, j, c]
            y[bad] = np.nan
            ok = ~np.isnan(y)
            if ok.sum() >= 2:
                y[~ok] = np.interp(np.flatnonzero(~ok), np.flatnonzero(ok), y[ok])
            if n >= win and ok.sum() >= 2:
                k = np.ones(win) / win
                y[:] = np.convolve(np.pad(y, (win // 2, win // 2), mode="edge"), k, mode="valid")
            P[:, j, c] = y
    return P


# ---------------------------------------------------------------------------------------------------------------
# 2. Measurements from the skeleton
# ---------------------------------------------------------------------------------------------------------------
def mid(P, a, b):
    return (P[:, a, :2] + P[:, b, :2]) / 2


def _win(fps):
    return max(3, int(round(fps / 12)) | 1)


def swing_window(P: np.ndarray, fps: float) -> int:
    """AWRE clips run on after the swing (he runs to first and leaves the picture). Keep the frames from the start
    until his hips have left his spot in the box (more than ~25% of his height away, for 3 frames in a row: the
    follow-through alone moves them up to ~17%)."""
    hip = mid(P, L_HIP, R_HIP)
    okf = ~np.isnan(hip[:, 0]) & (np.minimum(P[:, L_HIP, 2], P[:, R_HIP, 2]) >= 0.5)
    first = np.flatnonzero(okf)
    if len(first) < 5:
        return len(P)
    early = first[first <= first[0] + int(fps)]
    ref = np.median(hip[early], axis=0)
    seg = lambda a, b: np.hypot(*(P[early, a, :2] - P[early, b, :2]).T)
    Hpx = float(np.median((seg(L_HIP, L_KN) + seg(L_KN, L_AN) + seg(R_HIP, R_KN) + seg(R_KN, R_AN)) / 2
                          + np.hypot(*(mid(P, L_SH, R_SH)[early] - hip[early]).T))) / STANCE_FRACTION
    away = ~okf | (np.hypot(*(hip - ref).T) > 0.25 * Hpx)
    for f in range(first[0], len(P) - 2):
        if away[f] and away[f + 1] and away[f + 2]:
            return f
    return len(P)


def measure(P: np.ndarray, fps: float, height_in: float | None, pdir: float = 0.0) -> dict:
    """pdir: +1 / -1 = the pitcher is to the right / left in the picture (from where the catcher is), 0 = unknown"""
    n_all = len(P)
    end = swing_window(P, fps)
    P = P[:end]
    n = len(P)
    if n < int(fps * 0.6):
        return {"ok": False, "why": "hitter left his spot too soon (or not found)", "end": end}
    vis = np.nanmean(P[:, [NOSE, L_HIP, R_HIP, L_AN, R_AN, L_WR, R_WR], 2])
    P = clean(P, win=_win(fps))
    if np.isnan(P[:, [L_AN, R_AN, L_HIP, R_HIP, NOSE], 0]).any():
        return {"ok": False, "why": "hitter not found in enough frames", "vis": round(float(vis), 2)}
    dt = 1.0 / fps

    # front foot = the one nearer the pitcher (if we know where he is), else the one that travels farther sideways
    if pdir:
        fa = L_AN if pdir * (np.median(P[:, L_AN, 0]) - np.median(P[:, R_AN, 0])) > 0 else R_AN
    else:
        rng = {a: np.ptp(P[:, a, 0]) for a in (L_AN, R_AN)}
        fa = max(rng, key=rng.get)
    left_front = fa == L_AN
    heel = L_HEEL if left_front else R_HEEL
    lead_wr = L_WR if left_front else R_WR
    # contact ~ peak speed of the hands (both wrists) - they are fastest just before contact
    hands = mid(P, L_WR, R_WR)
    hs_both = np.hypot(*np.gradient(hands, axis=0).T) / dt
    lo = int(0.3 * fps)
    if n - 2 <= lo:
        return {"ok": False, "why": "no swing found", "vis": round(float(vis), 2)}
    ct = lo + int(np.argmax(hs_both[lo:n - 1]))
    # stride: the last burst of front-foot movement before contact
    ax, ay = P[:, fa, 0], P[:, fa, 1]
    speed = np.hypot(np.gradient(ax), np.gradient(ay)) / dt
    pk = int(np.argmax(speed[: max(3, ct - 1)]))
    thr = max(0.15 * speed[pk], 0.5 * float(np.median(speed[:ct])) + 1e-6)
    # heel height: ground = where the front heel sits in the stance (0.4-1.0 s before the stride's fastest point)
    g0, g1 = max(0, pk - int(1.0 * fps)), max(1, pk - int(0.4 * fps))
    ground = float(np.median(P[g0:g1, heel, 1]))
    shin = float(np.median(np.hypot(*(P[g0:g1, L_KN, :2] - P[g0:g1, L_AN, :2]).T)))
    tol = 0.75 * shin / 17                                   # 3/4 inch (the shin is ~17 in)
    up_ = lambda f: P[f, heel, 1] < ground - tol             # heel off the ground
    # leg lift: back from the fastest point while the foot is moving or the heel is up
    lift = pk
    while lift > 0 and (speed[lift] > thr or up_(lift)):
        lift -= 1
    # foot down = heel plant: first frame after the fastest point with the heel back down (2 frames in a row).
    # Toe-tap and slide-step hitters touch the toe down well before the heel.
    fd = pk
    while fd < ct and speed[fd] > thr:
        fd += 1
    hp = [f for f in range(pk, ct + 1) if not up_(f) and (f + 1 > ct or not up_(f + 1))]
    if hp:
        fd = hp[0]
    if pdir:
        s = pdir
    elif abs(ax[fd] - ax[lift]) > 2:
        s = 1.0 if ax[fd] - ax[lift] >= 0 else -1.0
    else:                                                    # hands go toward the pitcher in the swing
        s = 1.0 if hands[ct, 0] - hands[max(0, ct - int(0.15 * fps)), 0] >= 0 else -1.0
    hx, hy = P[:, lead_wr, 0], P[:, lead_wr, 1]
    hs = np.hypot(np.gradient(hx), np.gradient(hy)) / dt
    st = max(0, lift - int(0.05 * fps))                    # stance: just before the leg lift

    # scale from the stance: thigh + shin (both legs averaged) + torso
    seg = lambda a, b, f: float(np.hypot(*(P[f, a, :2] - P[f, b, :2])))
    frames = range(max(0, st - int(0.15 * fps)), st + 1)
    body_px = np.median([(seg(L_HIP, L_KN, f) + seg(R_HIP, R_KN, f) + seg(L_KN, L_AN, f) + seg(R_KN, R_AN, f)) / 2
                         + float(np.hypot(*(mid(P, L_SH, R_SH)[f] - mid(P, L_HIP, R_HIP)[f]))) for f in frames])
    H = float(height_in or 72.0)
    ppi = body_px / STANCE_FRACTION / H                      # pixels per inch
    if not (0.5 < ppi < 40):
        return {"ok": False, "why": f"scale looks wrong ({ppi:.2f} px/in)", "vis": round(float(vis), 2)}

    def fwd(xy, a, b):                                        # forward (toward pitcher) inches from frame a to b
        return round(float(s * (xy[b, 0] - xy[a, 0]) / ppi), 1)

    def up(xy, a, b):
        return round(float(-(xy[b, 1] - xy[a, 1]) / ppi), 1)

    def dist(xy, a, b):
        return round(float(np.hypot(*(xy[b] - xy[a])) / ppi), 1)

    def path(xy, a, b):
        return round(float(np.sum(np.hypot(*np.diff(xy[a:b + 1], axis=0).T)) / ppi), 1)

    head = (P[:, NOSE, :2] + mid(P, L_EAR, R_EAR)) / 2
    hip = mid(P, L_HIP, R_HIP)
    hand = P[:, lead_wr, :2]
    foot = P[:, fa, :2]
    load_back = float(np.max(-s * (hand[st:fd + 1, 0] - hand[st, 0]))) / ppi if fd > st else 0.0
    m = {
        "ok": True, "dir": s, "fps": round(fps, 1), "vis": round(float(vis), 2), "ppi": round(ppi, 2), "front": "L" if left_front else "R",
        "frames": {"stance": st, "lift": lift, "footDown": fd, "contact": ct, "n": n, "end": end, "all": n_all},
        # head
        "headFwdStride": fwd(head, st, fd), "headFwdContact": fwd(head, st, ct), "headUpContact": up(head, st, ct),
        "headSwing": dist(head, fd, ct), "headPath": path(head, st, ct),
        # belt buckle
        "hipFwdStride": fwd(hip, st, fd), "hipFwdContact": fwd(hip, st, ct), "hipUpContact": up(hip, st, ct),
        "hipSwing": dist(hip, fd, ct),
        # stride
        "stride": fwd(foot, st, fd), "stridePct": round(100 * float(s * (foot[fd, 0] - foot[st, 0]) / ppi) / H, 1),
        "legLift": round(max(0.0, float(np.max(-(P[lift:fd + 1, heel, 1] - P[st, heel, 1]))) / ppi), 1) if fd > lift else 0.0,
        "strideMs": int(round((fd - lift) * dt * 1000)), "footDownToContactMs": int(round((ct - fd) * dt * 1000)),
        # hands
        "handLoad": round(load_back, 1), "handPath": path(hand, fd, ct),
        "handSpeedMph": round(float(np.max(hs[fd:ct + 1])) / ppi / 17.6, 1),
    }
    # paths for drawing on the site: inches from the stance spot, forward = +x, up = +y, every 2nd frame
    a, b = max(0, st - 4), min(n - 1, ct + int(0.1 * fps))
    def pts(xy):
        return [[round(float(s * (xy[f, 0] - xy[st, 0]) / ppi), 1), round(float(-(xy[f, 1] - xy[st, 1]) / ppi), 1)] for f in range(a, b + 1, 2)]
    m["paths"] = {"head": pts(head), "hip": pts(hip), "hand": pts(hand), "foot": pts(foot), "start": a, "step": 2}
    # sanity flags
    warn = []
    if vis < 0.6:
        warn.append("low tracking confidence")
    if not (-2 <= m["stride"] <= 60):
        warn.append("stride outside 0-60 in")
    if not (60 <= m["strideMs"] <= 1500):
        warn.append("stride time unusual")
    if not (0 <= m["footDownToContactMs"] <= 500):
        warn.append("foot down to contact unusual")
    m["warn"] = warn
    return m


# ---------------------------------------------------------------------------------------------------------------
# 2b. Barrel: find the bat in every frame of the swing and follow the end of the barrel
# ---------------------------------------------------------------------------------------------------------------
# The bat: a YOLO11 segmentation model (Ultralytics, trained on COCO, which has "person" and "baseball bat"
# classes) outlines the bat in each frame, on the enlarged crop around the hitter. The knob end sits in the hands
# (between the wrists, from the skeleton), so the barrel end is the point of the bat outline farthest from the
# hands. When the bat is a blur near contact and the model misses it, the blur streak itself is used (see
# _streak). Short gaps (up to 0.1 s) are filled by turning the bat smoothly between the frames on either side.
BAT_MODEL = os.environ.get("SWING_BAT_MODEL", "yolo11s-seg.pt")
_yolo = None


def _model():
    global _yolo
    if _yolo is None:
        from ultralytics import YOLO
        _yolo = YOLO(BAT_MODEL)
    return _yolo


def track_bat(path: str, P: np.ndarray, m: dict, roi: dict | None = None) -> tuple[np.ndarray, list]:
    """barrel-end (x, y) pixels per frame (nan = not found) and how each was found: 'd' detected, 'm' blur streak"""
    import cv2
    n, fr, ppi = len(P), m["frames"], m["ppi"]
    st, fd, ct = fr["stance"], fr["footDown"], fr["contact"]
    knob = mid(P, L_WR, R_WR)
    hipm = mid(P, L_HIP, R_HIP)
    a, b = max(0, st - 3), min(n - 1, ct + 6)
    s0, s1 = max(a, fd - 3), min(b, ct + 4)                    # frames where the bat may be a blur
    tips, src, gray, body = np.full((n, 2), np.nan), [""] * n, {}, {}
    cap = cv2.VideoCapture(path)
    model = _model()
    for f in range(0, min(n, b + 3)):
        ok, img = cap.read()
        if not ok:
            break
        if f < s0 - 2:
            if f < a:
                continue
        gray[f] = cv2.GaussianBlur(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (3, 3), 0)
        if not (a <= f <= b):
            continue
        K = knob[f]
        res = model.predict(_crop(cv2, img, roi), classes=[0, 34], conf=0.08, imgsz=960, verbose=False)[0]
        cls = res.boxes.cls.cpu().numpy().astype(int)
        confs = res.boxes.conf.cpu().numpy()
        polys = list(res.masks.xy) if res.masks is not None else [np.array([[x1, y1], [x2, y1], [x2, y2], [x1, y2]]) for x1, y1, x2, y2 in res.boxes.xyxy.cpu().numpy()]
        if roi:                                                # back to full-frame pixels
            polys = [np.asarray(q, dtype=float) / roi["scale"] + np.array(roi["crop"][:2]) for q in polys]
        if s0 <= f <= s1:                                      # the hitter's outline: the person containing his hips
            mk = np.zeros(gray[f].shape, np.uint8)
            for q, c in zip(polys, cls):
                if c == 0 and len(q) >= 3 and cv2.pointPolygonTest(q.astype(np.float32), tuple(map(float, hipm[f])), True) > -3 * ppi:
                    cv2.fillPoly(mk, [q.astype(np.int32)], 255)
            body[f] = cv2.dilate(mk, np.ones((max(3, int(1.5 * ppi)),) * 2, np.uint8))
        best, bscore = None, -1e9
        near_max = 16 if s0 <= f <= s1 else 12                 # the hand points drift a little in the fastest frames
        for poly, c, conf in zip(polys, cls, confs):
            if c != 34 or len(poly) < 3:
                continue
            d = np.hypot(*(poly - K).T)
            near, far = d.min() / ppi, d.max() / ppi
            if near > near_max or not (12 <= far <= 44):     # must start at his hands and be bat-length
                continue
            score = conf - near / 24
            if score > bscore:
                best, bscore = poly[int(np.argmax(d))], score
        if best is not None:
            tips[f], src[f] = best, "d"
    cap.release()
    # bat length (hands to barrel end, pixels) from the slow part of the swing, where the bat is sharp
    slow = [float(np.hypot(*(tips[f] - knob[f]))) for f in range(a, fd + 1) if src[f] == "d"]
    Lb = float(np.percentile(slow, 75)) if len(slow) >= 3 else 30 * ppi
    for f in range(s0, s1 + 1):
        if not src[f] and f - 2 in gray and f + 2 in gray:
            tip = _streak(cv2, gray, f, body.get(f), knob[f], ppi, Lb)
            if tip is not None:
                tips[f], src[f] = tip, "m"
    return _fill(tips, knob, a, b, gap=max(2, int(round(0.1 * m["fps"])))), src


def _streak(cv2, gray, f, body, K, ppi, Lb):
    """The bat as a blur: what is in frame f but not 2 frames before or after (so only what moved through right
    then), minus the hitter's own outline, is mostly the bat - a long, straight streak lined up with his hands.
    Find straight streaks (Hough transform) and keep the longest, brightest one that points back at the hands;
    its far end is the barrel end."""
    diff = cv2.min(cv2.absdiff(gray[f], gray[f - 2]), cv2.absdiff(gray[f], gray[f + 2]))
    if body is not None:
        diff[body > 0] = 0
    ring = np.zeros_like(diff)
    cv2.circle(ring, tuple(map(int, K)), int(1.3 * Lb), 255, -1)
    diff[ring == 0] = 0
    _, bw = cv2.threshold(diff, 12, 255, cv2.THRESH_BINARY)
    segs = cv2.HoughLinesP(bw, 1, np.pi / 180, threshold=12, minLineLength=max(8, int(0.25 * Lb)), maxLineGap=max(3, int(0.08 * Lb)))
    if segs is None:
        return None
    best, bscore = None, -1.0
    for x1, y1, x2, y2 in segs[:, 0]:
        p1, p2 = np.array([x1, y1], float), np.array([x2, y2], float)
        L = float(np.hypot(*(p2 - p1)))
        d1, d2 = np.hypot(*(p1 - K)), np.hypot(*(p2 - K))
        far = max(d1, d2)
        perp = abs((p2 - p1)[0] * (K - p1)[1] - (p2 - p1)[1] * (K - p1)[0]) / max(L, 1e-6)   # hands to the line
        if far > 1.3 * Lb or far < 0.4 * Lb or perp > 0.3 * Lb:
            continue
        ts = np.linspace(0, 1, 12)
        bright = float(np.mean([diff[int(y), int(x)] for x, y in (p1[None] + ts[:, None] * (p2 - p1)[None])]))
        score = L * bright
        if score > bscore:
            best, bscore = (p2 if d2 > d1 else p1), score
    return best


def _fill(tips, knob, a, b, gap=6):
    """fill short gaps by turning the bat (angle + length about the hands) smoothly between known frames"""
    v = tips - knob
    ang, rad = np.arctan2(v[:, 1], v[:, 0]), np.hypot(v[:, 0], v[:, 1])
    ok = np.flatnonzero(~np.isnan(ang))
    if len(ok) < 2:
        return tips
    ua = np.unwrap(ang[ok])
    out = tips.copy()
    for i, j, a0, a1 in zip(ok[:-1], ok[1:], ua[:-1], ua[1:]):
        if 1 < j - i <= gap + 1:
            for g in range(i + 1, j):
                t = (g - i) / (j - i)
                A, R = a0 + t * (a1 - a0), rad[i] + t * (rad[j] - rad[i])
                out[g] = knob[g] + R * np.array([math.cos(A), math.sin(A)])
    return out


def _smooth(tips, knob, a, b, order=2):
    """Savitzky-Golay (5 frames, quadratic) on the bat's angle and length about the hands: takes out
    frame-to-frame jitter without flattening the speed peak"""
    from scipy.signal import savgol_filter
    out = tips.copy()
    v = tips[a:b + 1] - knob[a:b + 1]
    ok = ~np.isnan(v[:, 0])
    idx = np.flatnonzero(ok)
    for run in np.split(idx, np.flatnonzero(np.diff(idx) > 1) + 1):
        if len(run) < 5:
            continue
        ang = savgol_filter(np.unwrap(np.arctan2(v[run, 1], v[run, 0])), 5, order)
        rad = savgol_filter(np.hypot(v[run, 0], v[run, 1]), 5, order)
        out[a + run] = knob[a + run] + np.stack([rad * np.cos(ang), rad * np.sin(ang)], 1)
    return out


def measure_barrel(P: np.ndarray, m: dict, tips: np.ndarray, src: list) -> dict:
    """barrel numbers; out["_tips"] = the smoothed barrel-end positions (for paths and the QA video)"""
    fr, ppi, s, fps = m["frames"], m["ppi"], m["dir"], m["fps"]
    st, fd, ct = fr["stance"], fr["footDown"], fr["contact"]
    knob = mid(P, L_WR, R_WR)
    win = range(fd, ct + 1)
    seen = sum(1 for f in win if src[f])
    out = {"barrelFound": round(100 * seen / max(1, len(win))), "barrelSrc": "".join(src[f] or "." for f in range(max(0, st - 3), min(len(P), ct + 7)))}
    need = [fd, ct - 1, ct, min(ct + 1, len(P) - 1)]
    if seen < 0.6 * len(win) or np.isnan(tips[need, 0]).any():
        out["barrelWhy"] = "bat not found in enough frames"
        return out
    tips = _smooth(tips, knob, max(0, st - 3), min(len(P) - 1, ct + 6), 2 if fps >= 50 else 3)
    out["_tips"] = tips
    T = (tips - knob)
    fw = lambda xy: s * xy[0] / ppi
    upv = lambda xy: -xy[1] / ppi
    # tilt at foot down: 0 = straight up, + = barrel tipped back toward the catcher, 90 = flat
    tilt = math.degrees(math.atan2(-fw(T[fd]), upv(T[fd])))
    sp = np.hypot(*np.gradient(tips, axis=0).T) * fps / ppi / 17.6         # mph, 2-D
    rng = range(max(fd, ct - 3), min(len(P) - 1, ct + 1) + 1)
    peak = max(rng, key=lambda f: sp[f] if not np.isnan(sp[f]) else -1)
    # swing start: last frame before contact where the barrel end was moving < 20% of its contact speed
    st_sw = ct
    while st_sw > fd and not np.isnan(sp[st_sw]) and sp[st_sw] > 0.2 * sp[peak]:
        st_sw -= 1
    d = tips[min(ct + 1, len(P) - 1)] - tips[ct - 1]
    seg = tips[fd:ct + 1]
    out.update({
        "barrelTiltFootDown": round(tilt),
        "barrelPath": round(float(np.nansum(np.hypot(*np.diff(seg, axis=0).T))) / ppi, 1),
        "barrelSpeedMph": round(float(sp[peak]), 1),
        "swingTimeMs": int(round((ct - st_sw) / fps * 1000)),
        "barrelAngleContact": round(math.degrees(math.atan2(-d[1], s * d[0]))),   # + = barrel moving upward
        "barrelVsHandsContact": round(upv(T[ct]), 1),                              # + = barrel above the hands
    })
    w = []
    if not (20 <= out["barrelSpeedMph"] <= 110):
        w.append("barrel speed outside 20-110 mph")
    if not (40 <= out["swingTimeMs"] <= 400):
        w.append("swing time unusual")
    if w:
        out["barrelWarn"] = w
    return out


# ---------------------------------------------------------------------------------------------------------------
# 3. QA output: marked-up still (contact frame) and video
# ---------------------------------------------------------------------------------------------------------------
def draw_qa(path: str, P: np.ndarray, m: dict, out_prefix: str, tips=None):
    import cv2
    cap = cv2.VideoCapture(path)
    P = clean(P, win=_win(cap.get(cv2.CAP_PROP_FPS) or 60.0))
    fps = cap.get(cv2.CAP_PROP_FPS) or 60.0
    w, h = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    vw = cv2.VideoWriter(out_prefix + ".mp4", cv2.VideoWriter_fourcc(*"mp4v"), fps, (w, h))
    fr = m.get("frames", {})
    lead = L_WR if m.get("front") == "L" else R_WR
    trail = {"head": [], "hip": [], "hand": []}
    col = {"head": (60, 60, 230), "hip": (80, 200, 240), "hand": (240, 240, 240)}
    f = 0
    while True:
        ok, img = cap.read()
        if not ok:
            break
        if f < len(P) and not np.isnan(P[f, NOSE, 0]):
            p = P[f]
            for a, b in EDGES:
                cv2.line(img, (int(p[a, 0]), int(p[a, 1])), (int(p[b, 0]), int(p[b, 1])), (200, 200, 200), 2)
            hd = ((p[NOSE, :2] + (p[L_EAR, :2] + p[R_EAR, :2]) / 2) / 2)
            trail["head"].append(hd); trail["hip"].append((p[L_HIP, :2] + p[R_HIP, :2]) / 2); trail["hand"].append(p[lead, :2])
            for k, t in trail.items():
                for q1, q2 in zip(t[-40:], t[-39:]):
                    cv2.line(img, tuple(map(int, q1)), tuple(map(int, q2)), col[k], 3)
            if tips is not None and f < len(tips) and not np.isnan(tips[f, 0]):   # the bat: hands -> barrel end, and the barrel's trail
                knob = (p[L_WR, :2] + p[R_WR, :2]) / 2
                cv2.line(img, tuple(map(int, knob)), tuple(map(int, tips[f])), (0, 140, 255), 3)
                cv2.circle(img, tuple(map(int, tips[f])), 7, (0, 140, 255), -1)
                bt = [tips[g] for g in range(max(0, f - 40), f + 1) if not np.isnan(tips[g, 0])]
                for q1, q2 in zip(bt, bt[1:]):
                    cv2.line(img, tuple(map(int, q1)), tuple(map(int, q2)), (0, 200, 255), 2)
        for name in ("stance", "lift", "footDown", "contact"):
            if fr.get(name) == f:
                cv2.putText(img, name.upper(), (20, 50), cv2.FONT_HERSHEY_SIMPLEX, 1.4, (0, 255, 255), 3)
        if f == fr.get("contact"):
            txt = [f"stride {m['stride']} in ({m['stridePct']}%)  {m['strideMs']} ms",
                   f"head  fwd {m['headFwdContact']} in  up {m['headUpContact']} in  swing {m['headSwing']} in",
                   f"belt  fwd {m['hipFwdContact']} in  up {m['hipUpContact']} in",
                   f"hands load {m['handLoad']} in  path {m['handPath']} in  {m['handSpeedMph']} mph"]
            if m.get("barrelSpeedMph") is not None:
                txt.append(f"barrel {m['barrelSpeedMph']} mph  path {m['barrelPath']} in  swing {m['swingTimeMs']} ms  "
                           f"tilt {m['barrelTiltFootDown']}  found {m['barrelFound']}%")
            else:
                txt.append(f"barrel: {m.get('barrelWhy', 'not tracked')}")
            still = img.copy()
            fs = max(0.4, min(0.8, w / 1100)); lh = int(42 * fs)
            top = h - 20 - lh * len(txt)
            ov = still.copy()
            cv2.rectangle(ov, (0, top - 6), (w, h), (0, 0, 0), -1)          # dark band so the numbers read over AWRE's box
            still = cv2.addWeighted(ov, 0.6, still, 0.4, 0)
            for k, t in enumerate(txt):
                cv2.putText(still, t, (12, h - 14 - lh * (len(txt) - 1 - k)), cv2.FONT_HERSHEY_SIMPLEX, fs, (255, 255, 255), 2)
            cv2.imwrite(out_prefix + ".jpg", still)
        vw.write(img)
        f += 1
    vw.release()
    cap.release()


# ---------------------------------------------------------------------------------------------------------------
# 4. Pipeline
# ---------------------------------------------------------------------------------------------------------------
def run_clip(video_path: str, height_in, qa_prefix=None) -> dict:
    t = time.time()
    roi = find_hitter(video_path)
    P, fps, size = track_pose(video_path, roi)
    m = measure(P, fps, height_in, roi["dir"] if roi else 0.0)
    if roi:
        m["roi"] = roi
    P = P[:m.get("frames", {}).get("end", len(P))]
    tips = None
    if m.get("ok") and os.environ.get("SWING_BARREL", "1") != "0":
        try:
            Pc = clean(P, win=_win(fps))
            raw, src = track_bat(video_path, Pc, m, roi)
            b = measure_barrel(Pc, m, raw, src)
            tips = b.pop("_tips", None)
            m.update(b)
            if tips is not None:                               # barrel-end path, inches from the stance spot of the lead hand
                st, s, ppi = m["frames"]["stance"], m["dir"], m["ppi"]
                h0 = Pc[st, L_WR if m["front"] == "L" else R_WR, :2]
                a0, step = m["paths"]["start"], m["paths"]["step"]
                m["paths"]["barrel"] = [[round(float(s * (tips[f, 0] - h0[0]) / ppi), 1), round(float(-(tips[f, 1] - h0[1]) / ppi), 1)]
                                        for f in range(a0, a0 + step * len(m["paths"]["hand"]), step) if f < len(tips) and not np.isnan(tips[f, 0])]
        except Exception as e:                                 # never lose the body numbers because of the bat
            m["barrelWhy"] = f"{type(e).__name__}: {str(e)[:120]}"
    m["secs"] = round(time.time() - t, 1)
    if qa_prefix and m.get("ok"):
        draw_qa(video_path, P, m, qa_prefix, tips)
    return m


METRICS = ["headFwdStride", "headFwdContact", "headUpContact", "headSwing", "hipFwdStride", "hipFwdContact", "hipUpContact",
           "hipSwing", "stride", "stridePct", "legLift", "strideMs", "footDownToContactMs", "handLoad", "handPath", "handSpeedMph",
           "barrelTiltFootDown", "barrelPath", "barrelSpeedMph", "swingTimeMs"]
# also measured (in each swing's file and the QA stills) but not shown on the site: the barrel's direction of travel
# and its height vs the hands at contact - at 30 fps one frame either side of contact changes them too much
BARREL = [k for k in METRICS if k.startswith("barrel") or k == "swingTimeMs"] + ["barrelAngleContact", "barrelVsHandsContact"]


def summarize():
    """per-player medians (good swings only), team medians, and each player's swings, newest first"""
    by, allm = {}, []
    for f in sorted(OUTD.glob("*.json")):
        try:
            r = json.loads(f.read_text())
        except ValueError:
            continue
        if not r.get("ok") or r.get("warn"):
            continue
        if r.get("barrelWarn"):                                  # body numbers fine, barrel unsure: drop just the barrel
            r = {**r, **{k: None for k in BARREL}}
        by.setdefault(r["k"], []).append(r)
        allm.append(r)
    med = lambda rows, k: (round(float(np.median([r[k] for r in rows if r.get(k) is not None])), 1)
                           if any(r.get(k) is not None for r in rows) else None)
    out = {"updated": time.strftime("%Y-%m-%d %H:%M"), "version": VERSION, "metrics": METRICS,
           "team": {k: med(allm, k) for k in METRICS}, "teamN": len(allm), "players": {}}
    for k, rows in by.items():
        rows.sort(key=lambda r: (r.get("d") or "", r.get("uid")), reverse=True)
        out["players"][k] = {"n": len(rows), "med": {m: med(rows, m) for m in METRICS},
                             "swings": [{x: r.get(x) for x in ["uid", "d", "res", "ev", "u", *METRICS, "paths"]} for r in rows[:25]]}
    SUMMARY.write_text(json.dumps(out, separators=(",", ":")))
    log(f"Summary: {len(allm)} good swings, {len(by)} hitters -> {SUMMARY.relative_to(ROOT)}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--video", help="measure one local clip (testing)")
    ap.add_argument("--height", type=float, help="hitter height in inches, for --video")
    ap.add_argument("--qa", help="folder for marked-up stills/videos")
    ap.add_argument("--qa-count", type=int, default=12, help="in batch mode, mark up this many new swings")
    ap.add_argument("--minutes", type=float, default=float(os.environ.get("SWING_MINUTES", 40)))
    a = ap.parse_args()
    if a.video:
        if a.qa:
            Path(a.qa).mkdir(parents=True, exist_ok=True)
        m = run_clip(a.video, a.height, str(Path(a.qa) / Path(a.video).stem) if a.qa else None)
        log(json.dumps({k: v for k, v in m.items() if k != "paths"}, indent=1))
        return
    import requests
    if not CAND.exists():
        log("No swing-candidates.json (run scripts/build.py first)")
        return
    cands = json.loads(CAND.read_text())
    OUTD.mkdir(parents=True, exist_ok=True)
    def needs(c):
        f = OUTD / f"{c['uid']}.json"
        if not f.exists():
            return True
        r = json.loads(f.read_text())
        return r.get("v") != VERSION or r.get("retry")      # new math, or a download that failed last time
    todo = [c for c in cands if needs(c)]
    todo.sort(key=lambda c: c.get("d") or "", reverse=True)      # newest first
    log(f"{len(cands)} swings with Open side video, {len(todo)} to measure")
    if a.qa:
        Path(a.qa).mkdir(parents=True, exist_ok=True)
    t0, done, qa_left = time.time(), 0, a.qa_count
    for c in todo:
        if time.time() - t0 > a.minutes * 60:
            log(f"Time limit: {done} measured this run, {len(todo) - done} left for next run")
            break
        try:
            with tempfile.NamedTemporaryFile(suffix=".mp4") as tmp:
                r = requests.get(c["u"], timeout=60)
                r.raise_for_status()
                tmp.write(r.content); tmp.flush()
                qa = str(Path(a.qa) / f"{c.get('d', '')}_{c['k']}_{c['uid'][:8]}") if a.qa and qa_left > 0 else None
                m = run_clip(tmp.name, c.get("ht"), qa)
                if qa and m.get("ok"):
                    qa_left -= 1
        except Exception as e:   # broken link etc.: remember it so it isn't retried every run
            m = {"ok": False, "why": f"{type(e).__name__}: {str(e)[:120]}", "retry": True}
        rec = {**m, "v": VERSION, **{k: c.get(k) for k in ("uid", "k", "d", "res", "ev", "u")}}
        (OUTD / f"{c['uid']}.json").write_text(json.dumps(rec, separators=(",", ":")))
        done += 1
        if done % 10 == 0:
            log(f"  {done}/{len(todo)} ({time.time() - t0:.0f}s)")
    summarize()


if __name__ == "__main__":
    main()
