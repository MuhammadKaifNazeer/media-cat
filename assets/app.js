/* media cat — page behaviour: copy, reveal, terminal demo */

(() => {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduceMotion) document.documentElement.classList.add("js");

  /* ------------------------------------------------------------- copy ---- */

  const toastEl = document.getElementById("toast");
  let toastTimer;

  function toast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2200);
  }

  async function writeClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {
        /* fall through */
      }
    }
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.top = "-1000px";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  document.querySelectorAll(".copy").forEach((button) => {
    button.addEventListener("click", async () => {
      const target = document.querySelector(button.dataset.copy);
      if (!target) return;
      const label = button.querySelector("span");
      const original = label ? label.textContent : "Copy";
      const copied = await writeClipboard(target.textContent.trim());

      if (!copied) {
        toast("Couldn't copy — select the command manually");
        return;
      }

      button.classList.add("copied");
      if (label) label.textContent = "Copied";
      toast("Install command copied");
      setTimeout(() => {
        button.classList.remove("copied");
        if (label) label.textContent = original;
      }, 2000);
    });
  });

  /* ---------------------------------------------------------- platform ---- */

  function detectPlatform() {
    const forced = (new URLSearchParams(window.location.search).get("os") || "").toLowerCase();
    if (["windows", "win", "win32", "win64"].includes(forced)) return "windows";
    if (["unix", "mac", "macos", "linux", "posix"].includes(forced)) return "unix";

    const dataPlatform =
      (navigator.userAgentData && navigator.userAgentData.platform) || "";
    const probe = [dataPlatform, navigator.platform, navigator.userAgent]
      .filter(Boolean)
      .join(" ");
    return /windows|win32|win64|winnt/i.test(probe) ? "windows" : "unix";
  }

  const preferredOS = detectPlatform();

  document.querySelectorAll(".install-block").forEach((block) => {
    const tabs = [...block.querySelectorAll(".install-tab")];
    if (!tabs.length) return;

    const select = (os) => {
      block.dataset.platform = os;
      tabs.forEach((tab) => {
        const active = tab.dataset.os === os;
        tab.classList.toggle("is-active", active);
        tab.setAttribute("aria-selected", active ? "true" : "false");
      });
      block
        .querySelectorAll("[data-unix], [data-windows]")
        .forEach((node) => {
          const text = os === "windows" ? node.dataset.windows : node.dataset.unix;
          if (text !== undefined) node.textContent = text;
        });
    };

    tabs.forEach((tab) => {
      tab.addEventListener("click", () => select(tab.dataset.os));
    });

    select(preferredOS);
  });

  /* --------------------------------------------------------------- nav ---- */

  const nav = document.getElementById("nav");
  if (nav) {
    const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  /* ------------------------------------------------------------ reveal ---- */

  const reveals = [...document.querySelectorAll(".reveal")];

  document.querySelectorAll(".features, .paths").forEach((grid) => {
    [...grid.children].forEach((child, index) => {
      child.style.transitionDelay = `${(index % 3) * 70}ms`;
    });
  });

  if (!reduceMotion && "IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries, obs) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("in");
          obs.unobserve(entry.target);
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -44px 0px" }
    );
    reveals.forEach((element) => observer.observe(element));
  } else {
    reveals.forEach((element) => element.classList.add("in"));
  }

  /* ---------------------------------------------------------- terminal ---- */

  const typed = document.getElementById("typed");
  const term = document.querySelector(".term");
  const steps = [...document.querySelectorAll("#term-body [data-step]")];

  if (typed && term && steps.length) {
    const command = typed.textContent.trim();
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    let token = 0;
    let playing = false;

    async function play(force = false) {
      if (playing && !force) return;
      const mine = ++token;
      playing = true;

      typed.textContent = "";
      steps.forEach((step) => step.classList.remove("show"));
      await wait(280);
      if (mine !== token) return;

      for (const character of command) {
        if (mine !== token) return;
        typed.textContent += character;
        await wait(22 + Math.random() * 34);
      }

      await wait(460);
      for (const step of steps) {
        if (mine !== token) return;
        step.classList.add("show");
        await wait(Number(step.dataset.delay || 420));
      }

      if (mine === token) playing = false;
    }

    if (reduceMotion) {
      typed.textContent = command;
      steps.forEach((step) => step.classList.add("show"));
    } else if ("IntersectionObserver" in window) {
      const termObserver = new IntersectionObserver(
        (entries, obs) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            obs.disconnect();
            play();
          }
        },
        { threshold: 0.3 }
      );
      termObserver.observe(term);
    } else {
      play();
    }

    document.getElementById("replay")?.addEventListener("click", () => play(true));
  }
})();
