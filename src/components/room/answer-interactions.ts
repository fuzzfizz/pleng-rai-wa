export function revealSuggestion(button?: HTMLButtonElement | null) {
  const list = button?.parentElement;
  if (!button || !list) return;

  const item = button.getBoundingClientRect();
  const bounds = list.getBoundingClientRect();
  if (item.top < bounds.top) {
    list.scrollTop += item.top - bounds.top;
  } else if (item.bottom > bounds.bottom) {
    list.scrollTop += item.bottom - bounds.bottom;
  }
}

export function animateChoice(button: HTMLButtonElement) {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  button.animate?.(
    [
      { transform: "scale(0.96)", backgroundColor: "rgb(245 158 11 / 35%)" },
      { transform: "scale(1)" },
    ],
    { duration: 220, easing: "ease-out" }
  );
}
