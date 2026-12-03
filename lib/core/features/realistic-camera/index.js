// Pure logic of the `realistic-camera` Feature, reached through
// loadFeatureLogic('realistic-camera'). Other Features' tests (faint-markers)
// apply the same effects to their own frames.
export {
  DEFAULT_EFFECTS, createRng, gaussianKernel, gaussianBlur, addGaussianNoise, vignette, hashView, applyRealisticEffects,
} from './effects.js';
