// Feature_Logic_Module of `flashlight`: pure, runnable in Node.

/**
 * True when the capabilities of a camera track (from `track.getCapabilities()`)
 * say the Torch can be turned on. Anything that is not an object with
 * `torch: true` means no Torch.
 */
export function torchSupported(capabilities) {
  return Boolean(capabilities) && typeof capabilities === 'object' && capabilities.torch === true;
}
