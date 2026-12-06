import { TimingConfig, TimingPreset } from '../types.js';

export const TIMING_PRESETS: Record<TimingPreset, TimingConfig> = {
  normal: {
    preset: 'normal',
    minPlanningMs: 1000,
    maxPlanningMs: 2500,
    earlySettleMs: 350,
    resolutionMs: 1300,
    jitterMarginMs: 60,
    maxLagGraceMs: 350,
  },
  blitz: {
    preset: 'blitz',
    minPlanningMs: 750,
    maxPlanningMs: 1200,
    earlySettleMs: 250,
    resolutionMs: 1100,
    jitterMarginMs: 60,
    maxLagGraceMs: 350,
  },
};
