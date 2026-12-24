export const DEFAULT_STEER_BUTTONS = [
  "at-adaptive-aligning",
  "at-adaptive-planning",
  "at-academic-writing",
];

// Earlier clients saved the initial selection even when nobody edited it.
export function upgradeSteerDefaults(buttons: string[]): string[] {
  const previous = [
    "at-adaptive-aligning",
    "at-show-working-understanding",
    "at-clear-misunderstanding",
    "at-guided-next-steps",
  ];
  return buttons.length === previous.length && previous.every((name, i) => buttons[i] === name)
    ? [...DEFAULT_STEER_BUTTONS]
    : buttons;
}
