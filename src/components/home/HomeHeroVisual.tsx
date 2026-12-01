import React from "react";
import { Phone, Sparkles, CalendarCheck, Handshake, Check } from "lucide-react";

const CONNECTOR_NODES = [
  { icon: Phone, x: 77, y: 27 },
  { icon: Sparkles, x: 90, y: 44 },
  { icon: CalendarCheck, x: 73, y: 60 },
  { icon: Handshake, x: 86, y: 75 },
];

/** Illustrative only: missed calls per week before and after an AI agent goes live. */
const MISSED_CALLS = [18, 17, 19, 16, 15, 14, 9, 6, 4, 2, 1, 1];
const CHART_W = 260;
const CHART_H = 120;
const CHART_PLAN = 2;

function scaleY(value: number): number {
  return CHART_H - 14 - value * 5.5;
}

function chartPoints() {
  const step = (CHART_W - 20) / (MISSED_CALLS.length - 1);
  return MISSED_CALLS.map((v, i) => ({ x: 10 + i * step, y: scaleY(v) }));
}

const POINTS = chartPoints();
const LINE_PATH = POINTS.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
const AREA_PATH = `${LINE_PATH} L${POINTS[POINTS.length - 1].x.toFixed(1)} ${CHART_H} L${POINTS[0].x.toFixed(1)} ${CHART_H} Z`;
const LAST = POINTS[POINTS.length - 1];

const CONNECTOR_PATH =
  "M170 92 C 150 112, 196 132, 198 150 S 150 190, 160 204 S 200 240, 190 255 S 165 280, 175 300";

/** Decorative only: every string here already appears elsewhere on the Home page, or is labelled illustrative. */
export default function HomeHeroVisual() {
  return (
    <div className="home-hero-visual" data-hero-visual data-hero-reveal aria-hidden="true">
      <div className="home-hero-visual__stage" data-hero-visual-stage>
        <svg className="home-hero-connector" viewBox="0 0 220 340" fill="none">
          <path className="home-hero-connector__track" d={CONNECTOR_PATH} />
          <path className="home-hero-connector__path" data-connector-path pathLength={1} d={CONNECTOR_PATH} />
        </svg>

        {CONNECTOR_NODES.map(({ icon: Icon, x, y }, i) => (
          <span key={i} className="home-hero-node" data-connector-node style={{ left: `${x}%`, top: `${y}%` }}>
            <Icon size={13} />
          </span>
        ))}

        <div className="home-float home-float--chart" data-depth="0.35">
          <div className="home-float-card home-chart-card" data-float-card>
            <div className="home-float-card__head">
              <span className="home-float-card__dot" />
              Missed calls per week
            </div>

            <div className="home-chart-status">
              <span className="home-chart-status__item home-chart-status__item--1">Week 1 · 18 missed</span>
              <span className="home-chart-status__item home-chart-status__item--2">Week 7 · AI agent live</span>
              <span className="home-chart-status__item home-chart-status__item--3">Week 12 · 1 missed</span>
            </div>

            <svg className="home-chart-svg" viewBox={`0 0 ${CHART_W} ${CHART_H}`} role="presentation">
              <defs>
                <linearGradient id="homeChartFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--accent-light)" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="var(--accent-light)" stopOpacity="0" />
                </linearGradient>
              </defs>

              {[0, 1, 2, 3].map((i) => (
                <line
                  key={i}
                  className="home-chart-grid"
                  x1="0"
                  x2={CHART_W}
                  y1={CHART_H - 14 - i * 30}
                  y2={CHART_H - 14 - i * 30}
                />
              ))}

              <line
                className="home-chart-plan"
                x1="0"
                x2={CHART_W}
                y1={scaleY(CHART_PLAN)}
                y2={scaleY(CHART_PLAN)}
              />

              <path className="home-chart-area" d={AREA_PATH} fill="url(#homeChartFill)" />
              <path className="home-chart-line" pathLength={1} d={LINE_PATH} />

              <circle className="home-chart-dot" cx={LAST.x} cy={LAST.y} r="3.5" />
            </svg>

            <p className="home-chart-caption">Illustrative example</p>
          </div>
        </div>

        <div className="home-float home-float--call" data-depth="0.7">
          <div className="home-float-card" data-float-card>
            <div className="home-float-card__head">
              <span className="home-float-card__dot home-float-card__dot--live" />
              Live call — AI voice agent
            </div>
            <p className="home-float-card__line">
              <strong>AI:</strong> Done. You&apos;re booked for Thursday at 2:30.
            </p>
          </div>
        </div>

        <div className="home-float home-float--stat" data-depth="0.55">
          <div className="home-float-card" data-float-card>
            <div className="home-float-card__metric">
              12<span>Projects shipped</span>
            </div>
            <div className="home-float-card__bar">
              <span style={{ width: "88%" }} />
            </div>
          </div>
        </div>

        <div className="home-float home-float--badge-a" data-depth="0.9">
          <span className="home-float-badge" data-float-badge>+7 AI systems live</span>
        </div>
        <div className="home-float home-float--badge-b" data-depth="1">
          <span className="home-float-badge home-float-badge--success" data-float-badge>
            <Check size={11} /> SMS sent
          </span>
        </div>
        <div className="home-float home-float--badge-c" data-depth="0.8">
          <span className="home-float-badge" data-float-badge>48h</span>
        </div>
      </div>
    </div>
  );
}
