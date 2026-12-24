import { TOUCH_TARGET_CLASS } from "./play/touch-target";

/**
 * Shared flat control styles:
 * 14px radius (`rounded-control`), 2px control borders, Onest 700, 0.97 press scale,
 * no shadows or gradients.
 */
export const PRIMARY_BUTTON_CLASS = [
  "inline-flex cursor-pointer items-center justify-center",
  "rounded-control bg-accent px-7 font-bold text-on-accent",
  "transition-transform duration-120 ease-brand active:scale-[0.97]",
  "aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:active:scale-100",
  TOUCH_TARGET_CLASS,
].join(" ");

export const SECONDARY_BUTTON_CLASS = [
  "inline-flex cursor-pointer items-center justify-center",
  "rounded-control border-2 border-ink bg-paper px-6 font-bold text-ink",
  "transition-transform duration-120 ease-brand active:scale-[0.97]",
  "aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:active:scale-100",
  TOUCH_TARGET_CLASS,
].join(" ");

export const QUIET_LINK_CLASS = [
  "inline-flex cursor-pointer items-center text-[15px] font-medium text-quiet hover:text-ink hover:underline",
  TOUCH_TARGET_CLASS,
].join(" ");

export const INK_LINK_CLASS = [
  "inline-flex cursor-pointer items-center text-base font-bold text-ink hover:underline",
  TOUCH_TARGET_CLASS,
].join(" ");

export const DANGER_OUTLINE_BUTTON_CLASS = [
  "inline-flex cursor-pointer items-center justify-center",
  "rounded-control border-2 border-error bg-paper px-6 font-bold text-error",
  "transition-transform duration-120 ease-brand active:scale-[0.97]",
  "aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:active:scale-100",
  TOUCH_TARGET_CLASS,
].join(" ");

export const DANGER_SOLID_BUTTON_CLASS = [
  "inline-flex cursor-pointer items-center justify-center",
  "rounded-control bg-plate-red px-6 font-bold text-white",
  "transition-transform duration-120 ease-brand active:scale-[0.97]",
  "aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:active:scale-100",
  TOUCH_TARGET_CLASS,
].join(" ");
