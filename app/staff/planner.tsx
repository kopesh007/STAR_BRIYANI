"use client";
import { useState, type FormEvent } from "react";
import { calendar, type Staff } from "../../lib/types";
import { useQuestion } from "../glass";
import { api } from "../ui";
const week = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
type Props = {
  data: Staff;
  run: (fn: () => Promise<unknown>, msg?: string) => void;
};
export function Planner(props: Props) {
  const [reset, reload] = useState(0);
  return <PlanForm key={reset} {...props} onReload={() => reload(reset + 1)} />;
}
function PlanForm({ data, run, onReload }: Props & { onReload: () => void }) {
  const { ask, confirmation } = useQuestion();
  const m = data.menu,
    online = m.mode === "hosted";
  const [range, toggle] = useState(false),
    [from, start] = useState(m.day),
    [through, until] = useState(m.day);
  const [baseRevision, saved] = useState(m.planRevision ?? 0);
  const [rows, set] = useState(() =>
    m.foods.map((f) => {
      const opening = f.opening + f.batch + f.correction;
      return {
        id: f.id,
        pickupFrom: f.pickupFrom || m.settings.open,
        pickupTo: f.pickupTo || m.settings.close,
        opening,
        online_limit: f.online_limit ?? opening,
        cooking: f.cooking,
        paused: f.paused,
        special: f.special,
        weekdays: [1, 2, 3, 4, 5, 6, 0],
        previous: opening,
        priorLimit: f.online_limit,
      };
    }),
  );
  const stale =
    rows.length !== m.foods.length ||
    (online && !range && (m.planRevision ?? 0) > baseRevision);
  const [replace, override] = useState(false);
  const [report, feedback] = useState("");
  const numDays = Math.max(
    0,
    1 + (Date.parse(through) - Date.parse(from)) / 86400000,
  );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (stale) return;
    const action = (
      (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement
    )?.value;
    if (
      range &&
      !(await ask({
        title: "Publish date range?",
        message:
          "Publish " +
          calendar(from) +
          " through " +
          calendar(through) +
          "? " +
          (replace
            ? "Existing unused dates will be replaced."
            : "Existing dates will be skipped."),
        action: "Publish",
      }))
    )
      return;
    const payload = {
      planRevision: baseRevision,
      day: range ? from : m.day,
      through: range ? through : undefined,
      foods: online
        ? rows.map((r) => ({ ...r, opening: r.online_limit }))
        : rows,
      copy: action === "copy",
      publish: action === "publish",
      replace,
    };
    run(
      async () => {
        const r = await api<{
          message: string;
          skipped?: string[];
          planRevision?: number;
        }>("daily", payload);
        if (r.planRevision !== undefined) saved(r.planRevision);
        if (!range)
          set((items) =>
            items.map((f) => ({
              ...f,
              previous: online ? f.online_limit : f.opening,
              priorLimit: f.online_limit,
            })),
          );
        feedback(
          r.skipped?.length
            ? "Skipped dates · " + r.skipped.map(calendar).join(", ")
            : "",
        );
        return r.message;
      },
      range
        ? "Date range processed."
        : action === "copy"
          ? "Menu copied. Enter fresh quantities."
          : action === "publish"
            ? "Menu published."
            : "Draft saved.",
    );
  }
  return (
    <form onSubmit={submit} className="planner stack">
      {confirmation}
      <div className="box stack plan-settings">
        <div className="row multi">
          <button
            type="button"
            className="secondary"
            aria-pressed={!range}
            onClick={() => toggle(false)}
          >
            One day
          </button>
          <button
            type="button"
            className="secondary"
            aria-pressed={range}
            onClick={() => toggle(true)}
          >
            Date range
          </button>
        </div>
        {range ? (
          <>
            <div className="row multi">
              <label>
                From
                <input
                  type="date"
                  required
                  min={m.today}
                  value={from}
                  onChange={(e) => {
                    start(e.target.value);
                    if (through < e.target.value) until(e.target.value);
                  }}
                />
              </label>
              <label>
                Through
                <input
                  type="date"
                  value={through}
                  min={from}
                  required
                  onChange={(e) => until(e.target.value)}
                />
              </label>
              <b>{numDays || 0} days</b>
            </div>
            <label className="option">
              <input
                type="checkbox"
                checked={replace}
                onChange={(e) => override(e.target.checked)}
              />
              Replace existing menus on unused dates
            </label>
            <small>
              Set portions per day. Turn off weekdays for each dish below. Dates
              with bookings or closures stay unchanged.
            </small>
          </>
        ) : online ? (
          <p>
            Enter the daily online quantity for each dish. Confirmed bookings
            reduce the balance automatically. Choose pickup hours within{" "}
            {m.settings.open} – {m.settings.close} ({m.settings.zone}). Each
            slot lasts {m.settings.interval} minutes.
          </p>
        ) : (
          <p>
            Set how many you prepared and how many can be booked online. New
            batches increase kitchen stock. You control the online limit
            separately.
          </p>
        )}
        {report && <p role="status">{report}</p>}
      </div>
      {rows.map((r, index) => {
        const f = m.foods.find((f) => f.id === r.id)!;
        const used = range ? 0 : f.paid + f.held;
        const patch = (part: Partial<typeof r>) =>
          set((old) =>
            old.map((item) => (item.id === r.id ? { ...item, ...part } : item)),
          );
        const available = Math.max(
          0,
          (online
            ? r.online_limit
            : Math.min(
                r.online_limit,
                r.opening - (range ? 0 : f.waste + f.walk),
              )) - used,
        );
        return (
          <section
            className={"box plan-item" + (online ? " online-item" : "")}
            key={r.id}
            aria-label={f.name}
          >
            <div className="row">
              <img src={f.photo} alt="" width={65} />
              <div>
                <b>{f.name}</b>
                <small>
                  {range
                    ? "Per cooking day"
                    : online
                      ? f.paid + " booked"
                      : f.paid + " committed · " + f.held + " held"}
                </small>
              </div>
            </div>
            {!online && (
              <label>
                Total prepared
                <input
                  type="number"
                  name={"count" + f.id}
                  min={used}
                  max={100000}
                  required
                  defaultValue={rows[index].opening}
                  onChange={(e) => patch({ opening: Number(e.target.value) })}
                />
              </label>
            )}
            <label>
              Online parcels
              <input
                type="number"
                name={"online" + f.id}
                min={used}
                max={online ? 100000 : r.opening}
                required={r.cooking}
                defaultValue={
                  !data.published.includes(m.day) && !r.online_limit
                    ? undefined
                    : r.online_limit
                }
                placeholder="Enter limit"
                onChange={(e) =>
                  patch({ online_limit: Number(e.target.value) })
                }
              />
            </label>
            {online && (
              <>
                <label>
                  Pickup from
                  <input
                    type="time"
                    name={"from" + r.id}
                    required={r.cooking}
                    value={r.pickupFrom}
                    onChange={(e) => patch({ pickupFrom: e.target.value })}
                  />
                </label>
                <label>
                  Pickup until
                  <input
                    type="time"
                    name={"until" + r.id}
                    required={r.cooking}
                    value={r.pickupTo === "24:00" ? "00:00" : r.pickupTo}
                    onChange={(e) =>
                      patch({
                        pickupTo:
                          e.target.value === "00:00" ? "24:00" : e.target.value,
                      })
                    }
                  />
                </label>
              </>
            )}
            <div className="plan-left">
              <b>
                {!r.cooking || r.paused || (range && !r.weekdays.length)
                  ? "Off"
                  : available}
              </b>
              <small>Online left</small>
            </div>
            <div className="row multi switches">
              {(["cooking", "special", "paused"] as const).map((k) => (
                <label className="option capitalize" key={k}>
                  <input
                    type="checkbox"
                    checked={r[k]}
                    onChange={(e) => patch({ [k]: e.target.checked })}
                  />
                  {k}
                </label>
              ))}
            </div>
            {range && (
              <div className="week row multi">
                {week.map((label, i) => {
                  const d = (i + 1) % 7;
                  const on = r.weekdays.includes(d);
                  return (
                    <button
                      key={label}
                      type="button"
                      disabled={!r.cooking}
                      aria-label={f.name + " " + label}
                      aria-pressed={on && r.cooking}
                      onClick={() =>
                        patch({
                          weekdays: on
                            ? r.weekdays.filter((x) => x !== d)
                            : [...r.weekdays, d],
                        })
                      }
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
      <div className="row multi publish">
        {stale && (
          <>
            <span role="alert">
              This menu changed. Reload to discard your edits and see the latest
              version.
            </span>
            <button type="button" className="secondary" onClick={onReload}>
              Reload menu
            </button>
          </>
        )}
        {!stale && !range && !m.published && (
          <>
            <button className="secondary" value="draft">
              Save draft
            </button>
            {!data.published.includes(m.day) && (
              <button formNoValidate value="copy">
                Copy previous menu
              </button>
            )}
          </>
        )}
        <button disabled={stale} className="primary" value="publish">
          {range
            ? "Publish date range"
            : m.published
              ? "Update menu"
              : "Publish menu"}
        </button>
      </div>
    </form>
  );
}
