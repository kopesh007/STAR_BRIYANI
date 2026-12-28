"use client";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw, Download } from "lucide-react";
import { salesRange, type Period, type DishSales } from "../../lib/sales";
import type { Food } from "../../lib/types";
import { api } from "../ui";
import { Table, saveCsv, type Report } from "./tables";
import "./sales.css";

const format = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const monthName = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export function SalesReport({
  today,
  foods,
  owner,
  zone,
}: {
  today: string;
  foods: Food[];
  owner: boolean;
  zone: string;
}) {
  const [hasMonth] = useState(() => {
    if (typeof document === "undefined") return false;
    const field = document.createElement("input");
    field.type = "month";
    return field.type === "month";
  });
  const [period, choose] = useState<Period>("Day");
  const [date, select] = useState(today);
  const [through, until] = useState(today);
  const [refresh, setRefresh] = useState(0);
  const monthField = period === "Month" && hasMonth;
  const { start, end } = salesRange(period, date, through);
  const title =
    period === "Month"
      ? monthName.format(new Date(start))
      : start === end
        ? format.format(new Date(start))
        : format.formatRange(new Date(start), new Date(end));
  function step(direction: number) {
    select(salesRange(period, date, through, direction).start);
  }
  return (
    <div className="sales stack">
      <section className="box stack range-picker">
        <div role="group" aria-label="Report period" className="periods">
          {(["Day", "Week", "Month", "Custom"] as const).map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={p === period}
              onClick={() => {
                if (p === "Custom") {
                  select(start);
                  until(end);
                } else if (period === "Month" && start <= today && end >= today)
                  select(today);
                choose(p);
              }}
            >
              {p}
            </button>
          ))}
        </div>
        {period === "Custom" ? (
          <div className="fields">
            <label>
              From
              <input
                type="date"
                value={date}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v) {
                    select(v);
                    if (through < v) until(v);
                  }
                }}
              />
            </label>
            <label>
              Through
              <input
                type="date"
                min={date}
                value={through}
                onChange={(e) => {
                  if (e.target.value >= date) until(e.target.value);
                }}
              />
            </label>
          </div>
        ) : (
          <>
            <div className="date-step">
              <button
                className="circle"
                aria-label="Previous period"
                onClick={() => step(-1)}
              >
                <ChevronLeft size={19} />
              </button>
              <input
                type={monthField ? "month" : "date"}
                aria-label={
                  period === "Week"
                    ? "Choose any day in the week"
                    : "Choose " + period.toLowerCase()
                }
                value={monthField ? date.slice(0, 7) : date}
                onChange={(e) => {
                  const value = e.target.value;
                  if (
                    value &&
                    e.target.validity.valid &&
                    (e.target.valueAsDate ||
                      (period === "Month" &&
                        /^\d{4}-(0[1-9]|1[0-2])$/.test(value)))
                  )
                    select(monthField ? value + "-01" : value);
                }}
              />
              <button
                className="circle"
                aria-label="Next period"
                onClick={() => step(1)}
              >
                <ChevronRight size={19} />
              </button>
            </div>
            {period === "Week" && (
              <small>
                Pick any date in the week. Weeks run Monday to Sunday.
              </small>
            )}
          </>
        )}
        <div className="between">
          <strong>{title}</strong>
          <button
            className="circle"
            aria-label="Refresh report"
            onClick={() => setRefresh((v) => v + 1)}
          >
            <RefreshCw size={17} />
          </button>
        </div>
      </section>
      <Summary
        key={start + end + refresh}
        start={start}
        end={end}
        foods={foods}
        owner={owner}
        zone={zone}
      />
    </div>
  );
}

