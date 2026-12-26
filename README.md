# Sama Lingerie admin and store guide

## Live hosting

The store runs at https://sama-lingerie.pages.dev on Cloudflare Pages, with its API, database, photos and backups in the Supabase project `sama-store`. Netlify only redirects old links and can be removed once shared receipt links have expired (7 days after the switch on 2026-12-22). Netlify steps below are historical. Current deployment instructions are in [HOSTING.md](HOSTING.md).

- **Website changes:** push to `main`. Cloudflare builds with `node deploy-stage.mjs` and publishes automatically.
- **API changes** (`netlify/`, `sales.js`, `supabase/functions/`): also run `node cloudflare-migration/stage-edge.mjs <dir>`, then `supabase functions deploy sama --use-api --no-verify-jwt --workdir <dir>`.
- **Tests:** `npm ci`, then `npm test` on Node 24 or newer.


The [public storefront](https://sama-lingerie.pages.dev/) is bilingual. The private staff dashboard uses the existing staff link or the **Sama Staff** home-screen icon. On a phone, tap **Menu** to switch sections. The account role determines which sections are available.

## Accounts and permissions

| Role | What it can do |
| --- | --- |
| Employee | Use the in-store register and scanner, view their own daily and monthly sales totals and same-day receipts, check online orders and stock, and maintain barcodes. Item discounts require access from an admin. |
| Admin | Use all employee tools, edit the storefront, change stock and prices, manage online orders, open store reports and invoices, and manage employee accounts. |
| Superadmin | Use all admin tools, add and revoke admin accounts, reset staff passwords, review account changes, run or download backups, restore recent deletions, and inspect operational status. |

### Activate Superadmin

1. Sign in as **admin1** through the private staff link.
2. Open **Settings → Activate Superadmin**. Enter the current admin1 password and create a separate password of at least 16 characters.
3. Sign out and sign back in as **superadmin**. Open **Menu → Superadmin** on a phone, or choose **Superadmin** from the desktop sidebar.

Activation is a one-time setup. Passwords are hashed. Use **Settings → Staff accounts → Set password** to issue a new password, which signs the affected account out on its other devices. Account revocation ends sessions immediately and retains historical sales attribution. The Superadmin account itself is protected from deletion. Save its unique password in your password manager.

## Checkout

1. Scan the item. A handheld USB or Bluetooth scanner works anywhere on the Checkout screen without tapping the search box first, also when the computer keyboard is set to Arabic. On a phone, tap **Scan QR or barcode** and allow camera access, or use photo scanning when the label is already in the photo library. You can also type a name, code, or serial number. A short beep means the item was added. Two low tones mean a problem, such as an unknown code or an item that is out of stock, and the message under the search box says which. **Scan sound** turns the beeps on or off on that device. After a payment, scanning the next item closes the receipt and starts a new sale.
2. Review the basket. Adjust quantities or remove lines before taking payment. Use **Refresh prices and stock** when the register reports a change.
3. Enter the cash received in US dollars, in Lebanese pounds, or part in each, or use an exact-payment option. Review the change due, choose whether it is given in dollars or pounds, and complete payment once. Stock decreases when payment is recorded. **Whish Money** is shown as coming soon and cannot be selected yet.
4. In the receipt dialog, use **Print receipt**, **Download PDF**, or **Download TXT**. Select the matching 80 mm or 58 mm roll on the print page. The receipt shows the employee account name, or **Sama Lingerie** for admin and Superadmin sales.
5. To share a receipt, enter the customer's WhatsApp number, tap **Prepare WhatsApp**, review the message, and send it in WhatsApp. The customer link expires after seven days.

**Exchange rate.** An admin sets how many Lebanese pounds equal $1 under **Settings → Exchange rate**, or with **Change** beside the rate at the checkout. Until a rate is set the checkout takes dollars only. Prices and reports stay in dollars. Pound amounts move in LBP 1,000 steps: the amount due rounds up and change rounds down. Each receipt keeps the rate it was paid at, and the store report shows the dollars and pounds taken for the selected period.

Admin and Superadmin can add item discounts. Employees can apply them after an admin enables **Allow discounts** for their account. Employee discounts appear in the admin sales alerts. **Order sound** enables an audible alert while the dashboard is open.

## Sales

| View | Use |
| --- | --- |
| Today and this month | The checkout totals show paid sales for the signed-in operator. They follow the Beirut calendar. |
| Today's invoices | Employees can open their own receipts from the current day. Admins and Superadmin can review store invoices and the operator who recorded each one. |
| Store report | Choose a day, month, or year. Review totals, the monthly breakdown, and the month's best-selling product. |
| Open drafts and discount alerts | Admins can see saved open sales and recent employee discounts from the Sales section. |

## Stock

- Search for a product by name or barcode. The stock list distinguishes on-hand, held, and available stock.
- Admins can tap **Scan to restock** or open an item, enter the number of units to add, and save. The number entered adds to the existing stock. Enter the first count for a new product before selling it.
- Open the product's register item settings to set a barcode or serial, and tap **Print QR labels**. A product counted by size and color gets one label for each size and color, so one scan adds that exact piece. Choose how many of each to print, or one for every piece in stock, on a label printer or an A4 sheet. A piece that already carries its own serial or barcode can use that instead: enter or scan it under **A code for each size and color**. Two items can never share a code. When a scan matches nothing, an admin can tap **Link this code to an item** at the checkout and choose the item. Cost price is optional and visible to authorized staff with admin privileges. The selling price is used at checkout.
- Tap **Count by size & color** on a product to count each size and color. From then on the shop and the register only sell what is left of that size and color, and new units are added per size. Products that were not counted this way keep selling by their total. If a size or color is removed from a product, its counted units stay visible to staff until they are set to 0.
- **Low stock** marks products at or below the alert level and shows a number beside **Stock**. Set the usual levels under **Low-stock alerts**, or a different level for one product in **Alert at**. The dashboard checks when it opens, after sales and order changes, and every five minutes. Hidden, paused and uncounted products are skipped.
- Check the quantity after any manual stock adjustment. Online reservations and paid counter sales share the same inventory.

## Online orders

- Use **Orders** to search or browse by status. Staff can check customer details and status.
- Admins confirm, deliver, or cancel orders. A new order reserves available stock. Confirmation records the stock deduction, and cancellation releases a hold or returns the deducted quantity according to the order state.
- Admins record returns with **Return items**, on a delivered order or on an invoice in **Sales**. Choose the units, the money given back (never more than was paid; the delivery fee is not included), and whether the items go back in stock. The original sale stays unchanged, and store report totals subtract refunds on the day they were given. An individual cashier's own sales totals do not change.
- Open **Send WhatsApp confirmation** from a confirmed order to review and send the bilingual message. Use the invoice and copy controls on the order when needed.

## Storefront editor

| Section | How to use it |
| --- | --- |
| Products | Add, duplicate, reorder, edit or delete products. Set the English and Arabic names and descriptions, category, selling price, sale price, photos, sizes, tags and visibility. Use the size **Add** control on mobile. Add a custom colour using its swatch and names. Check the Save indicator before leaving. |
| Categories | Add and reorder bilingual category labels. Move products to a different category before deleting a category that still contains products. |
| Offers | Edit offer cards and their destination categories. Products on sale appear automatically when the old price is higher than the current price. |
| About | Edit bilingual About content, story, photos and values. |
| Website text | Search for public labels, headings and messages. Edit English and Arabic independently. Clear an override to return to its default and preserve placeholders like `{order}`. Choose a destination category for each **Shop by collection** link. |
| Settings → Delivery fee | Enter a USD amount, zero for free delivery or a blank amount when the fee is to be confirmed. The configured Saida threshold still applies. |
| Settings → Store contact links | Enter the store WhatsApp number with its country code, and the Instagram username or full Instagram profile URL. Tap **Publish contact links**. The homepage, About page, cart and order-success WhatsApp links use the saved store number. Messages to customers still use those customers' numbers. |
| Settings → Catalogue export and import | Export a portable catalogue JSON. Use Import only when you intend to replace the current catalogue. The seed reset replaces the catalogue with the packaged defaults after typing `RESET`. |

If another session publishes first, the dashboard may ask you to reload. Copy any pending text edits before reloading so you can apply them to the latest catalogue.

## Superadmin and backups

### Run and download a backup

1. Open **Superadmin → Store backups**.
2. Tap **Back up now** whenever you want a fresh recovery point. Use **Refresh** to check its status. A completed job shows **Ready**.
3. Select a backup by its Beirut date and time. **Download store data** saves the selected data as compressed JSON (`.json.gz`). Use **Archived photo** to download an uploaded image from that backup.

Backups run once a day at 01:00 UTC, scheduled in Supabase by `cloudflare-migration/schedule.sql`. The dashboard lists the last 30 days. Private snapshots copy the published catalogue, stock, orders, register sales, persistent application settings, staff account records and dashboard-uploaded photos. Offline exports contain staff account details suitable for recreation and omit password hashes, signing secrets and sessions. Treat exports as private because they contain order and customer information. Code, hosting configuration and externally hosted photos have their own recovery paths. Identical uploaded photo versions share an archived copy.

### Recover a single product

Find it under **Superadmin → Recently deleted products** and tap **Restore** within 48 hours. Its original product identity, colours, category details and retained stock record are reused. This makes the product available to the catalogue again with its former visibility settings. Check stock and pricing before advertising it.

### Restore a catalogue from a backup

Select the date, open **Restore this catalogue**, type `RESTORE`, and confirm. This replaces the published catalogue, offers, text and contact settings. Current paid sales, orders, inventory counts and staff access are kept. The restore saves a **Before restore** catalogue recovery point first and brings back archived photos that the selected catalogue references when those uploads are missing. Existing photo files are kept.

Whole-store disaster recovery is a separate maintenance operation. Restore and validate data in an isolated site first. The dashboard deliberately offers a catalogue restore because rewinding live financial and inventory records can roll back paid transactions. Continue keeping an offline copy of business exports for failures that affect the hosting account itself. See [the independent backup runbook](ops/backup/README.md) for encrypted off-site backups and an isolated recovery drill. The new backup center verifies archived photos, shows a catalogue restore preview and warns about stale internal backups.

### Diagnose a problem

**Store diagnostics** shows the data backend, the deployed version, last catalogue publish, stock records and last successful backup. **Recent staff account changes** shows who created, reset or revoked access and who changed discount permissions.

- If a backup shows **Failed** or **Interrupted**, try **Back up now** and record the timestamp and deployment ID if it fails again.
- If a feature stops working after a code deployment, check the matching Netlify Function logs and the last known working deploy. Restoring a Netlify deploy changes code and static assets, separately from store data.
- If a photo or text edit seems stale, confirm the Save indicator and refresh the public page. Use **View site** from the dashboard to check the published result.
- Never share passwords, cookie values, private receipts or full exports when reporting a problem.

## Developer notes

| Area | Files or service |
| --- | --- |
| Public storefront | `index.html`, `about.html`, `shop.js`, `copy.js`, `styles.css`, `shop.css` |
| Private dashboard | `admin/index.html`, `admin/admin.js`, `admin/register.js`, `admin/owner.js` |
| Application APIs | `netlify/functions/` and shared code in `netlify/lib/` |
| Storage | Supabase when `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` are configured, otherwise Netlify Blobs. Backups use the private site-scoped `sama-private-backups` Blob store on both backends. |
| Backup schedule and worker | `backup-schedule.mjs` enqueues the published site's scheduled jobs. `backup-background.mjs` copies data and uploaded media. |
| Site staging | `deploy-stage.mjs` stages the public files and preserves the existing private staff path. Configure `SAMA_ADMIN_PATH` across deployments. |

Run `npm ci`, then `npm test`. Use `node deploy-stage.mjs` to build `dist-site` and a linked Netlify CLI session to preview or deploy. Production-only scheduled jobs do not run on deploy previews. Use an isolated backend for development so test orders, stock changes and account operations cannot affect the store.

Platform references: [Netlify Scheduled Functions](https://docs.netlify.com/build/functions/scheduled-functions/) and [Netlify Blobs](https://docs.netlify.com/build/data-and-storage/netlify-blobs/).

## New management features

- **Superadmin → Two-factor authentication:** enroll an authenticator manually using the setup key, verify its six-digit code, and immediately save the eight one-time recovery codes. Enrollment and disabling require the current password. Existing sessions are revoked when the setting changes. A lost authenticator requires an unused recovery code.
- **Checkout:** unsaved non-customer draft items are stored locally for the signed-in cashier. A reconnect or refresh reconciles against the server version. Conflicting drafts are offered for download rather than automatically replayed. Payment still requires server confirmation.
- **Sales → Business management:** record operating expenses and supplier receipts (received stock is added atomically), inspect POS cost/profit estimates and future inventory movements. Profit excludes online sales and is marked incomplete if any sale lacks historical purchase cost. Stock movement history begins with this release; old operations are not reconstructed.
- **Shop:** category filters, bilingual search, size, availability, sale and price sorting; customers can share a link opening an individual product. New orders issue a private tracking code showing only order number and status. Existing orders continue using WhatsApp confirmation.
- **CI:** GitHub checks run unit/integration tests and stage the storefront. Off-site backup automation is intentionally a private-workflow template, not active in the public repository.
