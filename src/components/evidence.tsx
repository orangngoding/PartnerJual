"use client";
import { useState } from "react";
import {
  FlaskConical,
  ShieldCheck,
  Wrench,
  UserRound,
  Workflow,
  BrainCircuit,
  ArrowUpRight,
  ChevronRight,
  Download,
} from "lucide-react";
import { useApp, Panel, clock } from "./shared";
import { type Role } from "@/lib/domain";
const icons = {
  SIMULATOR: FlaskConical,
  POLICY: ShieldCheck,
  TOOL: Wrench,
  HUMAN: UserRound,
  WORKER: Workflow,
  MODEL: BrainCircuit,
};
export function Timeline({ limit = 0 }: { limit?: number }) {
  const { s, go } = useApp();
  const [filter, set] = useState("Semua");
  const entries = s.logs.filter((e) => filter === "Semua" || e.role === filter);
  function download() {
    const items = s.logs.map(({ role, title, at }) => ({ role, title, at }));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            { demo: true, revision: s.revision, logs: items },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
    );
    a.download = "PartnerJual-Jejak-Demo.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <Panel
      title="Jejak agen"
      more={
        limit ? (
          <button className="link" onClick={() => go("/jejak")}>
            Lihat semua
            <ArrowUpRight />
          </button>
        ) : (
          <button className="btn" onClick={download}>
            <Download />
            Ekspor
          </button>
        )
      }
    >
      {!limit && (
        <div className="filters">
          {["Semua", ...Object.keys(icons)].map((f) => (
            <button key={f} aria-pressed={f === filter} onClick={() => set(f)}>
              {f}
            </button>
          ))}
        </div>
      )}
      <div className="timeline">
        {entries.slice(0, limit || entries.length).map((e, i) => {
          const I = icons[e.role as Role];
          return (
            <details
              key={e.at + "-" + i + "-" + e.title}
              open={!limit || undefined}
            >
              <summary>
                <span className={"role " + e.role}>
                  <I />
                </span>
                <span>
                  <span className="smallcaps">{e.role}</span>
                  <b>{e.title}</b>
                </span>
                <time>{clock(e.at)}</time>
                <ChevronRight className="caret" />
              </summary>
              <p>{e.detail}</p>
            </details>
          );
        })}
        {!entries.length && (
          <div className="empty">
            <b>Belum ada aktivitas {filter}</b>
            <button className="link" onClick={() => set("Semua")}>
              Lihat seluruh jejak
            </button>
          </div>
        )}
      </div>
    </Panel>
  );
}
