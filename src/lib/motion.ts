import { flushSync } from "react-dom";

export const prefersStill = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let turning = false;

/**
 * Turns between the box and a recipe: the card that was clicked grows into the recipe, and
 * its photo moves to where the recipe keeps it. The box never moves or hides; only the
 * recipe's layer over it animates, so the turn doesn't restyle the hundreds of cards.
 * Without the card on screen, or with motion turned down, the change just happens.
 */
export function turnPage(tile: HTMLElement | null | undefined, opening: boolean, update: () => void): void {
  if (turning) return;
  const target = tile?.getBoundingClientRect();
  if (!tile || !target || target.bottom < 0 || target.top > innerHeight || prefersStill()) {
    update();
    return;
  }
  turning = true;
  const thumbnail = tile.querySelector("[data-turn=photo]")!.getBoundingClientRect();
  if (opening) flushSync(update);
  const detail = document.querySelector<HTMLElement>("[data-detail]")!;
  const card = detail.querySelector<HTMLElement>("[data-turn=card]")!;
  const photo = detail.querySelector<HTMLElement>("[data-turn=photo]")!;
  const page = card.getBoundingClientRect();
  const picture = photo.getBoundingClientRect();

  // A long recipe turns from the part on screen, even when she's down in the directions.
  const top = Math.max(0, page.top);
  const height = Math.max(1, Math.min(innerHeight, page.bottom) - top);
  const scaleX = target.width / page.width;
  const scaleY = target.height / height;
  const dx = target.x - page.x;
  const dy = target.y - page.y - (top - page.y) * scaleY;
  const small = `translate(${dx}px, ${dy}px) scale(${scaleX}, ${scaleY})`;
  const clipPath = `inset(${top - page.y}px 0 ${Math.max(0, page.bottom - innerHeight)}px 0)`;

  // The photo flies on its own, so the card's squash doesn't stretch it. Opening, it's the
  // card's photo, already drawn; the recipe's larger one shows once it's ready.
  const flying = document.createElement("div");
  Object.assign(flying.style, {
    position: "fixed",
    top: `${picture.y}px`,
    left: `${picture.x}px`,
    width: `${picture.width}px`,
    height: `${picture.height}px`,
    overflow: "hidden",
    pointerEvents: "none",
    transformOrigin: "top left",
    zIndex: "100",
  });
  const copy = (opening ? tile.querySelector("[data-turn=photo]")! : photo).cloneNode(true) as HTMLElement;
  copy.style.height = "100%";
  flying.append(copy);
  detail.append(flying);
  photo.style.opacity = "0";
  card.style.transformOrigin = "top left";
  card.style.animation = "none";

  const animate = (el: Element, from: Keyframe, to: Keyframe) =>
    el.animate(opening ? [from, to] : [to, from], { duration: 320, easing: "cubic-bezier(.2,.8,.3,1)" /* --ease-paper */, fill: "both" });
  const photoFrom = `translate(${thumbnail.x - picture.x}px, ${thumbnail.y - picture.y}px) scale(${thumbnail.width / picture.width}, ${thumbnail.height / picture.height})`;
  const moving = [
    animate(card, { transform: small, clipPath, opacity: 0.25 }, { transform: "none", clipPath, opacity: 1 }),
    animate(flying, { transform: photoFrom }, { transform: "none" }),
    ...[...detail.querySelectorAll("[data-paper], aside, main header")].map((el) => animate(el, { opacity: 0 }, { opacity: 1 })),
  ];
  // Held on the first pose through the slow frame that sets the layers up, so the motion
  // plays from the start instead of skipping most of the way there.
  for (const a of moving) a.pause();
  requestAnimationFrame(() => requestAnimationFrame(() => moving.forEach((a) => a.play())));
  const real = photo.querySelector("img");
  const ready = opening && real ? real.decode().catch(() => {}) : null;

  void Promise.all(moving.map((a) => a.finished)).finally(async () => {
    await ready;
    if (!opening) {
      flushSync(update);
      tile.focus({ preventScroll: true });
    }
    flying.remove();
    photo.style.opacity = "";
    for (const a of moving) a.cancel();
    turning = false;
  });
}
