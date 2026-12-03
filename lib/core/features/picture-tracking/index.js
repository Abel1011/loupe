// Pure logic of the `picture-tracking` Feature, reached through
// loadFeatureLogic('picture-tracking') (Req 15.11): FAST Keypoints, steered
// BRIEF descriptors, Hamming matching, RANSAC and refinement, Picture_Tracking,
// the Scene_Fingerprint and its packing, the Marker_Frame decision, and the
// part helpers and scene change check shared with `sharp` (from parts.js).
//
// Nothing here uses the Sharp_Copy (Req 15.21).

export {
  FAST_THRESHOLD, KEYPOINT_BORDER, circleOffsets, fastScore, isFastCorner, createLevel, resizeLevel, downsampleInto, boxBlur5,
  createCornerList, createFastWork, detectCorners, detectCornersInWindows, spreadCorners,
} from './fast.js';
export { DESCRIPTOR_BITS, DESCRIPTOR_WORDS, ANGLE_STEPS, PATCH_SIZE, BRIEF_PATTERN, orientationStep, describe } from './brief.js';
export {
  POPCOUNT16, MAX_HAMMING, RATIO, hammingDistance, matchDescriptors, createMatchSet, addMatch, normalizeMatches, normalizeHomography,
  denormalize, solveLinear, solveFour, markInliers, ransac, fitInliers, gaussNewton, medianInlierError, createSampler,
} from './match.js';
export {
  FINGERPRINT_LONG_SIDE, FINGERPRINT_LEVELS, LEVEL_FACTOR, MAX_KEYPOINTS, MIN_KEYPOINTS, FINGERPRINT_GRID, KEYPOINT_BYTES,
  FINGERPRINT_HEADER_BYTES, FINGERPRINT_KEY_PREFIX, FINGERPRINT_PART_CHARS, fingerprintRenderSize, levelSizes, computeFingerprint,
  bytesToBase64, base64ToBytes, packFingerprint, unpackFingerprint,
} from './fingerprint.js';
export {
  FRAME_LEVEL_SCALES, TRACK_RADIUS, RETRY_RADIUS, TRACK_CANDIDATES, TRACK_ITERATIONS, TRACK_THRESHOLD, SEARCH_CORNERS,
  SEARCH_ITERATIONS, SEARCH_THRESHOLD, SEARCH_CONFIDENCE, MIN_INLIERS, createPictureTracker, trackPicture,
} from './track.js';
export { HIDE_AFTER_MS, SHOW_AFTER_MS, SILENT_MS, createFrameState, decideFrameShown, explainFrameShown } from './report.js';
export { splitParts, joinParts, createPartCollector, staleKeys, sceneHash, sceneChanged } from '../parts.js';
