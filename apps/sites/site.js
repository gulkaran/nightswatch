const header = document.querySelector(".header");
const menu = header.querySelector(".menu");
function setMenu(open) {
  header.classList.toggle("open", open);
  menu.setAttribute("aria-expanded", String(open));
  menu.querySelector("use").setAttribute("href", open ? "#x" : "#menu");
}
menu.addEventListener("click", (event) => {
  const open = !header.classList.contains("open");
  setMenu(open);
  if (open && event.detail === 0) header.querySelector("nav a").focus();
});
document.addEventListener("click", (event) => {
  if (header.classList.contains("open") && !menu.contains(event.target)) setMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && header.classList.contains("open")) {
    setMenu(false);
    menu.focus();
  }
});
document.addEventListener("focusin", (event) => {
  if (header.classList.contains("open") && !header.contains(event.target)) setMenu(false);
});
function updateHeader() {
  header.classList.toggle("scrolled", window.scrollY > 36);
}
window.addEventListener("scroll", updateHeader, { passive: true });
updateHeader();

// The gallery and FAQ share a single keyboard and focus model.
function tabs(list) {
  const buttons = [...list.querySelectorAll('[role="tab"]')];
  let index = 0;
  function select(i, focus) {
    index = (i + buttons.length) % buttons.length;
    list.style.setProperty("--index", index);
    buttons.forEach((button, j) => {
      button.setAttribute("aria-selected", String(j === index));
      button.tabIndex = j === index ? 0 : -1;
      document.getElementById(button.getAttribute("aria-controls")).hidden = j !== index;
    });
    if (focus) buttons[index].focus({ preventScroll: true });
  }
  buttons.forEach((button, i) => button.addEventListener("click", () => select(i)));
  list.addEventListener("keydown", (event) => {
    const vertical = list.getAttribute("aria-orientation") === "vertical";
    const keys = {
      [vertical ? "ArrowUp" : "ArrowLeft"]: index - 1,
      [vertical ? "ArrowDown" : "ArrowRight"]: index + 1,
      Home: 0,
      End: buttons.length - 1,
    };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    select(keys[event.key], true);
  });
  return (offset) => select(index + offset);
}
const categories = document.querySelector('.questions [role="tablist"]');
const compact = matchMedia("(max-width: 700px)");
function orientQuestions() {
  categories.setAttribute("aria-orientation", compact.matches ? "horizontal" : "vertical");
}
compact.addEventListener("change", orientQuestions);
orientQuestions();
tabs(categories);
const switchScreen = tabs(document.querySelector(".tabs"));
const gallery = document.querySelector(".gallery");
gallery.querySelector(".previous").addEventListener("click", () => switchScreen(-1));
gallery.querySelector(".next").addEventListener("click", () => switchScreen(1));
const viewer = document.querySelector("#viewer");
gallery.addEventListener("click", (event) => {
  if (!event.target.closest(".enlarge, .wallpaper img")) return;
  const current = gallery.querySelector("figure:not([hidden]) img");
  const image = viewer.querySelector("img");
  image.src = current.src;
  image.alt = current.alt;
  viewer.showModal();
  image.parentElement.scrollTo(0, 0);
});

const providers = document.querySelectorAll(".providers button");
const wires = document.querySelectorAll(".wires path");
const info = document.querySelector(".provider-info");
function connect(provider) {
  providers.forEach((button, index) => {
    wires[index].classList.toggle("active", button === provider);
    button.setAttribute("aria-pressed", String(button === provider));
  });
  info.textContent = provider.dataset.info;
}
connect(document.querySelector('.providers [aria-pressed="true"]'));
for (const provider of providers) provider.addEventListener("click", () => connect(provider));

for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      dialog.close();
  });
}
