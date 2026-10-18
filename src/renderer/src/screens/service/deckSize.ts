/**
 * How big the deck's cards are drawn, and how they follow the Size slider
 * while it is held (ServiceScreen SizeSlider): the slider sets --deck-k on
 * the deck, and every length written with deckSized follows it.
 */

/** A card's frame, its border left and right: the picture is the card's width less this. */
export const CARD_FRAME = 2

/**
 * A length in the deck that follows the Size slider while it is dragged:
 * `px` times the deck's --deck-k, plus `fixed` (a border) that does not
 * scale. Without the slider held, --deck-k is unset and this is px + fixed.
 */
export const deckSized = (px: number, fixed = 0): string => `calc(${px}px * var(--deck-k, 1) + ${fixed}px)`

/** The --deck-k that draws cards `from` px wide `to` px wide: the pictures scaled, the frames not. */
export const deckScale = (to: number, from: number): number => (to - CARD_FRAME) / (from - CARD_FRAME)
