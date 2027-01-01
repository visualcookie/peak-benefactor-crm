# Provisionssatz per KW Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Management sets the Provision rate for the running KW; it holds for that KW and later ones, past KW keep theirs.

**Architecture:** Rates per KW live in `settings` (`provision.<Monday>` → tenths of a percent). Pure helpers in
`src/domain/rules.ts` pick a sale's rate by its KW (`paidAt`, else `createdAt`); pool and Auswertung use them.

**Tech Stack:** NestJS, Drizzle (SQLite), React (TanStack Query), node:test.

**Spec:** `docs/superpowers/specs/2027-01-01-provision-rate-design.md`

## Global Constraints
- Default rate 25 % (`DEFAULT_PROVISION_RATE = 250`, tenths). Range 0–1000.
- Only the running KW (Berlin) can be set; the server picks the week, the client never sends one.
- German UI, English code; relative imports end in `.js`; one activity line per change (kind `settings`).

## Review Focus
- A sale paid in an earlier KW but delivered after a rate change keeps the old rate (pool test).
- Two changes in the same KW: the second overwrites (API test).
- A sale without `paidAt` uses `createdAt`'s KW (rules test).
- Salesmen can't set the rate (API 403 on PUT /api/settings already covered).
- The pool the client saw must still match on payout (unchanged check uses the same rates).

---

### Task 1: Domain helpers
**Files:** Modify `src/domain/rules.ts`, `src/domain/report.ts`; Test `test/rules.test.ts`, `test/report.test.ts`
- `export const DEFAULT_PROVISION_RATE = 250;` replaces `PROVISION_RATE`.
- `export type ProvisionRates = { weekStart: string; rate: number }[];`
- `export function provisionRateFor(week: string, rates: ProvisionRates): number` — rate of the latest entry with
  `weekStart <= week`, else default.
- `export const saleWeek = (s: { paidAt: string | null; createdAt: string }) => weekStart(new Date(s.paidAt ?? s.createdAt))`.
- `PoolSale` gains `paidAt`, `createdAt`; `computePool(sales, rates: ProvisionRates = [])`: pool =
  `floor100(Σ profit × rate / 1000)`.
- `provisionBySale(sales, payouts, rates = [])`; `ReportInput.provisionRates?: ProvisionRates`.
- Tests: `provisionRateFor` (none → 250; change in W applies to W and later, not before); mixed pool
  (sale KW 1 at 25 %, sale KW 2 at 30 %); `provisionBySale` open sale uses its KW's rate.

### Task 2: Settings and API
**Files:** `src/settings.service.ts`, `src/admin.controller.ts`, `src/payouts/payouts.service.ts`,
`src/report/report.service.ts`, `src/import/import-all.ts` (unchanged call, default); Test `test/api.test.ts`
- `SettingsService.provisionRates(): Promise<ProvisionRates>` (sorted), `setProvisionRate(week, rate, db)`.
- `GET /api/settings` → `provisionRate: { rate, from }`; `PUT /api/settings` `provisionRate` (int 0–1000) → running KW.
- Payouts and report pass the rates; `GET /api/provision` adds `rate`.
- Tests: set 300 → GET shows `{ rate: 300, from: <this Monday> }`, pool of a delivered sale this KW is 30 %;
  a sale paid in an earlier KW (via env `SYSTEM_START`-independent `paidAt` update) stays at 25 %; 1001 → 400.

### Task 3: Web
**Files:** `web/src/lib/api.ts`, `web/src/pages/SalaryRatesDialog.tsx`, `web/src/pages/Accounting.tsx`
- `Settings.provisionRate: { rate: number; from: string }`. The dialog gets a "Provisionssatz" field (%, one decimal),
  hint "Gilt ab {kwLabel(from)} und für alle folgenden KW; frühere KW behalten ihren Satz."; only a changed value is sent.
- Verify: `npm run typecheck` (or the web build) passes.
