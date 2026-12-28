# Supabase database foundation

This file contains the first PostgreSQL schema migration for Alnoor. It is a development foundation, not a deployed database or a production-ready POS backend.

## Included

- Company, shops, warehouses, employees and shop-scoped membership/permission records.
- Shop-specific POS devices, customers, shared-warehouse stock levels and one open cash session per shop.
- Draft invoices and invoice lines, customer collections, expenses, suppliers and their bills/payments.
- Stock transfers with optional LYD value and paired cash settlements between source/destination shop sessions, customer marketer assignments, return requests and append-only audit events. Reports can filter one or several products and use Saturday–Thursday work weeks.
- Row Level Security policies that scope reads and permitted writes to the authenticated user’s company/shop membership.

## Before connecting the POS

The app connects sign-in, shop/warehouse reads, customer files, employees and stock. Sales, returns, transfers, cash, treasury, suppliers, reports and payroll are connected too; see the status below.

The first migration restricts direct browser writes to stock balances and customer payments. It provides `post_sale_invoice` to validate and post a draft sale, deduct stock, record stock movements and include immediate payment entries atomically. `record_customer_payment` applies a later payment to the original posted invoice and checks its remaining balance within the selected open shop session. Supplier payments now validate the outstanding balance independently in LYD and USD. Transfer send/receive, paired intershop cash payment and cash-session close are also implemented as server procedures. Closing totals reconcile cash and card amounts by currency without converting LYD and USD; current customer receipts and expenses are LYD, while supplier payments preserve both currencies. Return approval/refund, user provisioning, and browser integration still need implementation before production use.

## Setup

1. Create a Supabase project for Alnoor and keep its credentials outside this repository.
2. Review and apply `supabase-initial-schema.sql` in a disposable development project first.
3. Complete and review the remaining return and user provisioning flows before connecting any client.
4. Configure the browser with only the project URL and publishable/anon key, protected by RLS. Never place a service-role or secret key in browser code or GitHub.
5. Seed only fictional development records until access rules and transaction flows have been verified.

No customer information or real shop transactions are stored in this repository.

## Browser integration status

- Connected: Supabase sign-in, shop/warehouse reads, customer files, employees with their shops and permissions, items, colours and stock quantities, and POS sales, invoices, collections, returns, transfers, cash sessions, expenses, shop treasuries, suppliers, reports and payroll.
- Customer files: list, add, edit, archive and restore, guarded by `customer.manage` and the row policies. Totals are read from posted database invoices and their payments only; demo POS invoices never appear in them.
- A customer may be linked to a marketer from the `marketers` list, kept through `save_marketer` (`customer.manage`).
- Employees sign in with a number and a numeric code. Only company executives add employees, set shops, roles and permission exceptions, suspend accounts or reset codes. Changes are recorded in `audit_events`.

### Enabling stock (once per project)

Run `supabase-003-inventory.sql` in the SQL Editor after `supabase-002-employee-access.sql`. Management defines items, colours and prices. Management, shop managers and assistants enter quantities for their own warehouse through `record_stock_entry` (permission `inventory.adjust`); every active employee may read quantities in all warehouses. POS sales deduct from these quantities; transfers are still demo.

### Enabling sales and cash (once per project)

Run `supabase-004-sales-cash.sql` in the SQL Editor after `supabase-003-inventory.sql`. The browser can no longer write invoices, payments, expenses or sessions directly; it calls `open_cash_session`, `authorize_session_member`, `record_sale`, `record_collection`, `record_expense` and `close_cash_session`. Prices, invoice numbers and dates (Libya time) are set by the database, and a repeated request is recorded once. Since 018, everyone who works in the shop uses its open session. `sale.discount` is on for everyone who sells and can be refused per employee. The supplier-payment and transfer-payment functions are closed until their screens are connected. Sessions and invoices do not record a POS device yet.

### Enabling returns (once per project)

Run `supabase-005-returns.sql` in the SQL Editor after `supabase-004-sales-cash.sql`, and before publishing the matching `sales.js`. Anyone with `return.request` (cashiers included) asks for a return on an invoice through `request_return`; `return.approve` (manager, assistant, management) decides it through `decide_return`. One approval puts the goods back in the shop's warehouse, lowers what the customer owes on that invoice first, and refunds only the rest from the shop's open session. The invoice discount is shared over the goods. Balances: due = `total_lyd - returned_lyd - (payments - refunded_lyd)`.

### Enabling transfers (once per project)

Run `supabase-006-transfers.sql` in the SQL Editor after `supabase-005-returns.sql`, and before publishing the matching `transfers.js` and `sales.js`. All writes need `inventory.transfer` (manager, assistant, management). `send_transfer` takes the goods out of the source warehouse at once; `receive_transfer`, by the destination shop, records what arrived of every line and adds only that; `cancel_transfer`, by the source shop, returns the goods while the transfer is neither received nor paid. `record_transfer_payment` is recorded by the source shop, which takes the cash, and books it in both shops' open sessions together. A shortage does not change the agreed value. Shops sharing a warehouse cannot transfer to each other. The unused draft, send, receive and payment functions of the first schema are removed.

