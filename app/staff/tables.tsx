export type Report = Record<string, Record<string, string | number | null>[]>;
export function Table({ rows }: { rows: Report[string] }) {
  if (!rows.length) return <p>No records for this period.</p>;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {Object.keys(rows[0]).map((k) => (
              <th key={k}>{k.replaceAll("_", " ")}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {Object.values(r).map((v, j) => (
                <td key={j}>{v ?? "—"}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function saveCsv(data: Report) {
  const esc = (v: unknown) =>
    '"' +
    String(v ?? "")
      .replace(/^[=+@\-\t\r]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  const csv = Object.entries(data)
    .map(([section, rows]) =>
      [
        section,
        Object.keys(rows[0] || {})
          .map(esc)
          .join(","),
        ...rows.map((r) => Object.values(r).map(esc).join(",")),
      ].join("\r\n"),
    )
    .join("\r\n\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(["\ufeff" + csv], { type: "text/csv" }),
  );
  a.download = "smart-biryani.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}
