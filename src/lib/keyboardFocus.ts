/**
 * Marks the page while she's getting around with the keyboard, which is when focus shows.
 * The browser's own `:focus-visible` also matches when the app moves focus after a click,
 * as when a dialog opens or closes, so a ring would appear around a button she never tabbed to.
 */
export function watchKeyboardFocus() {
  const root = document.documentElement;
  let arrow = false;
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Tab") root.dataset.keyboard = "";
      arrow = e.key.startsWith("Arrow");
    },
    true,
  );
  window.addEventListener("keyup", () => (arrow = false), true);
  // An arrow key counts once it moves focus, as in a menu, but not when it moves the cursor.
  window.addEventListener("focusin", () => {
    if (arrow) root.dataset.keyboard = "";
  });
  window.addEventListener(
    "pointerdown",
    () => {
      arrow = false;
      delete root.dataset.keyboard;
    },
    true,
  );
}
