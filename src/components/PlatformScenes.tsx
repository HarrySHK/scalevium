"use client";

import React from "react";
import { Check, Clock, Shield, Wifi, WifiOff } from "lucide-react";
import { useInViewOnce, useStepLoop } from "@/hooks/useChartMotion";

/* ---------- Web Apps: requests-per-minute line chart ---------- */

/** Illustrative only. */
const REQUESTS = [30, 34, 33, 41, 46, 44, 52, 58, 63, 61, 72, 80, 86, 92];
const W = 560;
const H = 112;
const BASE = H - 8;

function toPoints(values: number[]) {
  const step = (W - 16) / (values.length - 1);
  return values.map((v, i) => ({ x: 8 + i * step, y: BASE - v * 0.98 }));
}

/** Smooth path through points (Catmull-Rom converted to cubic Beziers). */
function smoothPath(pts: { x: number; y: number }[]) {
  let d = `M${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

const WEB_POINTS = toPoints(REQUESTS);
const WEB_LINE = smoothPath(WEB_POINTS);
const WEB_LAST = WEB_POINTS[WEB_POINTS.length - 1];
const WEB_AREA = `${WEB_LINE} L${WEB_LAST.x.toFixed(1)} ${H} L${WEB_POINTS[0].x.toFixed(1)} ${H} Z`;

export function WebScene() {
  const [ref, inView] = useInViewOnce<HTMLDivElement>();
  return (
    <div ref={ref} className={`pcs pcs-web${inView ? " is-in-view" : ""}`} aria-hidden="true">
      <div className="pcs-head">
        <span>Requests per minute</span>
        <strong>12.4k</strong>
      </div>

      <svg className="pcs-chart" viewBox={`0 0 ${W} ${H}`} role="presentation">
        <defs>
          <linearGradient id="pcsWebFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent-light)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--accent-light)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 1, 2].map((i) => (
          <line key={i} className="pcs-grid" x1="0" x2={W} y1={BASE - i * 34} y2={BASE - i * 34} />
        ))}
        <path className="pcs-area" d={WEB_AREA} fill="url(#pcsWebFill)" />
        <path className="pcs-line" pathLength={1} d={WEB_LINE} />
        <circle className="pcs-dot-pulse" cx={WEB_LAST.x} cy={WEB_LAST.y} r="3.5" />
        <circle className="pcs-dot" cx={WEB_LAST.x} cy={WEB_LAST.y} r="3.5" />
      </svg>

      <div className="pcs-metrics">
        <div className="pcs-metric" style={{ ["--i" as string]: 0 }}>
          <span>p95 latency</span>
          <strong>142 ms</strong>
        </div>
        <div className="pcs-metric" style={{ ["--i" as string]: 1 }}>
          <span>Uptime</span>
          <strong>99.98%</strong>
        </div>
        <div className="pcs-metric" style={{ ["--i" as string]: 2 }}>
          <span>Errors</span>
          <strong>0.02%</strong>
        </div>
      </div>
      <p className="pcs-caption">Illustrative example</p>
    </div>
  );
}

/* ---------- Backend: request travelling through the stack ---------- */

export function ApiScene() {
  const [ref, inView] = useInViewOnce<HTMLDivElement>();
  return (
    <div ref={ref} className={`pcs pcs-api${inView ? " is-in-view" : ""}`} aria-hidden="true">
      <div className="pcs-head">
        <span>One request, end to end</span>
        <strong className="pcs-ok">200 OK</strong>
      </div>

      <div className="pcs-flow">
        <span className="pcs-node pcs-node--client">Client</span>
        <span className="pcs-link pcs-link--1">
          <i />
        </span>
        <span className="pcs-node pcs-node--gateway">
          <Shield size={12} />
          Gateway
        </span>
        <span className="pcs-link pcs-link--2">
          <i />
        </span>
        <span className="pcs-node pcs-node--auth">Auth</span>
        <span className="pcs-link pcs-link--3">
          <i />
        </span>
        <span className="pcs-node pcs-node--service">Service</span>
      </div>

      <div className="pcs-timing">
        <span style={{ ["--i" as string]: 0 }}>
          <em>Gateway</em> 8 ms
        </span>
        <span style={{ ["--i" as string]: 1 }}>
          <em>Auth</em> 12 ms
        </span>
        <span style={{ ["--i" as string]: 2 }}>
          <em>Service</em> 21 ms
        </span>
        <span className="pcs-timing__total" style={{ ["--i" as string]: 3 }}>
          <em>Total</em> 41 ms
        </span>
      </div>
      <p className="pcs-caption">Illustrative example</p>
    </div>
  );
}

/* ---------- Shared: a step with idle / running / done states ---------- */

function StepState({ state }: { state: "idle" | "running" | "done" }) {
  return (
    <span className={`pcs-state pcs-state--${state}`}>
      {state === "done" ? <Check size={10} strokeWidth={3} /> : null}
    </span>
  );
}

/* ---------- Cloud: CI/CD pipeline ---------- */

const PIPELINE = [
  { label: "Build", time: "0:42" },
  { label: "Test", time: "1:08" },
  { label: "Scan", time: "0:31" },
  { label: "Deploy", time: "0:51" },
];
const PIPELINE_STEPS = [900, 1300, 1300, 1300, 1300, 3200];

export function CloudScene() {
  const [ref, inView] = useInViewOnce<HTMLDivElement>();
  const step = useStepLoop(inView, PIPELINE_STEPS);
  const finished = step === PIPELINE_STEPS.length - 1;

  return (
    <div ref={ref} className="pcs pcs-cloud" aria-hidden="true">
      <div className="pcs-head">
        <span>Release pipeline</span>
        <strong className={finished ? "pcs-ok" : undefined}>{finished ? "Live" : "Running"}</strong>
      </div>

      <ul className="pcs-steps">
        {PIPELINE.map((s, i) => {
          const state = finished || i < step - 1 ? "done" : i === step - 1 ? "running" : "idle";
          return (
            <li key={s.label} className={`pcs-step is-${state}`}>
              <StepState state={state} />
              <span className="pcs-step__label">{s.label}</span>
              <span className="pcs-step__bar">
                <span />
              </span>
              <span className="pcs-step__meta">{state === "done" ? s.time : "—"}</span>
            </li>
          );
        })}
      </ul>

      <p className="pcs-foot">
        {finished ? (
          <>
            <Check size={11} strokeWidth={3} /> Deployed to production · v2.4.1
          </>
        ) : (
          "Checks passing before release"
        )}
      </p>
      <p className="pcs-caption">Illustrative example</p>
    </div>
  );
}

/* ---------- Mobile: offline queue syncing ---------- */

const QUEUE = ["Order saved", "Form submitted", "Photo uploaded"];
const SYNC_STEPS = [1500, 1000, 1000, 1000, 3200];

export function MobileScene() {
  const [ref, inView] = useInViewOnce<HTMLDivElement>();
  const step = useStepLoop(inView, SYNC_STEPS);
  const synced = step === SYNC_STEPS.length - 1;
  const offline = step === 0;
  const pending = synced ? 0 : Math.max(0, QUEUE.length - Math.max(0, step - 1));

  return (
    <div ref={ref} className="pcs pcs-mobile" aria-hidden="true">
      <div className="pcs-head">
        <span>Offline queue · {pending} pending</span>
        <strong className={`pcs-pill ${offline ? "is-off" : synced ? "is-ok" : "is-sync"}`}>
          {offline ? <WifiOff size={11} /> : <Wifi size={11} />}
          {offline ? "Offline" : synced ? "Synced" : "Syncing"}
        </strong>
      </div>

      <ul className="pcs-steps">
        {QUEUE.map((label, i) => {
          const state = synced || i < step - 1 ? "done" : !offline && i === step - 1 ? "running" : "idle";
          return (
            <li key={label} className={`pcs-step pcs-step--queue is-${state}`}>
              {state === "idle" ? (
                <span className="pcs-state pcs-state--clock">
                  <Clock size={11} />
                </span>
              ) : (
                <StepState state={state} />
              )}
              <span className="pcs-step__label">{label}</span>
              <span className="pcs-step__bar">
                <span />
              </span>
              <span className="pcs-step__meta">{state === "done" ? "Synced" : state === "running" ? "Sending" : "Queued"}</span>
            </li>
          );
        })}
      </ul>

      <p className="pcs-foot">
        {synced ? (
          <>
            <Check size={11} strokeWidth={3} /> Nothing lost while offline
          </>
        ) : (
          "Changes are kept on the device until back online"
        )}
      </p>
      <p className="pcs-caption">Illustrative example</p>
    </div>
  );
}
