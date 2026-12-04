import type { CharKind } from './flash';

export type MotionKey = 'h' | 'j' | 'k' | 'l' | 'w' | 'b' | 'e' | '0' | '^' | '$';

export type NavAction =
  | { kind: 'motion'; key: MotionKey }
  | { kind: 'docStart' }
  | { kind: 'docEnd' }
  | { kind: 'visual' }
  | { kind: 'visualLine' }
  | { kind: 'swap' }
  | { kind: 'flash'; mode: 'exact' | 'fuzzy' }
  | { kind: 'charFlash'; charKind: CharKind }
  | { kind: 'repeatChar'; invert: boolean }
  | { kind: 'wordFlash' };

export interface ParsedNavKey {
  /** Whether the key belongs to the nav layer (consumed, action may be absent). */
  consumed: boolean;
  action?: NavAction;
  /** Updated pending-`g` state. */
  pendingG: boolean;
}

const MOTIONS: Readonly<Record<string, MotionKey>> = {
  h: 'h',
  j: 'j',
  k: 'k',
  l: 'l',
  w: 'w',
  b: 'b',
  e: 'e',
  0: '0',
  '^': '^',
  $: '$',
};

/**
 * Parse one typed character in a nav-layer phase. Multi-character text is
 * never mapped (the caller treats it as an unmapped key).
 */
export function parseNavKey(text: string, pendingG: boolean): ParsedNavKey {
  if (text.length !== 1) return { consumed: false, pendingG: false };

  if (pendingG) {
    if (text === 'g') return { consumed: true, action: { kind: 'docStart' }, pendingG: false };
    return { consumed: false, pendingG: false };
  }
  if (text === 'g') return { consumed: true, pendingG: true };

  const motion = MOTIONS[text];
  if (motion) return { consumed: true, action: { kind: 'motion', key: motion }, pendingG: false };

  switch (text) {
    case 'G':
      return { consumed: true, action: { kind: 'docEnd' }, pendingG: false };
    case 'v':
      return { consumed: true, action: { kind: 'visual' }, pendingG: false };
    case 'V':
      return { consumed: true, action: { kind: 'visualLine' }, pendingG: false };
    case 'o':
      return { consumed: true, action: { kind: 'swap' }, pendingG: false };
    case 's':
      return { consumed: true, action: { kind: 'flash', mode: 'exact' }, pendingG: false };
    case 'S':
      return { consumed: true, action: { kind: 'flash', mode: 'fuzzy' }, pendingG: false };
    case 'f':
      return { consumed: true, action: { kind: 'charFlash', charKind: 'f' }, pendingG: false };
    case 'F':
      return { consumed: true, action: { kind: 'charFlash', charKind: 'F' }, pendingG: false };
    case 't':
      return { consumed: true, action: { kind: 'charFlash', charKind: 't' }, pendingG: false };
    case 'T':
      return { consumed: true, action: { kind: 'charFlash', charKind: 'T' }, pendingG: false };
    case '*':
      return { consumed: true, action: { kind: 'wordFlash' }, pendingG: false };
    case ';':
      return { consumed: true, action: { kind: 'repeatChar', invert: false }, pendingG: false };
    case ',':
      return { consumed: true, action: { kind: 'repeatChar', invert: true }, pendingG: false };
    default:
      return { consumed: false, pendingG: false };
  }
}
