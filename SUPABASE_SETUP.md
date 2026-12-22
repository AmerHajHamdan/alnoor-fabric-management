# Supabase database foundation

This folder contains the first PostgreSQL schema migration for Alnoor. It is a development foundation, not a deployed database or a production-ready POS backend.

## Included

- Company, shops, warehouses, employees and shop-scoped membership/permission records.
- Shop-specific POS devices, customers, shared-warehouse stock levels and one open cash session per shop.
- Draft invoices and invoice lines, customer collections, expenses, suppliers and their bills/payments.
- Stock transfers, return requests and append-only audit events.
- Row Level Security policies that scope reads and permitted writes to the authenticated user’s company/shop membership.

## Before connecting the POS

The app currently uses local browser storage. Do not point it at this schema yet. Implement and review transactional server operations first, especially sale posting with atomic stock deduction, customer collection with balance checks, transfer send/receive, return approval/refund, and cash-session close. These operations must write their stock, cash, invoice and audit effects together. Authentication, employee onboarding and permission editing also need a real admin flow.

The first migration restricts direct browser writes to stock balances and customer payments. It provides `post_sale_invoice` to validate and post a draft sale, deduct stock, record stock movements and include immediate payment entries atomically. `record_customer_payment` applies a later payment to the original posted invoice and checks its remaining balance within the selected open shop session. Transfer send/receive, return approval/refund, and cash-session close still need equivalent transactional RPCs before production use.

## Setup

1. Create a Supabase project for Alnoor and keep its credentials outside this repository.
2. Review and apply `migrations/0001_initial_schema.sql` in a disposable development project first.
3. Add the transactional RPCs and user provisioning flow before connecting any client.
4. Configure the browser with only the project URL and publishable/anon key, protected by RLS. Never place a service-role or secret key in browser code or GitHub.
5. Seed only fictional development records until access rules and transaction flows have been verified.

No project URL, key, customer information or real shop transactions are stored in this repository.
