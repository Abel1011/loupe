// Feature_Channels: each Feature talks on its own room channel "loupe:<name>".
// Pure: runs in Node with no browser globals.

import { isFeatureName } from './registry.js';

export const FEATURE_CHANNEL_PREFIX = 'loupe:';

// Library channel from the Screen_Page to the Phones (Phone_Colour, Marker_Frame
// size). It is not a Feature_Channel: "phone" is not a Feature_Name.
export const PHONE_CHANNEL = 'loupe:phone';

/** The Feature_Channel of a Feature: featureChannel('draw') === 'loupe:draw'. */
export function featureChannel(name) {
  return FEATURE_CHANNEL_PREFIX + name;
}

/** True when `ch` is the Feature_Channel of a Feature of the registry. */
export function isFeatureChannel(ch) {
  return typeof ch === 'string'
    && ch.startsWith(FEATURE_CHANNEL_PREFIX)
    && isFeatureName(ch.slice(FEATURE_CHANNEL_PREFIX.length));
}

/** The Feature_Name of a Feature_Channel, or null for any other channel. */
export function featureOfChannel(ch) {
  return isFeatureChannel(ch) ? ch.slice(FEATURE_CHANNEL_PREFIX.length) : null;
}
