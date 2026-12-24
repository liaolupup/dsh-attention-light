/**
 * dsh-attention-light — Host half.
 *
 * This is a client-only bundle: the Host entry is intentionally empty so the
 * bundle patch can mount the package row and load its browser module.
 */

export const name = 'dsh-attention-light'

export function apply() {
  // The overlay lives entirely in ./client.js and uses DSH built-in client
  // services; there are no Host routes, credentials, or background tasks.
}
