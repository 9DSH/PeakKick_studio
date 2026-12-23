
import { useEffect, useRef } from 'react';
import {
  W, H, cl, draw, bAt, depthScale, inView, insideField,
  insideCanvas, insideBallWorldLimits, isVisibleAt,
  renderBallPosition, renderPlayerPosition, view, proj, unproj
} from './engine.js';
import { frameSw } from './orientation.js';
import { bakeAllTracks } from './motion.js';
import {
  getPresentationDuration,
  mapPresentationTime,
  matchTimeToPresentationTime
} from './overlays/presentationClock.js';
import { drawSummary } from './overlays/summary.js';
import { drawStinger, STINGER_SWITCH } from './overlays/stinger.js';

// Canvas + animation loop + click logic. `pb` is the playback ref owned by App.
export default function Board({
  D, previousRun, sel, se, mode, scrubT, placeOnClick,
  pb, ph, cv, onEnd, onSelect, onMove, onPlaced,
  onSpotlightPlace, onAttach, onMsg
}) {
  const R = useRef();
  R.current = { D, previousRun, sel, se, mode, scrubT, placeOnClick };

  const oe = useRef();
  oe.current = onEnd;

  const msg = useRef();
  msg.current = onMsg;

  const spotlightPlace = useRef();
  spotlightPlace.current = onSpotlightPlace;

  const lastRenderError = useRef(0);
  const bakedProject = useRef(null);

  useEffect(() => {
    const ctx = cv.current.getContext('2d');
    let id;

    const loop = (now) => {
      try {
        const {
          D, previousRun, sel, se, mode, scrubT
        } = R.current;

        const p = pb.current;
        const tot = getPresentationDuration(D);

        if ((p.on || mode === 'scrub') && bakedProject.current !== D) {
          bakeAllTracks(D);
          bakedProject.current = D;
        }

        let t, edit = false;

        if (p.on) {
          t = (now - p.t0) / 1000;

          if (t >= tot) {
            t = tot;
            p.on = false;
            p.hold = now + 500;
            oe.current();
          }
        } else if (now < p.hold) {
          t = tot;
        } else if (mode === 'scrub') {
          t = scrubT;
        } else {
          t = D.kfs[sel].t;
          edit = true;
        }

        const mapped =
          mode === 'scrub' || p.on
            ? mapPresentationTime(D, t)
            : { matchTime: t, hold: null, holdProgress: 0 };

        const matchTime = mapped.matchTime;

        if (p.on) p.sfx?.tick(matchTime);

        // ---- STINGER TRANSITION ----
        const hold = mapped.hold;
        const stinger = hold?.type === 'stinger';
        const beforeCut = stinger && mapped.holdProgress < STINGER_SWITCH;
        const summaryUnder = beforeCut && hold.data?.underlay === 'summary';

        // Before the cut the old scene stays;
        // after it, the second-half scene appears.
        const sceneTime =
          stinger && !beforeCut
            ? hold.data.nextMatchTime
            : matchTime;

        draw(ctx, D, sceneTime, edit, sel, se, previousRun, {
          presentationTime: edit ? matchTimeToPresentationTime(D, t) : t,
          playing: p.on,
          hideScoreboard:
            hold?.type === 'summary' || summaryUnder,
          goalStats: hold?.type === 'goal'
            ? { frameId: hold.data.frameId, progress: mapped.holdProgress, duration: hold.duration }
            : null
        });

        if (hold?.type === 'summary') {
          drawSummary(ctx, D, hold, mapped.holdProgress);
        }

        if (summaryUnder) {
          drawSummary(
            ctx,
            D,
            { data: { period: 'h1' } },
            1
          );
        }


        if (stinger) {
          drawStinger(ctx, D, hold, mapped.holdProgress);
        }
        // ---- END STINGER TRANSITION ----

        if (ph.current) {
          const presentationForPlayhead = edit
            ? matchTimeToPresentationTime(D, t)
            : t;

          ph.current(presentationForPlayhead, p.on);
        }

      } catch (error) {
        const nowMs = Date.now();

        if (nowMs - lastRenderError.current >= 2000) {
          lastRenderError.current = nowMs;

          console.error('Replay render failed:', error);

          msg.current?.(
            `Replay render error: ${error?.message || error}`
          );
        }
      } finally {
        id = requestAnimationFrame(loop);
      }
    };

    id = requestAnimationFrame(loop);

    return () => cancelAnimationFrame(id);
  }, []);

  const click = (e) => {
    const { D, sel, se, mode, placeOnClick } = R.current;

    if (pb.current.on) return;

    if (mode === 'scrub') {
      return onMsg(
        'Pick a numbered keyframe on the timeline to edit.'
      );
    }

    const r = cv.current.getBoundingClientRect();

    const x = ((e.clientX - r.left) * W) / r.width;
    const y = ((e.clientY - r.top) * H) / r.height;

    const k = D.kfs[sel];
    const v = view(k.field, D.meta.fit, frameSw(k));

    const near = (q, rad) => {
      const p = proj(v, q);
      return Math.hypot(p[0] - x, p[1] - y) <
        rad * depthScale(v, q);
    };

    const ball = renderBallPosition(v, bAt(D, k));
    const ballInLimits = insideBallWorldLimits(v, bAt(D, k));

    const onBall =
      ballInLimits &&
      proj(v, ball).every(Number.isFinite) &&
      near(ball, 26);

    const players = [];

    ['A', 'B'].forEach((t) => {
      D.teams[t].players.forEach((p, i) => {
        const id = t + i;
        const position = k[t][i];

        if (
          isVisibleAt(D, id, k.t, k) &&
          inView(v, position, 2.5) &&
          near(
            renderPlayerPosition(v, position, p),
            27 * (p.size || 1) + 8
          )
        ) {
          players.push(id);
        }
      });
    });

    if (placeOnClick) {
      if (
        typeof placeOnClick === 'object' &&
        placeOnClick.type === 'spotlight'
      ) {
        spotlightPlace.current?.(placeOnClick.id, x, y);
        onPlaced?.();
        return;
      }

      if (onBall || players.length) {
        return onMsg(
          'Choose an empty space on the pitch to place the player.'
        );
      }

      if (!insideField(v, x, y)) {
        return onMsg(
          'Choose an empty space inside the pitch.'
        );
      }

      const position = unproj(v, x, y);

      onMove(placeOnClick, [
        +cl(position[0], 0, 68).toFixed(1),
        +cl(position[1], v.y0, v.y1).toFixed(1)
      ]);

      onPlaced?.();
      return;
    }

    if (se === 'ball') {
      // Ball selected: next click on a player = give him the ball.
      if (onBall) return onAttach(null);
      if (players.length) return onAttach(players[0]);
    } else {
      // Anything else selected: normal selecting.
      if (onBall) return onSelect('ball');
      if (players.length) return onSelect(players[0]);
    }

    if (!se) {
      return onMsg(
        'Nothing is selected. Click a player or the ball first (right-click deselects).'
      );
    }

    const isBall = se === 'ball';

    if (
      isBall
        ? !insideCanvas(v, x, y)
        : !insideField(v, x, y)
    ) {
      return onMsg(
        isBall
          ? 'Choose a point inside the canvas and ball-safe window.'
          : 'Choose a point inside the pitch.'
      );
    }

    const w = unproj(v, x, y);

    const point = isBall
      ? renderBallPosition(v, w)
      : [cl(w[0], 0, 68), cl(w[1], v.y0, v.y1)];

    onMove(
      se,
      point.map((value) => +value.toFixed(1))
    );
  };

  return (
    <canvas
      ref={cv}
      id="c"
      width={W}
      height={H}
      onClick={click}
      onContextMenu={(e) => {
        e.preventDefault();
        onSelect(null);
      }}
    />
  );
}
