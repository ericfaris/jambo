// ============================================================================
// Playtest edge cases: rules the playtest checklist calls out that no other
// suite pins down — per-turn utility limits, the 3-utility cap, and draw-based
// utilities when the deck is (nearly) exhausted.
// ============================================================================

import { describe, it, expect } from 'vitest';
import {
  createTestState, toPlayPhase, act, resolve, withHand, withGold, withUtility, withDiscard, hand, gold, utilities,
} from '../../helpers/testHelpers.ts';
import { processAction } from '../../../src/engine/GameEngine.ts';
import { validateAction, getValidActions } from '../../../src/engine/validation/actionValidator.ts';
import { checkInvariants } from '../../../src/engine/validation/invariants.ts';
import type { GameState } from '../../../src/engine/types.ts';

/** Shrink the deck to `keep` cards by moving the rest into the discard pile (card-count safe). */
function withDeckSize(s: GameState, keep: number): GameState {
  return { ...s, deck: s.deck.slice(0, keep), discardPile: [...s.discardPile, ...s.deck.slice(keep)] };
}

describe('Utilities: once per turn', () => {
  it('a second activation of the same utility in one turn is rejected and not offered', () => {
    let s = toPlayPhase(createTestState());
    s = withHand(s, 0, ['ware_3k_1']);
    s = withGold(s, 0, 20);
    s = withUtility(s, 0, 'well_1', 'well');
    s = act(s, { type: 'ACTIVATE_UTILITY', utilityIndex: 0 });
    expect(s.pendingResolution).toBeNull();
    expect(utilities(s, 0)[0].usedThisTurn).toBe(true);
    expect(validateAction(s, { type: 'ACTIVATE_UTILITY', utilityIndex: 0 }).valid).toBe(false);
    expect(getValidActions(s).some((a) => a.type === 'ACTIVATE_UTILITY' && a.utilityIndex === 0)).toBe(false);
  });

  it('the used flag resets on the next turn of that player', () => {
    let s = toPlayPhase(createTestState());
    s = withGold(s, 0, 20);
    s = withUtility(s, 0, 'well_1', 'well');
    s = act(s, { type: 'ACTIVATE_UTILITY', utilityIndex: 0 });
    s = act(s, { type: 'END_TURN' });
    s = act(s, { type: 'DRAW_CARD' });
    s = act(s, { type: 'KEEP_CARD' });
    s = act(s, { type: 'END_TURN' });
    expect(utilities(s, 0)[0].usedThisTurn).toBe(false);
  });
});

describe('Utilities: 3-utility cap', () => {
  it('playing a 4th utility never grows the tableau past 3', () => {
    let s = toPlayPhase(createTestState());
    s = withGold(s, 0, 20);
    s = withUtility(s, 0, 'well_1', 'well');
    s = withUtility(s, 0, 'drums_1', 'drums');
    s = withUtility(s, 0, 'boat_1', 'boat');
    s = withHand(s, 0, ['kettle_1']);
    expect(validateAction(s, { type: 'PLAY_CARD', cardId: 'kettle_1' }).valid).toBe(true);
    s = act(s, { type: 'PLAY_CARD', cardId: 'kettle_1' });
    // The 4th goes through an explicit replace choice, never straight onto the table.
    expect(s.pendingResolution?.type).toBe('UTILITY_REPLACE');
    expect(utilities(s, 0).length).toBeLessThanOrEqual(3);
  });
});

describe('Draw utilities with a nearly exhausted deck', () => {
  it('Well with an empty deck reshuffles the discard pile and still draws', () => {
    let s = toPlayPhase(createTestState());
    s = withGold(s, 0, 20);
    s = withUtility(s, 0, 'well_1', 'well');
    s = withDeckSize(s, 0);
    const before = hand(s, 0).length;
    s = act(s, { type: 'ACTIVATE_UTILITY', utilityIndex: 0 });
    expect(hand(s, 0).length).toBe(before + 1);
    expect(s.pendingResolution).toBeNull();
    expect(checkInvariants(s)).toEqual([]);
  });

  it('Scale with a single card left in the deck does not stall (reshuffles for the second)', () => {
    let s = toPlayPhase(createTestState());
    s = withUtility(s, 0, 'scale_1', 'scale');
    s = withDeckSize(s, 1);
    s = act(s, { type: 'ACTIVATE_UTILITY', utilityIndex: 0 });
    expect(s.pendingResolution).not.toBeNull();
    expect(checkInvariants(s)).toEqual([]);
    const r = s.pendingResolution as { type: string; selectedCards?: string[] };
    expect(r.type).toBe('UTILITY_EFFECT');
    expect(r.selectedCards).toHaveLength(2);
    s = resolve(s, { type: 'SELECT_CARD', cardId: r.selectedCards![0] as never });
    expect(s.pendingResolution).toBeNull();
    expect(checkInvariants(s)).toEqual([]);
  });

  it('Kettle discarding 2 with an empty deck draws 2 back from the reshuffled discard', () => {
    let s = toPlayPhase(createTestState());
    s = withHand(s, 0, ['ware_3k_1', 'ware_3h_1']);
    s = withUtility(s, 0, 'kettle_1', 'kettle');
    s = withDeckSize(s, 0);
    s = act(s, { type: 'ACTIVATE_UTILITY', utilityIndex: 0 });
    s = resolve(s, { type: 'SELECT_CARDS', cardIds: ['ware_3k_1', 'ware_3h_1'] });
    expect(s.pendingResolution).toBeNull();
    expect(hand(s, 0).length).toBe(2);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('Supplies with a ware-less deck and discard terminates instead of looping', () => {
    let s = toPlayPhase(createTestState());
    s = withGold(s, 0, 5);
    s = withUtility(s, 0, 'supplies_1', 'supplies');
    const nonWares = [...s.deck, ...s.discardPile].filter((id) => !id.startsWith('ware_') && !id.startsWith('small_market'));
    const rest = [...s.deck, ...s.discardPile].filter((id) => !nonWares.includes(id));
    s = { ...s, deck: nonWares, discardPile: rest };
    s = processAction(s, { type: 'ACTIVATE_UTILITY', utilityIndex: 0 });
    if (s.pendingResolution) {
      s = processAction(s, { type: 'RESOLVE_INTERACTION', response: { type: 'BINARY_CHOICE', choice: 0 } });
    }
    expect(checkInvariants(s)).toEqual([]);
  });
});

describe('Hand-size: no limit', () => {
  it('a 12-card hand can still play a card and keeps invariants', () => {
    let s = toPlayPhase(createTestState());
    const extra = [...s.deck.slice(0, 11)];
    s = withHand(s, 0, ['ware_3k_1', ...extra] as never);
    expect(hand(s, 0).length).toBe(12);
    expect(getValidActions(s).length).toBeGreaterThan(0);
    s = withDiscard(s, []);
    expect(checkInvariants(s)).toEqual([]);
    expect(gold(s, 0)).toBeGreaterThanOrEqual(0);
  });
});
