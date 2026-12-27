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

  // The card shrinks evenly into the card in the box, showing the top of the part on screen
  // (she may be down in the directions), with the rest trimmed off below.
  const cut = Math.max(0, -page.top);
  const scale = target.width / page.width;
  const small = `translate(${target.x - page.x}px, ${target.y - page.y - cut * scale}px) scale(${scale})`;
  const smallClip = `inset(${cut}px 0 ${Math.max(0, page.height - cut - target.height / scale)}px 0)`;
  const fullClip = `inset(${cut}px 0 ${Math.max(0, page.bottom - innerHeight)}px 0)`;

  // The photo flies on its own, resized rather than scaled so it's trimmed to each shape
  // instead of stretched. Opening, it's the card's photo, already drawn; the recipe's
  // larger one shows once it's ready. The recipe tucks its photo in at a slant.
  const width = photo.offsetWidth, height = photo.offsetHeight;
  const tilt = getComputedStyle(photo.closest("figure") ?? photo).rotate;
  const flying = document.createElement("div");
  Object.assign(flying.style, { position: "fixed", overflow: "hidden", pointerEvents: "none", zIndex: "100" });
  const copy = (opening ? tile.querySelector("[data-turn=photo]")! : photo).cloneNode(true) as HTMLElement;
  Object.assign(copy.style, { width: "100%", height: "100%", aspectRatio: "auto" });
  for (const img of copy.querySelectorAll("img")) Object.assign(img.style, { width: "100%", height: "100%", aspectRatio: "auto" });
  flying.append(copy);
  detail.append(flying);
  photo.style.opacity = "0";
  detail.dataset.turning = "";
  card.style.transformOrigin = "top left";
  card.style.animation = "none";

  const animate = (el: Element, from: Keyframe, to: Keyframe) =>
    el.animate(opening ? [from, to] : [to, from], { duration: 320, easing: "cubic-bezier(.2,.8,.3,1)" /* --ease-paper */, fill: "both" });
  const px = (n: number) => `${n}px`;
  const inBox = { left: px(thumbnail.x), top: px(thumbnail.y), width: px(thumbnail.width), height: px(thumbnail.height), rotate: "none" };
  const offScreen = picture.bottom < 0 || picture.top > innerHeight;
  const moving = [
    animate(card, { transform: small, clipPath: smallClip, opacity: 0.25 }, { transform: "none", clipPath: fullClip, opacity: 1 }),
    animate(
      flying,
      { ...inBox, opacity: 1 },
      // Scrolled away above or below, it fades in on the card instead of flying in from off screen.
      offScreen
        ? { ...inBox, opacity: 0 }
        : {
            left: px(picture.x + (picture.width - width) / 2),
            top: px(picture.y + (picture.height - height) / 2),
            width: px(width),
            height: px(height),
            rotate: tilt,
            opacity: 1,
          },
    ),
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
    delete detail.dataset.turning;
    for (const a of moving) a.cancel();
    turning = false;
  });
}
