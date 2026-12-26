import { Max } from 'class-validator';

/** The upper bound of every money field (EK, VK, prices, budgets, payouts): far above any real price. */
export const MONEY_MAX = 100_000_000;

/** Refuses a typo with extra zeros (or 1e21) before it reaches profit and the pool. */
export const MaxMoney = () => Max(MONEY_MAX, { message: 'Der Betrag ist zu hoch (höchstens 100.000.000 $).' });
