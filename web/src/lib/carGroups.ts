import { CAR_GROUPS, type CarGroup, carGroup } from '../../../src/domain/rules.ts';
import type { Tone } from '../ui/display.tsx';
import type { Category } from './api.ts';

export { CAR_GROUPS, type CarGroup, carGroup };

/**
 * How sellers tell the cars apart: one label and Badge tone per display group (see carGroup).
 * Gold stays the app's accent for "available" and "active", so no group uses it.
 */
export const CAR_GROUP: Record<CarGroup, { label: string; tone: Tone }> = {
  sortiment: { label: 'Sortiment', tone: 'neutral' },
  van: { label: 'Van', tone: 'blue' },
  special: { label: 'Sondermodell', tone: 'violet' },
  exchange: { label: 'Börse', tone: 'amber' },
};

export const groupOf = (car: { category: Category; van: boolean }) => CAR_GROUP[carGroup(car)];

/** A Börse car's or unit's purchase price is its Startgebot (starting offer); every other car has an EK. */
export const costLabel = (category: Category) => (category === 'exchange' ? 'Startgebot' : 'EK');
