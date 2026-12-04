// Ghost Duel: every number the game rules and the look depend on, so they can change
// without touching the rules. Pure data, no imports.

export const SCENE = Object.freeze({ width: 1600, height: 900 });
/** Where the ghosts live (scene units). */
export const HALL = Object.freeze({ x0: 200, x1: 1400, y0: 190, y1: 720 });

export const ROUND_SECONDS = 60;
export const RESULTS_MS = 12_000;
export const COUNTDOWN_MS = 3000; // no shots before this has passed
export const RESOLUTION_WINDOW_MS = 150;
export const RESPAWN_MAX_MS = 1200; // 0 to RESPAWN_MAX_MS after the event
export const GHOST_COUNT = 4;
export const NO_SPAWN_LAST_MS = 2500; // no new ghost in the last 2.5 s of a round
export const URGENT_MS = 10_000; // Time_Left at or below this is urgent

export const NORMAL_LIFETIME_MIN_MS = 7000;
export const NORMAL_LIFETIME_MAX_MS = 11_000;
export const GOLDEN_LIFETIME_MIN_MS = 5000;
export const GOLDEN_LIFETIME_MAX_MS = 7000;

export const GOLDEN_SHARE = 0.22;

export const AX_MIN = 80, AX_MAX = 280; // scene units
export const AY_MIN = 40, AY_MAX = 150;
export const WOBBLE_AMPLITUDE = 7; // extra y wobble, scene units
export const WOBBLE_RATE = 3.1; // rad/s

export const NORMAL_WX = Object.freeze([0.5, 1.2]); // rad/s
export const NORMAL_WY = Object.freeze([0.6, 1.4]);
export const GOLDEN_WX = Object.freeze([1.5, 2.2]);
export const GOLDEN_WY = Object.freeze([1.8, 2.6]);

export const NORMAL_SIZE = Object.freeze([0.85, 1.15]);
export const GOLDEN_SIZE = 0.62;
export const BASE_RADIUS = 64; // hit radius = BASE_RADIUS * size

export const FADE_SECONDS = 0.6;

export const NORMAL_POINTS = 1;
export const GOLDEN_POINTS = 3;

// The look (Requirements 17 and 18).
export const EFFECT_MS = 1800; // a hit burst or a miss ring on the screen
export const GOLDEN_FLASH_MS = 500; // the screen flash after a golden hit
export const FLASH_RGB = '200,220,255'; // its colour, alpha 0.35 fading to 0
export const SHOT_FLASH_MS = 160; // the white flash on the phone after a shot
export const MARK_MS = 1100; // "+N" or "stolen!" on the phone
export const NORMAL_COLOR = '#9fd8ff';
export const GOLDEN_COLOR = '#ffd24a';
export const OVER_COLOR = '#ff5a5a'; // the crosshair over a ghost, and the SHOOT button
export const TINT = 'rgba(20,40,70,.25)'; // the ghost vision tint over the screen area
