/* Screen switching: «صوري» (library), studio and trace, one <section id="screen-NAME"> each. */
const screens = new Map();
const listeners = new Set();
let current = null;
let switching = Promise.resolve();

/** handlers: { enter(params) -> Promise|void, leave() -> Promise|void } */
export function registerScreen(name, handlers) {
  screens.set(name, handlers);
}

export const currentScreen = () => current;

export function onScreenChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let depth = 0; // > 0 while a switch is running leave()/enter()

export function showScreen(name, params = {}) {
  // Queue switches so a fast double tap cannot interleave leave()/enter() of two screens.
  const run = async () => {
    depth += 1;
    try {
      await doSwitch(name, params);
    } finally {
      depth -= 1;
    }
  };
  const inside = depth > 0;
  switching = switching.then(run).catch((err) => {
    console.error(err);
  });
  // Called from inside enter()/leave(): the switch runs right after the current one.
  // Waiting for it there would wait for ourselves, so the caller gets an already-settled promise.
  return inside ? Promise.resolve() : switching;
}

async function doSwitch(name, params) {
  const previous = current ? screens.get(current) : null;
  if (previous && previous.leave) await previous.leave();
  document.querySelectorAll("section.screen").forEach((section) => {
    section.hidden = section.id !== "screen-" + name;
  });
  current = name;
  document.body.dataset.screen = name;
  const next = screens.get(name);
  if (next && next.enter) await next.enter(params);
  listeners.forEach((fn) => fn(name));
}
