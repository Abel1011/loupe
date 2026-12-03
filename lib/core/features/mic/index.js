// Feature_Logic_Module of `mic`: pure Blow detection, runnable in Node.
export {
  BLOW_THRESHOLD, BLOW_FULL_LEVEL, BLOW_HOLD_MS, BLOW_LOW_HZ, BLOW_LOW_SHARE, BLOW_TONE_SHARE,
  blockLevel, analyzeBlock, createBlowState, detectBlow,
} from './blow.js';