### Enabling the treasury and suppliers (once per project)

Run `supabase-007-treasury-suppliers.sql` in the SQL Editor after `supabase-006-transfers.sql`, and publish the matching `treasury.js`, `suppliers.js` and `sales.js` right after it: the previous `sales.js` cannot close a drawer once it has run. `close_cash_session` now takes the cash left in the drawer and posts the rest to the shop treasury. Treasury balances, `record_treasury_move`, `record_supplier_payment` and `cancel_supplier_payment` need `treasury.manage` (management, or granted by name). Suppliers and `record_supplier_bill` need `supplier.manage`. Neither side of a treasury can go below zero through a payment or withdrawal. Record each shop's opening balance as a deposit first.

### Enabling reports (once per project)

Run `supabase-008-reports.sql` in the SQL Editor after `supabase-007-treasury-suppliers.sql`, then publish `reports.js`. It adds one read-only function, `sales_report`, which needs `reports.view` in every shop asked for (management, manager, assistant, accountant).

### Enabling payroll (once per project)

Run `supabase-009-payroll.sql` in the SQL Editor after `supabase-008-reports.sql`, then publish `payroll.js` and `treasury.js`. Browsers have no direct access to the two payroll tables. `payroll_month` needs `payroll.view`; `set_employee_salary`, `record_payroll_adjustment` and `cancel_payroll_entry` need `payroll.edit`; paying an advance or a salary, or cancelling one, also needs `treasury.manage`. All three belong to management unless granted by name. Balances carry from month to month, and treasury movements never name the employee.

### Enabling receipts (once per project)

Run `supabase-010-receipts.sql` in the SQL Editor after `supabase-009-payroll.sql`, then publish `receipts.js`, `sales.js` and `styles.css`. Each shop's phone, address, closing line and printer address are read by its employees and saved through `save_shop_receipt` (`shop.settings`: management, manager, assistant). Only private network addresses are accepted.

The receipt is drawn as a 576-dot picture and posted by the browser straight to the printer (`/cgi-bin/epos/service.cgi`, ePOS-Print XML); Supabase takes no part. On the printer: ePOS-Print on, device id `local_printer`, fixed IP address. On the devices:

- Windows, Mac, Android: Chrome or Edge 142 or later calls the printer over http after the user allows local network access.
- iPad, iPhone (and any Safari or Firefox): the printer is called over https, so its self-signed certificate must be installed and trusted on the device.
- Any computer with Epson's driver can use the system print window instead.

### Enabling product pictures (once per project)

Run `supabase-011-product-images.sql` in the SQL Editor after `supabase-010-receipts.sql`, then publish `inventory.js`, `sales.js` and `styles.css`; the new scripts read `products.image_path`, so the SQL must come first. It creates the public Storage bucket `product-images` (JPEG only, 400 KB at most) and lets company executives add and delete files under their own products. The browser shrinks a photo to 520 pixels before sending it. A replaced picture is deleted; a file left behind by a lost connection does no harm.

### Enabling shops, purchase prices and customer import (once per project)

Run `supabase-012-setup-costs-opening.sql` in the SQL Editor after `supabase-011-product-images.sql`, before publishing the scripts, which read the new columns. Shops and warehouses are then written only through `save_shop` and `save_warehouse`. Purchase prices live in `product_costs`; each sale line keeps the price of its day in `invoice_line_costs`, which no browser can read. `profit_report` needs `profit.view`. `import_customers` and `set_opening_balance` are for company executives; an opening balance is an invoice of kind `opening`, without goods or a cash session, and it is collected with `record_collection`.

### Enabling customer tags and marketers (once per project)

Run `supabase-013-customer-tags.sql` in the SQL Editor after `supabase-012-setup-costs-opening.sql`, before publishing the scripts, which read `customers.tags`, `customers.marketer_id` and `marketers`. Marketers are not employees and have no account; `customers.marketer_user_id` is no longer used.

### Enabling a discount while collecting (once per project)

Run `supabase-014-collection-discount.sql` in the SQL Editor after `supabase-013-customer-tags.sql`, before publishing the scripts. `record_collection` takes an optional discount (needs `sale.discount`); it lowers the invoice total, and only the money received enters the drawer. It is refused on an invoice that has a return.

### Enabling items and quantities from Excel (once per project)

Run `supabase-015-stock-import.sql` in the SQL Editor after `supabase-014-collection-discount.sql`, before publishing the scripts. `import_products` is for management; `import_stock` needs `inventory.adjust` and records all the quantities of a file or none, each through `record_stock_entry`.

### Before opening day (once per project)

Run `supabase-016-launch.sql` in the SQL Editor after `supabase-015-stock-import.sql`, before publishing the scripts. It closes `create_company`, makes the change log readable by management only and writable by the database only, and lets management download a copy of all tables. Then turn off **Allow new users to sign up** under Authentication; employees are still added from the app. The downloaded copy does not replace project backups.

