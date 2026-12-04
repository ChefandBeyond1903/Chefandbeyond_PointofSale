# Website → POS sync

Two endpoints the website calls so orders and purchase orders appear in the POS
automatically, under the **Chef and Beyond - Website** store.

Base URL: `https://chefandbeyond-pointof-sale.vercel.app`

Every request needs:

```
Authorization: Bearer <WEBSITE_API_KEY>
Content-Type: application/json
```

Keep the key server-side only (never in browser code). Both endpoints are
**idempotent**: resending the same `orderNumber` / `poNumber` returns the
existing record (`alreadyExists: true`) instead of creating a duplicate, so it is
safe to retry on a timeout.

## 1. Orders — `POST /api/integrations/website/orders`

Call this **after the full card charge succeeds** (not at the $1 authorization).
The POS creates a **paid invoice**, draws the Website store's stock down, and
sends the managers' phones a payment alert.

```json
{
  "orderNumber": "CB-100468",
  "orderDate": "2026-12-01T15:04:00Z",
  "customer": {
    "name": "Giuliano Martins", "company": "Nutre Meals",
    "email": "g@example.com", "phone": "9783278218",
    "street": "23 Upton Street", "city": "Peabody", "state": "MA", "zip": "01970"
  },
  "shipToAddress": "23 Upton Street, Peabody, MA 01970",
  "items": [{ "sku": "UNI-UGF-71H", "quantity": 1, "unitPriceCents": 17539 }],
  "shippingCents": 0,
  "taxCents": 0,
  "taxState": "MA",
  "stripePaymentIntentId": "pi_...",
  "note": "optional"
}
```

- `stripePaymentIntentId` must be the PaymentIntent of the **final, succeeded
  charge** on the same Stripe account. The POS checks it with Stripe: it must be
  paid and its amount must equal **items + shipping + tax** exactly.
- `taxCents` is the tax the website already collected; `taxState` is the 2-letter
  state it was for. The POS does not recalculate it.
- `sku` must match a product in the POS (case-insensitive). Unknown SKUs return
  `422` listing them — add them in the POS and resend.
- Add `"dryRun": true` to validate without creating anything.
- Success: `201 { "sale": { "id": "...", "number": 1234 } }`.

## 2. Purchase orders — `POST /api/integrations/website/purchase-orders`

```json
{
  "poNumber": "PO-CB-100468-A",
  "vendor": "Uniworld",
  "email": "orders@vendor.com",
  "ccBcc": "",
  "poDate": "2026-12-01",
  "terms": "Net 30",
  "shipVia": "",
  "shipTo": "Nutre Meals — Giuliano Martins",
  "shippingAddress": "23 Upton Street\nPeabody, MA 01970",
  "messageToVendor": "Please confirm stock and ship date.",
  "memo": "",
  "orderNumber": "CB-100468",
  "shippingCents": 0,
  "dropShipFeeCents": 0,
  "taxCents": 0,
  "items": [
    { "sku": "UNI-UGF-71H", "name": "Uniworld UGF-71H Gas Fryer", "description": "",
      "quantity": 1, "unitCostCents": 14000 }
  ]
}
```

- `orderNumber` (optional) links the PO to the website order's invoice in the POS.
- Lines are linked to POS products by `sku` when found; unknown SKUs still import.
- Success: `201 { "purchaseOrder": { "id": "...", "poNumber": "..." } }`.
- The PO is created `OPEN` — the POS's own **Preview and send** emails it to the vendor.

## Errors

`401` bad/missing key · `400` invalid body or the card payment doesn't match the
total · `422` unknown SKUs · `409` payment already recorded on another sale ·
`503` integration not configured on the POS.
