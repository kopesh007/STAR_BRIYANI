"use client";
import { shopName } from "../lib/brand";
import { useState } from "react";
import { Download, RotateCcw, Scissors } from "lucide-react";
import { calendar, money, reference, type Ticket } from "../lib/types";
import { Star } from "./ui";

function receiptImage(
  order: string,
  payment: string,
  code: string,
  date: string,
  windowLabel: string,
) {
  const canvas = document.createElement("canvas");
  canvas.width = 900;
  canvas.height = 550;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Receipt image unavailable");

  // Draw the detached paper at a fixed resolution for a readable code on any device.
  ctx.fillStyle = "#fffef8";
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(900, 0);
  ctx.lineTo(900, 536);
  for (let x = 900; x > 0; x -= 30) {
    ctx.lineTo(x - 15, 550);
    ctx.lineTo(x - 30, 536);
  }
  ctx.closePath();
  ctx.fill();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#c93418";
  ctx.font = "bold 62px Georgia, serif";
  ctx.fillText(shopName, 450, 80, 800);

  ctx.fillStyle = "#34231f";
  ctx.font = "bold 34px monospace";
  ctx.textAlign = "left";
  ctx.fillText(order, 48, 167, 376);
  ctx.fillText(date, 48, 476, 290);
  ctx.textAlign = "right";
  ctx.fillText(payment, 852, 167, 420);
  ctx.fillText(windowLabel, 852, 476, 486);

  ctx.strokeStyle = "#ad9a85";
  ctx.lineWidth = 2;
  ctx.setLineDash([9, 8]);
  for (const y of [212, 429]) {
    ctx.beginPath();
    ctx.moveTo(48, y);
    ctx.lineTo(852, y);
    ctx.stroke();
  }

  ctx.textAlign = "center";
  ctx.font = "bold 29px system-ui, sans-serif";
  ctx.fillText("One-time pickup code", 450, 253);
  ctx.font = "bold 100px monospace";
  ctx.fillText(code, 450, 324, 780);
  ctx.font = "26px system-ui, sans-serif";
  ctx.fillText("Show this at the counter", 450, 394);
  return canvas.toDataURL("image/png");
}

export function PickupReceipt({
  ticket,
  demo,
  windowLabel,
}: {
  ticket: Ticket;
  demo: boolean;
  windowLabel: string;
}) {
  const [detached, tear] = useState(false);
  const [feed, print] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const order = reference(ticket.id);
  const date = calendar(ticket.day);
  const payment =
    (ticket.outcome === "unpaid" ? "Unpaid" : demo ? "Test paid" : "Paid") +
    " " +
    money(ticket.total, { ...ticket.snapshot, currency: ticket.currency });

  async function saveReceipt() {
    if (!ticket.code) return;
    setSaving(true);
    setSaveMessage("");
    try {
      const image = receiptImage(
        order,
        payment,
        ticket.code,
        date,
        windowLabel,
      );
      const filename = `smart-biryani-${order}.png`;
      if (navigator.share && navigator.canShare) {
        const bytes = Uint8Array.from(atob(image.split(",")[1]), (byte) =>
          byte.charCodeAt(0),
        );
        const files = [new File([bytes], filename, { type: "image/png" })];
        if (navigator.canShare({ files })) {
          try {
            await navigator.share({ files });
            return;
          } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError")
              return;
          }
        }
      }
      const link = document.createElement("a");
      link.href = image;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      setSaveMessage("Receipt download started.");
    } catch {
      setSaveMessage("Couldn’t save the receipt. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="printer" aria-label="Pickup receipt">
      <div className="printer-case">
        <div className="printer-panel between">
          <span>
            <i />{" "}
            {ticket.outcome === "unpaid"
              ? "Booking confirmed"
              : demo
                ? "Test payment"
                : "Payment received"}
          </span>
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              if (detached) print((n) => n + 1);
              setSaveMessage("");
              tear(!detached);
            }}
          >
            {detached ? (
              <>
                <RotateCcw size={15} /> Replay
              </>
            ) : (
              <>
                <Scissors size={15} /> Tear off
              </>
            )}
          </button>
        </div>
        <div className="paper-slot" />
      </div>
      <div className="paper-path" key={feed}>
        <div className="paper-feed">
          <div className={"pickup-slip" + (detached ? " detached" : "")}>
            <div className="slip-title">
              <Star size={19} /> {shopName}
            </div>
            <div className="slip-row between">
              <b>{order}</b>
              <b>{payment}</b>
            </div>
            <div className="slip-code">
              One-time pickup code
              <strong className="code">{ticket.code}</strong>
              <span>Show this at the counter</span>
            </div>
            <div className="slip-row between">
              <b>{date}</b>
              <b>{windowLabel}</b>
            </div>
          </div>
        </div>
      </div>
      {detached && (
        <div className="receipt-save">
          <button
            className="secondary"
            type="button"
            disabled={saving}
            onClick={saveReceipt}
          >
            <Download size={17} /> Save receipt
          </button>
          {saveMessage && <small role="status">{saveMessage}</small>}
        </div>
      )}
    </section>
  );
}
