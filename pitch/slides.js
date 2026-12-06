const slides = [...document.querySelectorAll(".slide")];
const controls = document.querySelector(".controls");
const previous = document.querySelector("#previous");
const next = document.querySelector("#next");
const fullscreen = document.querySelector("#fullscreen");
const position = document.querySelector("#position");
let current = 0;

function show(index) {
  current = Math.min(Math.max(index, 0), slides.length - 1);
  slides.forEach((slide, slideIndex) => {
    slide.hidden = slideIndex !== current;
  });
  position.textContent = `${current + 1} / ${slides.length}`;
  previous.disabled = current === 0;
  next.disabled = current === slides.length - 1;
}

function showFromHash() {
  show(slides.findIndex(slide => `#${slide.id}` === location.hash));
}

function goTo(index) {
  show(index);
  history.replaceState(null, "", `#${slides[current].id}`);
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await document.documentElement.requestFullscreen();
    }
  } catch {
    fullscreen.hidden = true;
  }
}

previous.addEventListener("click", () => goTo(current - 1));
next.addEventListener("click", () => goTo(current + 1));
fullscreen.addEventListener("click", toggleFullscreen);
window.addEventListener("hashchange", showFromHash);

document.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

  const destinations = {
    ArrowLeft: current - 1,
    PageUp: current - 1,
    ArrowRight: current + 1,
    PageDown: current + 1,
    Home: 0,
    End: slides.length - 1,
  };

  if (Object.hasOwn(destinations, event.key)) {
    event.preventDefault();
    goTo(destinations[event.key]);
  } else if (event.key.toLowerCase() === "f" && !fullscreen.hidden && !event.repeat) {
    toggleFullscreen();
  }
});

fullscreen.hidden = !document.fullscreenEnabled;
showFromHash();
controls.hidden = false;
