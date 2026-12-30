// What the parts of a page's card share (bead mastra-chat-kit-m7r.10).

const focus =
  'focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 disabled:opacity-50';

/** The one button that does what the card is for right now. */
export const mainButton = `min-h-11 rounded-xl bg-foreground px-5 font-semibold text-background hover:bg-foreground/85 ${focus}`;
export const quietButton = `min-h-11 rounded-xl px-2.5 font-medium sm:px-3.5 text-zinc-600 hover:bg-zinc-100 hover:text-foreground dark:text-zinc-300 dark:hover:bg-zinc-800 ${focus}`;

/** The page's own words. */
export const reading = 'text-[17px] leading-[1.6]';
/** A field in the topic's color. */
export const field = `w-full rounded-[14px] bg-[color-mix(in_oklab,var(--topic)_9%,var(--card))] px-3.5 py-2.5 text-foreground outline-2 outline-(--topic) ${reading}`;

export const small = 'text-[15px] leading-normal text-zinc-600 dark:text-zinc-300';
