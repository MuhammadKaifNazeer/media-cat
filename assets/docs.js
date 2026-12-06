/* media cat — docs page: scroll spy, reading progress, section filter */

(() => {
  const toc = document.getElementById("docs-toc");
  const article = document.getElementById("docs-article");
  if (!toc || !article) return;

  const links = [...toc.querySelectorAll("[data-toc-link]")];
  const targets = links
    .map((link) => {
      const id = link.getAttribute("href")?.slice(1);
      return id ? document.getElementById(id) : null;
    })
    .filter(Boolean);
  if (!links.length || !targets.length) return;

  const progress = document.querySelector("#doc-progress span");
  const setActive = (id) => {
    links.forEach((link) => {
      link.classList.toggle("active", link.getAttribute("href") === `#${id}`);
    });
  };

  let ticking = false;

  function update() {
    ticking = false;
    let current = targets[0];
    for (const target of targets) {
      if (target.getBoundingClientRect().top <= 132) current = target;
    }
    setActive(current.id);

    if (progress) {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const ratio =
        max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      progress.style.width = `${(ratio * 100).toFixed(2)}%`;
    }
  }

  function onScroll() {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(update);
  }

  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
  update();

  links.forEach((link) => {
    link.addEventListener("click", () => {
      const id = link.getAttribute("href")?.slice(1);
      if (id) setActive(id);
    });
  });

  /* ------------------------------------------------------------- filter --- */

  const filter = document.getElementById("docs-filter");
  if (filter) {
    const groups = [...toc.querySelectorAll("[data-toc-group]")];

    const applyFilter = () => {
      const query = filter.value.trim().toLowerCase();
      groups.forEach((group) => {
        let visible = 0;
        group.querySelectorAll("[data-toc-link]").forEach((link) => {
          const match =
            !query || link.textContent.toLowerCase().includes(query);
          link.hidden = !match;
          if (match) visible += 1;
        });
        group.hidden = visible === 0;
      });
    };

    filter.addEventListener("input", applyFilter);
    filter.addEventListener("search", applyFilter);

    document.addEventListener("keydown", (event) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey)
        return;
      const tag = document.activeElement?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        document.activeElement?.isContentEditable
      )
        return;
      event.preventDefault();
      filter.focus();
      filter.select();
    });
  }
})();
