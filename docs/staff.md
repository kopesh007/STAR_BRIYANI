# Counter and kitchen guide

## Hosted online pickup

When today’s menu is unpublished, customers can browse active dishes and photos. Bookings stay closed for that day. Publishing replaces the catalog with the dishes marked **Cooking** for that date.

Open [Admin](https://smartbriyani.vercel.app/admin) and choose **Catalog → Add dish**. Upload a JPEG, PNG or WebP image and check the preview. Enter the dish name, category, price and prep time. For a ₹140 dish, enter 140 in **Price (INR)**. Use **Other** if the dish is outside the three original categories. Keep **Active in catalog** checked, then choose **Add to catalog**. **Edit** uses the same price units and lets you replace a photo.

To offer the dish, select **Daily menu**, choose the service date and check **Cooking** for the new dish. New catalog items start off on existing menus so they do not change an ongoing service. Enter only the number of parcels available online for each dish. Set **Pickup from** and **Pickup until**, then publish or update the menu. For repeat days, choose **Date range** and select the weekdays for each dish.

Use **Cooking** for dishes on the menu and **Special** to feature a dish. Use **Paused** to stop new orders while keeping existing bookings. Active bookings must still fit the dish’s pickup window. If another staff member edits the same day, **Reload menu** discards your unsaved changes and loads the latest version. Review the new quantities and times before reapplying your edits.

If you offer 500 biryanis and someone confirms three, 497 remain online. Adding food to a cart does not reserve it. A customer ordering several dishes can only choose a complete pickup slot that works for every dish.

Keep **Kitchen** visible for updates every five seconds. If a refresh times out, the previous queue stays visible while the app reconnects. Wait for the warning to clear before relying on the displayed totals. Check the service date and open any other date with a booking notice. The newest booking appears first. Choose **Pickup time** for the earliest pickup first. Each ticket shows its dishes and quantities. Use **Start preparing** and **Mark ready** on each ticket. At pickup, match the booking reference and enter the customer's code under **Verify & collect**. Customers can reopen their code from **My orders**.

Open **Reports** and select **Day**, **Week**, **Month** or **Custom**. Pick a date or move between periods with the arrows. Weeks run Monday to Sunday. Use the refresh button to update the totals after a handoff. Sales count collected portions by pickup date in the shop’s time zone. Awaiting pickup, cancelled and missed portions are listed separately. Dishes are ranked by portions sold, including dishes offered with zero sales. Tied dishes share their ranking. Open **Booking details** for the underlying records or an owner CSV export.

These bookings are unpaid. Cancelling a confirmed booking before preparation restores the online balance. Once preparation has started, only return usable portions through **History**.

---

The instructions below apply only to the separate payment-enabled and local simulation environments.

## Open the day

In **/staff → Daily menu**, use **One day** to edit a single date. Enter **Total prepared** and **Online parcels** for each cooking dish. A zero online limit keeps the dish off online sale. In a published menu, changing the prepared total records a signed correction. Use Inventory to record timed batches, waste and counter sales as they happen.

For example, when you prepare 1,000 portions and set 300 online, a paid three-portion order leaves 297 online and 997 physically unallocated. The online target is a maximum. A counter sale can use any stock outside existing holds and commitments. After 700 counter sales, further sales also reduce the online balance. A new batch does not raise the saved online limit. Increase it explicitly if more parcels should go online.

Use **Date range** to repeat a plan. Choose From and Through, enter the amounts per day and switch off Friday for the dishes you skip. The range includes both dates. Review the choices and publish. By default existing service dates are skipped. Replacement must be selected explicitly and always skips closures and days with attempts or stock movements. Adjust a one-off exception with One day. Verify the selected date and weekly exclusions on the customer screen.

## Protect the same stock at both counters

Use **Record walk-in sale** immediately for every external sale. Choose the dish, check the free count, enter portions and record once. Repeat for each dish. This deduction never charges the customer. An unrecorded counter sale is invisible online. If a point of sale is connected later, reconcile reference IDs before making a manual entry.

Use Inventory for additional batches, waste and signed corrections. Enter a ready time for a later batch. Give a reason for a correction. Record an opposite movement to correct a mistake. Leave paid and held portions alone. A held portion is protected, even when the browser has closed.

## Work in collection order

Kitchen lists paid tickets by promised time. Check the name, reference, dishes, quantities and window. Select **Start preparing**, then **Mark ready** only once packed. Ask the customer to show the one-time code. Enter it and select **Verify & collect**. A second handoff is blocked. A manager must verify identity and record a reason for a lost code. Never record a code in a note.

## Shortages and exceptions

Pause the dish or pause bookings immediately. Review pending holds and paid commitments. Contact affected customers through the order update workflow. Use a delay update if preparation is running late. Never substitute or reschedule without agreement. For an unfulfillable ticket, confirm cancellation with a reason. This requests a full refund. Return cancelled portions only if every portion is still usable. Otherwise leave the allocation consumed. Do not record the same food again as waste.

An unresolved payment is never permission to hand out food. Have the customer use **Check status** or **My orders**. Never ask for a second payment during verification. Review Exceptions and system alerts. Escalate gateway or refund failures to the owner with the reference. A refund is final only when the status says refunded.

## Close

Review outstanding orders, missed pickups after the window ends, rejected sales, waste, money and refunds. Resolve discrepancies with documented corrections. Pause new bookings during an emergency closure. Confirm the next service date has its own draft. Leftovers, holds and orders never roll into a new opening count.
