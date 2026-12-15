(() => {
  const opening = document.querySelector(".opening");
  const story = opening.querySelector(".story");
  const pin = story.querySelector(".pin");
  const marker = story.querySelector("#workflow");
  const dashboard = story.querySelector(".dashboard");
  const pipeline = story.querySelector(".pipeline");
  const preview = story.querySelector(".preview");
  const steps = story.querySelector(".steps");
  const buttons = [...steps.querySelectorAll("button")];
  const controls = story.querySelector(".step-controls");
  const previous = controls.querySelector(".previous");
  const next = controls.querySelector(".next");
  const landscape = opening.querySelector(".landscape");
  const foreground = opening.querySelector(".foreground");
  const stars = opening.querySelector(".stars");
  const night = document.querySelector(".night img");
  const motion = matchMedia("(prefers-reduced-motion: no-preference)");
  const canPin = matchMedia("(min-height: 580px) and (prefers-reduced-motion: no-preference)");

  // Tiny, deterministic points of light on a separate plane from the hills.
  for (let n = 1; n < 65; n++) {
    const star = document.createElement("i");
    star.style.left = `${(n * 61.803) % 100}%`;
    star.style.top = `${(n * n * 7.13) % 100}%`;
    star.style.width = star.style.height = n % 8 ? "1px" : "2px";
    star.style.opacity = ((n % 5) + 1) * 0.11;
    stars.append(star);
  }

  const match = preview.querySelector(".match");
  const description = match.querySelector(".description");
  const edit = preview.querySelector(".edit");
  const folder = preview.querySelector(".folder");
  const fill = preview.querySelector(".fill");
  const submit = fill.querySelector(".submit");
  const sent = preview.querySelector(".sent");
  const cursor = preview.querySelector(".demo-cursor");
  const ring = preview.querySelector(".click-ring");
  const autofill = steps.querySelector(".autofill-word");
  const keywords = preview.querySelector(".keywords");
  const words = [...description.querySelectorAll("mark")].map((word, index) => {
    const copy = word.cloneNode(true);
    keywords.append(copy);
    return { word, copy, target: folder.querySelectorAll("mark")[index] };
  });

  // Lengths are in small viewport heights (100 = one full screen). Longer
  // actions get more travel and each result stays still for a short stretch.
  const stages = [
    { card: match, travel: 0, hold: 36 },
    { card: match, travel: 74, hold: 22, build: expandPosting },
    { card: edit, travel: 198, hold: 30, build: tailorResume },
    { card: fill, travel: 160, hold: 24, build: fillForm },
    { card: sent, travel: 90, hold: 34, build: sendApplication },
  ];
  let span = 0;
  for (const stage of stages) {
    stage.start = span;
    stage.target = span + stage.travel + stage.hold / 2;
    span += stage.travel + stage.hold;
  }
  story.style.setProperty("--travel", `${span}svh`);

  // Only the current stage needs a timeline. All tracks share one playhead,
  // including delayed ones. Seeking back never depends on an earlier frame.
  const effects = [];
  let duration = 0;
  let elapsed = -1;
  const ease = "cubic-bezier(.32,.18,.26,1)";
  function track(element, frames, length, delay = 0, easing = ease) {
    const effect = element.animate(
      frames.map((frame) => ({ easing, ...frame })),
      { duration: length, delay, fill: "both" },
    );
    effect.pause();
    effects.push(effect);
    duration = Math.max(duration, delay + length);
  }
  function seek(progress) {
    const time = progress * duration;
    if (time === elapsed) return;
    elapsed = time;
    for (const effect of effects) effect.currentTime = time;
  }
  function clearEffects() {
    for (const effect of effects) effect.cancel();
    ring.style.removeProperty("left");
    ring.style.removeProperty("top");
    effects.length = 0;
    duration = 0;
    elapsed = -1;
  }
  function pose(opacity, transform = "none", offset = null) {
    return { opacity, transform, offset, visibility: "visible" };
  }
  function exit(card, delay = 0) {
    track(card, [pose(1), pose(0, "translateX(-6%) scale(.96)")], 300, delay);
  }
  function enter(card, delay = 70) {
    const length = 390;
    track(card, [pose(0, "translateX(6%) scale(.97)"), pose(1)], length, delay);
    return delay + length;
  }

  function expandPosting() {
    track(description, [{ height: "0px" }, { height: `${description.scrollHeight}px` }], 420);
    words.forEach(({ word }, i) => {
      track(
        word,
        [
          { backgroundColor: "transparent", color: "inherit" },
          { backgroundColor: "#4ccd9c52", color: "#bdffe7", offset: 0.7 },
          { backgroundColor: "#4ccd9c28", color: "#9beacc" },
        ],
        430,
        270 + i * 145,
      );
    });
  }

  // Match the CSS transform origin: center for words, bottom center for the
  // folder, whose note can change height independently of its cover.
  function alignment(from, to, originY = 0.5) {
    const a = from.getBoundingClientRect();
    const b = to.getBoundingClientRect();
    const x = b.left - a.left + (b.width - a.width) / 2;
    const y = b.top - a.top + (b.height - a.height) * originY;
    return { x, y, scale: b.width / a.width };
  }

  function tailorResume() {
    const source = edit.querySelector(".source");
    const sourceIcon = source.querySelector(".source-folder");
    const dock = place(alignment(folder, sourceIcon, 1));
    // Gather on the exposed part of the page before the cover fades in.
    // The paragraph's position follows the note as its text reflows.
    const paragraph = folder.querySelector(".note p");
    const page = paragraph.getBoundingClientRect();
    const row = keywords.getBoundingClientRect();
    const raised = page.top - row.top + (page.height - row.height) / 2;
    const lift = (description.getBoundingClientRect().top - row.top - raised) / 2;
    for (const { word, copy, target } of words) {
      const from = alignment(copy, word);
      const to = alignment(copy, target);
      track(word, [{ opacity: 1 }, { opacity: 0 }], 35);
      // Space the words horizontally before gathering them on one line.
      // Reverse that order when each word moves to its line in the note.
      track(
        copy,
        [
          pose(0, place(from), 0),
          pose(1, place(from), 0.04),
          pose(1, place({ x: 0, y: from.y - lift }), 0.26),
          pose(1, place({ x: 0, y: raised }), 0.44),
          pose(1, place({ x: 0, y: raised }), 0.56),
          pose(1, place({ x: 0, y: to.y }), 0.73),
          pose(1, place(to), 0.94),
          pose(0, place(to), 1),
        ],
        860,
        0,
        "ease-in-out",
      );
      track(target, [{ opacity: 0 }, { opacity: 1 }], 50, 810);
    }
    exit(match, 90);
    const folderStart = 390;
    const noteReady = 900;
    const closeNote = noteReady + 850;
    const shrink = closeNote + 240;
    const landed = shrink + 500;
    const folderDuration = landed - folderStart;

    // Hold the last pose over the target, then swap the two identical
    // silhouettes on the same frame so no duplicate appears in flight.
    track(
      folder,
      [
        pose(0, "translateY(4%) scale(.99)", 0),
        pose(1, "none", 320 / folderDuration),
        {
          ...pose(1, "none", (shrink - folderStart) / folderDuration),
          easing: "cubic-bezier(.38,0,.28,1)",
        },
        { ...pose(1, dock, 0.98), easing: "step-end" },
        pose(0, dock, 1),
      ],
      folderDuration,
      folderStart,
      "ease-in-out",
    );
    track(paragraph, [{ opacity: 0 }, { opacity: 1 }], 160, noteReady - 160);
    track(
      folder.querySelector(".note"),
      [
        pose(1),
        pose(1, "translateY(28%) scale(.94,.6)", 0.65),
        pose(0, "translateY(36%) scale(.92,.22)"),
      ],
      320,
      closeNote,
      "ease-in-out",
    );
    track(
      folder.querySelector(".cover"),
      [{ transform: "perspective(740px) rotateX(-23deg)" }, { transform: "none" }],
      260,
      closeNote + 60,
    );
    enter(edit, shrink - 30);
    track(source, [{ opacity: 0 }, { opacity: 1 }], 115, landed - 120);
    track(sourceIcon, [{ opacity: 0 }, { opacity: 1 }], landed, 0, "step-end");
    track(
      edit.querySelector("ins"),
      [
        { opacity: 0, clipPath: "inset(0 100% 0 0)" },
        { opacity: 1, clipPath: "inset(0)" },
      ],
      540,
      landed + 140,
    );
  }

  function cursorPoint(target) {
    const area = preview.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    return {
      x: rect.left + rect.width * 0.68 - area.left,
      y: rect.top + rect.height * 0.72 - area.top,
    };
  }
  function place({ x, y, scale: size = 1 }, scale = size, angle = 0) {
    return `translate(${x}px, ${y}px) rotate(${angle}deg) scale(${scale})`;
  }
  // Sample a quadratic curve once. The browser interpolates the flight and
  // the paper tip follows the tangent instead of turning at a waypoint.
  function arc(from, via, to, offset, flying = false) {
    const samples = 72;
    return Array.from({ length: samples }, (_, i) => {
      const progress = (i + 1) / samples;
      const t = flying ? progress * (0.6 + 0.4 * progress) : smooth(progress);
      const u = 1 - t;
      const point = {
        x: u * u * from.x + 2 * u * t * via.x + t * t * to.x,
        y: u * u * from.y + 2 * u * t * via.y + t * t * to.y,
      };
      const time = offset + progress * (1 - offset);
      if (!flying) return pose(1, place(point), time);
      const dx = u * (via.x - from.x) + t * (to.x - via.x);
      const dy = u * (via.y - from.y) + t * (to.y - via.y);
      const turn = Math.max(0, 135 + (Math.atan2(dy, dx) * 180) / Math.PI);
      const scale = 1 + 1.5 * Math.sin(t * Math.PI) - 0.38 * t * t;
      return pose(clamp((1 - t) * 5), place(point, scale, turn), time);
    });
  }
  function clickRing(point, delay) {
    ring.style.left = `${point.x}px`;
    ring.style.top = `${point.y}px`;
    track(
      ring,
      [pose(0, "scale(.2)"), pose(0.95, "scale(.45)", 0.2), pose(0, "scale(1.1)")],
      330,
      delay,
    );
  }

  function fillForm() {
    // Measure both endpoints before the form's entrance moves the button.
    const word = cursorPoint(autofill);
    const button = cursorPoint(submit);
    exit(edit);
    const entrance = enter(fill);
    const travel = 2000;
    const press = 850;
    const firstField = entrance + press + 100;
    const fields = [...fill.querySelectorAll("dd")];
    fields.forEach((field, i) => {
      const attachment = i === fields.length - 1;
      const frames = attachment
        ? [pose(0, "translateY(-8px)"), pose(1)]
        : [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0)" }];
      track(
        field,
        frames,
        290,
        firstField + i * 275,
        attachment ? ease : `steps(${field.textContent.length})`,
      );
    });

    const stacked = word.y < 0;
    const start = { x: stacked ? button.x : -16, y: button.y * 0.48 };
    const bend = {
      x: stacked ? preview.clientWidth * 1.05 : button.x * 0.08,
      y: button.y * 0.98,
    };
    track(
      cursor,
      [
        { ...pose(0, place(start), 0), easing: "ease-in-out" },
        pose(1, place(word), 0.23),
        pose(1, place(word), 0.38),
        pose(1, place(word, 0.8), press / travel),
        pose(1, place(word), 0.48),
        pose(1, place(word), 0.54),
        ...arc(word, bend, button, 0.54),
      ],
      travel,
      entrance,
      "linear",
    );
    track(
      autofill,
      [
        { color: "inherit", transform: "none" },
        { color: "#bad5ff", transform: "scale(.95)", offset: 0.4 },
        { color: "inherit", transform: "none" },
      ],
      500,
      entrance + press - 200,
    );
    clickRing(word, entrance + press);
  }

  function sendApplication() {
    const button = cursorPoint(submit);
    const end = { x: preview.clientWidth * 0.96, y: -preview.clientHeight * 0.24 };
    const bend = { x: -preview.clientWidth * 0.15, y: preview.clientHeight * 0.38 };
    track(submit, [pose(1), pose(1, "scale(.95)", 0.4), pose(1)], 225);
    clickRing(button, 90);
    exit(fill, 185);

    // The pointer is the plane's silhouette turned on its side. Rotate that
    // same shape, reveal the paper folds, and bank away from the button.
    track(cursor.querySelector(".outline"), [{ strokeOpacity: 1 }, { strokeOpacity: 0 }], 160, 160);
    track(cursor.querySelector(".folds"), [{ opacity: 0 }, { opacity: 1 }], 180, 200);
    track(
      cursor,
      [
        pose(1, place(button), 0),
        pose(1, place(button, 0.78), 0.1),
        pose(1, place(button), 0.17),
        ...arc(button, bend, end, 0.17, true),
      ],
      970,
      0,
      "linear",
    );
    track(sent, [pose(0, "translateY(20px)"), pose(1)], 420, 660);
    track(
      sent.querySelector("img"),
      [pose(0, "translate(-64px,26px) rotate(-8deg)"), pose(1)],
      610,
      610,
    );
  }

  let current = -1;
  function showStep(index) {
    if (current === index) return;
    clearEffects();
    current = index;
    const stage = stages[index];
    buttons.forEach((button, i) => {
      if (i === index) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
    });
    for (const scene of preview.querySelectorAll(".scene")) {
      scene.classList.toggle("active", scene === stage.card);
      scene.inert = scene !== stage.card;
    }
    // The keyword flight starts at the expanded posting, even when arriving
    // from the form or jumping directly here from the hero.
    match.classList.toggle("expanded", index > 0);
    description.setAttribute("aria-hidden", String(index === 0));
    controls.querySelector("span").textContent = `${index + 1} / ${stages.length}`;
    previous.disabled = index === 0;
    next.disabled = index === stages.length - 1;
    if (canPin.matches) stage.build?.();
  }

  const clamp = (number) => Math.max(0, Math.min(1, number));
  const smooth = (t) => t * t * (3 - 2 * t);
  let start;
  let unit;
  let intro;
  let originX;
  let originY;
  let frame = 0;
  let pastIntro = false;

  function goTo(index) {
    if (!canPin.matches) {
      showStep(index);
      return;
    }
    // Step controls land on a readable result, clear of the next transition.
    window.scrollTo({ top: start + intro + unit * stages[index].target, behavior: "smooth" });
  }
  buttons.forEach((button, index) => button.addEventListener("click", () => goTo(index)));
  previous.addEventListener("click", () => goTo(current - 1));
  next.addEventListener("click", () => goTo(current + 1));
  submit.addEventListener("click", () => goTo(4));

  // Blend each scroll increment over a short, fixed interval. Overlapping
  // increments add together, so a steady swipe never restarts an easing curve.
  const increments = [];
  const blendMs = 144;
  let lastScroll = 0;
  function pinnedScroll(scrollY, now) {
    // At the top edge, let the last few frames of an upward swipe settle
    // instead of cutting straight to the fully opaque foreground.
    const y = Math.max(start, scrollY);
    const delta = y - lastScroll;
    lastScroll = y;
    if (now === undefined || y >= start + intro + span * unit || Math.abs(delta) > 100 * unit) {
      increments.length = 0;
      return y;
    }
    if (delta) increments.push({ delta, time: now });
    while (increments.length && now - increments[0].time >= blendMs) increments.shift();
    if (!increments.length) return y;

    requestDraw();
    let position = y;
    for (const increment of increments) {
      position -= increment.delta * (1 - smooth((now - increment.time) / blendMs));
    }
    return position;
  }

  function draw(now) {
    frame = 0;
    if (!motion.matches) return;
    const y = Math.max(0, window.scrollY);
    const nightTop = night.parentElement.getBoundingClientRect().top;
    if (nightTop < innerHeight) {
      const offset = clamp(nightTop / innerHeight) * -8;
      night.style.transform = `translateY(${offset}%) scale(1.06)`;
    }
    if (!canPin.matches) return;
    const displayed = pinnedScroll(y, now);
    const position = Math.max(0, (displayed - start - intro) / unit);
    // Reset the hero's transforms before measuring a stage on a large jump.
    if (!pastIntro || position === 0) drawIntro(displayed);
    pastIntro = position > 0;
    const index = stages.findLastIndex((stage) => position >= stage.start);
    const stage = stages[index];
    showStep(index);
    if (stage.travel) seek(clamp((position - stage.start) / stage.travel));
  }

  function drawIntro(y) {
    const progress = clamp((y - start) / intro);
    const phase = (from, to) => smooth(clamp((progress - from) / (to - from)));

    // Fade the whole ridge over the first 44svh so every row of the window
    // gets the full transition, even near the bottom of the screen.
    const reveal = phase(0, 0.44);
    foreground.style.opacity = 1 - reveal;
    foreground.style.filter =
      reveal > 0 && reveal < 1 ? `blur(${reveal * 6}px) brightness(${1 - reveal * 0.5})` : "none";
    landscape.style.opacity = 1 - phase(0.1, 0.53);

    // Hold the unobstructed window, then lift the job out of Recent Findings.
    // The step labels only appear once the dashboard text has cleared.
    const retreat = phase(0.54, 0.8);
    const lift = phase(0.62, 1);
    dashboard.style.opacity = 1 - retreat;
    dashboard.style.filter =
      retreat > 0 && retreat < 1 ? `blur(${phase(0.56, 0.66) * 5}px)` : "none";
    dashboard.style.transform = `translateY(${-5 * retreat}%) scale(${1 - 0.1 * retreat})`;
    preview.style.opacity = phase(0.63, 0.78);
    preview.style.transform = `translate(${originX * (1 - lift)}px, ${originY * (1 - lift)}px) scale(${0.42 + 0.58 * lift})`;
    steps.style.opacity = controls.style.opacity = phase(0.8, 0.98);
    steps.style.transform = `translateY(${(1 - lift) * 64}px)`;
    pipeline.inert = progress < 0.85;
  }

  function measure() {
    cancelAnimationFrame(frame);
    const selected = Math.max(0, current);
    current = -1;
    clearEffects();
    pastIntro = false;
    opening.classList.toggle("pinned", canPin.matches);
    foreground.style.removeProperty("filter");
    dashboard.style.removeProperty("filter");
    for (const element of [landscape, foreground, dashboard, preview, steps, controls, night]) {
      element.style.removeProperty("transform");
      element.style.removeProperty("opacity");
    }
    pipeline.inert = false;
    if (canPin.matches) {
      start = story.getBoundingClientRect().top + window.scrollY;
      intro = marker.offsetTop;
      opening.style.setProperty("--intro-end", `${start + intro}px`);
      unit = (story.offsetHeight - pin.offsetHeight - intro) / span;
      const app = dashboard.getBoundingClientRect();
      const card = preview.getBoundingClientRect();
      originX = app.x + app.width * 0.4 - card.x - card.width / 2;
      originY = app.y + app.height * 0.82 - card.y - card.height / 2;
    } else {
      showStep(selected);
    }
    draw();
  }
  function requestDraw() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  measure();
  window.addEventListener("scroll", requestDraw, { passive: true });
  canPin.addEventListener("change", measure);
  motion.addEventListener("change", measure);
  // Mobile browser chrome can resize the viewport during a swipe. Only
  // rebuild the timeline if the actual layout of the sticky stage changed.
  const layout = new ResizeObserver((entries) => {
    if (canPin.matches || entries.some(({ target }) => target !== pin)) measure();
  });
  layout.observe(opening.querySelector(".intro"));
  layout.observe(pin);
})();
