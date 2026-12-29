"use client";
import { shopName } from "../lib/brand";
import { useState } from "react";
import { Scissors, RotateCcw } from "lucide-react";
import { calendar, money, reference, type Ticket } from "../lib/types";
import { Star } from "./ui";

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
  const order = reference(ticket.id);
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
            onClick={() => {
              if (detached) print((n) => n + 1);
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
              <b>
                {ticket.outcome === "unpaid"
                  ? "Unpaid"
                  : demo
                    ? "Test paid"
                    : "Paid"}{" "}
                {money(ticket.total, {
                  ...ticket.snapshot,
                  currency: ticket.currency,
                })}
              </b>
            </div>
            <div className="slip-code">
              One-time pickup code
              <strong className="code">{ticket.code}</strong>
              <span>Show this at the counter</span>
            </div>
            <div className="slip-row between">
              <b>{calendar(ticket.day)}</b>
              <b>{windowLabel}</b>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