### Customer deposits (once per project)

Run `supabase-017-customer-deposits.sql` in the SQL Editor after `supabase-016-launch.sql`, before publishing the scripts. It adds money a customer leaves with the shop before buying: the deposit enters the open drawer on that day, and using it later pays an invoice with the method `deposit` without touching a drawer. Whoever may collect payments may take a deposit; handing money back needs the permission to approve returns.

### Open session for the whole shop (once per project)

Run `supabase-018-open-session-for-all.sql` in the SQL Editor after `supabase-017-customer-deposits.sql`, before publishing the scripts. Everyone who works in a shop uses its open cash session without being added to it. Their own permissions still decide what they may do.

### New customer while selling (once per project)

Run `supabase-019-customer-at-sale.sql` in the SQL Editor after `supabase-018-open-session-for-all.sql`, before publishing the scripts. `create_sale_customer` lets whoever may sell add a customer (name, phone, area) to that shop, and refuses a phone already used there. Changing customers still needs `customer.manage`.

### Returns without approval (once per project)

Run `supabase-020-return-at-once.sql` in the SQL Editor after `supabase-019-customer-at-sale.sql`, before publishing the scripts. Whoever has `return.request` completes a return in one step through `record_return`. `return.approve` now only decides who may hand a customer's deposit back.

### Another price for one sale (once per project)

Run `supabase-021-price-for-one-sale.sql` in the SQL Editor after `supabase-020-return-at-once.sql`, before publishing the scripts. A line sent to `record_sale` may carry its own `unit_price` (needs `sale.discount`); the invoice line keeps the item's own price in `list_price_lyd`.

Run `supabase-022-short-employee-codes.sql` in the SQL Editor after `supabase-021-price-for-one-sale.sql`, deploy both Edge Functions below, then publish the scripts. Employee codes are 4 to 8 digits. Supabase itself accepts no password under 6 characters, so the functions store a long password made from the code and a key that stays in the database (`employee_code_key`). Five wrong codes stop the account for 15 minutes, ten for an hour, and every five after that for a day; a new code from management opens it again. Codes set before 022 keep working until they are changed.

Run `supabase-023-sell-below-zero.sql` in the SQL Editor after `supabase-022-short-employee-codes.sql`, before publishing the scripts. A sale is no longer refused when the recorded stock is zero or too low; the balance goes below zero until a count or a receipt corrects it. Transfers still need enough stock.

Run `supabase-024-item-categories.sql` in the SQL Editor after `supabase-023-sell-below-zero.sql`, before publishing the scripts. Management groups items into categories, which shorten the item lists. Whoever sells in a shop may correct a customer's name, phone and area.

### Enabling employee sign-in (once per project)

1. Run `supabase-002-employee-access.sql` in the SQL Editor.
2. Create an Edge Function named exactly `manage-employee` from `supabase/functions/manage-employee/index.ts`, and leave JWT verification on. Its keys are provided by Supabase; do not paste any.
3. Create an Edge Function named exactly `employee-sign-in` from `supabase/functions/employee-sign-in/index.ts`, and leave JWT verification on: the page's publishable key is enough to call it before anyone is signed in.
4. In Authentication settings, turn off public sign-ups. Accounts are created by the function only.

Employee numbers map to `emp-<number>@staff.alnoor.invalid`, an address that can never receive mail. Lost codes are reset by management, not by email.

- Receipt printing has not been tried on a real printer yet.
- The Supabase browser library is pinned to an exact version in `index.html`. Its build declares a global named `supabase`, so app scripts must not declare that name.

## Web page hosting

The page is served by the Cloudflare Worker `alnoor-app` at `https://app.nourtextiles.com`, from the files that `.assetsignore` lets through; `wrangler.jsonc` holds the settings and `_headers` the response headers. `manage-employee` accepts calls only from the addresses in its `ALLOWED_ORIGINS`: deploy the function again after changing them.

## Saving it on an iPad

In Safari: Share, then Add to Home Screen, with Open as Web App on. It opens without the browser's bars and asks for sign-in once, because its storage is separate from Safari's. `app.webmanifest` and `icon-*.png` belong to the real page, `app-test.webmanifest` and `icon-test-*.png` to the test copy; `supabase-startup.js` picks them by address.

## Test copy

`https://test.nourtextiles.com` is the same page with a teal bar that says «نسخة تجريبية». It uses its own Supabase project and made-up data, so nothing done there reaches the real records. `supabase-startup.js` picks the project by the page address.

- Push a change to the `test` branch first: Cloudflare publishes it to the test copy (Worker `alnoor-test`). Merge it into `main` only after it works there and the change is approved.
- Run a new SQL file in the test project first, then in the real one.
- To build the test project from nothing: run the numbered SQL files in order, add one user under Authentication, run `supabase-test-data.sql`, and deploy both Edge Functions. The data file refuses to run where a company already exists.
- A free project pauses after a week without use. Open it in the Supabase dashboard and press Restore.