function Summary({
  start,
  end,
  foods,
  owner,
  zone,
}: {
  start: string;
  end: string;
  foods: Food[];
  owner: boolean;
  zone: string;
}) {
  const [rows, set] = useState<DishSales[]>();
  const [error, fail] = useState("");
  useEffect(() => {
    let active = true;
    api<DishSales[]>("sales", { start, end })
      .then((data) => {
        if (active) set(data);
      })
      .catch((e) => {
        if (active) fail(e.message);
      });
    return () => {
      active = false;
    };
  }, [start, end]);
  if (error) return <p role="alert">{error} Try refreshing the report.</p>;
  if (!rows) return <p role="status">Loading sales…</p>;
  const total = (key: keyof DishSales) => rows.reduce((n, r) => n + r[key], 0);
  const sold = total("sold"),
    high = rows[0]?.sold,
    low = rows.at(-1)?.sold;
  return (
    <>
      <section className="box stack sales-card">
        <div className="sales-total">
          <strong>{sold.toLocaleString()}</strong>
          <span>Portions sold</span>
        </div>
        <div className="sales-counts">
          <div>
            <strong>{total("pending")}</strong>Awaiting pickup
          </div>
          <div>
            <strong>{total("cancelled")}</strong>Cancelled
          </div>
          <div>
            <strong>{total("missed")}</strong>Missed
          </div>
        </div>
        <small>
          Only collected portions count as sold. All figures use the pickup date
          in {zone}.
        </small>
      </section>
      <section className="box stack rankings">
        <h3>Sales by dish</h3>
        {!rows.length ? (
          <p>No menu or bookings for these dates.</p>
        ) : !sold ? (
          <p>No portions collected yet.</p>
        ) : high === low && rows.length > 1 ? (
          <p>All dishes sold equally.</p>
        ) : null}
        <ol>
          {rows.map((r) => {
            const f = foods.find((f) => f.id === r.dish);
            const badge =
              high === low
                ? ""
                : r.sold === high
                  ? "Most sold"
                  : r.sold === low
                    ? "Least sold"
                    : "";
            return (
              <li key={r.dish}>
                {f && (
                  <img
                    src={f.photo}
                    width={48}
                    height={48}
                    alt=""
                    loading="lazy"
                    decoding="async"
                  />
                )}
                <div>
                  <div className="sales-caption">
                    <b>{f?.name || "Dish " + r.dish}</b>
                    <strong>{r.sold.toLocaleString()}</strong>
                  </div>
                  <div aria-hidden="true" className="sales-track">
                    <div
                      style={{
                        width: (high ? (r.sold / high) * 100 : 0) + "%",
                      }}
                    />
                  </div>
                  {(badge || r.pending > 0) && (
                    <div className="sales-tags">
                      {badge && (
                        <span
                          className={
                            r.sold === high ? "top-seller" : "low-seller"
                          }
                        >
                          {badge}
                        </span>
                      )}
                      {r.pending > 0 && (
                        <small>{r.pending} awaiting pickup</small>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </section>
      <ReportDetails start={start} end={end} owner={owner} />
    </>
  );
}

function ReportDetails({
  start,
  end,
  owner,
}: {
  start: string;
  end: string;
  owner: boolean;
}) {
  const [search, find] = useState(""),
    [data, show] = useState<Report>(),
    [busy, lock] = useState(false),
    [error, warn] = useState("");
  async function load(download: boolean) {
    lock(true);
    warn("");
    try {
      const report = await api<Report>(download ? "export" : "reports", {
        start,
        end,
        search: search.trim(),
      });
      if (download) saveCsv(report);
      else show(report);
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <details className="box">
      <summary>Booking details{owner ? " & export" : ""}</summary>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void load(false);
        }}
      >
        <label>
          Booking or customer ID (optional)
          <input
            disabled={busy}
            value={search}
            onChange={(e) => {
              find(e.target.value);
              show(undefined);
            }}
          />
        </label>
        <div className="row multi">
          <button className="primary" disabled={busy}>
            View details
          </button>
          {owner && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => load(true)}
            >
              <Download size={16} />
              Export CSV
            </button>
          )}
        </div>
        {busy && <p role="status">Loading bookings…</p>}
        {error && <p role="alert">{error}</p>}
        {data &&
          Object.entries(data).map(([k, rows]) => (
            <section key={k} className="stack">
              <h3 className="capitalize">{k}</h3>
              <Table rows={rows} />
            </section>
          ))}
      </form>
    </details>
  );
}
