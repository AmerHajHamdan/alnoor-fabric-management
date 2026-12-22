# Supabase database foundation

This file contains the first PostgreSQL schema migration for Alnoor. It is a development foundation, not a deployed database or a production-ready POS backend.

## Included

- Company, shops, warehouses, employees and shop-scoped membership/permission records.
- Shop-specific POS devices, customers, shared-warehouse stock levels and one open cash session per shop.
- Draft invoices and invoice lines, customer collections, expenses, suppliers and their bills/payments.
- Stock transfers with optional LYD value and paired cash settlements between source/destination shop sessions, customer marketer assignments, return requests and append-only audit events. Reports can filter one or several products and use Saturday–Thursday work weeks.
- Row Level Security policies that scope reads and permitted writes to the authenticated user’s company/shop membership.

## Before connecting the POS

The app currently uses local browser storage. Do not point it at a live business database yet. Sale posting, customer collection, supplier payments, transfer send/receive and cash-session close procedures are drafted here, but need to be applied and reviewed in a disposable Supabase project. Return approval/refunds, authentication, employee onboarding, permission editing and browser integration remain to be implemented.

The first migration restricts direct browser writes to stock balances and customer payments. It provides `post_sale_invoice` to validate and post a draft sale, deduct stock, record stock movements and include immediate payment entries atomically. `record_customer_payment` applies a later payment to the original posted invoice and checks its remaining balance within the selected open shop session. Supplier payments now validate the outstanding balance independently in LYD and USD. Transfer send/receive, paired intershop cash payment and cash-session close are also implemented as server procedures. Closing totals reconcile cash and card amounts by currency without converting LYD and USD; current customer receipts and expenses are LYD, while supplier payments preserve both currencies. Return approval/refund, user provisioning, and browser integration still need implementation before production use.

## Setup

1. Create a Supabase project for Alnoor and keep its credentials outside this repository.
2. Review and apply `supabase-initial-schema.sql` in a disposable development project first.
3. Complete and review the remaining return and user provisioning flows before connecting any client.
4. Configure the browser with only the project URL and publishable/anon key, protected by RLS. Never place a service-role or secret key in browser code or GitHub.
5. Seed only fictional development records until access rules and transaction flows have been verified.

No project URL, key, customer information or real shop transactions are stored in this repository.
